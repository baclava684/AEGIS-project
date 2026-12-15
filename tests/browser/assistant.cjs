// Contrôle navigateur optionnel de /assistant (instance isolée ; cours de démonstration non éligibles).
// Usage : ASSISTANT_UI_BASE_URL=http://127.0.0.1:3091 ASSISTANT_UI_KEY=<clé write:analyses> AXE_TOOLS_DIR=<dossier axe-core>
//         node tests/browser/assistant.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.ASSISTANT_UI_BASE_URL;
const key = process.env.ASSISTANT_UI_KEY;
if (!base || !key) throw new Error('ASSISTANT_UI_BASE_URL et ASSISTANT_UI_KEY requis (instance isolée).');
const axeSource = process.env.AXE_TOOLS_DIR
  ? fs.readFileSync(createRequire(path.join(process.env.AXE_TOOLS_DIR, 'package.json')).resolve('axe-core/axe.min.js'), 'utf8')
  : null;

(async () => {
  const browser = await chromium.launch();
  const checks = [];
  const errors = [];
  let mutated = false;
  try {
    for (const width of [1440, 390]) {
      for (const theme of ['dark', 'light']) {
        const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript((value) => localStorage.setItem('meridien_theme', value), theme);
        assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'meridien-spa' } })).status(), 200);
        await page.goto(`${base}/assistant`);
        await page.getByRole('heading', { name: 'Assistant de stratégie', level: 1 }).waitFor();
        assert.equal(await page.getByRole('navigation', { name: 'Sections des stratégies' }).getByRole('link', { name: 'Assistant' }).getAttribute('aria-current'), 'page');
        if (!mutated) {
          await page.getByLabel('Titre').fill('Idée navigateur');
          await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
          await page.getByRole('heading', { name: 'Idée navigateur' }).waitFor();
          await page.getByLabel('Votre idée').fill('Stratégie prudente momentum sur AIR.PA, horizon 3 ans, drawdown max 12 %');
          await page.getByRole('button', { name: 'Analyser' }).click();
          await page.getByText('Configuration proposée :').first().waitFor();
          const thread = await page.locator('section[aria-labelledby="assistant-thread-title"]').innerText();
          assert.ok(thread.includes('AIR.PA') && /non \(historique insuffisant\)/i.test(thread), 'données de démonstration non éligibles signalées');
          assert.ok(thread.includes('perte maximale 12 %'));
          assert.equal(await page.locator('[data-action-confirm]').count(), 1, 'seule la sauvegarde est proposée');
          // Confirmation refusée : rien n'est exécuté ; acceptée : stratégie enregistrée.
          let posts = 0;
          page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/confirm')) posts += 1; });
          page.once('dialog', (d) => d.dismiss());
          await page.locator('[data-action-confirm]').click();
          await page.waitForTimeout(150);
          assert.equal(posts, 0);
          page.once('dialog', (d) => d.accept());
          await page.locator('[data-action-confirm]').click();
          await page.getByText(/Stratégie enregistrée/).waitFor();
          // Demande d'ordre réel refusée.
          await page.getByLabel('Votre idée').fill('Achète pour moi AIR.PA via mon courtier');
          await page.getByRole('button', { name: 'Analyser' }).click();
          await page.getByText(/aucun ordre réel, aucun courtier/).first().waitFor();
          mutated = true;
        }
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await page.evaluate(axeSource);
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
  assert.equal(errors.length, 0, 'aucune erreur JS');
  assert.ok(checks.every((c) => !c.overflow), 'aucun débordement horizontal global');
  if (axeSource) assert.ok(checks.every((c) => c.axe_violations.length === 0), 'aucune violation axe');
})().catch((err) => { console.error(err); process.exit(1); });
