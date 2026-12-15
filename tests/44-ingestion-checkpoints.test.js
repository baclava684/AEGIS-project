import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { createInsiderAdapter } from '../src/ingestion/insider.js';
import { readIngestionCheckpoint, writeIngestionCheckpoint } from '../src/ingestion/checkpoints.js';

const seedWatchlist=(db)=>{
  const insert=db.prepare(`INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES (?,?,?,'Fixture','US','test:fixture','2026-12-14','2026-12-14')`);
  for(const ticker of ['AAA','BBB','CCC'])insert.run(ticker,ticker,`Fixture ${ticker}`);
};
const catalogue=JSON.stringify({0:{ticker:'AAA',cik_str:1},1:{ticker:'BBB',cik_str:2},2:{ticker:'CCC',cik_str:3}});
const emptyFilings=JSON.stringify({filings:{recent:{form:[],accessionNumber:[],filingDate:[]}}});

test('Checkpoint : validation, upsert idempotent, isolation source et migration réversible sans perte financière',()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedWatchlist(db);
  db.prepare("INSERT INTO quotes_daily (id,ticker,date,close,source,created,updated) VALUES ('fixture','AAA','2026-12-10',10,'test:fixture','2026-12-10','2026-12-10')").run();
  try {
    assert.equal(readIngestionCheckpoint(db,'insider_edgar'),null);
    writeIngestionCheckpoint(db,'insider_edgar','BBB');
    writeIngestionCheckpoint(db,'insider_edgar','BBB');
    writeIngestionCheckpoint(db,'other_source','CCC');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ingestion_checkpoints').get().n,2);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar').nextTicker,'BBB');
    assert.ok(Date.parse(readIngestionCheckpoint(db,'insider_edgar').updatedAt));
    for(const source of ["' OR 1=1",'',null])assert.throws(()=>writeIngestionCheckpoint(db,source,'AAA'),/invalide/);
    for(const ticker of ['../../etc','A'.repeat(25),42,undefined])assert.throws(()=>writeIngestionCheckpoint(db,'insider_edgar',ticker),/invalide/);
    writeIngestionCheckpoint(db,'insider_edgar',null);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar').nextTicker,null);
    assert.equal(readIngestionCheckpoint(db,'other_source').nextTicker,'CCC');
    assert.deepEqual(migrateDown(db,8),['017_market_alerts', '016_api_key_roles', '015_provider_registry','014_sec_shared_quota','013_sec_filing_queue','012_sec_filing_observations','011_insider_filing_metadata','010_ingestion_checkpoints']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n,3);
    assert.equal(db.prepare('SELECT close FROM quotes_daily WHERE id=?').get('fixture').close,10);
    assert.deepEqual(migrateUp(db),['010_ingestion_checkpoints','011_insider_filing_metadata','012_sec_filing_observations','013_sec_filing_queue', '014_sec_shared_quota','015_provider_registry', '016_api_key_roles', '017_market_alerts']);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar'),null);
  } finally {db.close();}
});

test('Checkpoint : reprise vérifiée par nouveau processus, nouvelle connexion et nouvel adaptateur',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-checkpoint-'));
  const dbPath=path.join(tmp,'db.sqlite');
  let db=openDatabase(dbPath);migrateUp(db);seedWatchlist(db);
  const reached=[];
  const fetchImpl=async(url,{signal})=>{
    if(url.endsWith('company_tickers.json'))return new Response(catalogue);
    reached.push(url.match(/CIK(\d+)\.json/)[1]);
    return new Promise((resolve,reject)=>{
      if(signal.aborted){reject(signal.reason);return;}
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
  };
  const config={secContactEmail:'test@example.org',insiderFetchBudgetMs:700};
  try {
    await assert.rejects(createInsiderAdapter({db,config,fetchImpl})(),{code:'SEC_BUDGET_EXHAUSTED'});
    assert.equal(readIngestionCheckpoint(db,'insider_edgar').nextTicker,'BBB');
    db.close();db=null;
    const child=execFileSync(process.execPath,['--input-type=module','-e',`
      import { openDatabase } from ${JSON.stringify(new URL('../src/db/database.js',import.meta.url).href)};
      import { readIngestionCheckpoint } from ${JSON.stringify(new URL('../src/ingestion/checkpoints.js',import.meta.url).href)};
      const db=openDatabase(${JSON.stringify(dbPath)});
      console.log(JSON.stringify(readIngestionCheckpoint(db,'insider_edgar')));db.close();
    `],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
    assert.equal(JSON.parse(child).nextTicker,'BBB');
    db=openDatabase(dbPath);
    await assert.rejects(createInsiderAdapter({db,config,fetchImpl})(),{code:'SEC_BUDGET_EXHAUSTED'});
    assert.deepEqual(reached,['0000000001','0000000002']);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar').nextTicker,'CCC');
  } finally {db?.close();fs.rmSync(tmp,{recursive:true,force:true});}
});

test('Checkpoint : ticker retiré repris à son successeur, fin de parcours réinitialisée, watchlist vide préserve l’état',async()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedWatchlist(db);
  const reached=[];
  try {
    writeIngestionCheckpoint(db,'insider_edgar','BBB');
    db.prepare("UPDATE companies SET watchlist=0 WHERE ticker='BBB'").run();
    const fetchImpl=async(url)=>{
      if(url.endsWith('company_tickers.json'))return new Response(catalogue);
      reached.push(url.match(/CIK(\d+)\.json/)[1]);
      return new Response(emptyFilings);
    };
    const adapter=createInsiderAdapter({db,config:{secContactEmail:'test@example.org'},fetchImpl});
    const rows=await adapter();
    assert.equal(rows.length,0);
    assert.deepEqual(reached,['0000000003','0000000001']);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar').nextTicker,null);
    writeIngestionCheckpoint(db,'insider_edgar','AAA');
    db.prepare('UPDATE companies SET watchlist=0').run();
    assert.deepEqual(await adapter(),[]);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar').nextTicker,'AAA');
  } finally {db.close();}
});

test('Checkpoint : erreur de stockage remontée, pas de succès factice ni contournement silencieux',async()=>{
  const db=openDatabase(':memory:');migrateUp(db);seedWatchlist(db);
  try {
    db.exec("CREATE TRIGGER fail_checkpoint BEFORE INSERT ON ingestion_checkpoints BEGIN SELECT RAISE(ABORT,'fixture write error'); END");
    const adapter=createInsiderAdapter({db,config:{secContactEmail:'test@example.org'},fetchImpl:async(url)=>new Response(url.endsWith('company_tickers.json')?catalogue:emptyFilings)});
    await assert.rejects(adapter(),/fixture write error/);
    assert.equal(readIngestionCheckpoint(db,'insider_edgar'),null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
  } finally {db.close();}
});
