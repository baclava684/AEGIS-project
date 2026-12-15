import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { queueSecFilings } from '../src/ingestion/secQueue.js';
import { listSecQueue,retrySecQueueEntry } from '../src/ingestion/secQueueAdmin.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
const accession='0000000001-26-000001';
function fixture(db) {
  db.exec("INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES ('fixture','FIXTURE','Fixture','Fixture','US','test:fixture','2026-12-14','2026-12-14')");
  queueSecFilings(db,'1','FIXTURE',[{accessionNumber:accession,filingDate:'2026-12-11',formType:'4'}]);
  const attempt=randomUUID();
  db.prepare("UPDATE sec_filing_queue SET state='needs_review',failure_count=3,attempt_count=7,last_attempt_id=?,last_attempt_at='2026-12-14T12:00:00Z',last_error_code='SEC_FETCH_FAILED'").run(attempt);
  return {cik:'0000000001',accession_number:accession,expected_last_attempt_id:attempt,expected_failure_count:3,confirm:true,reason:'manual_review_completed'};
}
function setup() {const db=openDatabase(':memory:');migrateUp(db);const body=fixture(db);return {db,body};}

test('SEC revue : remise en attente conditionnelle, audit strict et aucune modification financière',()=>{
  const {db,body}=setup();
  try {
    const result=retrySecQueueEntry(db,body,'test:admin');assert.equal(result.download_started,false);
    const row=db.prepare('SELECT * FROM sec_filing_queue').get();
    assert.equal(row.state,'pending');assert.equal(row.failure_count,0);assert.equal(row.attempt_count,7);
    assert.equal(row.last_attempt_id,null);assert.equal(row.last_error_code,null);
    const audit=db.prepare("SELECT * FROM audit_log WHERE action='sec_queue_retry'").get();
    assert.equal(audit.actor,'test:admin');assert.equal(audit.id,result.review_id);
    const details=JSON.parse(audit.details_json);assert.equal(details.previous_failure_count,3);assert.equal(details.previous_attempt_id,body.expected_last_attempt_id);assert.equal(details.previous_attempt_at,'2026-12-14T12:00:00Z');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
    assert.throws(()=>retrySecQueueEntry(db,body,'test:admin'),(err)=>err.statusCode===409);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='sec_queue_retry'").get().n,1);
  } finally {db.close();}
});

test('SEC revue : audit indisponible et transaction appelante annulent aussi la modification de file',()=>{
  const {db,body}=setup();
  try {
    db.exec("CREATE TRIGGER refuse_review_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'fixture private audit failure'); END");
    assert.throws(()=>retrySecQueueEntry(db,body,'test:admin'),/fixture private audit failure/);
    assert.equal(db.prepare('SELECT state FROM sec_filing_queue').get().state,'needs_review');
    db.exec('DROP TRIGGER refuse_review_audit');
    db.exec('BEGIN');retrySecQueueEntry(db,body,'test:admin');db.exec('ROLLBACK');
    assert.equal(db.prepare('SELECT state FROM sec_filing_queue').get().state,'needs_review');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='sec_queue_retry'").get().n,0);
  } finally {db.close();}
});

test('SEC revue : version périmée, hors watchlist, absente ou confirmation invalide refusées',()=>{
  const {db,body}=setup();
  try {
    for(const patch of [{confirm:false},{reason:'arbitrary secret note'},{expected_failure_count:'3'},{expected_last_attempt_id:null},{actor:'spoofed'},{cik:'../x'}])assert.throws(()=>retrySecQueueEntry(db,{...body,...patch},'test:admin'),(err)=>err.statusCode===400);
    for(const patch of [{expected_failure_count:4},{expected_last_attempt_id:randomUUID()}])assert.throws(()=>retrySecQueueEntry(db,{...body,...patch},'test:admin'),(err)=>err.statusCode===409);
    assert.throws(()=>retrySecQueueEntry(db,{...body,accession_number:'0000000001-26-999999'},'test:admin'),(err)=>err.statusCode===404);
    db.exec('UPDATE companies SET watchlist=0');assert.throws(()=>retrySecQueueEntry(db,body,'test:admin'),(err)=>err.statusCode===409);
    assert.equal(db.prepare('SELECT state FROM sec_filing_queue').get().state,'needs_review');
  } finally {db.close();}
});

test('SEC file : lecture bornée, filtre vide avec fenêtre ancienne et validation stricte',()=>{
  const {db}=setup();
  try {
    db.exec(`WITH RECURSIVE n(x) AS (SELECT 2 UNION ALL SELECT x+1 FROM n WHERE x<1001)
      INSERT INTO sec_filing_queue (cik,accession_number,ticker,filing_date,form_type,queued_at)
      SELECT '0000000001',printf('0000000001-26-%06d',x),'FIXTURE','2026-12-11','4','2026-12-14T12:00:00Z' FROM n`);
    const report=listSecQueue(db,{state:'needs_review'});
    assert.equal(report.coverage.scanned,1000);assert.equal(report.coverage.history_truncated,true);assert.equal(report.data.length,0);
    const older=listSecQueue(db,{state:'needs_review',before_id:String(report.coverage.next_before_id)});
    assert.equal(older.data.length,1);assert.equal(older.data[0].in_watchlist,1);
    assert.equal(older.coverage.history_truncated,false);
    assert.equal(listSecQueue(db,{ticker:'fixture',limit:'1'}).data.length,1);
    for(const options of [{limit:0},{limit:101},{offset:1001},{before_id:0},{state:'all'},{ticker:''},{unknown:'x'},{limit:'1e2'}])assert.throws(()=>listSecQueue(db,options),(err)=>err.statusCode===400);
  } finally {db.close();}
});

