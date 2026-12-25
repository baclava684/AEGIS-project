// Contrôle navigateur optionnel des pages AEGIS (instance isolée, jamais production : des ordres simulés y sont créés).
// Usage : AEGIS_UI_BASE_URL=http://127.0.0.1:3090 AEGIS_UI_OWNER_KEY=<clé de test>
//         node tests/browser/aegis-pages.cjs [rapport.json]
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { audit, launch, settled, texts } = require('./support.cjs');

const base = process.env.AEGIS_UI_BASE_URL;
const ownerKey = process.env.AEGIS_UI_OWNER_KEY;
if (!base || !ownerKey) throw new Error('AEGIS_UI_BASE_URL and AEGIS_UI_OWNER_KEY required (isolated instance).');
const PAGES = ['/', '/marche', '/decisions', '/decisions/AIR.PA', '/portefeuille', '/portefeuille/exposition', '/simulation', '/risque', '/risque/resistance', '/risque/politique', '/modeles', '/analyses', '/analyses/AIR.PA', '/previsions', '/recommandations', '/strategies', '/calendrier', '/dividendes', '/movers', '/insider', '/politique', '/cross-ref', '/recherche', '/registre', '/discord', '/rapports', '/journal', '/methode', '/acces', '/status', '/donnees', '/alertes', '/admin', '/settings', '/styleguide', '/aegis.html'];
const errors = [];
let storageState = null; // une seule connexion : la route est limitée en débit

async function session(browser, { width, theme, auth = true, locale = 'en' }) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', ...(auth ? { storageState } : {}), bypassCSP: true });
  await context.addInitScript(([t, l]) => { localStorage.setItem('aegis_theme', t); localStorage.setItem('aegis_locale', l); localStorage.setItem('aegis_consent_v1', 'rejected'); }, [theme, locale]);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()} ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return { context, page };
}
/** Names that a page shows or that a screen reader says, when they are the internal code of a text (`settings.accent.gold`) instead of the text. */
const rawCodes = (page) => page.evaluate(() => {
  const code = /^[a-z][a-zA-Z]*(\.[a-zA-Z][a-zA-Z0-9_-]*)+$/;
  const names = [...document.querySelectorAll('main *')].filter((e) => !e.closest('code, pre, .t-mono, [hidden]'))
    .flatMap((e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('placeholder'), ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim())]);
  return [...new Set(names)].filter((name) => name && code.test(name) && !/\.(md|js|json|csv|com|org|fr|eu)$/.test(name));
});
async function sweep(browser, options) {
  const { context, page } = await session(browser, options);
  // The demonstration has no indicator in the calendar; the real ones have the long address of a source, that must not widen the page.
  await context.route('**/api/v1/calendar', async (call) => {
    const response = await call.fetch();
    const body = await response.json();
    body.macro.push({ indicator: 'AAA sovereign yield 10Y euro area', period: '2026-11-30', severity: 0.85, source: 'ecb_data_portal:YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y', value: 2.88, unit: '%' });
    await call.fulfill({ response, json: body });
  });
  const { families } = await texts(options.locale);
  const issues = [];
  for (const url of PAGES) {
    const response = await page.goto(base + url);
    if (response.status() !== 200) issues.push({ url, ...options, issues: [`HTTP ${response.status()}`] });
    try { await settled(page); } catch { errors.push(`${url}: rendering not finished (${options.width} ${options.theme} ${options.locale})`); continue; }
    const found = await audit(page, { families });
    for (const name of await rawCodes(page)) found.push(`internal code shown as a name: ${name}`);
    const link = page.locator(`#main-nav a[href="${url}"]`);
    if (await link.count() && await link.first().getAttribute('aria-current') !== 'page') found.push('current page not announced in the menu');
    if (url !== '/aegis.html' && await page.locator('html').getAttribute('lang') !== (options.locale === 'en' ? 'en' : 'fr')) found.push('wrong language');
    if (found.length) issues.push({ url, ...options, issues: found });
  }
  await context.close();
  return issues;
}

