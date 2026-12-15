import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { openDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { createInsiderAdapter } from '../src/ingestion/insider.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { queueSecFilings, pendingSecFilings } from '../src/ingestion/secQueue.js';
const accession='0000000001-26-000001';
const filing={accessionNumber:accession,filingDate:'2026-12-11',formType:'4',acceptedAt:null,primaryDocument:'owner.xml'};
const xml='<ownershipDocument><issuer><issuerCik>1</issuerCik><issuerName>Fixture</issuerName><issuerTradingSymbol>FIXTURE</issuerTradingSymbol></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>2</rptOwnerCik><rptOwnerName>Fixture Owner</rptOwnerName></reportingOwnerId></reportingOwner><nonDerivativeTransaction><transactionDate><value>2026-12-10</value></transactionDate><transactionCode>P</transactionCode></nonDerivativeTransaction></ownershipDocument>';
const logger={warn(){},info(){},error(){}};
function setup(dbPath=':memory:') {
  const db=openDatabase(dbPath);migrateUp(db);
  db.exec("INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES ('fixture','FIXTURE','Fixture','Fixture','US','test:fixture','2026-12-14','2026-12-14')");
  return db;
}
function transport(url) {
  if(url.endsWith('company_tickers.json'))return new Response(JSON.stringify({0:{ticker:'FIXTURE',cik_str:1}}));
  if(url.includes('/submissions/'))return new Response(JSON.stringify({filings:{recent:{form:['4'],accessionNumber:[accession],filingDate:['2026-12-11']}}}));
  if(url.endsWith('index.json'))return new Response(JSON.stringify({directory:{item:[{name:'owner.xml'}]}}));
  return new Response(xml);
}
const adapterFor=(db,fetchImpl=async(url)=>transport(url))=>createInsiderAdapter({db,config:{secContactEmail:'test@example.org'},fetchImpl});
const serviceFor=(db)=>new IngestionService({db,logger});

test('SEC journal : découverte et intention durables AVANT réseau, acquittement conjoint seulement après stockage',async()=>{
  const db=setup();let checked=false;
  try {
    const rows=await adapterFor(db,async(url)=>{
      if(url.endsWith('index.json')){
        const row=db.prepare('SELECT * FROM sec_filing_queue').get();
        assert.equal(row.accession_number,accession);assert.equal(row.attempt_count,1);assert.ok(row.last_attempt_id);checked=true;
      }
      return transport(url);
    })();
    assert.equal(checked,true);assert.equal(pendingSecFilings(db,'FIXTURE').length,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
    const service=serviceFor(db);
    db.exec("CREATE TRIGGER refuse_finance BEFORE INSERT ON insider_transactions BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
    assert.throws(()=>service.persistInsider(rows,{observations:rows.observations}),/fixture failure/);
    assert.equal(pendingSecFilings(db,'FIXTURE').length,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,0);
    db.exec('DROP TRIGGER refuse_finance');
    assert.throws(()=>service.persistInsider([],{observations:rows.observations}),{code:'SEC_JOURNAL_FAILED'});
    assert.equal(service.persistInsider(rows,{observations:rows.observations}),1);
    assert.equal(pendingSecFilings(db,'FIXTURE').length,0);
    assert.equal(service.persistInsider(rows,{observations:rows.observations}),0);
  } finally {db.close();}
});

test('SEC journal : SIGKILL après intention réseau, nouvelle connexion reprend sans catalogue/submissions',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-sec-crash-'));
  const dbPath=path.join(tmp,'state.sqlite');let db=setup(dbPath);db.close();let child;
  try {
    const program=`import {openDatabase} from ${JSON.stringify(new URL('../src/db/database.js',import.meta.url).href)};
      import {createInsiderAdapter} from ${JSON.stringify(new URL('../src/ingestion/insider.js',import.meta.url).href)};
      const db=openDatabase(${JSON.stringify(dbPath)});
      const adapter=createInsiderAdapter({db,config:{secContactEmail:'test@example.org'},fetchImpl:async(url)=>{
        if(url.endsWith('company_tickers.json'))return new Response(JSON.stringify({0:{ticker:'FIXTURE',cik_str:1}}));
        if(url.includes('/submissions/'))return new Response(JSON.stringify({filings:{recent:{form:['4'],accessionNumber:[${JSON.stringify(accession)}],filingDate:['2026-12-11']}}}));
        process.stdout.write('DURABLE_READY\\n');return new Promise(()=>{});
      }});await adapter();`;
    child=spawn(process.execPath,['--input-type=module','-e',program],{stdio:['ignore','pipe','pipe']});
    let timer;
    try {await Promise.race([new Promise((resolve,reject)=>{
      child.stdout.on('data',(chunk)=>{if(String(chunk).includes('DURABLE_READY'))resolve();});
      child.once('error',reject);child.once('exit',(code)=>reject(new Error(`Child exited early: ${code}`)));
    }),new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('Crash fixture timeout')),6000);})]);}
    finally {clearTimeout(timer);}
    const exited=once(child,'exit');child.kill('SIGKILL');const [,signal]=await exited;assert.equal(signal,'SIGKILL');
    db=openDatabase(dbPath);
    assert.equal(db.prepare('SELECT attempt_count FROM sec_filing_queue').get().attempt_count,1);
    const rows=await adapterFor(db,async(url)=>{
      assert.ok(!url.endsWith('company_tickers.json')&&!url.includes('/submissions/'),'reprise sans redécouverte');
      return transport(url);
    })();
    assert.equal(rows.length,1);assert.equal(db.prepare('SELECT attempt_count FROM sec_filing_queue').get().attempt_count,2);
    serviceFor(db).persistInsider(rows,{observations:rows.observations});
    assert.equal(pendingSecFilings(db,'FIXTURE').length,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,1);
  } finally {if(child&&child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');if(db.isOpen)db.close();fs.rmSync(tmp,{recursive:true,force:true});}
});

