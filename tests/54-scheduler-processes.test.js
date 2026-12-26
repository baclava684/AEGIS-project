import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';

function worker(file,timeout=5000,extraEnv={}) {
  const child=fork(new URL('./fixtures/scheduler-worker.mjs',import.meta.url),[],{
    env:{...process.env,AEGIS_TEST_DB:file,AEGIS_TEST_TIMEOUT:String(timeout),...extraEnv},stdio:['ignore','ignore','pipe','ipc'],
  });
  let next=0;const pending=new Map(),events=new Map();let stderr='';
  child.stderr.on('data',(chunk)=>{stderr=(stderr+chunk).slice(-4000);});
  child.on('message',(message)=>{
    if(message.event){const waiting=events.get(message.event);if(waiting){waiting.resolve(message);events.delete(message.event);}else events.set(message.event,{message});return;}
    const request=pending.get(message.id);if(!request)return;pending.delete(message.id);
    if(message.error)request.reject(new Error(message.error));else request.resolve(message.result);
  });
  child.on('exit',(code,signal)=>{
    const err=new Error(`Worker terminé (${code}/${signal}) : ${stderr}`);
    for(const request of pending.values())request.reject(err);pending.clear();
    for(const event of events.values())event.reject?.(err);
  });
  function deadline(register){return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Délai IPC de fixture dépassé.')),10000);
    register({resolve:(v)=>{clearTimeout(timer);resolve(v);},reject:(err)=>{clearTimeout(timer);reject(err);}});
  });}
  return {child,event(name){const prior=events.get(name);if(prior?.message){events.delete(name);return Promise.resolve(prior.message);}
    return deadline((request)=>events.set(name,request));},
  request(command,ttl){return deadline((request)=>{const id=++next;pending.set(id,request);child.send({id,command,ttl});});},
  async kill(){if(child.exitCode!==null||child.signalCode!==null)return;const exited=once(child,'exit');child.kill('SIGKILL');await exited;},
  };
}
function fixture(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aegis-multiprocess-')),file=path.join(dir,'fixture.sqlite');
  const db=openDatabase(file);migrateUp(db);return {dir,file,db};
}
async function dispose(ctx,workers){await Promise.all(workers.map((w)=>w.kill()));ctx.db.close();fs.rmSync(ctx.dir,{recursive:true,force:true});}

test('Processus : concurrence réelle, un seul propriétaire et ancien owner incapable de libérer le successeur',{timeout:30000},async()=>{
  const ctx=fixture(),workers=Array.from({length:4},()=>worker(ctx.file));
  try {
    const identities=await Promise.all(workers.map((w)=>w.event('ready')));
    assert.equal(new Set(identities.map((v)=>v.owner)).size,4);
    const acquired=await Promise.all(workers.map((w)=>w.request('acquire',60000)));
    assert.equal(acquired.filter(Boolean).length,1);
    const winner=acquired.indexOf(true),successor=(winner+1)%workers.length;
    assert.equal(ctx.db.prepare('SELECT owner FROM job_locks').get().owner,identities[winner].owner);
    ctx.db.exec("UPDATE job_locks SET expires_at='2000-01-01T00:00:00Z'");
    assert.equal(await workers[successor].request('acquire',60000),true);
    await workers[winner].request('release');
    assert.equal(ctx.db.prepare('SELECT owner FROM job_locks').get().owner,identities[successor].owner);
  }finally{await dispose(ctx,workers);}
});