async function journey(browser) {
  const { context, page } = await session(browser, { width: 1440, theme: 'dark' });
  const wait = (part, method = 'POST') => page.waitForResponse((r) => r.url().includes(part) && r.request().method() === method);
  const order = async (ticker, qty) => {
    await page.goto(`${base}/simulation`);
    await page.locator('#so-ticker').fill(ticker);
    await page.locator('#so-qty').fill(String(qty));
    const [res] = await Promise.all([wait('/paper/orders'), page.locator('#sim-order button:not([type="button"])').click()]);
    return res.json();
  };
  const protect = async (action) => {
    await page.goto(`${base}/risque`);
    await page.locator('#rk-reason').fill('Contrôle navigateur');
    const [res] = await Promise.all([wait(`/risk/${action}`), page.locator(`#risk-protect button[value="${action}"]`).click()]);
    assert.equal(res.status(), 200, action);
    await settled(page);
  };
  const state = async () => (await (await context.request.get(`${base}/api/v1/risk`)).json()).protection?.state ?? null;
  const done = [];

  await page.goto(`${base}/simulation`);
  await settled(page);
  if (await page.locator('#sim-create').count()) {
    await Promise.all([wait('/paper/portfolio'), page.locator('#sim-create button').click()]);
    done.push('portfolio created');
  }
  const ok = await order('AIR.PA', 1);
  assert.equal(ok.order.status, 'accepted', JSON.stringify(ok));
  const big = await order('AIR.PA', 1000000);
  assert.equal(big.order.status, 'rejected', 'oversized order rejected by risk');
  await settled(page);
  await page.locator(`[data-order="${ok.order.id}"]`).click();
  await page.locator('#sim-order-detail .c-timeline li').first().waitFor();
  const [cancelled] = await Promise.all([wait('/cancel'), page.locator(`[data-cancel-order="${ok.order.id}"]`).click()]);
  assert.equal(cancelled.status(), 200);
  done.push('order accepted, detail, cancellation, risk rejection');

  await protect('suspend');
  const blocked = await order('AIR.PA', 1);
  assert.equal(blocked.order.status, 'rejected', 'buy rejected during suspension');
  await protect('shutdown');
  await protect('resume');
  done.push('suspension, buy blocked, shutdown, resume');

  await page.goto(`${base}/risque/politique`);
  await page.locator('#risk-policy').locator('xpath=..').locator('summary').click();
  const field = page.locator('#rp-max_order_pct');
  const before = Number(await field.inputValue());
  await field.fill(String(before - 1));
  await page.locator('#rp-reason').fill('Contrôle navigateur');
  const [saved] = await Promise.all([wait('/risk/policy', 'PUT'), page.locator('#risk-policy button').click()]);
  assert.equal(saved.status(), 200);
  assert.equal((await context.request.put(`${base}/api/v1/risk/policy`, { data: { changes: { max_order_pct: before }, reason: 'Retour à la valeur initiale' }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
  done.push('risk policy changed then restored');

  await page.goto(`${base}/modeles`);
  await settled(page);
  const activate = page.locator('[data-model][data-status="simulation_active"]');
  assert.equal(await activate.count(), 1, 'only the validated model offers activation');
  await activate.locator('xpath=ancestor::details').locator('summary').click();
  const [activated] = await Promise.all([wait('/status'), activate.click()]);
  assert.equal(activated.status(), 200);
  const list = (await (await context.request.get(`${base}/api/v1/models`)).json()).models;
  const active = list.find((m) => m.status === 'simulation_active');
  await context.request.post(`${base}/api/v1/models/${encodeURIComponent(active.id)}/status`, { data: { status: 'candidate' }, headers: { 'X-Requested-With': 'aegis-spa' } });
  done.push('activation of the only validated model, then revert');
  done.push(`final state: ${await state()}`);
  await context.close();

  const anon = await session(browser, { width: 1440, theme: 'dark', auth: false });
  for (const [url, selectors] of [['/simulation', ['#sim-order', '#sim-create']], ['/risque', ['#risk-protect']], ['/risque/politique', ['#risk-policy']], ['/modeles', ['[data-model]']]]) {
    await anon.page.goto(base + url);
    await settled(anon.page);
    for (const s of selectors) assert.equal(await anon.page.locator(s).count(), 0, `${url} anonymous: ${s}`);
  }
  await anon.context.close();
  done.push('no command without a session');
  return done;
}

(async () => {
  const browser = await launch();
  try {
    const login = await browser.newContext();
    assert.equal((await login.request.post(`${base}/api/v1/auth/login`, { data: { api_key: ownerKey }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
    storageState = await login.storageState();
    await login.close();
    const part = process.env.AEGIS_UI_PART; // `pages` ou `actions` pour lancer une seule partie
    // Une combinaison par exécution : le service limite à 600 lectures par minute et par poste. `auth` : visiteur ou propriétaire.
    const combo = { width: Number(process.env.UI_WIDTH || 1440), theme: process.env.UI_THEME || 'dark', locale: process.env.UI_LOCALE || 'en', auth: process.env.UI_VISITOR !== '1' };
    const issues = part === 'actions' ? [] : await sweep(browser, combo);
    const actions = part === 'pages' ? [] : await journey(browser);
    const report = { pages: PAGES.length, combination: combo, page_errors: errors, issues, actions };
    if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 1));
    if (issues.length || errors.length) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