test('SEC journal : trois échecs placent le dépôt en revue sans bloquer une nouvelle découverte',async()=>{
  const db=setup();let discoveries=0;
  const next='0000000001-26-000002';
  try {
    const adapter=adapterFor(db,async(url)=>{
      if(url.includes('/submissions/')){
        discoveries++;
        return new Response(JSON.stringify({filings:{recent:{form:['4'],accessionNumber:[discoveries===1?accession:next],filingDate:['2026-12-11']}}}));
      }
      if(url.includes(accession.replace(/-/g,'')))return new Response('fixture',{status:503});
      return transport(url);
    });
    for(let i=0;i<3;i++)await assert.rejects(adapter(),{code:'SEC_UNAVAILABLE'});
    assert.equal(db.prepare('SELECT state FROM sec_filing_queue').get().state,'needs_review');
    assert.equal(db.prepare('SELECT failure_count FROM sec_filing_queue').get().failure_count,3);
    const rows=await adapter();assert.equal(rows[0].accession_number,next);assert.equal(discoveries,2);
    assert.deepEqual(rows.failed_tickers,['FIXTURE'],'revue non résolue reste dégradée même avec nouvelle transaction');
    serviceFor(db).persistInsider(rows,{observations:rows.observations});
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_queue').get().n,1,'dépôt en revue conservé');
  } finally {db.close();}
});

