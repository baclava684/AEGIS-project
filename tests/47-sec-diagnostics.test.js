import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { getSecDiagnostics } from '../src/ingestion/secDiagnostics.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

function populate(db,count=3) {
  // Fixture synthétique de diagnostic, jamais présentée comme dépôt réel.
  db.prepare(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<?)
    INSERT INTO sec_filing_observations (attempt_id,accession_number,cik,ticker,form_type,filing_date,observed_at,status)
    SELECT printf('00000000-0000-4000-8000-%012d',x),'0000000001-26-000001','1',
      CASE WHEN x%2=0 THEN 'BBB' ELSE 'AAA' END,'4','2026-12-10',
      CASE WHEN x%2=0 THEN '2026-12-12T12:00:00.000Z' ELSE '2026-12-11T12:00:00.000Z' END,'discovered' FROM n`).run(count);
}

test('SEC diagnostics : lecture vide honnête, filtres et compteurs des passages distincts',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    let report=getSecDiagnostics(db);
    assert.deepEqual(report.data,[]);assert.equal(report.summary.observations,0);
    assert.equal(report.coverage.history_truncated,false);assert.equal(report.coverage.complete_market_coverage,false);
    populate(db);
    report=getSecDiagnostics(db,{limit:'1'});
    assert.deepEqual(report.data.map((r)=>r.observation_id),[3]);
    assert.equal(report.pagination.total_in_window,3);assert.equal(report.pagination.has_more_in_window,true);
    assert.equal(report.summary.attempts,3);assert.equal(report.summary.distinct_filings,1);
    assert.equal(report.summary.counts_by_status.discovered,3);
    assert.equal(getSecDiagnostics(db,{ticker:'aaa'}).summary.observations,2);
    assert.equal(getSecDiagnostics(db,{status:'parsed'}).summary.observations,0);
    assert.equal(getSecDiagnostics(db,{from_date:'2026-12-12',to_date:'2026-12-12'}).summary.observations,1);
    assert.equal(getSecDiagnostics(db,{accession_number:'0000000001-26-000002'}).summary.observations,0);
    assert.equal(getSecDiagnostics(db,{offset:'2',limit:'1'}).data[0].observation_id,1);
    assert.equal(getSecDiagnostics(db,{before_id:'2'}).data[0].observation_id,1);
  } finally {db.close();}
});

test('SEC diagnostics : fenêtre bornée et navigation sans doublons même avec insertions concurrentes',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    populate(db,5001);
    const report=getSecDiagnostics(db,{limit:'200',ticker:'BBB'});
    assert.equal(report.coverage.scanned,5000);assert.equal(report.coverage.history_truncated,true);
    assert.equal(report.coverage.next_before_id,2);assert.equal(report.pagination.total_in_window,2500);
    assert.equal(report.data.length,200);
    db.exec(`INSERT INTO sec_filing_observations SELECT 'newer',accession_number,cik,ticker,form_type,filing_date,accepted_at,observed_at,retrieved_at,filing_url,status,error_code,row_count FROM sec_filing_observations WHERE rowid=1`);
    const older=getSecDiagnostics(db,{before_id:String(report.coverage.next_before_id)});
    assert.deepEqual(older.data.map((r)=>r.observation_id),[1]);
    assert.equal(older.coverage.history_truncated,false);
    const plan=db.prepare('EXPLAIN QUERY PLAN SELECT rowid,* FROM sec_filing_observations WHERE rowid < ? ORDER BY rowid DESC LIMIT ?').all(5000,5001);
    assert.ok(plan.some((r)=>/INTEGER PRIMARY KEY/.test(r.detail)));
    assert.ok(!plan.some((r)=>/TEMP B-TREE/.test(r.detail)));
  } finally {db.close();}
});

test('SEC diagnostics : validation stricte sans interpolation SQL ni pagination excessive',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    for(const options of [{limit:0},{limit:'1e2'},{limit:201},{limit:'1.5'},{limit:''},{offset:-1},{offset:5001},{before_id:0},{before_id:'9007199254740992'},
      {ticker:123},{ticker:"AAA' OR 1=1"},{ticker:''},{status:'all'},{from_date:'2026-02-30'},{from_date:'2026-12-12',to_date:'2026-12-11'},
      {accession_number:'bad'},{typo:'x'}]) {
      assert.throws(()=>getSecDiagnostics(db,options),(err)=>err.statusCode===400,JSON.stringify(options));
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,0);
  } finally {db.close();}
});

test('SEC diagnostics HTTP : protection admin même en démonstration, session et validation sans effets de bord',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-sec-diagnostics-'));
  const ctx=await createAppContext({startScheduler:false,skipSeed:true,silentLogs:true,configOverrides:{dbPath:path.join(tmp,'db.sqlite'),vaultPath:path.join(tmp,'vault'),vaultBackupDir:path.join(tmp,'backup'),requireAuthForWrites:false,enableLiveFetch:false,enableLlm:false}});
  const server=createHttpServer(ctx);
  await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const endpoint='/api/v1/admin/insider/observations';
  const admin=ctx.security.createApiKey({name:'admin diagnostic',scopes:['admin:jobs']});
  const adminKey=admin.rawKey||admin.key;
  const get=(query='',key=adminKey)=>fetch(base+endpoint+query,{headers:key?{Authorization:`Bearer ${key}`}:{}});
  try {
    populate(ctx.db);
    assert.equal((await get('',null)).status,401);
    assert.equal((await get('?status=invalid',null)).status,401,'authentifier avant validation');
    const reader=ctx.security.createApiKey({name:'reader diagnostic',scopes:['read:data']});
    assert.equal((await get('',reader.rawKey||reader.key)).status,403);
    const response=await get('?ticker=aaa&limit=1');assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const body=await response.json();assert.equal(body.summary.observations,2);assert.equal(body.data.length,1);
    for(const query of ['?limit=-1','?limit=201','?offset=5001','?status=invalid','?status=parsed&status=discovered','?unknown=1']) assert.equal((await get(query)).status,400,query);
    const login=await fetch(`${base}/api/v1/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:adminKey})});
    const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base+endpoint,{headers:{Cookie:cookie}})).status,200);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,3);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
  } finally {await new Promise((resolve)=>server.close(resolve));ctx.db.close();fs.rmSync(tmp,{recursive:true,force:true});}
});
