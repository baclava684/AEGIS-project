// An action that takes time, and a person who goes to another page meanwhile: `LEAVING_UI_BASE_URL=http://127.0.0.1:3097 LEAVING_UI_KEY=… node tests/browser/leaving.cjs` (isolated demo instance).
// The end of an analysis, of a report or of a check of the alerts drew its own page again, under the address of the page they had gone to. The writes are held, then answered here: nothing is written.
const assert = require('node:assert/strict');
const { launch, settled } = require('./support.cjs');

const base = process.env.LEAVING_UI_BASE_URL; const key = process.env.LEAVING_UI_KEY; if (!base || !key) throw new Error('LEAVING_UI_BASE_URL and LEAVING_UI_KEY required (isolated instance).');
const ACTIONS = [
  ['/analyses/AIR.PA', '#run-analysis-btn', {}],
  ['/rapports', '#gen-rep-btn', {}],
  ['/alertes', '#alerts-evaluate', { report: { triggered: 0, checked: 0, skipped: { insufficient_data: 0, stale_observation: 0, session_not_closed: 0 } } }],
  ['/decisions', '#decisions-refresh', { as_of: '2026-12-24', decisions: 8 }],
];

(async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key } })).status(), 200);
    const page = await context.newPage(); const errors = []; page.on('pageerror', (err) => errors.push(err.message));
    let answer = null; let release = () => {}; let onHeld = () => {};
    /** The answer is held. Firefox announces a request before it is: released then, it stayed held for ever. */
    const holding = () => new Promise((resolve) => { onHeld = resolve; });
    await page.route('**/api/v1/**', async (route) => {
      if (route.request().method() === 'GET' || !answer) return route.continue();
      await new Promise((resolve) => { release = resolve; onHeld(); });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
    });
    const heading = () => page.locator('h1').first().innerText(); const toast = page.locator('#app-toast');
    const seen = [];
    for (const [address, button, body] of ACTIONS) {
      answer = null; await page.goto(base + address); await settled(page); const own = await heading(); answer = body;
      const held = holding(); await page.locator(button).click(); await held;
      await page.locator('#main-nav a[href="/methode"]').evaluate((link) => link.click()); await settled(page); const other = await heading(); assert.notEqual(other, own);
      release(); await toast.filter({ hasText: /\S/ }).waitFor(); await page.waitForTimeout(700);
      assert.equal(await heading(), other, `${address}: its end does not bring the person back`); assert.equal(new URL(page.url()).pathname, '/methode');
      const said = await toast.innerText(); assert.ok(!/undefined|NaN|null/.test(said), `${address}: ${said}`); seen.push(said);
    }
    console.log(`ok - ${ACTIONS.length} actions finished on another page, which stays: ${seen.map((x) => `"${x.slice(0, 40)}"`).join(', ')}`);

    // Still there, or back there: the page shows the result of the action.
    answer = null; await page.goto(`${base}/rapports`); await settled(page); answer = {}; const reads = page.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/v1\/reports/.test(r.url()));
    const held = holding(); await page.locator('#gen-rep-btn').click(); await held; release(); await reads; await settled(page); console.log('ok - on its own page, an action still draws the page again');

    // The name of the page is in the tab and in the history.
    answer = null; const titles = []; for (const address of ['/', '/analyses', '/analyses/AIR.PA', '/status', '/no-such-page', '/analyses/%']) { await page.goto(base + address); await page.waitForFunction(() => document.documentElement.dataset.ready === '1'); titles.push(await page.title()); }
    assert.equal(new Set(titles).size, titles.length, titles.join(' | ')); assert.match(titles[2], /^AIR\.PA · /); await page.goBack(); await page.waitForFunction((title) => document.title === title, titles[4]);
    console.log(`ok - each page has its own title: ${titles.slice(0, 4).join(' | ')}`);

    // Something else answers at this address: said in words, not as a figure that is missing from an object.
    await page.unroute('**/api/v1/**'); await page.route('**/api/v1/decisions*', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>Sign in to the network</html>' }));
    await page.goto(`${base}/decisions`); await page.waitForFunction(() => document.documentElement.dataset.ready === '1'); const text = await page.locator('#app-main').innerText(); assert.match(text, /does not come from AEGIS/); assert.doesNotMatch(text, /undefined|Cannot read/);
    assert.deepEqual(errors, []); console.log('ok - an answer that is not from AEGIS is said as such');
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
