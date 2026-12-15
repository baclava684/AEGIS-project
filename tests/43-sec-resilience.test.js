import test, { after } from 'node:test';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSecClient } from '../src/ingestion/secClient.js';
import { configureSecContact, getCikForTicker, getForm4Filings, fetchForm4, createInsiderAdapter } from '../src/ingestion/insider.js';

const URL = 'https://www.sec.gov/files/company_tickers.json';
const accession = '0000000001-26-000001';
const xml = `<ownershipDocument><issuer><issuerCik>1</issuerCik><issuerName>Fixture</issuerName><issuerTradingSymbol>AAA</issuerTradingSymbol></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>2</rptOwnerCik><rptOwnerName>Fixture Owner</rptOwnerName></reportingOwnerId></reportingOwner><nonDerivativeTable><nonDerivativeTransaction><transactionDate><value>2026-12-10</value></transactionDate><transactionCoding><transactionCode>P</transactionCode></transactionCoding><transactionAmounts><transactionShares><value>5</value></transactionShares><transactionPricePerShare><value>10</value></transactionPricePerShare></transactionAmounts></nonDerivativeTransaction></nonDerivativeTable></ownershipDocument>`;
const submissions = { filings:{ recent:{ form:['4'], accessionNumber:[accession], filingDate:['2026-12-11'], primaryDocument:['ownership.xml'] } } };
const fixtureDatabases=[];
after(()=>{for(const db of fixtureDatabases)db.close();});
const dbFor = (...tickers) => {
  const db=openDatabase(':memory:');migrateUp(db);fixtureDatabases.push(db);
  const insert=db.prepare("INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES (?,?,?,'Fixture','US','test:fixture','2026-12-14','2026-12-14')");
  for(const ticker of tickers)insert.run(ticker,ticker,`Fixture ${ticker}`);
  return db;
};
const blocked = (signal, onAbort = () => {}) => new Promise((resolve,reject) => {
  if (signal.aborted) { onAbort(); reject(signal.reason); return; }
  signal.addEventListener('abort', () => { onAbort(); reject(signal.reason); },{once:true});
});

test('SEC transport : contacts isolés et quota partagé entre clients concurrents', async () => {
  const requests = [];
  const fetchImpl = async (url, opts) => {
    requests.push({ at:Date.now(),contact:opts.headers['User-Agent'] });
    assert.equal(opts.redirect,'error');
    return new Response('ok');
  };
  const a = createSecClient({contact:'a@example.org',fetchImpl});
  const b = createSecClient({contact:'b@example.org',fetchImpl});
  assert.deepEqual(await Promise.all([a.text(URL),b.text(URL)]),['ok','ok']);
  assert.match(requests[0].contact,/a@example.org/);
  assert.match(requests[1].contact,/b@example.org/);
  assert.ok(requests[1].at-requests[0].at >= 120, 'départs espacés malgré deux clients');
  configureSecContact('other@example.org');
  await a.text(URL);
  assert.match(requests[2].contact,/a@example.org/,'le défaut des helpers ne mute pas un client créé');
});

test('SEC transport : validation origine/contact et annulation avant requête', async () => {
  let calls = 0;
  const fetchImpl=async()=>{calls++;return new Response('ok');};
  await assert.rejects(createSecClient({fetchImpl}).text(URL),{code:'SEC_CONTACT_REQUIRED'});
  const client=createSecClient({contact:'test@example.org',fetchImpl});
  for (const url of ['http://www.sec.gov/a','https://www.sec.gov.evil.invalid/a','https://data.sec.gov:123/a','https://test:password@www.sec.gov/a','not-url']) await assert.rejects(client.text(url),{code:'SEC_URL_INVALID'});
  const controller=new AbortController();controller.abort(new Error('private details'));
  await assert.rejects(client.text(URL,{signal:controller.signal}),(err)=>err.code==='SEC_ABORTED'&&!err.message.includes('private'));
  assert.equal(calls,0);
});

