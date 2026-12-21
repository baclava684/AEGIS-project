// Contrôle optionnel : outils navigateur externes, aucune dépendance runtime ajoutée.
// BROWSER_TOOLS_DIR et SEC_UI_KEY_FILE sont des chemins locaux ; ne jamais versionner la clé.
const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');
const assert=require('node:assert/strict');
const tools=createRequire(path.join(process.env.BROWSER_TOOLS_DIR||process.cwd(),'package.json'));
const {chromium:playwright}=tools('playwright-core');
const chromium=tools('@sparticuz/chromium').default;
const base=process.env.SEC_UI_BASE_URL;
const keyFile=process.env.SEC_UI_KEY_FILE;
if(!base||!keyFile)throw Error('SEC_UI_BASE_URL et SEC_UI_KEY_FILE requis (instance isolée avec fixtures 5001).');
(async()=>{
  const browser=await playwright.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:true});
  const checks=[],errors=[];
  try {
    for(const width of [1440,390])for(const theme of ['light','dark']){
      const context=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'});
      const page=await context.newPage();page.on('pageerror',(e)=>errors.push(e.message));
      await page.addInitScript((value)=>localStorage.setItem('meridien_theme',value),theme);
      const unauthenticated=await context.request.get(`${base}/api/v1/admin/insider/observations`);
      assert.equal(unauthenticated.status(),401);
      const login=await context.request.post(`${base}/api/v1/auth/login`,{data:{api_key:fs.readFileSync(keyFile,'utf8').trim()}});
      assert.equal(login.status(),200);
      await page.goto(`${base}/admin`);
      const panel=page.locator('#sec-diagnostics');
      await panel.getByRole('heading',{name:'Diagnostic des dépôts SEC'}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('#sec-diagnostics').hasAttribute('aria-busy'));
      const rows=panel.locator('tbody tr');
      assert.equal(await rows.count(),25);
      assert.match(await panel.innerText(),/5 000|5000/);
      assert.match(await panel.innerText(),/pas une mesure de couverture/);
      const act=async(action)=>{
        const response=page.waitForResponse((r)=>r.url().includes('/api/v1/admin/insider/observations?'));
        await action();await response;
        await page.waitForFunction(()=>!document.querySelector('#sec-diagnostics').hasAttribute('aria-busy'));
      };
      if(width===1440&&theme==='light'){
        await act(()=>panel.getByRole('button',{name:'Page suivante SEC',exact:true}).click());
        assert.match(await panel.locator('#sec-diagnostics-status').innerText(),/Page 2/);
        assert.equal(await page.evaluate(()=>document.activeElement.id),'sec-diagnostics-status');
        await act(()=>panel.getByRole('button',{name:'Page précédente SEC',exact:true}).click());
        await panel.locator('#sec-diagnostics-state input[value="parsed"] + span').click();
        await act(()=>panel.getByRole('button',{name:'Filtrer les observations SEC'}).click());
        assert.match(await rows.innerText(),/Aucune observation/);
        assert.equal(await panel.getByRole('button',{name:'Fenêtre plus ancienne SEC',exact:true}).isEnabled(),true);
        await act(()=>panel.getByRole('button',{name:'Fenêtre plus ancienne SEC',exact:true}).click());
        assert.match(await panel.innerText(),/Fenêtre 2/);
        assert.equal(await panel.getByRole('button',{name:'Fenêtre plus ancienne SEC',exact:true}).isEnabled(),false);
        await act(()=>panel.getByRole('button',{name:'Fenêtre plus récente SEC',exact:true}).click());
        await act(()=>panel.getByRole('button',{name:'Réinitialiser le diagnostic'}).click());
        assert.equal(await rows.count(),25);
        await page.route('**/api/v1/admin/insider/observations?*',(route)=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'Indisponibilité synthétique'})}),{times:1});
        await act(()=>panel.getByRole('button',{name:'Filtrer les observations SEC'}).click());
        assert.match(await panel.locator('#sec-diagnostics-error').innerText(),/Indisponibilité synthétique/);
        assert.equal(await rows.count(),0);
        await page.route('**/api/v1/admin/insider/observations?*',async(route)=>{
          const response=await route.fetch();const body=await response.json();
          body.data[0].ticker='<img src=x onerror="window.__secInjected=true">';
          await route.fulfill({response,json:body});
        },{times:1});
        await act(()=>panel.getByRole('button',{name:'Réinitialiser le diagnostic'}).click());
        assert.equal(await rows.count(),25);
        assert.equal(await panel.locator('img').count(),0);
        assert.equal(await page.evaluate(()=>window.__secInjected),undefined);
        assert.match(await rows.first().innerText(),/<img/);
        await act(()=>panel.getByRole('button',{name:'Réinitialiser le diagnostic'}).click());
      }
      await page.waitForFunction((value)=>getComputedStyle(document.body).color===(value==='light'?'rgb(11, 14, 17)':'rgb(242, 245, 246)'),theme);
      // Laisser finir les transitions CSS après réactivation des contrôles.
      await page.waitForTimeout(350);
      await page.evaluate(fs.readFileSync(tools.resolve('axe-core/axe.min.js'),'utf8'));
      const axe=await page.evaluate(async()=>await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}}));
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
      checks.push({width,theme,rows:await rows.count(),overflow,axe_violations:axe.violations.map((v)=>({id:v.id,targets:v.nodes.map((n)=>n.target)}))});
      if(overflow)console.error(await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>!el.closest('.c-table-wrap') && el.getBoundingClientRect().right>innerWidth+1 && getComputedStyle(el).display!=='none').slice(0,12).map(el=>({tag:el.tagName,id:el.id,cls:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right}))));
      if(axe.violations.length)console.error(JSON.stringify({width,theme,violations:axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))}));
      assert.equal(overflow,false);assert.deepEqual(axe.violations.map((v)=>v.id),[]);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={date:'2026-12-14',scope:'admin_sec_diagnostics_5001_synthetic_observations',live_collection:false,browser_version:browser.version(),checks,errors,
      workflows:['auth_required','pagination','filtered_empty_window','older_and_newer_windows','reset','error_without_stale_results','retry','html_escaped']};
    const output=process.env.SEC_UI_REPORT_PATH||'docs/verification/sec-diagnostics-ui-browser.json';
    fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {await browser.close();}
})().catch((err)=>{console.error(err);process.exitCode=1;});
