import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { createInsiderAdapter } from '../src/ingestion/insider.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { JobScheduler } from '../src/scheduler/scheduler.js';

const accession=(n)=>`0000000001-26-${String(n).padStart(6,'0')}`;
const xml='<ownershipDocument><issuer><issuerCik>1</issuerCik><issuerName>Fixture</issuerName></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>2</rptOwnerCik><rptOwnerName>Fixture Owner</rptOwnerName></reportingOwnerId></reportingOwner><nonDerivativeTransaction><transactionDate><value>2026-12-10</value></transactionDate><transactionCode>P</transactionCode></nonDerivativeTransaction></ownershipDocument>';
const logger={warn(){},info(){},error(){}};
function setup(modes,config={},dbPath=':memory:') {
  const db=openDatabase(dbPath);migrateUp(db);
  db.prepare("INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES ('fixture','TEST','Fixture','Fixture','US','test:fixture','2026-12-14','2026-12-14')").run();
  const count=modes.length;
  const recent={form:modes.map((_,i)=>i?'4/A':'4'),accessionNumber:modes.map((_,i)=>accession(i+1)),filingDate:modes.map(()=>'2026-12-11')};
  const fetchImpl=async(url,{signal})=>{
    if(url.endsWith('company_tickers.json'))return new Response(JSON.stringify({0:{ticker:'TEST',cik_str:1}}));
    if(url.includes('/submissions/'))return new Response(JSON.stringify({filings:{recent}}));
    const index=Number(url.match(/000000000126(\d{6})/)[1])-1;
    const mode=modes[index];
    if(mode==='fetch_failed')return new Response('fixture sensitive error test@example.org',{status:503});
    if(mode==='blocked')return new Promise((resolve,reject)=>{
      if(signal.aborted)reject(signal.reason);
      else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    if(url.endsWith('index.json'))return new Response(JSON.stringify({directory:{item:[{name:'owner.xml'}]}}));
    return new Response(mode==='parse_failed'?'<ownershipDocument><!DOCTYPE invalid></ownershipDocument>':mode==='empty'?'<ownershipDocument></ownershipDocument>':xml);
  };
  const adapter=createInsiderAdapter({db,config:{secContactEmail:'test@example.org',...config},fetchImpl});
  const service=new IngestionService({db,logger,adapters:{insider_edgar:adapter}});
  const saved=()=>db.prepare('SELECT * FROM sec_filing_observations ORDER BY accession_number,observed_at').all();
  return {db,adapter,service,saved,count};
}

test('SEC registre : parcours mixte, métadonnées indépendantes des transactions et nouvelle tentative historisée',async()=>{
  const {db,service,saved}=setup(['parsed','empty','fetch_failed','parse_failed']);
  try {
    const result=await service.fetchInsider();
    assert.equal(result.degraded,true);assert.equal(result.items.length,1);assert.equal(result.observations.length,4);
    assert.deepEqual(result.observations.map((r)=>r.status),['parsed','no_usable_rows','fetch_failed','parse_failed']);
    assert.deepEqual(result.observations.map((r)=>r.row_count),[1,0,null,null]);
    assert.equal(service.persistInsider(result.items,result),1);
    assert.equal(service.persistInsider(result.items,result),0);assert.equal(saved().length,4);
    assert.equal(saved()[1].form_type,'4/A');assert.equal(saved()[0].accepted_at,null);
    assert.ok(!JSON.stringify(saved()).includes('test@example.org'));
    const repeated=await service.fetchInsider();service.persistInsider(repeated.items,repeated);
    assert.equal(saved().length,6);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,1);
  } finally {db.close();}
});

test('SEC registre : échec total conserve les observations dans le flux du job scheduler',async()=>{
  const {db,service,saved}=setup(['fetch_failed','empty']);
  try {
    const scheduler=new JobScheduler({db,ingestion:service,logger});
    const result=await scheduler.handlers.ingest_insider();
    assert.equal(result.degraded,true);assert.equal(result.rows,0);
    assert.equal(result.details.filing_observations,2);
    assert.deepEqual(saved().map((r)=>r.status),['fetch_failed','no_usable_rows']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
  } finally {db.close();}
});

test('SEC registre : rollback atomique des transactions et observations, même en transaction appelante',async()=>{
  const {db,service,saved}=setup(['parsed','empty']);
  try {
    const result=await service.fetchInsider();
    const invalid=[...result.observations.map((row)=>({...row}))];invalid[1].status='fabricated';
    db.exec('BEGIN');
    assert.throws(()=>service.persistInsider(result.items,{observations:invalid}),/CHECK/);
    assert.equal(saved().length,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
    assert.equal(service.persistInsider(result.items,result),1);
    assert.equal(saved().length,2);
    db.exec('ROLLBACK');assert.equal(saved().length,0);
    db.exec("CREATE TRIGGER fail_finance BEFORE INSERT ON insider_transactions BEGIN SELECT RAISE(ABORT,'fixture finance failure'); END");
    assert.throws(()=>service.persistInsider(result.items,result),/fixture finance failure/);
    assert.equal(saved().length,0);
  } finally {db.close();}
});

test('SEC registre : budget interrompu conserve dépôt en échec et dépôts découverts non tentés',async()=>{
  const {db,service,saved}=setup(['blocked','parsed'],{insiderFetchBudgetMs:750});
  try {
    const result=await service.fetchInsider();
    assert.equal(result.degraded,true);assert.equal(result.items.length,0);
    service.persistInsider(result.items,result);
    assert.deepEqual(saved().map((r)=>r.status),['fetch_failed','discovered']);
    assert.equal(saved()[0].error_code,'SEC_BUDGET_EXHAUSTED');assert.equal(saved()[1].row_count,null);
    assert.equal(saved()[1].retrieved_at,null);
  } finally {db.close();}
});

test('SEC registre : annulation explicite ne publie ni lignes financières ni observations',async()=>{
  const {db,adapter,saved}=setup(['parsed','blocked']);
  try {
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),850);
    try {await assert.rejects(adapter({signal:controller.signal}),{code:'SEC_ABORTED'});}
    finally {clearTimeout(timer);}
    assert.equal(saved().length,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
  } finally {db.close();}
});

test('SEC registre : validation de provenance et rollback de migration sans altération financière',async()=>{
  const {db,service,saved}=setup(['parsed']);
  try {
    const result=await service.fetchInsider();
    const row=result.observations[0];
    for(const patch of [{attempt_id:'x'},{accession_number:'x'},{cik:'abc'},{filing_url:'https://evil.example/owner.xml'},{filing_url:'https://www.sec.gov/Archives/edgar/data/2/000000000126000001/owner.xml'},{row_count:-1},{row_count:null},{error_code:'SEC_FETCH_FAILED'},{retrieved_at:null}]) {
      assert.throws(()=>service.persistInsider(result.items,{observations:[{...row,...patch}]}));
      assert.equal(saved().length,0);
    }
    service.persistInsider(result.items,result);
    assert.deepEqual(migrateDown(db,6),['017_market_alerts', '016_api_key_roles', '015_provider_registry','014_sec_shared_quota','013_sec_filing_queue','012_sec_filing_observations']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,1);
    assert.deepEqual(migrateUp(db),['012_sec_filing_observations','013_sec_filing_queue', '014_sec_shared_quota','015_provider_registry', '016_api_key_roles', '017_market_alerts']);assert.equal(saved().length,0);
  } finally {db.close();}
});


test('SEC registre : observations durables après fermeture et réouverture SQLite',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-sec-observations-'));
  const dbPath=path.join(tmp,'state.sqlite');
  const {db,service,saved}=setup(['parsed','empty'],{},dbPath);
  let reopened;
  try {
    const result=await service.fetchInsider();service.persistInsider(result.items,result);
    const expected=saved();db.close();
    reopened=openDatabase(dbPath);migrateUp(reopened);
    assert.deepEqual(reopened.prepare('SELECT * FROM sec_filing_observations ORDER BY accession_number,observed_at').all(),expected);
    assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,1);
  } finally {
    if (db.isOpen) db.close();
    reopened?.close();fs.rmSync(tmp,{recursive:true,force:true});
  }
});
