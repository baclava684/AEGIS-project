// Contrôle navigateur des alertes dividendes multi-sources, lancé par `npm run check:browser`.
// Données : `fixtures.dividends`, deux sources concordantes puis divergentes pour un même titre dans les jours qui viennent ; la règle est créée ici.
// Usage : DIV_ALERTS_UI_BASE_URL=http://127.0.0.1:3093 node tests/browser/dividend-alerts.cjs <fichier-clé> [capture.png]
const fs = require('node:fs'); const assert = require('node:assert/strict');
const { loadAxe, launch } = require('./support.cjs');
const base = process.env.DIV_ALERTS_UI_BASE_URL; if (!base) throw new Error('DIV_ALERTS_UI_BASE_URL required (isolated instance).'); const key = fs.readFileSync(process.argv[2], 'utf8').trim();
(async () => {
  const browser = await launch(); const out = [];
  const setup = await browser.newContext(); const post = (url, data) => setup.request.post(`${base}/api/v1/${url}`, { data, headers: { 'X-Requested-With': 'aegis-spa' } });
  assert.equal((await post('auth/login', { api_key: key })).status(), 200);
  assert.equal((await post('alerts/rules', { name: 'Dividends', kind: 'dividend_event', ticker: 'AIR.PA', params: { horizon_days: 14, sources: 'any' } })).status(), 201);
  assert.equal((await post('alerts/evaluate', {})).status(), 200); await setup.close();
  for (const width of [1440, 390]) for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((v) => localStorage.setItem('aegis_theme', v), theme);
    assert.equal((await ctx.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
    await page.goto(`${base}/alertes`); await page.waitForLoadState('networkidle');
    const body = await page.locator('#app-main').innerText();
    assert.match(body, /Sources disagree/i); assert.match(body, /fixture:browser-check-a ?: 0\.8/i); assert.match(body, /2 distinct sources agree/i); assert.match(body, /fixture:browser-check-b\s*\n?\s*announced/i);
    await page.locator('#al-kind input[value="dividend_event"] + span').click();
    assert.ok(await page.locator('#al-div-sources').isVisible()); assert.match(await page.locator('#app-main').innerText(), /only documents from eligible sources/i); assert.doesNotMatch(await page.locator('#app-main').innerText(), /two latest available closed sessions/i);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    await loadAxe(page);
    const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id));
    if (process.argv[3] && width === 1440 && theme === 'dark') await page.screenshot({ path: process.argv[3], fullPage: false });
    out.push({ width, theme, errors, overflow, violations }); await ctx.close();
  }
  await browser.close(); console.log(JSON.stringify(out));
  if (out.some((o) => o.errors.length || o.overflow || o.violations.length)) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
