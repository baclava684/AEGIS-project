// Contrôle navigateur optionnel des pages AEGIS (instance isolée, jamais production : des ordres simulés y sont créés).
// Usage : AEGIS_UI_BASE_URL=http://127.0.0.1:3090 AEGIS_UI_OWNER_KEY=<clé de test> AXE_TOOLS_DIR=<dossier avec axe-core>
//         node tests/browser/aegis-pages.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.AEGIS_UI_BASE_URL;
const ownerKey = process.env.AEGIS_UI_OWNER_KEY;
if (!base || !ownerKey) throw new Error('AEGIS_UI_BASE_URL et AEGIS_UI_OWNER_KEY requis (instance isolée).');
const axeSource = process.env.AXE_TOOLS_DIR
  ? fs.readFileSync(createRequire(path.join(process.env.AXE_TOOLS_DIR, 'package.json')).resolve('axe-core/axe.min.js'), 'utf8')
  : null;
const PAGES = ['/', '/marche', '/decisions', '/decisions/AIR.PA', '/portefeuille', '/portefeuille/exposition', '/simulation', '/risque', '/risque/resistance', '/risque/politique', '/modeles', '/analyses', '/analyses/AIR.PA', '/previsions', '/recommandations', '/strategies', '/calendrier', '/dividendes', '/movers', '/insider', '/politique', '/cross-ref', '/recherche', '/registre', '/discord', '/rapports', '/journal', '/methode', '/acces', '/status', '/donnees', '/alertes', '/admin', '/settings', '/styleguide', '/meridien.html'];
const errors = [];
let storageState = null; // une seule connexion : la route est limitée en débit

async function session(browser, { width, theme, auth = true }) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', ...(auth ? { storageState } : {}), bypassCSP: Boolean(axeSource) });
  await context.addInitScript((t) => { localStorage.setItem('meridien_theme', t); localStorage.setItem('meridien_consent_v1', 'rejected'); }, theme);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()} ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return { context, page };
}
const settled = (page) => page.waitForFunction(() => !document.querySelector('.c-skeleton') && document.querySelector('h1'), null, { timeout: 15000 });

async function sweep(browser, options) {
  const { context, page } = await session(browser, options);
  const issues = [];
  for (const url of PAGES) {
    await page.goto(base + url);
    try { await settled(page); } catch { errors.push(`${url} : rendu inachevé (${options.width} ${options.theme})`); continue; }
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) issues.push({ url, ...options, overflow });
    if (axeSource) {
      // La barre d'état collante recouvre à moitié la ligne située au bord de l'écran : le défilement la libère, axe non.
      await page.addStyleTag({ content: '.c-footer{position:static!important}' });
      await page.evaluate(axeSource);
      const found = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, sample: v.nodes.slice(0, 2).map((n) => `${n.target.join(' ')} :: ${n.html.slice(0, 140)}`) }))));
      for (const v of found) issues.push({ url, width: options.width, theme: options.theme, ...v });
    }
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
    done.push('création du portefeuille');
  }
  const ok = await order('AIR.PA', 1);
  assert.equal(ok.order.status, 'accepted', JSON.stringify(ok));
  const big = await order('AIR.PA', 1000000);
  assert.equal(big.order.status, 'rejected', 'ordre démesuré refusé par le risque');
  await settled(page);
  await page.locator(`[data-order="${ok.order.id}"]`).click();
  await page.locator('#sim-order-detail .c-timeline li').first().waitFor();
  const [cancelled] = await Promise.all([wait('/cancel'), page.locator(`[data-cancel-order="${ok.order.id}"]`).click()]);
  assert.equal(cancelled.status(), 200);
  done.push('ordre accepté, détail, annulation, refus par le risque');

  await protect('suspend');
  const blocked = await order('AIR.PA', 1);
  assert.equal(blocked.order.status, 'rejected', 'achat refusé pendant la suspension');
  await protect('shutdown');
  await protect('resume');
  done.push('suspension, achat bloqué, arrêt, reprise');

  await page.goto(`${base}/risque/politique`);
  await page.locator('#risk-policy').locator('xpath=..').locator('summary').click();
  const field = page.locator('#rp-max_order_pct');
  const before = Number(await field.inputValue());
  await field.fill(String(before - 1));
  await page.locator('#rp-reason').fill('Contrôle navigateur');
  const [saved] = await Promise.all([wait('/risk/policy', 'PUT'), page.locator('#risk-policy button').click()]);
  assert.equal(saved.status(), 200);
  assert.equal((await context.request.put(`${base}/api/v1/risk/policy`, { data: { changes: { max_order_pct: before }, reason: 'Retour à la valeur initiale' }, headers: { 'X-Requested-With': 'meridien-spa' } })).status(), 200);
  done.push('politique de risque modifiée puis rétablie');

  await page.goto(`${base}/modeles`);
  await settled(page);
  const activate = page.locator('[data-model][data-status="simulation_active"]');
  assert.equal(await activate.count(), 1, 'seul le modèle validé propose l’activation');
  await activate.locator('xpath=ancestor::details').locator('summary').click();
  const [activated] = await Promise.all([wait('/status'), activate.click()]);
  assert.equal(activated.status(), 200);
  const list = (await (await context.request.get(`${base}/api/v1/models`)).json()).models;
  const active = list.find((m) => m.status === 'simulation_active');
  await context.request.post(`${base}/api/v1/models/${encodeURIComponent(active.id)}/status`, { data: { status: 'candidate' }, headers: { 'X-Requested-With': 'meridien-spa' } });
  done.push('activation du seul modèle validé, puis retour');
  done.push(`état final : ${await state()}`);
  await context.close();

  const anon = await session(browser, { width: 1440, theme: 'dark', auth: false });
  for (const [url, selectors] of [['/simulation', ['#sim-order', '#sim-create']], ['/risque', ['#risk-protect']], ['/risque/politique', ['#risk-policy']], ['/modeles', ['[data-model]']]]) {
    await anon.page.goto(base + url);
    await settled(anon.page);
    for (const s of selectors) assert.equal(await anon.page.locator(s).count(), 0, `${url} anonyme : ${s}`);
  }
  await anon.context.close();
  done.push('aucune commande sans session');
  return done;
}

(async () => {
  const browser = await chromium.launch();
  try {
    const login = await browser.newContext();
    assert.equal((await login.request.post(`${base}/api/v1/auth/login`, { data: { api_key: ownerKey }, headers: { 'X-Requested-With': 'meridien-spa' } })).status(), 200);
    storageState = await login.storageState();
    await login.close();
    const combos = [{ width: 1920, theme: 'dark' }, { width: 1440, theme: 'light' }, { width: 390, theme: 'dark' }, { width: 390, theme: 'light' }];
    const part = process.env.AEGIS_UI_PART; // `pages` ou `actions` pour lancer une seule partie
    const issues = [];
    // Le service limite à 600 lectures par minute et par poste : deux combinaisons à la fois, une pause entre les deux.
    const pause = () => new Promise((r) => { setTimeout(r, 45_000); });
    if (part !== 'actions') {
      issues.push(...(await Promise.all(combos.slice(0, 2).map((c) => sweep(browser, c)))).flat()); await pause();
      issues.push(...(await Promise.all(combos.slice(2).map((c) => sweep(browser, c)))).flat());
      if (part !== 'pages') await pause();
    }
    const actions = part === 'pages' ? [] : await journey(browser);
    const report = { pages: PAGES.length, combinations: combos.length, axe: Boolean(axeSource), page_errors: errors, issues, actions };
    if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 1));
    if (issues.length || errors.length) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