test('SEC file HTTP : admin/CSRF obligatoires même en démo, confirmation et conflit, aucune collecte',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-sec-review-'));
  const ctx=await createAppContext({startScheduler:false,skipSeed:true,silentLogs:true,configOverrides:{dbPath:path.join(tmp,'db.sqlite'),vaultPath:path.join(tmp,'vault'),vaultBackupDir:path.join(tmp,'backup'),requireAuthForWrites:false,enableLiveFetch:false,enableLlm:false}});
  const body=fixture(ctx.db),admin=ctx.security.createApiKey({name:'review admin fixture',scopes:['admin:jobs']}),reader=ctx.security.createApiKey({name:'review reader fixture',scopes:['read:data']});
  const adminKey=admin.rawKey||admin.key,readerKey=reader.rawKey||reader.key;
  const server=createHttpServer(ctx);await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`,endpoint='/api/v1/admin/insider/queue';
  const post=(payload,headers={})=>fetch(base+endpoint+'/retry',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(payload)});
  try {
    assert.equal((await fetch(base+endpoint)).status,401);assert.equal((await post(body)).status,401);
    assert.equal((await post(body,{Authorization:`Bearer ${readerKey}`})).status,403);
    const auth={Authorization:`Bearer ${adminKey}`};
    assert.equal((await fetch(base+endpoint,{headers:auth})).status,200);
    assert.equal((await fetch(base+endpoint+'?state=pending&state=needs_review',{headers:auth})).status,400);
    assert.equal((await post({...body,confirm:false},auth)).status,400);
    assert.equal((await post({...body,extra:'x'.repeat(5000)},auth)).status,413);
    assert.equal((await post({...body,extra:'é'.repeat(2100)},auth)).status,413,'borne mesurée en octets UTF8, pas en caractères');
    // Couper volontairement un caractère UTF8 entre deux chunks TCP.
    const utf8=Buffer.from(JSON.stringify({prenom:'Émile',nom:'Fixture',email:'utf8-fixture@example.org',profil:'particulier',objectif:'Fixture de découpage UTF8 sans identité réelle',rgpd:true}));
    const boundary=utf8.indexOf(Buffer.from('É'))+1;
    const utf8Status=await new Promise((resolve,reject)=>{
      const request=http.request(`${base}/api/v1/access-requests`,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':utf8.length}},(response)=>{response.resume();response.on('end',()=>resolve(response.statusCode));});
      request.on('error',reject);request.write(utf8.subarray(0,boundary));setTimeout(()=>request.end(utf8.subarray(boundary)),15);
    });
    assert.equal(utf8Status,201);
    assert.equal(ctx.db.prepare('SELECT prenom FROM access_requests WHERE email=?').get('utf8-fixture@example.org').prenom,'Émile');
    const login=await fetch(`${base}/api/v1/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:adminKey})});
    const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await post(body,{Cookie:cookie})).status,403);
    const accepted=await post(body,{Cookie:cookie,'X-Requested-With':'meridien-spa'});assert.equal(accepted.status,200);
    assert.equal((await accepted.json()).download_started,false);
    assert.equal((await post(body,auth)).status,409);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,0);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='sec_queue_retry'").get().n,1);
  } finally {await new Promise((resolve)=>server.close(resolve));ctx.db.close();fs.rmSync(tmp,{recursive:true,force:true});}
});

test('SEC file HTTP : échec audit masqué au client sans remise en attente partielle',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-sec-review-error-'));
  const ctx=await createAppContext({startScheduler:false,skipSeed:true,silentLogs:true,configOverrides:{dbPath:path.join(tmp,'db.sqlite'),vaultPath:path.join(tmp,'vault'),vaultBackupDir:path.join(tmp,'backup'),enableLiveFetch:false,enableLlm:false}});
  const body=fixture(ctx.db),admin=ctx.security.createApiKey({name:'review fixture',scopes:['admin:jobs']});
  ctx.db.exec("CREATE TRIGGER refuse_review_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'private fixture detail'); END");
  const server=createHttpServer(ctx);await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  try {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/admin/insider/queue/retry`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${admin.rawKey||admin.key}`},body:JSON.stringify(body)});
    assert.equal(response.status,500);assert.ok(!(await response.text()).includes('private fixture detail'));
    assert.equal(ctx.db.prepare('SELECT state FROM sec_filing_queue').get().state,'needs_review');
  } finally {await new Promise((resolve)=>server.close(resolve));ctx.db.close();fs.rmSync(tmp,{recursive:true,force:true});}
});
