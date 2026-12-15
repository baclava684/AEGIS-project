// Contrôle optionnel sur instance isolée : trois dépôts synthétiques needs_review.
const fs=require('node:fs');const path=require('node:path');const {createRequire}=require('node:module');const assert=require('node:assert/strict');
const tools=createRequire(path.join(process.env.BROWSER_TOOLS_DIR||process.cwd(),'package.json'));
const {chromium:playwright}=tools('playwright-core');const chromium=tools('@sparticuz/chromium').default;
const base=process.env.SEC_UI_BASE_URL,keyFile=process.env.SEC_UI_KEY_FILE;
if(!base||!keyFile)throw Error('Instance isolée SEC_UI_BASE_URL et clé locale SEC_UI_KEY_FILE requises.');
(async()=>{
  const browser=await playwright.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:true});
  const checks=[],errors=[];let reviewed=false;
  try {
    for(const width of [1440,390])for(const theme of ['light','dark']){
      const context=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'}),page=await context.newPage();
      page.on('pageerror',(e)=>errors.push(e.message));
      await page.addInitScript((value)=>localStorage.setItem('meridien_theme',value),theme);
      const login=await context.request.post(`${base}/api/v1/auth/login`,{data:{api_key:fs.readFileSync(keyFile,'utf8').trim()}});assert.equal(login.status(),200);
      await page.goto(`${base}/admin`);const panel=page.locator('#sec-queue');
      await panel.getByRole('heading',{name:'File durable SEC — revue des échecs'}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('#sec-queue')?.hasAttribute('aria-busy')&&document.querySelector('#sec-queue-status')?.textContent.includes('entrées examinées'));
      assert.ok(await panel.getByRole('button',{name:/^Revoir /}).count()>0);
      if(!reviewed){
        const before=await(await context.request.get(`${base}/api/v1/admin/insider/queue?state=needs_review`)).json();
        const row=before.data[0];let posts=0;
        page.on('request',(request)=>{if(request.method()==='POST'&&request.url().endsWith('/insider/queue/retry'))posts++;});
        const button=panel.getByRole('button',{name:`Revoir ${row.accession_number}`,exact:true});
        await button.focus();await page.keyboard.press('Enter');
        await panel.getByLabel('Motif de reprise SEC',{exact:true}).selectOption('manual_review_completed');
        await panel.getByRole('button',{name:'Confirmer la remise en attente SEC'}).click();
        await page.waitForTimeout(100);assert.equal(posts,0,'confirmation non cochée : aucun POST');
        await panel.getByRole('button',{name:'Annuler la revue SEC'}).click();
        assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),`Revoir ${row.accession_number}`);
        await button.click();
        await panel.getByLabel('Motif de reprise SEC',{exact:true}).selectOption('manual_review_completed');
        await panel.getByLabel('J’ai contrôlé le motif d’échec et je demande un nouvel essai.',{exact:true}).check();
        const response=page.waitForResponse((r)=>r.url().endsWith('/insider/queue/retry'));
        await panel.getByRole('button',{name:'Confirmer la remise en attente SEC'}).click();
        const mutation=await response;assert.equal(mutation.status(),200);assert.equal((await mutation.json()).download_started,false);
        await page.waitForFunction(()=>document.querySelector('#sec-queue-message').textContent.includes('revue auditée'));
        const after=await(await context.request.get(`${base}/api/v1/admin/insider/queue?state=pending`)).json();
        assert.ok(after.data.some((item)=>item.accession_number===row.accession_number&&item.failure_count===0));
        const audit=await(await context.request.get(`${base}/api/v1/admin/audit?limit=50`)).json();
        assert.ok(audit.entries.some((entry)=>entry.action==='sec_queue_retry'&&entry.resource.endsWith(row.accession_number)));
        // Conflit simulé : aucune réussite affichée et nouvelle lecture imposée.
        const remaining=panel.getByRole('button',{name:/^Revoir /}).first();await remaining.click();
        await panel.getByLabel('Motif de reprise SEC',{exact:true}).selectOption('source_recovered');
        await panel.getByLabel('J’ai contrôlé le motif d’échec et je demande un nouvel essai.',{exact:true}).check();
        await page.route('**/api/v1/admin/insider/queue/retry',(route)=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'État périmé synthétique'})}),{times:1});
        const conflict=page.waitForResponse((r)=>r.url().endsWith('/insider/queue/retry'));
        await panel.getByRole('button',{name:'Confirmer la remise en attente SEC'}).click();await conflict;
        await page.waitForFunction(()=>document.querySelector('#sec-queue-error').textContent.includes('État périmé synthétique'));
        assert.equal(await panel.locator('#sec-queue-message').innerText(),'');
        assert.equal(await panel.locator('#sec-queue-review-form').count(),0);
        reviewed=true;
      }
      await page.waitForFunction((value)=>getComputedStyle(document.body).color===(value==='light'?'rgb(11, 14, 17)':'rgb(242, 245, 246)'),theme);
      await page.waitForTimeout(350);
      await page.evaluate(fs.readFileSync(tools.resolve('axe-core/axe.min.js'),'utf8'));
      const axe=await page.evaluate(async()=>await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}}));
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
      checks.push({width,theme,overflow,axe_violations:axe.violations.map((v)=>({id:v.id,targets:v.nodes.map((n)=>n.target)}))});
      if(axe.violations.length)console.error(JSON.stringify(checks.at(-1)));
      assert.equal(overflow,false);assert.deepEqual(axe.violations.map((v)=>v.id),[]);
      await context.close();
    }
    assert.deepEqual(errors,[]);
    const report={date:'2026-12-14',scope:'sec_queue_review_synthetic_fixtures',browser_version:browser.version(),live_collection:false,checks,errors,
      workflows:['keyboard_open_cancel','required_explicit_confirmation','retry_audited','no_download_started','stale_conflict_refreshed_without_false_success']};
    const output=process.env.SEC_UI_REPORT_PATH||'docs/verification/sec-queue-review-browser.json';
    fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }finally{await browser.close();}
})().catch((err)=>{console.error(err);process.exitCode=1;});