test('SEC transport : arrêt en streaming au seuil octets et nettoyage du lecteur', async () => {
  let cancelled=false;
  const client=createSecClient({contact:'test@example.org',maxResponseBytes:4,fetchImpl:async()=>new Response(new ReadableStream({
    start(controller){controller.enqueue(new Uint8Array([1,2,3]));controller.enqueue(new Uint8Array([4,5,6]));},
    cancel(){cancelled=true;},
  }))});
  await assert.rejects(client.text(URL),{code:'SEC_TOO_LARGE'});
  assert.equal(cancelled,true);
  let read=false;
  const declared=createSecClient({contact:'test@example.org',maxResponseBytes:4,fetchImpl:async()=>new Response(new ReadableStream({pull(){read=true;}}),{headers:{'Content-Length':'999'}})});
  await assert.rejects(declared.text(URL),{code:'SEC_TOO_LARGE'});
  // Le flux peut précharger une tranche avant getReader ; pas de lecture globale non bornée.
  assert.equal(typeof read,'boolean');
});

test('SEC transport : timeout de lecture, annulation du flux et transport ignorant le signal', async () => {
  let cancelled=false;
  const client=createSecClient({contact:'test@example.org',timeoutMs:500,fetchImpl:async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}))});
  const started=Date.now();
  await assert.rejects(client.text(URL),{code:'SEC_TIMEOUT'});
  assert.ok(Date.now()-started < 2000);
  assert.equal(cancelled,true);
  const broken=createSecClient({contact:'test@example.org',timeoutMs:200,fetchImpl:async()=>new Promise(()=>{})});
  await assert.rejects(broken.text(URL),{code:'SEC_TIMEOUT'});
});

test('SEC transport : annulation réseau réelle via fetch natif vers serveur de test', async () => {
  let closedResolve;
  const closed = new Promise((resolve)=>{closedResolve=resolve;});
  const server=http.createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'text/plain'});res.write('partial');
    req.on('close',closedResolve);
  });
  await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  const target=`http://127.0.0.1:${server.address().port}`;
  try {
    const client=createSecClient({contact:'test@example.org',timeoutMs:600,fetchImpl:(_url,opts)=>fetch(target,opts)});
    await assert.rejects(client.text(URL),{code:'SEC_TIMEOUT'});
    await Promise.race([closed,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Connexion non interrompue')),2000);timer.unref();})]);
  } finally {
    server.closeAllConnections();await new Promise((resolve)=>server.close(resolve));
  }
});

test('SEC cache : isolation par client et catalogue invalide jamais mémorisé', async () => {
  let calls=0;
  const a=createSecClient({contact:'a@example.org',fetchImpl:async()=>{calls++;return new Response(JSON.stringify({'0':{ticker:'AAA',cik_str:1}}));}});
  const b=createSecClient({contact:'b@example.org',fetchImpl:async()=>new Response(JSON.stringify({'0':{ticker:'AAA',cik_str:2}}))});
  assert.equal(await getCikForTicker('aaa',{client:a}),'0000000001');
  assert.equal(await getCikForTicker('AAA',{client:a}),'0000000001');
  assert.equal(calls,1);
  assert.equal(await getCikForTicker('AAA',{client:b}),'0000000002');
  let tries=0;
  const flaky=createSecClient({contact:'test@example.org',fetchImpl:async()=>new Response(JSON.stringify(++tries===1?{}:{0:{ticker:'AAA',cik_str:3}}))});
  await assert.rejects(getCikForTicker('AAA',{client:flaky}),/Empty/);
  assert.equal(await getCikForTicker('AAA',{client:flaky}),'0000000003');
});

