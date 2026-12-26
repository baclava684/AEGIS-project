// Contrôle navigateur optionnel de /assistant (instance isolée ; cours de démonstration non éligibles).
// Usage : ASSISTANT_UI_BASE_URL=http://127.0.0.1:3091 ASSISTANT_UI_KEY=<clé write:analyses>
//         node tests/browser/assistant.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { axeSource, loadAxe, launch } = require('./support.cjs');

const base = process.env.ASSISTANT_UI_BASE_URL;
const key = process.env.ASSISTANT_UI_KEY;
if (!base || !key) throw new Error('ASSISTANT_UI_BASE_URL and ASSISTANT_UI_KEY required (isolated instance).');

(async () => {
  const browser = await launch();
  const checks = [];
  const errors = [];
  let mutated = false;
  try {
    for (const width of [1440, 390]) {
      for (const theme of ['dark', 'light']) {
        const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript((value) => localStorage.setItem('aegis_theme', value), theme);
        assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
        await page.goto(`${base}/assistant`);
        await page.getByRole('heading', { name: 'Strategy assistant', level: 1 }).waitFor();
        assert.equal(await page.getByRole('navigation', { name: 'Strategy sections' }).getByRole('link', { name: 'Assistant' }).getAttribute('aria-current'), 'page');
        if (!mutated) {
          await page.getByLabel('Title').fill('Idée navigateur');
          await page.getByRole('button', { name: 'New conversation' }).click();
          await page.getByRole('heading', { name: 'Idée navigateur' }).waitFor();
          await page.getByLabel('Your idea').fill('Stratégie prudente momentum sur AIR.PA, horizon 3 ans, drawdown max 12 %');
          await page.getByRole('button', { name: 'Analyze' }).click();
          await page.getByText('Proposed configuration:').first().waitFor();
          const thread = await page.locator('section[aria-labelledby="assistant-thread-title"]').innerText();
          assert.ok(thread.includes('AIR.PA') && /no \(insufficient history\)/i.test(thread), 'ineligible demo data flagged');
          assert.ok(thread.includes('maximum loss 12 %'));
          assert.equal(await page.locator('[data-action-confirm]').count(), 1, 'only saving is offered');
          // Confirmation refusée : rien n'est exécuté ; acceptée : stratégie enregistrée.
          let posts = 0;
          page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/confirm')) posts += 1; });
          page.once('dialog', (d) => d.dismiss());
          await page.locator('[data-action-confirm]').click();
          await page.waitForTimeout(150);
          assert.equal(posts, 0);
          page.once('dialog', (d) => d.accept());
          await page.locator('[data-action-confirm]').click();
          await page.getByText(/Strategy saved/).waitFor();
          // Demande d'ordre réel refusée.
          await page.getByLabel('Your idea').fill('Achète pour moi AIR.PA via mon courtier');
          await page.getByRole('button', { name: 'Analyze' }).click();
          // In the thread: a sentence at the bottom of the page says nearly the same from the start.
          await page.locator('section[aria-labelledby="assistant-thread-title"] li', { hasText: 'no broker, no payments' }).first().waitFor();
          // An answer that arrives after another conversation was opened does not bring the first one back.
          const thread2 = page.locator('section[aria-labelledby="assistant-thread-title"]');
          await page.route('**/messages', async (route) => { const answer = await route.fetch(); await new Promise((r) => { setTimeout(r, 900); }); await route.fulfill({ response: answer }); });
          await page.getByLabel('Your idea').fill('Momentum sur AIR.PA');
          await page.getByRole('button', { name: 'Analyze' }).click();
          // Deleting asks first; a refusal keeps the conversation.
          await page.getByLabel('Title').fill('To delete');
          await page.getByRole('button', { name: 'New conversation' }).click();
          await page.getByRole('heading', { name: 'To delete' }).waitFor();
          await page.waitForTimeout(1_400);
          assert.equal(await thread2.getByRole('heading', { name: 'To delete' }).count(), 1, 'the late answer did not bring back the other conversation');
          await page.unroute('**/messages');
          page.once('dialog', (d) => d.dismiss());
          await page.getByRole('button', { name: 'Delete' }).click();
          assert.equal(await page.getByRole('heading', { name: 'To delete' }).count(), 1);
          page.once('dialog', (d) => { assert.match(d.message(), /“To delete”/); d.accept(); });
          await page.getByRole('button', { name: 'Delete' }).click();
          await page.getByRole('heading', { name: 'Idée navigateur' }).waitFor();
          assert.equal(await page.getByText('To delete').count(), 0);
          // The same conversation in French: the answers, the reasons and the result of an experiment, no English sentence nor code.
          const french = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', locale: 'fr-FR' }); await french.addInitScript(() => localStorage.setItem('aegis_locale', 'fr-FR')); assert.equal((await french.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
          const fr = await french.newPage(); fr.on('pageerror', (e) => errors.push(e.message)); await fr.route(/\/assistant\/conversations\/[^/]+$/, async (route) => { const answer = await route.fetch(); const body = await answer.json(); const { conversation: c } = body; const { id, message_id: message } = c.actions[0]; c.actions.push({ id: `${id}x`, message_id: message, kind: 'run_experiment', status: 'executed', payload: { ticker: 'AIR.PA', windows: [20, 60, 120] }, result: { experiment_id: 'exp_x', decision: 'no_candidate_passed', candidates_generated: 64 } }); await route.fulfill({ response: answer, json: body }); });
          await fr.goto(`${base}/assistant`); const said = fr.locator('section[aria-labelledby="assistant-thread-title"]'); await said.getByText('Compris : Airbus').or(said.getByText('Compris : AIR.PA')).first().waitFor(); const words = await said.innerText();
          for (const part of ['Pistes : Suivi de tendance.', 'faite(s) seulement après votre accord', 'AIR.PA : 0 cours vérifiés, il en faut 301 : expérience non proposée.', 'aucun ordre réel, aucun courtier', 'horizon 3 ans', 'Expérience terminée : Rien de retenu. 64 signaux essayés.']) assert.ok(words.replace(/[\u202f\u00a0]/g, ' ').includes(part), `${part}\n${words}`);
          assert.doesNotMatch(words, /Understood|Proposed configuration|needed|no_candidate|moderee|\b3A\b/); assert.equal(await said.getByRole('link', { name: 'Voir le résultat' }).getAttribute('href'), '/recherche/exp_x'); await french.close();
          mutated = true;
        }
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await loadAxe(page);
          const result = await page.evaluate(async () => await window.axe.run(document.querySelector('#app-main'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
          axeViolations = result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target) }));
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        if (process.env.ASSISTANT_UI_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.ASSISTANT_UI_SCREENSHOT_DIR, `assistant-${width}-${theme}.png`), fullPage: true });
        checks.push({ width, theme, overflow, axe_violations: axeViolations });
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const report = { checked_at: new Date().toISOString(), base_url_kind: 'isolated-local', checks, page_errors: errors };
  if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  assert.equal(errors.length, 0, 'no JS error');
  assert.ok(checks.every((c) => !c.overflow), 'no global horizontal overflow');
  if (axeSource) assert.ok(checks.every((c) => c.axe_violations.length === 0), 'no axe violation');
})().catch((err) => { console.error(err); process.exit(1); });
