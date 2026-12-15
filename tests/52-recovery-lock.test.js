import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { JobScheduler } from '../src/scheduler/scheduler.js';

function scheduler(db){return new JobScheduler({db,vault:{replayQueue:async()=>({replayed:0})},specs:[]});}
function running(db,id,job='fixture') {db.prepare("INSERT INTO job_runs (id,job,started_at,status) VALUES (?,?,'2026-12-14T00:00:00Z','running')").run(id,job);}
function lock(db,expiry){db.prepare("INSERT INTO job_locks VALUES ('fixture','other','2026-12-14T00:00:00Z',?)").run(expiry);}

test('Reprise : autre connexion avec bail valide non dépossédée ; après expiration une seule reprise',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'meridien-recovery-')),file=path.join(dir,'db.sqlite');
  const a=openDatabase(file);migrateUp(a);const b=openDatabase(file);
  try {
    running(a,'live');lock(a,'2099-01-01T00:00:00Z');
    const before=b.prepare('SELECT * FROM job_locks').get();
    const deferred=await scheduler(b).recoverInterruptedJobs();
    assert.equal(deferred.recovered_count,0);assert.equal(deferred.deferred_count,1);
    assert.deepEqual(a.prepare('SELECT * FROM job_locks').get(),before);
    assert.equal(a.prepare("SELECT status FROM job_runs WHERE id='live'").get().status,'running');
    a.exec("UPDATE job_locks SET expires_at='2000-01-01T00:00:00Z'");
    const recovered=await scheduler(b).recoverInterruptedJobs();
    assert.equal(recovered.recovered_count,1);assert.equal(recovered.deferred_count,0);
    assert.equal(a.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,0);
    assert.equal((await scheduler(a).recoverInterruptedJobs()).recovered_count,0);
  }finally{b.close();a.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('Reprise : bail illisible conservé, absence de bail récupérée et plusieurs runs du même job rejoués une fois',async()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    running(db,'invalid');lock(db,'not-a-timestamp');
    assert.equal((await scheduler(db).recoverInterruptedJobs()).deferred_count,1);
    assert.equal(db.prepare('SELECT expires_at FROM job_locks').get().expires_at,'not-a-timestamp');
    db.exec('DELETE FROM job_locks');running(db,'second');
    const worker=scheduler(db);let reruns=0;
    worker.handlers.fixture=async()=>{};worker.runJob=async()=>{reruns++;return {status:'ok'};};
    const result=await worker.recoverInterruptedJobs();
    assert.equal(result.recovered_count,2);assert.equal(reruns,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM job_runs WHERE status='recovered'").get().n,2);
  }finally{db.close();}
});

test('Reprise : échec de mise à jour annule aussi suppression du verrou et runs précédents',async()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    running(db,'first');running(db,'second');lock(db,'2000-01-01T00:00:00Z');
    db.exec("CREATE TRIGGER refuse_recovery BEFORE UPDATE ON job_runs WHEN NEW.id='second' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
    await assert.rejects(()=>scheduler(db).recoverInterruptedJobs(),/fixture failure/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM job_runs WHERE status='running'").get().n,2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,1);
    assert.equal(db.isTransaction,false);
  }finally{db.close();}
});
