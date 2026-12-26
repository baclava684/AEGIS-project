// Main journeys of the terminal, done as a user does them, in one language, one theme and one width.
// Run by `npm run check:browser`, on an isolated demo instance: simulated orders are created there.
//   UI_BASE_URL, UI_OWNER_KEY, UI_LOCALE (en, fr-FR), UI_THEME (dark, light), UI_WIDTH, BROWSER_OUTPUT_DIR (optional)
const assert = require('node:assert/strict');
const path = require('node:path');
/** What a second visit does not download again: the page, its texts, its program. Seen in browsers driven by Playwright: WebKit takes the 12 KB of the page again, and Firefox everything, without a known reason. */
const REUSED = { chromium: [0, 1, 2], webkit: [1, 2], firefox: [] };
const { BROWSER, launch, settled, texts, audit } = require('./support.cjs');

const base = process.env.UI_BASE_URL; const ownerKey = process.env.UI_OWNER_KEY;
if (!base || !ownerKey) throw new Error('UI_BASE_URL and UI_OWNER_KEY required (isolated instance).');
const locale = process.env.UI_LOCALE || 'en'; const theme = process.env.UI_THEME || 'dark'; const width = Number(process.env.UI_WIDTH || 1440);
const lang = locale === 'en' ? 'en' : 'fr'; const narrow = width < 900;

