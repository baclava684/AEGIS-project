// Contrôle navigateur optionnel : Discord comme sous-section de Stratégies (instance isolée).
// Usage : NAV_UI_BASE_URL=http://127.0.0.1:3091 AXE_TOOLS_DIR=<dossier axe-core> node tests/browser/strategies-nav.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.NAV_UI_BASE_URL;
if (!base) throw new Error('NAV_UI_BASE_URL requis (instance isolée).');
const axeSource = process.env.AXE_TOOLS_DIR
  ? fs.readFileSync(createRequire(path.join(process.env.AXE_TOOLS_DIR, 'package.json')).resolve('axe-core/axe.min.js'), 'utf8')
  : null;

(async () => {
  const browser = await chromium.launch();
  const checks = [];
  const errors = [];
  try {
    for (const width of [1440, 390]) {
      for (const theme of ['dark', 'light']) {
        const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript((value) => localStorage.setItem('meridien_theme', value), theme);
        await page.goto(`${base}/strategies`);
        await page.getByRole('navigation', { name: 'Sections des stratégies' }).waitFor();
        // Discord n'est plus dans « Signaux » mais sous Stratégies (groupe Analyses).
        assert.equal(await page.locator('#nav-menu-signaux a[href="/discord"]').count(), 0);
        assert.equal(await page.locator('#nav-menu-analyses a[href="/discord"]').count(), 1);
        await page.getByRole('navigation', { name: 'Sections des stratégies' }).getByRole('link', { name: 'Idées Discord' }).click();
        await page.waitForFunction(() => location.pathname === '/discord');
        await page.getByRole('heading', { level: 1 }).waitFor();
        assert.equal(await page.locator('#main-nav a[href="/discord"]').getAttribute('aria-current'), 'page');
        assert.equal(await page.locator('[aria-controls="nav-menu-analyses"]').evaluate((el) => el.classList.contains('is-active')), true, 'groupe parent actif');
        assert.equal(await page.getByRole('navigation', { name: 'Sections des stratégies' }).getByRole('link', { name: 'Idées Discord' }).getAttribute('aria-current'), 'page');
        assert.ok(await page.getByRole('link', { name: 'Stratégies' }).first().isVisible(), 'fil d’Ariane vers Stratégies');
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await page.evaluate(axeSource);
          const result = await page.evaluate(async () => await window.axe.run(document.querySelector('#app-main'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
          axeViolations = result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target) }));
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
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
