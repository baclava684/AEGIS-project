// Contrôle navigateur optionnel de la vue mensuelle des dividendes (instance isolée avec au moins une ex-date éligible
// dans le mois courant). Usage : DIV_MONTH_UI_BASE_URL=http://127.0.0.1:3093 node tests/browser/dividends-month.cjs <dossier axe-core> [capture.png]
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert/strict');
const { createRequire } = require('node:module'); const { chromium } = require('playwright');
const base = process.env.DIV_MONTH_UI_BASE_URL;
if (!base) throw new Error('DIV_MONTH_UI_BASE_URL requis (instance isolée).');
const axe = fs.readFileSync(createRequire(path.join(process.argv[2], 'package.json')).resolve('axe-core/axe.min.js'), 'utf8');
(async () => {
  const browser = await chromium.launch(); const out = [];
  for (const width of [1440, 390]) for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((v) => localStorage.setItem('meridien_theme', v), theme);
    await page.goto(`${base}/dividendes`); await page.waitForLoadState('networkidle');
    await page.getByRole('tab', { name: 'Mois' }).click();
    const panel = page.locator('#div-panel-month');
    assert.ok(await panel.isVisible());
    const grid = page.locator('.c-month-grid'); const agenda = page.locator('.c-month-agenda');
    if (width === 1440) { assert.ok(await grid.isVisible()); assert.ok(!(await agenda.isVisible())); assert.ok((await grid.locator('a').count()) > 0, 'au moins une ex-date placée'); }
    else { assert.ok(!(await grid.isVisible())); assert.ok(await agenda.isVisible()); assert.ok((await agenda.locator('a').count()) > 0); }
    const visible = width === 1440 ? grid : agenda;
    assert.match(await visible.innerText(), /2 sources concordantes/i, 'deux sources d’accord : une seule entrée');
    assert.match(await visible.innerText(), /Sources divergentes/i, 'désaccord signalé');
    const title = await panel.locator('h2').innerText();
    const waitTitleChange = (from) => page.waitForFunction((prev) => document.querySelector('#div-panel-month h2')?.innerText !== prev, from);
    await page.locator('#div-month-next').click(); await waitTitleChange(title);
    const next = await page.locator('#div-panel-month h2').innerText();
    assert.notEqual(next, title, 'navigation mois suivant');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'div-month-next', 'focus conservé');
    await page.locator('#div-month-prev').click(); await waitTitleChange(next);
    assert.equal(await page.locator('#div-panel-month h2').innerText(), title);
    // Filtre watchlist : appliqué à la vue mensuelle et conservé dans le formulaire.
    await page.getByLabel(/Watchlist seulement/).check();
    await page.getByRole('button', { name: 'Appliquer' }).click();
    await page.waitForFunction(() => document.querySelector('input[name="watchlist"]')?.checked === true && !document.getElementById('div-panel-month').hidden);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    await page.evaluate(axe);
    const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id}:${v.nodes.length}`));
    if (process.argv[3] && width === 1440 && theme === 'dark') await page.screenshot({ path: process.argv[3] });
    out.push({ width, theme, errors, overflow, violations }); await ctx.close();
  }
  await browser.close(); console.log(JSON.stringify(out));
  if (out.some((o) => o.errors.length || o.overflow || o.violations.length)) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
