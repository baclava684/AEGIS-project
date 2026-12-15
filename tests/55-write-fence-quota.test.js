import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { installJobWriteFence,runWithJobLease } from '../src/scheduler/writeFence.js';
import { trySecPermit } from '../src/ingestion/secQuota.js';
import { createSecClient } from '../src/ingestion/secClient.js';

function fixture(){
  const db=openDatabase(':memory:');migrateUp(db);
  db.exec("CREATE TABLE probe (id INTEGER PRIMARY KEY,value TEXT);INSERT INTO probe VALUES (1,'original')");
  installJobWriteFence(db);
  db.exec("INSERT INTO job_locks VALUES ('fixture','owner','2026-12-14T00:00:00Z','2099-01-01T00:00:00Z')");
  const lease={db,job:'fixture',owner:'owner',acquiredAt:'2026-12-14T00:00:00Z'};
  return {db,lease};
}

test('Fence : INSERT/UPDATE/DELETE refusés après changement de génération, y compris même owner',async()=>{
  const {db,lease}=fixture();
  try {
    await runWithJobLease(lease,async()=>{await Promise.resolve();db.exec("UPDATE probe SET value='valid' WHERE id=1");});
    db.exec("UPDATE job_locks SET acquired_at='2026-12-14T00:00:01Z'");
    for(const sql of ["INSERT INTO probe VALUES (2,'bad')","UPDATE probe SET value='bad'","DELETE FROM probe"])
      assert.throws(()=>runWithJobLease(lease,()=>db.exec(sql)),/JOB_LEASE_LOST/);
    assert.equal(db.prepare('SELECT value FROM probe').get().value,'valid');
    // Écriture administrative hors scope non implicitement présentée comme fenced.
    db.exec("UPDATE probe SET value='admin'");assert.equal(db.prepare('SELECT value FROM probe').get().value,'admin');
  }finally{db.close();}
});

test('Fence : expiration, perte owner et délai monotone refusent ; rollback conserve la transaction',()=>{
  const {db,lease}=fixture();
  try {
    assert.throws(()=>runWithJobLease({...lease,isValid:()=>false},()=>db.exec("UPDATE probe SET value='bad'")),/JOB_LEASE_LOST/);
    db.exec("UPDATE job_locks SET expires_at='2000-01-01T00:00:00Z'");
    assert.throws(()=>runWithJobLease(lease,()=>db.exec('DELETE FROM probe')),/JOB_LEASE_LOST/);
    db.exec("UPDATE job_locks SET expires_at='2099-01-01T00:00:00Z',owner='successor'");
    db.exec('BEGIN');
    assert.throws(()=>runWithJobLease(lease,()=>db.exec("UPDATE probe SET value='bad'")),/JOB_LEASE_LOST/);
    db.exec('ROLLBACK');assert.equal(db.prepare('SELECT value FROM probe').get().value,'original');
  }finally{db.close();}
});

test('Quota : un seul départ, recul d’horloge conservateur, avancée sans crédits accumulés',()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    assert.equal(trySecPermit(db,1000),0);assert.equal(trySecPermit(db,1000),150);
    assert.equal(trySecPermit(db,900),250);assert.equal(trySecPermit(db,1150),0);
    assert.equal(trySecPermit(db,1000000),0);assert.equal(trySecPermit(db,1000000),150);
    db.exec('BEGIN');assert.throws(()=>trySecPermit(db,1000000),/transaction/);db.exec('ROLLBACK');
    assert.throws(()=>trySecPermit(db,NaN),/Horloge/);
  }finally{db.close();}
});

test('Quota client : attente partagée annulable sans départ réseau, stockage indisponible fermé',async()=>{
  const db=openDatabase(':memory:');migrateUp(db);let fetches=0;
  try {
    db.prepare('INSERT INTO sec_request_quota VALUES (1,?)').run(Date.now()+60000);
    const client=createSecClient({quotaDb:db,contact:'fixture@example.org',timeoutMs:50,fetchImpl:async()=>{fetches++;return new Response('fixture');}});
    await assert.rejects(()=>client.text('https://www.sec.gov/fixture'),{code:'SEC_TIMEOUT'});assert.equal(fetches,0);
    db.exec('DROP TABLE sec_request_quota');
    await assert.rejects(()=>client.text('https://www.sec.gov/fixture'),{code:'SEC_UNAVAILABLE'});assert.equal(fetches,0);
  }finally{db.close();}
});

test('Bail : heartbeat couvre le backoff et ne ressuscite pas une génération perdue',async()=>{
  const { JobScheduler }=await import('../src/scheduler/scheduler.js');
  const db=openDatabase(':memory:');migrateUp(db);
  const worker=new JobScheduler({db,vault:{},specs:[{name:'fixture',timeoutMs:100,retries:2}],backoffMs:[350]});
  let attempts=0;
  const acquire=worker.acquireLock.bind(worker);
  worker.acquireLock=(job)=>acquire(job,250);
  try {
    const result=await worker.runJob('fixture',{customHandler:async()=>{
      attempts++;
      if(attempts===1)throw new Error('fixture transient');
      return {rows:1};
    }});
    assert.equal(result.status,'ok');assert.equal(attempts,2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,0);
    // Remplacement pendant le handler : son succès ne doit pas devenir un ok.
    const lost=await worker.runJob('fixture',{customHandler:async()=>{
      db.exec("UPDATE job_locks SET owner='successor' WHERE job='fixture'");
      return {rows:0};
    }});
    assert.equal(lost.status,'failed');
    assert.equal(db.prepare('SELECT owner FROM job_locks').get().owner,'successor');
  }finally{await worker.drain();db.close();}
});
