// Worker exclusivement synthétique piloté par IPC pour les tests entre processus.
import { openDatabase } from '../../src/db/database.js';
import { JobScheduler } from '../../src/scheduler/scheduler.js';

const db=openDatabase(process.env.MERIDIEN_TEST_DB);
const scheduler=new JobScheduler({db,vault:{replayQueue:async()=>({replayed:0})},
  specs:[{name:'fixture',timeoutMs:Number(process.env.MERIDIEN_TEST_TIMEOUT||5000),retries:1}]});
if(process.env.MERIDIEN_TEST_TTL) {
  const acquire=scheduler.acquireLock.bind(scheduler);
  scheduler.acquireLock=(job)=>acquire(job,Number(process.env.MERIDIEN_TEST_TTL));
}
let finish=null;
function send(value){if(process.connected)process.send(value);}
process.on('message',async({id,command,ttl})=>{
  try {
    let result;
    if(command==='permit') {
      const {trySecPermit}=await import('../../src/ingestion/secQuota.js');
      result=trySecPermit(db,ttl??Date.now());
    }
    else if(command==='acquire')result=scheduler.acquireLock('fixture',ttl);
    else if(command==='release'){scheduler.releaseLock('fixture');result=true;}
    else if(command==='recover')result=await scheduler.recoverInterruptedJobs();
    else if(command==='run')result=await scheduler.runJob('fixture',{customHandler:async()=>{
      send({event:'handler_started'});
      await new Promise((resolve)=>{finish=resolve;});
      if(process.env.MERIDIEN_TEST_WRITE==='true')db.prepare('INSERT INTO job_fence_probe (owner) VALUES (?)').run(scheduler.ownerId);
      return {rows:1};
    }});
    else if(command==='finish'){finish?.();result=true;}
    else if(command==='drain'){await scheduler.drain();result=true;}
    else if(command==='close'){await scheduler.drain();db.close();send({id,result:true});process.disconnect();return;}
    else throw new Error('Commande de fixture inconnue.');
    send({id,result});
  }catch(err){send({id,error:err.message});}
});
send({event:'ready',owner:scheduler.ownerId});
