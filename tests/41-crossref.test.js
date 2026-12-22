import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { normalizeUsDisclosure, persistPolitical, parseHatvpCatalog } from '../src/ingestion/political.js';
import { crossReference } from '../src/engine/crossref.js';

test('Croisements : symbole exact, disponibilité par dépôt, seed exclu et aucune causalité', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    db.prepare(`INSERT INTO insider_transactions (transaction_index,instrument_type,cik,ticker,issuer_name,reporting_owner_cik,reporting_owner_name,transaction_date,filing_date,transaction_code,accession_number) VALUES ('non_derivative:0','non_derivative','1','TEST','Fixture','2','Owner','2026-11-01','2026-12-10','P','test-1')`).run();
    persistPolitical(db,[normalizeUsDisclosure({source:'senate_efd',source_id:'fixture:1',person_id:'fixture',person_name:'Test Senator',document_type:'PTR',record_kind:'transaction',asset_name:'Fixture',ticker:'TEST',ticker_verified:true,transaction_type:'sale',transaction_date:'2026-11-01',filing_date:'2026-12-11',reviewed:true,lawful_access_confirmed:true,source_url:'https://efdsearch.senate.gov/search/view/ptr/fixture/'})]);
    const addNews = db.prepare(`INSERT INTO news (id,date,title,source,url,summary,sentiment,tickers_json,sectors_json,impact,created,updated) VALUES (?,?,?,?,'https://example.org','fixture',0,?,'[]','faible',?,?)`);
    for (const [id,source,tickers] of [['yes','fixture:news','["TEST"]'],['substring','fixture:news','["TESTING"]'],['demo','seed:fixture','["TEST"]'],['broken','fixture:news','not-json']]) addNews.run(id,'2026-12-12','News',source,tickers,'2026-12-12','2026-12-12');
    const result = crossReference(db,'test',{asOf:'2026-12-14'});
    assert.equal(result.entries.length,3);
    assert.equal(result.coverage.matched_types,3);
    assert.equal(result.coverage.independent_sources_verified,false);
    assert.equal(result.interpretation.predictive_score,null);
    assert.equal(result.interpretation.causal_claim,false);
    assert.deepEqual(result.entries.map((r) => r.type),['news','political','insider']);
    assert.equal(crossReference(db,'TEST',{asOf:'2026-12-01'}).entries.length,0,'opération antérieure mais dépôt ultérieur exclu');
    assert.equal(crossReference(db,'TEST',{asOf:'2026-12-14',days:1}).entries.length,0);
    assert.equal(crossReference(db,'NONE').entries.length,0);
    assert.throws(() => crossReference(db,'TEST',{days:400}),/[Ii]nvalid/);
    assert.throws(() => crossReference(db,"' OR 1=1"),/[Ii]nvalid/);
    assert.throws(() => parseHatvpCatalog('invalide'),/[Ss]chema/);
  } finally { db.close(); }
});

test('Croisements : récupération SEC et stockage distincts, acceptation et amendement transmis sans inférence',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    const insert=db.prepare(`INSERT INTO insider_transactions (transaction_index,instrument_type,cik,ticker,issuer_name,reporting_owner_cik,reporting_owner_name,transaction_date,filing_date,transaction_code,accession_number,created_at,form_type,accepted_at,retrieved_at)
      VALUES (?,'non_derivative','1','TEST','Fixture','2','Owner','2026-11-01','2026-12-10','P',?,'2026-12-14 15:00:00',?,?,?)`);
    insert.run('non_derivative:0','fixture:known','4/A','2026-12-11T01:00:00.000Z','2026-12-12T12:00:00.000Z');
    insert.run('non_derivative:1','fixture:legacy',null,null,null);
    const result=crossReference(db,'TEST',{asOf:'2026-12-10'});
    const known=result.entries.find((r)=>r.accession==='fixture:known');
    assert.equal(known.disclosed_at,'2026-12-10','jour de dépôt préservé même si acceptation UTC le lendemain');
    assert.equal(known.retrieved_at,'2026-12-12T12:00:00.000Z');assert.equal(known.stored_at,'2026-12-14 15:00:00');
    assert.equal(known.accepted_at,'2026-12-11T01:00:00.000Z');assert.equal(known.form_type,'4/A');
    assert.equal(known.retrieval_basis,'xml_retrieved_at');assert.equal(known.amends_accession,undefined);
    const legacy=result.entries.find((r)=>r.accession==='fixture:legacy');
    assert.equal(legacy.retrieved_at,null);assert.equal(legacy.accepted_at,null);assert.equal(legacy.form_type,null);
    assert.equal(legacy.retrieval_basis,'unknown');assert.ok(legacy.stored_at);
    assert.equal(result.interpretation.predictive_score,null);
    assert.ok(result.warnings.some((warning)=>warning.includes('backtest')));
  } finally {db.close();}
});

test('Croisements : exclusion des sources de démonstration avant LIMIT et troncature exacte',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    const insert=db.prepare(`INSERT INTO insider_transactions (transaction_index,instrument_type,cik,ticker,issuer_name,reporting_owner_cik,reporting_owner_name,transaction_date,filing_date,transaction_code,accession_number,source)
      VALUES (?,'non_derivative','1','TEST','Fixture','2','Owner','2026-11-01',?,'P',?,?)`);
    for(const [id,date,source] of [['valid1','2026-12-10','sec_edgar'],['valid2','2026-12-09','sec_edgar'],['demo1','2026-12-14','seed:fixture'],['demo2','2026-12-14','unverified:fixture'],['empty','2026-12-14',' ']])insert.run(id,date,id,source);
    const one=crossReference(db,'TEST',{asOf:'2026-12-14',limit:1});
    assert.equal(one.entries.length,1);assert.equal(one.entries[0].accession,'valid1');
    assert.equal(one.coverage.insider,1);assert.equal(one.coverage.truncated,true);
    const two=crossReference(db,'TEST',{asOf:'2026-12-14',limit:2});
    assert.deepEqual(two.entries.map((r)=>r.accession),['valid1','valid2']);assert.equal(two.coverage.truncated,false);
    for(const limit of [-1,0,101,1.5,Infinity,'1'])assert.throws(()=>crossReference(db,'TEST',{limit}),/[Ii]nvalid/);
  } finally {db.close();}
});

test('Croisements : une insertion de news ne devient pas une récupération attestée',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    db.exec(`INSERT INTO news (id,date,title,source,url,summary,sentiment,tickers_json,sectors_json,impact,created,updated)
      VALUES ('fixture','2026-12-12','Fixture news','fixture:news','https://example.org','fixture',0,'["TEST"]','[]','faible','2026-12-14','2026-12-14')`);
    const [entry]=crossReference(db,'TEST',{asOf:'2026-12-14'}).entries;
    assert.equal(entry.retrieved_at,null);assert.equal(entry.stored_at,'2026-12-14');
    assert.equal(entry.retrieval_basis,'unknown');assert.equal(entry.disclosed_at,'2026-12-12');
  } finally {db.close();}
});
