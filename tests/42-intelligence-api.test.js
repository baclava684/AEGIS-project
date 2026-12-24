import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { invokeMcpTool } from '../src/mcp/tools.js';
import { daysAgo } from './helpers/days.js';

const transaction = { source:'house_clerk',source_id:'fixture:line1',person_id:'fixture',person_name:'Fixture Person',document_type:'PTR',record_kind:'transaction',ticker:'FIX',ticker_verified:true,asset_name:'Fixture Inc',transaction_type:'purchase',transaction_date:daysAgo(50),filing_date:daysAgo(20),amount_min:1001,amount_max:15000,currency:'USD',source_url:'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/fixture.pdf',reviewed:true,lawful_access_confirmed:true };

test('Intelligence HTTP/MCP : pages, validation, import admin audité, lecture et refus des privilèges insuffisants', async () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'aegis-intelligence-'));
  const ctx=await createAppContext({startScheduler:false,silentLogs:true,configOverrides:{dbPath:path.join(tmp,'db.sqlite'),vaultPath:path.join(tmp,'vault'),vaultBackupDir:path.join(tmp,'backup'),enableLiveFetch:false,enableLlm:false,enablePoliticalFetch:false}});
  const server=createHttpServer(ctx);
  await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const get=async(url)=>(await fetch(base+url));
  const post=(body,token=ctx.config.defaultAdminApiKey)=>fetch(`${base}/api/v1/political/import`,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
  try {
    for(const route of ['/politique','/movers','/cross-ref']) assert.equal((await get(route)).status,200,route);
    const moves=await(await get('/api/v1/movers')).json();
    assert.deepEqual(moves.gainers,[],'aucun cours seed présenté comme réel');
    for(const url of ['/api/v1/movers?date=2026-02-30','/api/v1/movers?date=2099-01-01','/api/v1/movers?limit=-1','/api/v1/movers?country=France','/api/v1/movers?country=','/api/v1/political?country=XX','/api/v1/political?kind=madeup','/api/v1/political?offset=-1','/api/v1/cross-ref/FIX?days=0','/api/v1/cross-ref/FIX?days=1.5','/api/v1/cross-ref/FIX?as_of=2099-01-01']) assert.equal((await get(url)).status,400,url);
    assert.equal((await post({records:[transaction]},null)).status,401);
    const reader=ctx.security.createApiKey({name:'reader intelligence',scopes:['read:data']});
    assert.equal((await post({records:[transaction]},reader.rawKey||reader.key)).status,403);
    assert.equal((await post({records:[transaction,{...transaction,source_id:'invalid',ticker_verified:false}]})).status,400);
    assert.equal((await(await get('/api/v1/political')).json()).meta.total,0,'import invalide entièrement refusé');
    assert.equal((await post({records:[transaction]})).status,200);
    assert.equal((await post({records:[transaction]})).status,200);
    const rows=await(await get('/api/v1/political?ticker=fix')).json();
    assert.equal(rows.meta.total,1);
    assert.equal(rows.data[0].amount_min,1001);
    assert.equal(rows.data[0].amount_max,15000);
    assert.equal(rows.data[0].publication_date,null);
    assert.equal((await(await get('/api/v1/political/ticker/FIX')).json()).meta.total,1);
    assert.equal((await(await get(`/api/v1/political/person/${encodeURIComponent(rows.data[0].person_id)}`)).json()).meta.total,1);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='political_import'").get().n,2);
    const cross=await(await get('/api/v1/cross-ref/FIX')).json();
    assert.equal(cross.coverage.political,1);
    assert.equal(cross.interpretation.predictive_score,null);
    const company=await(await get('/api/v1/companies/AIR.PA')).json();
    assert.ok(company.intelligence);
    for(const [toolName,args] of [['list_political_disclosures',{}],['get_market_movers',{}],['cross_reference_sources',{ticker:'FIX'}]]) {
      await assert.rejects(invokeMcpTool({toolName,args,principal:null,ctx}),/Insufficient scope/);
      const result=await invokeMcpTool({toolName,args,principal:{actor:'test:reader',scopes:['read:data']},ctx});
      assert.ok(result);
    }
    const login=await fetch(`${base}/api/v1/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:ctx.config.defaultAdminApiKey})});
    assert.equal(login.status,200);
    const cookie=login.headers.get('set-cookie').split(';')[0];
    const cookieImport=(csrf)=>fetch(`${base}/api/v1/political/import`,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie,...(csrf?{'X-Requested-With':'aegis-spa'}:{})},body:JSON.stringify({records:[transaction]})});
    assert.equal((await cookieImport(false)).status,403,'anti-CSRF obligatoire sur session');
    assert.equal((await cookieImport(true)).status,200);
    const local=await ctx.ingestion.fetchPolitical();
    assert.deepEqual(local.items,[]);
    assert.equal(local.local_only,true);
    ctx.ingestion.enableLiveFetch=true;
    ctx.ingestion.configuredSources.political_hatvp=false;
    assert.equal((await ctx.ingestion.fetchPolitical()).disabled,true);
    ctx.ingestion.configuredSources.political_hatvp=true;
    ctx.ingestion.adapters.political_hatvp=async()=>{throw new Error('fixture outage');};
    assert.equal((await ctx.ingestion.fetchPolitical()).degraded,true);
  } finally {
    await new Promise((resolve)=>server.close(resolve));ctx.close();fs.rmSync(tmp,{recursive:true,force:true});
  }
});
