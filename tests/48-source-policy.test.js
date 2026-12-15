import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { isEligibleIntelligenceSource, registerSourcePolicy } from '../src/engine/sourcePolicy.js';
import { isDemoSource, isUntrustedSource, hasVerifiedClose } from '../src/engine/marketQuotes.js';
import { computeMovers } from '../src/engine/movers.js';
import { crossReference } from '../src/engine/crossref.js';

const rejected=[null,'',' \t\n','seed:fixture',' SEED:fixture ','demo:fixture','vendor/demo/feed','vendor_DEMO_feed','fixture démonstration','fixture demonstration','unverified:legacy',' UNVERIFIED:manual '];
const accepted=['sec_edgar','live:yahoo','fixture:authorized','demographics:research','vendor:democracy'];

test('Provenance : politique JS/SQLite identique, déterministe, enregistrement idempotent et SQL direct seulement',()=>{
  const db=openDatabase(':memory:');
  try {
    registerSourcePolicy(db);registerSourcePolicy(db);
    const stmt=db.prepare('SELECT meridien_source_eligible(?) AS eligible');
    for(const value of rejected){assert.equal(isEligibleIntelligenceSource(value),false,String(value));assert.equal(stmt.get(value).eligible,0,String(value));}
    for(const value of accepted){assert.equal(isEligibleIntelligenceSource(value),true,value);assert.equal(stmt.get(value).eligible,1,value);}
    assert.equal(isEligibleIntelligenceSource(42),false);
    assert.equal(stmt.get(new Uint8Array([1,2])).eligible,0);
    db.exec('CREATE VIEW indirect_policy AS SELECT meridien_source_eligible(\'sec_edgar\') AS eligible');
    assert.throws(()=>db.prepare('SELECT * FROM indirect_policy').all(),/unsafe use/);
  } finally {db.close();}
});

test('Provenance : helpers historiques renforcés sans transformer admissibilité en certification',()=>{
  assert.equal(isDemoSource(' vendor:DEMO '),true);
  assert.equal(isDemoSource('vendor demonstration'),true);
  assert.equal(isUntrustedSource(' UNVERIFIED:manual '),true);
  const quote={ticker:'AIR.PA',date:'2026-12-10',close:100,close_verified_at:'2026-12-11T12:00:00Z',close_verification:'fixture:operator_attestation'};
  for(const source of ['unverified:manual',' demo:fixture ','seed:fixture'])assert.equal(hasVerifiedClose({...quote,source},{now:new Date('2026-12-14T12:00:00Z')}),false);
  assert.equal(isEligibleIntelligenceSource('unknown:vendor'),true,'un fournisseur non marqué n’est pas certifié par cette politique');
  assert.equal(hasVerifiedClose({...quote,source:'unknown:vendor',close_verified_at:null}),false);
});

test('Provenance : sélection de date movers et prédécesseur appliquent la même politique',()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedDatabase(db);
  try {
    const put=db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,source,created,updated) VALUES (?,?,?,?,?,'fixture','fixture')`);
    put.run('fixture:prev','AIR.PA','2026-12-10',100,'fixture:authorized');
    put.run('fixture:last','AIR.PA','2026-12-11',110,'fixture:authorized');
    put.run('fixture:demo','MC.PA','2026-12-12',100,'vendor/demo/feed');
    const result=computeMovers(db,{date:'2026-12-12'});
    assert.equal(result.as_of,'2026-12-11');assert.equal(result.gainers.length,1);
    db.prepare("UPDATE quotes_daily SET source=' vendor:DEMO ' WHERE id='fixture:prev'").run();
    const blocked=computeMovers(db,{date:'2026-12-12'});
    assert.equal(blocked.gainers.length,0);assert.equal(blocked.coverage.excluded_by_reason.inadmissible_previous_source,1);
  } finally {db.close();}
});

test('Provenance : démonstrations SEC/news rejetées avant LIMIT, pas de faux résultat vide ou de fausse troncature',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    const insider=db.prepare(`INSERT INTO insider_transactions (transaction_index,instrument_type,cik,ticker,issuer_name,reporting_owner_cik,reporting_owner_name,transaction_date,filing_date,transaction_code,accession_number,source)
      VALUES (?,'non_derivative','1','FIXTURE','Fixture','2','Fixture owner','2026-12-10',?,'P',?,?)`);
    const news=db.prepare(`INSERT INTO news (id,date,title,source,url,summary,sentiment,tickers_json,sectors_json,impact,created,updated)
      VALUES (?,?,'Fixture',?,'https://example.org','Fixture',0,'["FIXTURE"]','[]','faible','fixture','fixture')`);
    insider.run('valid','2026-12-10','valid','sec_edgar');news.run('valid','2026-12-10','fixture:news');
    let i=0;
    for(const source of rejected.filter((r)=>typeof r==='string')){
      insider.run(`rejected:${i}`,'2026-12-12',`rejected:${i}`,source);
      news.run(`rejected:${i}`,'2026-12-12',source);i++;
    }
    const result=crossReference(db,'FIXTURE',{asOf:'2026-12-14',limit:1});
    assert.equal(result.entries.length,2);
    assert.equal(result.coverage.truncated,false);assert.equal(result.coverage.insider,1);assert.equal(result.coverage.news,1);
    assert.ok(result.entries.every((r)=>r.id==='valid'||r.accession==='valid'));
    assert.equal(result.coverage.independent_sources_verified,false);
  } finally {db.close();}
});

test('Provenance : nouvelles connexions read-only compatibles avec lectures MCP sans modifier le schéma',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-policy-'));
  const dbPath=path.join(tmp,'fixture.sqlite');
  let db=openDatabase(dbPath);migrateUp(db);seedDatabase(db);db.close();
  try {
    db=new DatabaseSync(dbPath,{readOnly:true});
    const before=db.prepare('PRAGMA schema_version').get().schema_version;
    assert.deepEqual(computeMovers(db).gainers,[]);
    assert.deepEqual(crossReference(db,'FIXTURE').entries,[]);
    assert.equal(db.prepare('PRAGMA schema_version').get().schema_version,before);
    assert.throws(()=>db.exec('CREATE TABLE forbidden (id TEXT)'),/readonly/);
  } finally {db.close();fs.rmSync(tmp,{recursive:true,force:true});}
});
