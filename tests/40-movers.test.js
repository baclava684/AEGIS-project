import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { computeMovers } from '../src/engine/movers.js';

test('Movers : seed exclu, comparaison à date commune et sources conservées', () => {
  const db = openDatabase(':memory:'); migrateUp(db); seedDatabase(db);
  try {
    assert.deepEqual(computeMovers(db).gainers,[]);
    const insert = db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,volume,source,created,updated) VALUES (?,?,?,?,?,?,?,?)`);
    for (const [ticker,first,last,volume] of [['AIR.PA',100,110,200],['MC.PA',200,180,300],['TTE.PA',100,100,null]]) {
      for (const [date,close] of [['2026-12-10',first],['2026-12-11',last]]) insert.run(`${ticker}:${date}`,ticker,date,close,volume,'fixture:authorized',date,date);
    }
    const result = computeMovers(db,{date:'2026-12-12'});
    assert.equal(result.as_of,'2026-12-11');
    assert.equal(result.gainers[0].ticker,'AIR.PA');
    assert.ok(Math.abs(result.gainers[0].change_pct-10)<1e-10);
    assert.equal(result.losers[0].ticker,'MC.PA');
    assert.equal(result.active[0].ticker,'MC.PA');
    assert.equal(result.active.length,2,'volume inconnu exclu du classement actif');
    assert.equal(result.coverage.whole_market,false);
    assert.equal(result.gainers[0].source,'fixture:authorized');
    assert.equal(result.gainers[0].close_attested,false);
    assert.equal(computeMovers(db,{country:'US',date:'2026-12-12'}).coverage.comparable,0);
    insert.run('future','AIR.PA','2027-01-01',9999,1,'fixture:authorized','x','x');
    assert.equal(computeMovers(db,{date:'2026-12-12'}).as_of,'2026-12-11');
    db.prepare("UPDATE quotes_daily SET source='seed:demo' WHERE ticker='AIR.PA' AND date='2026-12-10'").run();
    assert.equal(computeMovers(db,{date:'2026-12-12'}).gainers.length,0,'ne pas mélanger base fictive et cours réel');
    assert.throws(() => computeMovers(db,{date:'2026-02-30'}),/[Ii]nvalid/);
  } finally { db.close(); }
});

test('Movers : récupération inconnue distincte du stockage, attestations séparées et bornes strictes',()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedDatabase(db);
  try {
    const insert=db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,source,created,updated,close_verified_at,close_verification) VALUES (?,?,?,?,'fixture:authorized','2026-12-12','2026-12-13',?,?)`);
    insert.run('fixture:previous','AIR.PA','2026-12-10',100,null,null);
    insert.run('fixture:current','AIR.PA','2026-12-11',110,'2026-12-12T12:00:00Z','official_close');
    const [row]=computeMovers(db,{date:'2026-12-11'}).gainers;
    assert.equal(row.retrieved_at,null);assert.equal(row.retrieval_basis,'unknown');
    assert.equal(row.stored_at,'2026-12-12');assert.equal(row.updated_at,'2026-12-13');
    assert.equal(row.close_attested,true);
    assert.equal(row.previous_close_attested,false);assert.equal(row.comparison_attested,false);
    db.prepare("UPDATE quotes_daily SET close_verified_at='2026-12-11T12:00:00Z',close_verification='fixture:operator_attestation' WHERE id='fixture:previous'").run();
    const attested=computeMovers(db,{date:'2026-12-11'}).gainers[0];
    assert.equal(attested.previous_close_attested,true);assert.equal(attested.comparison_attested,true);
    for(const limit of [-1,0,101,1.5,Infinity,'1'])assert.throws(()=>computeMovers(db,{limit}),/[Ii]nvalid/);
    for(const country of ['',"FR' OR 1=1",'France','fr',42])assert.throws(()=>computeMovers(db,{country}),/[Ii]nvalid/);
  } finally {db.close();}
});

test('Movers : valeurs extrêmes exclues plutôt que variation infinie sérialisée en null',()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedDatabase(db);
  try {
    const insert=db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,source,created,updated) VALUES (?,?,?,?,'fixture:authorized','2026-12-12','2026-12-12')`);
    insert.run('fixture:tiny','AIR.PA','2026-12-10',1e-300);insert.run('fixture:huge','AIR.PA','2026-12-11',1e300);
    const result=computeMovers(db,{date:'2026-12-11'});
    assert.equal(result.gainers.length,0);assert.equal(result.coverage.excluded,1);
    assert.equal(result.coverage.excluded_by_reason.non_finite_change,1);
    assert.equal(Object.values(result.coverage.excluded_by_reason).reduce((a,b)=>a+b,0),result.coverage.excluded);
  } finally {db.close();}
});

test('Movers : source vide ne sélectionne pas une nouvelle date de marché, prédécesseur non admissible non contourné',()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedDatabase(db);
  try {
    const insert=db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,source,created,updated) VALUES (?,?,?, ?,?,'2026-12-12','2026-12-12')`);
    insert.run('fixture:valid','AIR.PA','2026-12-09',100,'fixture:authorized');
    insert.run('fixture:base','AIR.PA','2026-12-10',105,' ');
    insert.run('fixture:latest','AIR.PA','2026-12-11',110,'fixture:authorized');
    insert.run('fixture:empty','MC.PA','2026-12-12',100,' ');
    const result=computeMovers(db,{date:'2026-12-12'});
    assert.equal(result.as_of,'2026-12-11');assert.equal(result.gainers.length,0);
    assert.equal(result.coverage.excluded_by_reason.inadmissible_previous_source,1);
  } finally {db.close();}
});

test('Movers: the most traded by the money exchanged, in the currency of most of the stocks',(t)=>{
  const db=openDatabase(':memory:');migrateUp(db);seedDatabase(db);t.after(()=>db.close());db.prepare("UPDATE companies SET currency='USD' WHERE ticker='SAN.PA'").run();
  const insert=db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,volume,source,created,updated) VALUES (?,?,?,?,?,'fixture:authorized','2026-12-12','2026-12-12')`);
  for(const [ticker,close,volume] of [['AIR.PA',0.02,2_400_000],['MC.PA',373.2,130_000],['OR.PA',456,null],['SAN.PA',100,9_000_000],['SU.PA',10,0]])for(const date of ['2026-12-10','2026-12-11'])insert.run(`${ticker}${date}`,ticker,date,close,volume);
  const result=computeMovers(db,{date:'2026-12-11'});
  assert.equal(result.active_currency,'EUR');assert.deepEqual(result.active.map((r)=>[r.ticker,r.traded_value,r.volume]),[['MC.PA',48_516_000,130_000],['AIR.PA',48_000,2_400_000],['SU.PA',0,0]],'a stock at two cents is not the most traded; dollars do not compare with euros');
  assert.deepEqual([computeMovers(freshEmpty(),{date:'2026-12-11'}).active_currency,computeMovers(freshEmpty(),{date:'2026-12-11'}).active],[null,[]]);
});
function freshEmpty(){const db=openDatabase(':memory:');migrateUp(db);return db;}
