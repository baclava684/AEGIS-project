// Contrôle navigateur optionnel des alertes dividendes multi-sources (instance isolée, sources « fixture:browser-check-* »).
// Prépare : deux sources concordantes (20/12) et divergentes (22/12) pour un même titre, une règle dividend_event.
// Usage : DIV_ALERTS_UI_BASE_URL=http://127.0.0.1:3093 node tests/browser/dividend-alerts.cjs <fichier-clé> <dossier axe-core> [capture.png]
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert/strict');
const { createRequire } = require('node:module'); const { chromium } = require('playwright');
const base = process.env.DIV_ALERTS_UI_BASE_URL; if (!base) throw new Error('DIV_ALERTS_UI_BASE_URL requis (instance isolée).'); const key = fs.readFileSync(process.argv[2], 'utf8').trim();
const axe = fs.readFileSync(createRequire(path.join(process.argv[3], 'package.json')).resolve('axe-core/axe.min.js'), 'utf8');
(async () => {
  const browser = await chromium.launch(); const out = [];
  for (const width of [1440, 390]) for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((v) => localStorage.setItem('meridien_theme', v), theme);
    assert.equal((await ctx.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'meridien-spa' } })).status(), 200);
    await page.goto(`${base}/alertes`); await page.waitForLoadState('networkidle');
    const body = await page.locator('#app-main').innerText();
    assert.match(body, /Sources divergentes/i); assert.match(body, /fixture:browser-check-a : 0,8/i); assert.match(body, /2 sources distinctes concordent/i); assert.match(body, /fixture:browser-check-b\s*\n?\s*annonc/i);
    await page.locator('#al-kind input[value="dividend_event"] + span').click();
    assert.ok(await page.locator('#al-div-sources').isVisible()); assert.match(await page.locator('#app-main').innerText(), /seuls les documents de sources/i); assert.doesNotMatch(await page.locator('#app-main').innerText(), /deux derni.res s.ances cl.tur.es disponibles/i);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    await page.evaluate(axe);
    const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id));
    if (process.argv[4] && width === 1440 && theme === 'dark') await page.screenshot({ path: process.argv[4], fullPage: false });
    out.push({ width, theme, errors, overflow, violations }); await ctx.close();
  }
  await browser.close(); console.log(JSON.stringify(out));
  if (out.some((o) => o.errors.length || o.overflow || o.violations.length)) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
