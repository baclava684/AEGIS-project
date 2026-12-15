// Contrôle navigateur optionnel de /dividendes (instance isolée peuplée de fixtures explicites).
// Usage : DIVIDENDS_UI_BASE_URL=http://127.0.0.1:3091 AXE_TOOLS_DIR=<dossier axe-core> node tests/browser/dividends.cjs [rapport.json]
// Les fixtures attendues (source « fixture:browser-check ») sont décrites dans docs/DIVIDENDS.md ; aucune n'est une donnée réelle.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.DIVIDENDS_UI_BASE_URL;
if (!base) throw new Error('DIVIDENDS_UI_BASE_URL requis (instance isolée).');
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
        await page.goto(`${base}/dividendes`);
        await page.getByRole('heading', { name: 'Dividendes', level: 1 }).waitFor();
        assert.equal(await page.locator('#main-nav a[href="/dividendes"]').getAttribute('aria-current'), 'page');
        const calendar = page.locator('#div-panel-calendar');
        await calendar.locator('tbody tr').first().waitFor();
        const calendarText = await calendar.innerText();
        assert.ok(/à venir/i.test(calendarText), 'événement futur fixture listé');
        assert.ok(/donnée manquante/i.test(calendarText), 'record date affichée comme manquante');
        // Onglets au clavier : flèche droite → Rendements, panneau calendrier masqué.
        await page.getByRole('tab', { name: 'Calendrier' }).focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.getByRole('tab', { name: 'Rendements' }).getAttribute('aria-selected'), 'true');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'div-tab-yields');
        assert.equal(await calendar.isHidden(), true);
        const yields = page.locator('#div-panel-yields');
        assert.equal(await yields.isVisible(), true);
        const yieldsText = await yields.innerText();
        assert.ok(yieldsText.includes('Un rendement élevé n’est pas un meilleur investissement.'));
        assert.ok(/sources divergentes/i.test(yieldsText), 'divergence affichée');
        assert.ok(/rendement élevé : vérifier/i.test(yieldsText), 'rendement élevé signalé');
        assert.ok(/Distribution : [0-9]+,[0-9] % du BPA/.test(yieldsText), 'taux de distribution affiché');
        assert.ok(/devise du versement/i.test(yieldsText), 'devise incohérente signalée');
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await page.evaluate(axeSource);
          for (const tab of ['Rendements', 'Calendrier']) {
            await page.getByRole('tab', { name: tab }).click();
            const result = await page.evaluate(async () => await window.axe.run(document.querySelector('#app-main'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
            axeViolations = [...(axeViolations || []), ...result.violations.map((v) => ({ tab, id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target) }))];
          }
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        if (process.env.DIVIDENDS_UI_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DIVIDENDS_UI_SCREENSHOT_DIR, `dividends-${width}-${theme}.png`), fullPage: true });
        checks.push({ width, theme, overflow, axe_violations: axeViolations });
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const report = { checked_at: new Date().toISOString(), base_url_kind: 'isolated-local-fixtures', data: 'fixture:browser-check (non réelles)', checks, page_errors: errors };
  if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  assert.equal(errors.length, 0, 'aucune erreur JS');
  assert.ok(checks.every((c) => !c.overflow), 'aucun débordement horizontal global');
  if (axeSource) assert.ok(checks.every((c) => c.axe_violations.length === 0), 'aucune violation axe');
})().catch((err) => { console.error(err); process.exit(1); });