test('SEC journal : panne stockage et transaction englobante arrêtent avant XML, annulation préserve travail sans publication',async()=>{
  const db=setup();let xmlRequests=0;
  try {
    const adapter=adapterFor(db,async(url)=>{if(url.includes('/Archives/'))xmlRequests++;return transport(url);});
    db.exec('BEGIN');await assert.rejects(adapter(),{code:'SEC_JOURNAL_FAILED'});db.exec('ROLLBACK');
    db.exec("CREATE TRIGGER refuse_queue BEFORE INSERT ON sec_filing_queue BEGIN SELECT RAISE(ABORT,'fixture secret'); END");
    await assert.rejects(adapter(),(err)=>err.code==='SEC_JOURNAL_FAILED'&&!err.message.includes('secret'));
    assert.equal(xmlRequests,0);db.exec('DROP TRIGGER refuse_queue');
    const controller=new AbortController();
    const blocked=adapterFor(db,async(url,{signal})=>{
      if(!url.includes('/Archives/'))return transport(url);
      controller.abort();signal.throwIfAborted();
    });
    await assert.rejects(blocked({signal:controller.signal}),{code:'SEC_ABORTED'});
    const pending=pendingSecFilings(db,'FIXTURE');assert.equal(pending.length,1);assert.equal(pending[0].failure_count,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,0);
  } finally {db.close();}
});

test('SEC journal : watchlist retirée sans requête, validation et migration down/up préservent les finances',async()=>{
  const db=setup();
  try {
    queueSecFilings(db,'0000000001','FIXTURE',[filing]);
    queueSecFilings(db,'0000000001','FIXTURE',[filing]);assert.equal(pendingSecFilings(db,'FIXTURE').length,1);
    assert.throws(()=>queueSecFilings(db,'1','FIXTURE',[{...filing,filingDate:'2026-02-30'}]),{code:'SEC_JOURNAL_FAILED'});
    db.exec('UPDATE companies SET watchlist=0');
    const rows=await adapterFor(db,async()=>{throw new Error('unexpected network');})();assert.deepEqual(rows,[]);
    assert.equal(pendingSecFilings(db,'FIXTURE').length,1);
    db.exec("INSERT INTO insider_transactions (transaction_index,instrument_type,cik,ticker,issuer_name,reporting_owner_cik,reporting_owner_name,transaction_date,filing_date,transaction_code,accession_number) VALUES ('non_derivative:0','non_derivative','1','FIXTURE','Fixture','2','Fixture owner','2026-12-10','2026-12-11','P','fixture:migration')");
    assert.deepEqual(migrateDown(db,5),['017_market_alerts', '016_api_key_roles', '015_provider_registry','014_sec_shared_quota','013_sec_filing_queue']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n,1);
    assert.deepEqual(migrateUp(db),['013_sec_filing_queue','014_sec_shared_quota','015_provider_registry', '016_api_key_roles', '017_market_alerts']);assert.equal(pendingSecFilings(db,'FIXTURE').length,0);
  } finally {db.close();}
});

test('SEC journal : résultat ancien ne peut acquitter une tentative plus récente',async()=>{
  const db=setup();
  try {
    const adapter=adapterFor(db),service=serviceFor(db);
    const first=await adapter(),second=await adapter();
    assert.notEqual(first.observations[0].attempt_id,second.observations[0].attempt_id);
    assert.equal(service.persistInsider(first,{observations:first.observations}),1);
    assert.equal(pendingSecFilings(db,'FIXTURE').length,1);
    assert.equal(service.persistInsider(second,{observations:second.observations}),0);
    assert.equal(pendingSecFilings(db,'FIXTURE').length,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,2);
  } finally {db.close();}
});

test('SEC journal : mauvaise identité émetteur refusée et panne journal propagée au service',async()=>{
  const db=setup();
  try {
    const adapter=adapterFor(db,async(url)=>url.endsWith('owner.xml')?new Response(xml.replace('<issuerCik>1</issuerCik>','<issuerCik>3</issuerCik>')):transport(url));
    const service=new IngestionService({db,logger,adapters:{insider_edgar:adapter}});
    const result=await service.fetchInsider();
    assert.equal(result.items.length,0);assert.equal(result.observations[0].status,'parse_failed');
    assert.equal(result.observations[0].error_code,'SEC_PARSE_FAILED');service.persistInsider([],result);
    assert.equal(pendingSecFilings(db,'FIXTURE').length,1);
    db.exec('BEGIN');await assert.rejects(service.fetchInsider(),{code:'SEC_JOURNAL_FAILED'});db.exec('ROLLBACK');
  } finally {db.close();}
});