test('Processus : démarrage concurrent puis SIGKILL, bail valide préservé et reprise après expiration',{timeout:30000},async()=>{
  const ctx=fixture(),a=worker(ctx.file),b=worker(ctx.file),workers=[a,b];
  try {
    await Promise.all(workers.map((w)=>w.event('ready')));
    // Conserver le résultat rejeté après SIGKILL sans rejet de Promise non observé.
    const run=a.request('run').catch((err)=>({terminated:err.message}));
    await a.event('handler_started');
    const before=ctx.db.prepare('SELECT * FROM job_locks').get();
    const during=await b.request('recover');assert.equal(during.recovered_count,0);assert.equal(during.deferred_count,1);
    assert.deepEqual(ctx.db.prepare('SELECT * FROM job_locks').get(),before);
    assert.equal((await b.request('run')).reason,'lock_held');
    await a.kill();assert.ok((await run).terminated);
    const afterCrash=await b.request('recover');assert.equal(afterCrash.deferred_count,1);
    // Avancer le bail stocké pour éviter un test attendant 35 secondes :
    // arrêt OS réel, expiration de bail explicitement simulée.
    ctx.db.exec("UPDATE job_locks SET expires_at='2000-01-01T00:00:00Z'");
    const recovered=await b.request('recover');assert.equal(recovered.recovered_count,1);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM job_runs WHERE status='recovered'").get().n,1);
    assert.equal((await b.request('recover')).recovered_count,0);
    // fixture n’est pas un handler standard : vérifier séparément la nouvelle exécution.
    const resumed=b.request('run');await b.event('handler_started');await b.request('finish');
    assert.equal((await resumed).status,'ok');await b.request('drain');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,0);
  }finally{await dispose(ctx,workers);}
});

test('Processus : timeout du scheduler ne libère pas le bail tant que le handler reste actif',{timeout:30000},async()=>{
  const ctx=fixture(),a=worker(ctx.file,100),b=worker(ctx.file),workers=[a,b];
  try {
    await Promise.all(workers.map((w)=>w.event('ready')));
    const run=a.request('run');await a.event('handler_started');
    assert.equal((await run).status,'failed');
    assert.equal((await b.request('run')).reason,'lock_held');
    assert.equal((await b.request('recover')).recovered_count,0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,1);
    await a.request('finish');await a.request('drain');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,0);
    const successor=b.request('run');await b.event('handler_started');await b.request('finish');assert.equal((await successor).status,'ok');
  }finally{await dispose(ctx,workers);}
});


test('Processus : SIGSTOP, expiration réelle et successeur ; SIGCONT refuse l’écriture du handler périmé',{timeout:30000,skip:process.platform==='win32'&&'no SIGSTOP on Windows'},async()=>{
  const ctx=fixture();ctx.db.exec('CREATE TABLE job_fence_probe (owner TEXT NOT NULL)');
  const a=worker(ctx.file,5000,{AEGIS_TEST_TTL:'300',AEGIS_TEST_WRITE:'true'});
  const b=worker(ctx.file,5000,{AEGIS_TEST_WRITE:'true'}),workers=[a,b];
  try {
    await Promise.all(workers.map((w)=>w.event('ready')));
    const stale=a.request('run');await a.event('handler_started');
    a.child.kill('SIGSTOP');
    await new Promise((resolve)=>setTimeout(resolve,600));
    const next=b.request('run');await b.event('handler_started');
    a.child.kill('SIGCONT');await a.request('finish');
    assert.equal((await stale).status,'failed');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_fence_probe').get().n,0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n,1,'ancien handler ne libère pas le successeur');
    await b.request('finish');assert.equal((await next).status,'ok');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_fence_probe').get().n,1);
  }finally{await dispose(ctx,workers);}
});

test('Processus : quota SEC partagé autorise un seul départ sans réservation future',{timeout:30000},async()=>{
  const ctx=fixture(),workers=Array.from({length:4},()=>worker(ctx.file));
  try {
    await Promise.all(workers.map((w)=>w.event('ready')));
    const delays=await Promise.all(workers.map((w)=>w.request('permit',1000)));
    assert.equal(delays.filter((delay)=>delay===0).length,1);
    assert.ok(delays.filter((delay)=>delay>0).every((delay)=>delay<=150));
  }finally{await dispose(ctx,workers);}
});
