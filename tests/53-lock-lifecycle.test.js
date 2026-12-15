import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { JobScheduler } from '../src/scheduler/scheduler.js';

function fixture() {
  const db=openDatabase(':memory:');migrateUp(db);
  const worker=new JobScheduler({db,vault:{},specs:[{name:'fixture',timeoutMs:1000,retries:1}]});
  return {db,worker};
}

test('Bail : expiration illisible bloquée aussi à l’acquisition, expiration passée récupérable',()=>{
  const {db,worker}=fixture();
  try {
    db.exec("INSERT INTO job_locks VALUES ('fixture','other','2026-12-14','invalid')");
    assert.equal(worker.acquireLock('fixture'),false);
    assert.equal(db.prepare('SELECT owner FROM job_locks').get().owner,'other');
    assert.equal(db.isTransaction,false);
    db.exec("UPDATE job_locks SET expires_at='2000-01-01T00:00:00Z'");
    assert.equal(worker.acquireLock('fixture'),true);
    assert.equal(db.prepare('SELECT owner FROM job_locks').get().owner,worker.ownerId);
    worker.releaseLock('fixture');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,0);
  }finally{db.close();}
});

test('Bail : registre du run indisponible libère notre bail sans démarrer le handler',async()=>{
  const {db,worker}=fixture();let called=0;
  try {
    db.exec("CREATE TRIGGER refuse_run BEFORE INSERT ON job_runs BEGIN SELECT RAISE(ABORT,'fixture registry failure'); END");
    await assert.rejects(()=>worker.runJob('fixture',{customHandler:async()=>{called++;}}),/fixture registry failure/);
    assert.equal(called,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM job_runs').get().n,0);
    assert.equal(db.isTransaction,false);
    await worker.drain();
    db.exec('DROP TRIGGER refuse_run');
    const result=await worker.runJob('fixture',{customHandler:async()=>{called++;return {rows:0};}});
    assert.equal(result.status,'ok');assert.equal(called,1);
  }finally{db.close();}
});

test('Bail : libération par un ancien propriétaire ne supprime pas le bail de son successeur',()=>{
  const {db,worker}=fixture();
  try {
    assert.equal(worker.acquireLock('fixture'),true);
    db.exec("UPDATE job_locks SET owner='successor'");
    worker.releaseLock('fixture');
    assert.equal(db.prepare('SELECT owner FROM job_locks').get().owner,'successor');
  }finally{db.close();}
});