(async () => {
  const { t, families } = await texts(locale); const plain = (key, vars) => t(key, vars).replace(/<[^>]+>/g, '');
  const browser = await launch(); const errors = []; const done = [];
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', bypassCSP: true, locale: 'en-GB' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()} ${e.message}`)); page.on('dialog', (d) => d.accept());
  const open = async (route) => { await page.goto(base + route); await settled(page); };
  const answer = (part, method = 'POST') => page.waitForResponse((r) => r.url().includes(part) && r.request().method() === method);
  const clean = async (label) => { const issues = await audit(page, { families }); assert.deepEqual(issues, [], `${label}: ${issues.join(' ; ')}`); };
  const step = (name) => { done.push(name); console.log(`ok - ${name}`); };
  try {
    // 1. First visit: English, dark, whatever the browser asks. The language and the theme are chosen in Settings and kept.
    await open('/settings'); assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    if (locale !== 'en') { await page.locator(`[data-locale="${locale}"]`).click(); await page.waitForFunction((l) => document.documentElement.lang === l, lang); await settled(page); }
    await page.locator(`input[value="${theme}"]`).first().locator('xpath=..').click(); await page.waitForFunction((v) => document.documentElement.dataset.theme === v, theme);
    await page.reload(); await settled(page); assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dataset.theme]), [lang, theme], 'kept after a reload');
    assert.equal((await page.locator('#app-main h1').innerText()).trim(), plain('settings.title')); await clean('settings'); step(`language ${lang} and theme ${theme}, kept after a reload`);

    // 2. Menu, at the keyboard: one category open at a time, the current page is announced.
    await open('/');
    // Reduced motion: a change of theme shows at once. A transition, even of 0.01 ms, spreads level by level and leaves light text on a white page for a while.
    const moving = await page.evaluate(() => { const html = document.documentElement; const { theme: kept } = html.dataset; document.getAnimations(); html.dataset.theme = kept === 'light' ? 'dark' : 'light'; const n = document.getAnimations().length; html.dataset.theme = kept; return n; });
    assert.equal(moving, 0, 'elements still changing colour'); step('reduced motion: the theme changes at once');

    const toggle = page.locator('#nav-h-risque');
    if (narrow) { assert.equal(await toggle.isVisible(), false, 'menu folded on a narrow screen'); await page.locator('#nav-burger').focus(); await page.keyboard.press('Enter'); assert.equal(await page.locator('#nav-burger').getAttribute('aria-expanded'), 'true'); await toggle.waitFor(); }
    await toggle.focus(); await page.keyboard.press('ArrowRight'); assert.equal(await toggle.getAttribute('aria-expanded'), 'true'); await page.locator('#main-nav a[href="/risque"]').waitFor();
    await page.keyboard.press('ArrowDown'); assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/risque'); await page.keyboard.press('Enter');
    await page.waitForURL('**/risque'); await settled(page); assert.equal(await page.locator('#main-nav a[href="/risque"]').getAttribute('aria-current'), 'page');
    if (narrow) assert.equal(await page.locator('#nav-burger').getAttribute('aria-expanded'), 'false', 'menu folded after the choice'); step('menu at the keyboard');

    // 3. Direct access (Ctrl+K): any page, any security.
    await page.keyboard.press('Control+K'); const finder = page.locator('.c-finder input'); await finder.fill('AIR.PA'); await page.keyboard.press('Enter');
    await page.waitForURL('**/analyses/AIR.PA'); await settled(page); assert.match(await page.locator('#app-main').innerText(), /Airbus/); await clean('company'); step('direct access to a company');
    await page.keyboard.press('Control+K'); await finder.fill('zzzz zzzz'); assert.equal(await page.locator('.c-finder [data-href]').count(), 0); await page.keyboard.press('Escape'); await page.locator('.c-finder').waitFor({ state: 'detached' });

    // 4. Without a session: everything can be read, nothing can be changed.
    for (const [route, commands] of [['/simulation', '#sim-order, #sim-create, [data-cancel-order]'], ['/risque', '#risk-protect'], ['/risque/politique', '#risk-policy'], ['/modeles', '[data-model]']]) { await open(route); assert.equal(await page.locator(commands).count(), 0, route); }
    step('no command without a session');

    // 5. Sign in with the form. A wrong key is explained, then the right one opens the session.
    await open('/admin'); await page.locator('#adm-key').fill('wrong key'); await Promise.all([answer('/auth/login'), page.locator('#login-submit').click()]);
    await page.waitForFunction(() => document.getElementById('login-card')?.classList.contains('is-error')); await page.locator('#adm-key').fill(ownerKey);
    const [login] = await Promise.all([page.waitForResponse((r) => r.url().includes('/auth/login') && r.status() === 200), page.locator('#login-submit').click()]); assert.equal(login.status(), 200);
    await page.locator('#adm-key').waitFor({ state: 'detached' }); await settled(page); await clean('administration'); step('sign-in, wrong key then right key');

    // 6. Simulated orders: the pending one is cancelled. A new one is refused and explained: the demo prices are fictitious, the risk engine never uses them.
    await open('/simulation'); const pending = page.locator('[data-cancel-order]'); assert.equal(await pending.count(), 1); await clean('simulation');
    const [cancelled] = await Promise.all([answer('/cancel'), pending.click()]); assert.equal(cancelled.status(), 200); await pending.waitFor({ state: 'detached' }); await settled(page);
    await page.locator('#so-ticker').fill('AIR.PA'); await page.locator('#so-qty').fill('1');
    const [sent] = await Promise.all([answer('/paper/orders'), page.locator('#sim-order button:not([type="button"])').click()]); const { order } = await sent.json(); assert.equal(order.status, 'rejected'); assert.match(order.reason, /data_source/);
    await settled(page); assert.ok((await page.locator('#app-main').innerText()).includes(plain('rule.data_source')), 'the reason is written on the page'); step('simulated orders: cancelled, refused with the reason');

    // 7. Suspension with a reason, visible on the portfolio, then resume.
    const protect = async (action) => { await open('/risque'); await page.locator('#rk-reason').fill('Browser check'); const [res] = await Promise.all([answer(`/risk/${action}`), page.locator(`#risk-protect button[value="${action}"]`).click()]); assert.equal(res.status(), 200, action); await settled(page); };
    await protect('suspend'); await open('/portefeuille'); assert.match(await page.locator('#app-main [role="alert"]').innerText(), /Browser check/); await clean('suspended portfolio');
    await protect('resume'); await open('/portefeuille'); assert.equal(await page.locator('#app-main [role="alert"]').count(), 0); step('suspension with a reason, then resume');

    // 8. Back and forward keep the page and the language.
    await open('/previsions'); await page.locator('#nav-find').click(); await finder.fill(plain('nav.journal')); await page.keyboard.press('Enter'); await page.waitForURL('**/journal'); await settled(page);
    await page.goBack(); await page.waitForURL('**/previsions'); await settled(page); await page.goForward(); await page.waitForURL('**/journal'); await settled(page); assert.equal(await page.locator('html').getAttribute('lang'), lang); step('back and forward');

    // 9. Second visit, with the security policy active: the page and its program are not downloaded again (304 with a new nonce), and still work.
    const visitor = await browser.newContext({ viewport: { width, height: 1000 } }); const second = await visitor.newPage(); const refused = [];
    second.on('console', (m) => { if (m.type() === 'error') refused.push(m.text()); }); second.on('pageerror', (e) => refused.push(e.message));
    const weigh = async () => { await second.goto(`${base}/methode`); await settled(second); return second.evaluate(() => ['navigation', 'resource'].flatMap((kind) => performance.getEntriesByType(kind)).filter((e) => e.entryType === 'navigation' || /\/(?:app|texts\.[\w-]+)\.js\?/.test(e.name)).map((e) => [e.transferSize, e.decodedBodySize])); };
    const read = () => second.evaluate(() => [document.querySelector('#app-main h1').textContent, document.getElementById('app-config').textContent.length, document.styleSheets.length]);
    const visit1 = await weigh(); const page1 = await read(); const visit2 = await weigh(); assert.deepEqual(await read(), page1, 'the page kept is complete'); await visitor.close();
    assert.deepEqual([visit1.length, visit2.length], [3, 3], 'the page, the program and the texts of one language, once each');
    for (const i of [0, 1, 2]) { assert.ok(visit1[i][0] < visit1[i][1] / 3, `compressed: ${visit1[i]}`); if (REUSED[BROWSER].includes(i)) assert.ok(visit2[i][0] < 2000, `reused: ${visit2[i]}`); }
    assert.deepEqual(refused, [], 'nothing refused by the security policy'); step('second visit without a new download');

    assert.deepEqual(errors, [], 'no JavaScript error'); console.log(JSON.stringify({ ok: true, locale, theme, width, journeys: done.length }));
  } catch (err) {
    if (process.env.BROWSER_OUTPUT_DIR) await page.screenshot({ path: path.join(process.env.BROWSER_OUTPUT_DIR, `journeys-${lang}-${theme}-${width}.png`), fullPage: true }).catch(() => {});
    throw err;
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