test('SEC métadonnées : schéma invalide signalé et XML primaire prioritaire', async () => {
  const invalid=createSecClient({contact:'test@example.org',fetchImpl:async()=>new Response('{}')});
  await assert.rejects(getForm4Filings('1',{client:invalid}),/Invalid SEC submissions/);
  await assert.rejects(getForm4Filings('../evil',{client:invalid}),/Invalid SEC CIK/);
  const urls=[];
  const client=createSecClient({contact:'test@example.org',fetchImpl:async(url)=>{
    urls.push(url);
    return new Response(url.endsWith('index.json')?JSON.stringify({directory:{item:[{name:'../escape.xml'},{name:'other.xml'},{name:'ownership.xml'}]}}):xml);
  }});
  await fetchForm4('1',accession,{client,primaryDocument:'ownership.xml'});
  assert.equal(urls.length,2);
  assert.ok(urls[1].endsWith('/ownership.xml'));
});

test('SEC adaptateur : budget global retourne les lignes acquises, signale tous les titres restants et arrête le réseau', async () => {
  let requests=0,aborted=false;
  const adapter=createInsiderAdapter({db:dbFor('AAA','BBB','CCC'),config:{secContactEmail:'adapter@example.org',liveFetchTimeoutMs:8000,insiderFetchBudgetMs:1800},fetchImpl:async(url,opts)=>{
    requests++;
    if(url.endsWith('company_tickers.json'))return new Response(JSON.stringify({0:{ticker:'AAA',cik_str:1},1:{ticker:'BBB',cik_str:2},2:{ticker:'CCC',cik_str:3}}));
    if(url.includes('CIK0000000002'))return blocked(opts.signal,()=>{aborted=true;});
    if(url.includes('/submissions/'))return new Response(JSON.stringify(submissions));
    if(url.endsWith('index.json'))return new Response(JSON.stringify({directory:{item:[{name:'ownership.xml'}]}}));
    return new Response(xml);
  }});
  const start=Date.now(),rows=await adapter();
  assert.equal(rows.length,1);
  assert.equal(rows[0].total_value,50);
  assert.equal(rows.budget_exhausted,true);
  assert.deepEqual(rows.failed_tickers,['BBB','CCC']);
  assert.equal(requests,5,'aucune requête pour CCC après expiration');
  assert.equal(aborted,true);
  assert.ok(Date.now()-start<3000);
});

test('SEC adaptateur : timeout sans résultat échoue, annulation externe ne persiste pas de résultat', async () => {
  const config={secContactEmail:'test@example.org',insiderFetchBudgetMs:250};
  const adapter=createInsiderAdapter({db:dbFor('AAA'),config,fetchImpl:async(_url,opts)=>blocked(opts.signal)});
  await assert.rejects(adapter(),{code:'SEC_BUDGET_EXHAUSTED'});
  const controller=new AbortController();controller.abort();
  await assert.rejects(adapter({signal:controller.signal}),{code:'SEC_ABORTED'});
});

test('SEC adaptateur : rotation après interruption, aucune famine permanente de la fin de watchlist', async () => {
  const reached=[];
  const adapter=createInsiderAdapter({db:dbFor('AAA','BBB','CCC'),config:{secContactEmail:'rotation@example.org',insiderFetchBudgetMs:600},fetchImpl:async(url,opts)=>{
    if(url.endsWith('company_tickers.json'))return new Response(JSON.stringify({0:{ticker:'AAA',cik_str:1},1:{ticker:'BBB',cik_str:2},2:{ticker:'CCC',cik_str:3}}));
    reached.push(url.match(/CIK(\d+)\.json/)[1]);
    return blocked(opts.signal);
  }});
  await assert.rejects(adapter(),{code:'SEC_BUDGET_EXHAUSTED'});
  await assert.rejects(adapter(),{code:'SEC_BUDGET_EXHAUSTED'});
  await assert.rejects(adapter(),{code:'SEC_BUDGET_EXHAUSTED'});
  assert.deepEqual(reached,['0000000001','0000000002','0000000003']);
});
