// What a person does every day, and that went wrong: `EVERYDAY_UI_BASE_URL=http://127.0.0.1:3097 EVERYDAY_UI_KEY=… node tests/browser/everyday.cjs` (isolated demo instance).
// A double click made two alerts; a price of 0.0116 euro read 0.01; "airbus" in the direct access led to an error; the export of Excel in French had points; the notice kept its language.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launch, settled } = require('./support.cjs');

const base = process.env.EVERYDAY_UI_BASE_URL; const key = process.env.EVERYDAY_UI_KEY; if (!base || !key) throw new Error('EVERYDAY_UI_BASE_URL and EVERYDAY_UI_KEY required (isolated instance).');

(async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce', acceptDownloads: true });
    assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key } })).status(), 200);
    const page = await context.newPage(); const errors = []; page.on('pageerror', (err) => errors.push(err.message)); const open = async (address) => { await page.goto(base + address); await settled(page); }; const read = async (route) => (await context.request.get(base + route)).json();

    // A double click is one action.
    await open('/alertes'); await page.locator('#alert-form [name="name"]').fill('Once'); await page.locator('#alert-form [name="ticker"]').fill('AIR.PA'); await page.locator('#alert-form [type="submit"]').dblclick(); await page.waitForTimeout(600); await settled(page);
    const rules = (await read('/api/v1/alerts/rules')).rules.filter((rule) => rule.name === 'Once'); assert.equal(rules.length, 1, `${rules.length} alerts`); await context.request.fetch(`${base}/api/v1/alerts/rules/${rules[0].id}`, { method: 'DELETE', headers: { 'X-Requested-With': 'aegis-spa' } });
    console.log('ok - a double click on "Create" makes one alert');

    // The direct access: by name, by the beginning of a code, and nothing that does not exist.
    const goTo = async (words) => { await open('/methode'); await page.keyboard.press('Control+K'); await page.locator('.c-finder input').fill(words); await page.keyboard.press('Enter'); await page.waitForURL((url) => url.pathname !== '/methode', { timeout: 5000 }); await settled(page); return [new URL(page.url()).pathname, await page.locator('h1').first().innerText()]; };
    for (const words of ['airbus', 'air', 'AIR.PA', 'Airbus SE']) { const [address, title] = await goTo(words); assert.equal(address, '/analyses/AIR.PA', words); assert.match(title, /Airbus/); } assert.match((await goTo('lvmh'))[0], /MC\.PA$/);
    await open('/methode'); await page.keyboard.press('Control+K'); await page.locator('.c-finder input').fill('NOTHING.XX'); await page.waitForTimeout(200); assert.equal(await page.locator('.c-finder [data-href]').count(), 0); await page.keyboard.press('Escape'); console.log('ok - direct access: a company by its name or the beginning of its code, and only those that exist');

    // The accounts of a company: three years side by side, in words, on a computer and on a phone; and a sector inside a French sentence is in French.
    const accounts = [['FY2025', '2026-03-27', 40152e6, 5.24, 16.68, 7.41, 4588e6], ['FY2024', '2025-03-26', 38153e6, null, 16.9, 7.6, null]].map(([period, date_publication, revenue, revenue_change_pct, ebit_margin_pct, eps_today, fcf]) => ({ period, date_publication, revenue, revenue_change_pct, ebit_margin_pct, eps_today, fcf, currency: 'EUR', source: 'live:esef:EUR:DILA-1' }));
    const withAccounts = (extra) => async (route) => { const answer = await route.fetch(); await route.fulfill({ response: answer, json: { ...await answer.json(), ...extra } }); }; const card = page.locator('section', { has: page.getByRole('heading', { name: 'Published accounts' }) });
    await page.route(/\/api\/v1\/companies\/AIR\.PA$/, withAccounts({ earnings: accounts, price_to_earnings: { value: 31.83, eps: 7.41, periods: ['FY2025'], reason: null } })); await open('/analyses/AIR.PA'); let shown = await card.innerText();
    for (const part of ['The price is 31.8 times the earnings per share (year 2025).', 'Year 2025', '40.15 bn EUR', '+5.2 %', '16.7 %', '7.41 EUR', '4.59 bn EUR', 'info-financiere.gouv.fr']) assert.ok(shown.includes(part), `${part}\n${shown}`); assert.doesNotMatch(shown, /FY20|undefined|NaN|Missing/);
    await page.setViewportSize({ width: 390, height: 800 }); await open('/analyses/AIR.PA'); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the table scrolls inside its card'); await page.setViewportSize({ width: 1280, height: 900 });
    await page.unroute(/\/api\/v1\/companies\/AIR\.PA$/); await page.route(/\/api\/v1\/companies\/AIR\.PA$/, withAccounts({ earnings: [], price_to_earnings: { value: null, reason: 'no_earnings', periods: [] } })); await open('/analyses/AIR.PA'); shown = await card.innerText(); assert.match(shown, /No published accounts are recorded/); await page.unroute(/\/api\/v1\/companies\/AIR\.PA$/);
    const industry = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR', reducedMotion: 'reduce' }); await industry.addInitScript(() => localStorage.setItem('aegis_locale', 'fr-FR')); const fr = await industry.newPage(); await fr.route(/\/api\/v1\/companies\/AIR\.PA$/, async (route) => { const answer = await route.fetch(); const data = await answer.json(); data.recommendations[0].arguments_json = JSON.stringify([{ tag: 'FAIT', text: 'Company classified in the Industrials sector.' }]); await route.fulfill({ response: answer, json: data }); }); await fr.goto(`${base}/analyses/AIR.PA`); await settled(fr); const words = await fr.locator('#app-main').innerText(); assert.doesNotMatch(words, /Industrials|Health care|Consumer goods/); assert.match(words, /secteur Industrie/); await industry.close();
    console.log('ok - the published accounts are in words, and a sector is in French inside a sentence');

    // The other language is downloaded when it is asked for. Out of reach, it is said, and the page stays as it is; asked for again, it works.
    await open('/parametres'); const spoken = () => page.evaluate(() => document.documentElement.lang); const other = '**/texts.fr-FR.js*'; await page.route(other, (route) => route.abort()); await page.locator('[data-locale="fr-FR"]').click(); await page.getByText('The texts of this language could not be loaded').waitFor(); assert.equal(await spoken(), 'en');
    await page.unroute(other); await page.locator('[data-locale="fr-FR"]').click(); await page.getByRole('heading', { name: 'Paramètres', level: 1 }).waitFor(); assert.equal(await spoken(), 'fr'); await page.locator('[data-locale="en"]').click(); await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor(); await page.reload(); await settled(page); assert.equal(await spoken(), 'en');
    console.log('ok - the texts of the other language arrive when they are asked for');

    // The weekly report is read, and downloaded, in the language of the page.
    await open('/rapports'); await page.getByText('Decision table').first().waitFor(); const kept = await page.locator('#report-body').innerText(); const reader = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR', reducedMotion: 'reduce' }); await reader.addInitScript(() => localStorage.setItem('aegis_locale', 'fr-FR'));
    const report = await reader.newPage(); await report.goto(`${base}/rapports`); await settled(report); shown = await report.locator('#report-body').innerText(); assert.match(shown, /Tableau des décisions/); assert.match(shown, /Ce que je ne sais pas/); assert.doesNotMatch(shown, /Decision table|Missing data/); assert.match(kept, /What I do not know/);
    const saved = await (await reader.request.get(new URL(await report.locator('a[download]').getAttribute('href'), base).href)).text(); assert.match(saved, /^# Rapport hebdomadaire/); await reader.close();
    console.log('ok - the weekly report is in the language of the page');

    // A forecast is a range, not a figure; and a dividend belongs to a company that has a name.
    await open('/previsions'); const heads = (await page.locator('table.c-table thead').last().innerText()).split(/\t|\n/).map((head) => head.trim()); assert.ok(heads.includes('P10 – P90'), heads.join()); assert.match(await page.locator('table.c-table tbody tr').last().innerText(), /[\d,.]+ – [\d,.]+/);
    await open('/calendrier'); assert.match(await page.locator('#app-main table.c-table tbody').last().innerText(), /MC\.PA\s+LVMH/); assert.doesNotMatch(await page.locator('#app-main').innerText(), /Yahoo dividend/);
    console.log('ok - forecasts show their range, and dividends the name of the company');

    const one = (edit) => async (route) => { const answer = await route.fetch(); const data = await answer.json(); edit(data); await route.fulfill({ response: answer, json: data }); };
    // Market moves: a name under each symbol, the money exchanged, and no fall of "-0.00 %".
    const move = (ticker, name, change_pct, traded_value) => ({ ticker, name, currency: 'EUR', date: '2026-12-24', previous_date: '2026-12-23', close: 10, previous_close: 10, change_pct, volume: 8, traded_value, source: 'x', close_attested: true, dividend: null });
    await page.route(/\/api\/v1\/movers\?/, one((data) => Object.assign(data, { as_of: '2026-12-24', gainers: [move('A.PA', 'Small one', 23.33, 81)], losers: [move('B.PA', 'Large one', -0.00003, 50_200_000)], active: [], active_currency: 'EUR' }))); await open('/movers'); shown = await page.locator('#app-main').innerText();
    assert.match(shown, /A\.PA\s+Small one\s+\+23\.33 %\s+81 EUR/); assert.match(shown, /B\.PA\s+Large one\s+0\.00 %\s+50\.2M EUR/); assert.match(shown, /Most traded, in EUR/); assert.equal(await page.locator('td.t-down', { hasText: '0.00 %' }).count(), 0); await page.unroute(/\/api\/v1\/movers\?/);
    console.log('ok - market moves say who moved, and for how much money');

    // A strategy shows its stocks and their weights, and its curve.
    await open('/strategies'); const first = page.locator('#app-main details.c-details').first(); assert.equal(await first.getAttribute('open'), ''); assert.match(await first.locator('summary').first().innerText(), /: \d+ stock\(s\)$/);
    const weights = (await first.locator('tbody').first().locator('tr td:nth-child(4)').allInnerTexts()).map((text) => Number.parseFloat(text)); assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 100) < 0.6, `the weights make a whole: ${weights}`); assert.deepEqual(weights, [...weights].sort((a, b) => b - a)); assert.ok(await first.locator('.c-viz svg').count() >= 1);
    console.log('ok - a strategy shows what it holds');

    // A refused order says by how much, and what would have passed.
    await page.route(/\/api\/v1\/paper\/orders\?/, one((data) => { data.orders = [{ ...data.orders[0], id: 'pord_x', ticker: 'MC.PA', side: 'buy', type: 'market', quantity: 30, filled_quantity: 0, status: 'rejected', reason: 'risk:order_size,history', risk: { breaches: [{ rule: 'order_size', observed: 11.664, limit: 5, ok: false, missing: false }, { rule: 'position_size', observed: 10.04, limit: 10, ok: false, missing: false }, { rule: 'correlation', observed: 0.9, limit: 0.85, ok: false, missing: false }, { rule: 'liquidity', observed: 0.41, limit: 0.25, ok: false, missing: false }, { rule: 'data_source', observed: null, limit: null, ok: false, missing: false }], largest_quantity: 12 } }]; }));
    await open('/simulation'); shown = await page.locator('#app-main').innerText(); assert.match(shown, /Order size: 11\.7 %, 5\.0 % at most\s+Position size: 10\.04 %, 10\.00 % at most\s+Correlation with holdings: 0\.90, 0\.85 at most\s+Share of turnover: 0\.41 %, 0\.25 % at most\s+Price source\s+At most 12 share\(s\) would be accepted/); await page.unroute(/\/api\/v1\/paper\/orders\?/);
    console.log('ok - a refused order says by how much');

    // The portfolio beside the market, brought to the same start; nothing when the basket does not cover the same days.
    const days = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10)); let basketFrom = '2026-03-01';
    await page.route(/\/api\/v1\/paper$/, one((data) => { data.portfolio.curve = days('2026-03-02', 20).map((date, i) => ({ ...data.portfolio.curve[0], date, equity: 10_000 + i })); }));
    await page.route(/\/api\/v1\/regime$/, one((data) => { data.regime = { ...data.regime, index: days(basketFrom, 40).map((date, i) => [date, 200 + i]) }; }));
    await open('/portefeuille'); shown = await page.locator('#app-main').innerText(); assert.match(shown, /basket of reference: \+9\.45\s%/); assert.match(shown, /Basket of reference, same start/);
    basketFrom = '2026-03-12'; await page.reload(); await page.waitForSelector('#app-main h1'); await page.waitForLoadState('networkidle'); assert.doesNotMatch(await page.locator('#app-main').innerText(), /basket of reference/i);
    await page.unroute(/\/api\/v1\/paper$/); await page.unroute(/\/api\/v1\/regime$/);
    console.log('ok - the portfolio is compared with the market over the same days');

    // Names and money on the risk page, and the import of political transactions for the administrator who is signed in here.
    await open('/risque'); shown = await page.locator('#app-main').innerText(); assert.match(shown, /1-day loss[^≈]*≈ [\d,]+ EUR/i); assert.match(shown, /Gross exposure\s+[\d.]+ \/ \d+ %/);
    const riskNames = Object.values((await (await context.request.get(`${base}/api/v1/risk`)).json()).names).filter(Boolean); assert.ok(riskNames.length && riskNames.every((name) => shown.includes(name)), riskNames.join());
    await open('/politique'); await page.getByText('No disclosure: collection is off').waitFor({ timeout: 5000 }); await page.locator('#political-filters [name="search"]').fill('zzzz'); await page.locator('#political-filters button').last().click(); await page.getByText('No disclosure for this search.').waitFor({ timeout: 5000 });
    await page.locator('summary', { hasText: 'Import American transactions' }).click(); assert.ok(await page.locator('#political-json').isVisible());
    console.log('ok - the risk page names its stocks and says the loss in money');

    // On an ordinary laptop, no table hides its last column behind a sideways scroll.
    const usual = page.viewportSize(); await page.setViewportSize({ width: 1280, height: 800 }); const cut = [];
    for (const address of ['/', '/decisions', '/analyses', '/previsions', '/recommandations', '/strategies', '/portefeuille', '/simulation', '/risque', '/rapports', '/modeles', '/movers']) {
      await open(address); await page.waitForTimeout(100);
      cut.push(...await page.evaluate((where) => [...document.querySelectorAll('.c-table-wrap')].filter((x) => x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 1).map((x) => `${where} ${x.getAttribute('aria-label')} +${x.scrollWidth - x.clientWidth}`), address));
    }
    await page.setViewportSize({ width: 390, height: 800 }); await page.route(/\/api\/v1\/decisions(\?|$)/, one((data) => { for (const d of data.decisions) d.reasons = [{ code: 'evidence_negative', value: -0.49 }]; })); await open('/decisions'); await page.waitForTimeout(100);
    cut.push(...await page.evaluate(() => [...document.querySelectorAll('.c-table-wrap')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => `phone +${x.scrollWidth - x.clientWidth}`))); await page.unroute(/\/api\/v1\/decisions(\?|$)/);
    assert.deepEqual(cut, []); await page.setViewportSize(usual);
    console.log('ok - no table is cut at 1280 pixels');

    // Reasons, days and months as a person writes them; that a price is not confirmed is said, that it is, is not repeated.
    await page.route(/\/api\/v1\/decisions(\?|$)/, one((data) => { for (const d of data.decisions) d.reasons = [{ code: 'forecast_skill_not_demonstrated', value: 0.002, limit: 0.01 }, { code: 'coverage_too_low', value: 0.25, limit: 0.5 }, { code: 'risk_sector_exposure', value: 31.24, limit: 30 }]; })); await open('/decisions'); assert.match(await page.locator('#app-main').innerText(), /Model not proven: \+0\.2\s% over the reference, \+1\s% needed\s+Data are missing: coverage of 25\s%, 50\s% needed\s+Sector exposure: 31\.2 %, 30\.0 % at most/); await page.unroute(/\/api\/v1\/decisions(\?|$)/);
    await page.route('**/api/v1/overview', one((data) => { data.companies.forEach((c, i) => { c.latest_date = '2026-12-24'; c.latest_source = 'live:yahoo'; c.latest_close_verified = i !== 0; }); })); await open('/'); shown = await page.locator('#app-main').innerText();
    assert.equal((shown.match(/unverified close/g) ?? []).length, 1); assert.doesNotMatch(shown, /verified close.*verified close|2026-12-24/s); assert.match(shown, /Dec 24, 2026 · /); await page.unroute('**/api/v1/overview');
    await page.route('**/api/v1/overview', one((data) => { Object.assign(data.scorecard, { n_resolved: 0, hit_rate: null, brier_mean: null }); data.first_due = '2027-03-25'; })); await open('/'); shown = await page.locator('#app-main').innerText(); assert.match(shown, /First result expected\s+Mar 25, 2027/); assert.doesNotMatch(shown, /Mean Brier score/); await page.unroute('**/api/v1/overview');
    await open('/marche'); assert.doesNotMatch(await page.locator('.c-table-wrap[aria-label="Rates and inflation"]').innerText(), /\d{4}-\d{2}/);
    // The conclusions of a stock, one line for each day: the last one, and how many times it was computed.
    await page.route(/\/api\/v1\/decisions\/AIR\.PA/, one((data) => { const h = (as_of, state) => ({ ...data.history[0], as_of, state }); data.history = [h('2026-12-25', 'elevated_uncertainty'), h('2026-12-25', 'insufficient_information'), h('2026-12-24', 'opportunity_rejected')]; }));
    await open('/decisions/AIR.PA'); shown = await page.locator('.c-timeline').innerText(); assert.match(shown, /^Dec 25, 2026 computed 2 times\s+Elevated uncertainty\s+Dec 24, 2026\s+Opportunity rejected$/i); await page.unroute(/\/api\/v1\/decisions\/AIR\.PA/);
    // Nothing announced: last year's dates are there at once, and the quotas can be read.
    await page.route(/\/api\/v1\/dividends\?/, one((data) => { data.data = []; })); await page.route('**/api/v1/calendar', one((data) => { data.a_year_later = [{ around: '2027-04-27', ticker: 'MC.PA', name: 'LVMH', last_amount: 7.5, currency: 'EUR', last_ex_date: '2026-04-28', years: 5 }]; }));
    await open('/dividendes'); shown = await page.locator('#app-main').innerText(); assert.match(shown, /Apr 27, 2027\s+MC\.PA\s+LVMH\s+7\.50 EUR\s+Apr 28, 2026\s+5/); assert.doesNotMatch(shown, /record date/i); await page.unroute(/\/api\/v1\/dividends\?/); await page.unroute('**/api/v1/calendar');
    await open('/donnees'); shown = await page.locator('.c-table-wrap[aria-label="Data providers"]').innerText(); assert.match(shown, /\d+\/\d+ a minute · \d+\/\d+ a day/); assert.doesNotMatch(shown, /\d+m · /);
    // "Bullish" is a description: said so on the first page until the study finds that it tells what follows.
    let trend = 'rejected'; await page.route(/\/api\/v1\/regime$/, one((data) => { data.regime = { ...data.regime, regime: 'bull' }; data.validation = [{ name: 'aegis-regime-trend', status: trend }]; })); const caveat = page.getByText('this trend does not tell what comes next');
    await open('/'); await caveat.waitFor({ timeout: 5000 }); trend = 'validated'; await page.reload(); await page.waitForSelector('#app-main h1'); await page.waitForLoadState('networkidle'); assert.equal(await caveat.count(), 0); await page.unroute(/\/api\/v1\/regime$/);
    // Data that a newer version has used: said on every page.
    await page.route('**/health', one((data) => { data.newer_database = true; })); await open('/risque'); await page.locator('#degraded-banner-text', { hasText: 'newer version of AEGIS' }).waitFor({ timeout: 5000 }); await page.unroute('**/health');
    // The version, and what has changed, in the language of the page.
    await open('/status'); assert.equal(await page.getByRole('link', { name: 'What is new' }).getAttribute('href'), 'https://github.com/baclava684/AEGIS-project/blob/stable/docs/WHATS-NEW.md');
    // A source that is down is named, on the first page as elsewhere.
    await page.route('**/api/v1/command-center', one((data) => { data.alerts = [{ code: 'sources_down', level: 'warning', detail: 'quotes_primary, news_rss_1, quotes_fallback, macro_ecb' }]; })); await open('/'); await page.getByText('First source of prices, News feed 1, Yahoo Finance, ECB').waitFor({ timeout: 5000 }); await page.unroute('**/api/v1/command-center');
    // The report, read as a page: tags and dates; its codes stay as they are.
    await page.route(/\/api\/v1\/reports\?/, one((data) => { data.reports[0].markdown = '## 1. Highlight\n\n[FACT] From 2026-12-18 to 2026-12-24, over 2026-11.\n\n- 2026-12-21 — news\n- `NEWS--2026-12-21--x.md` and [FACT] later, fc_2026-12-21_X\n\n| Due |\n|---|\n| 2027-03-25 |'; })); await open('/rapports');
    shown = await page.locator('#report-body').innerText(); assert.match(shown, /^1\. Highlight\s+Fact From Dec 18, 2026 to Dec 24, 2026, over Nov 2026\.\s+Dec 21, 2026 — news\s+NEWS--2026-12-21--x\.md and \[FACT\] later, fc_2026-12-21_X\s+Due\s+Mar 25, 2027$/); assert.equal(await page.locator('#report-body .c-chip--fait').count(), 1); await page.unroute(/\/api\/v1\/reports\?/);
    console.log('ok - reasons and dates are in words');

    // The page of a company too, and the state in the hypothesis is the one of the stock, not of the market.
    const state = 'A “neutral” market is assumed over the 3M horizon; current state of this stock: stress (high volatility or drawdown above 20%).';
    const reader2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR', reducedMotion: 'reduce' }); await reader2.addInitScript(() => localStorage.setItem('aegis_locale', 'fr-FR')); const stockPage = await reader2.newPage(); await stockPage.route(/\/api\/v1\/companies\/AIR\.PA$/, one((data) => { Object.assign(data, { day_change_pct: 1.25, week_change_pct: -3 }); data.recommendations[0].arguments_json = JSON.stringify([{ tag: 'HYPOTHÈSE', text: state }]); }));
    await stockPage.goto(`${base}/analyses/AIR.PA`); await settled(stockPage); shown = await stockPage.locator('#app-main').innerText(); assert.match(shown, /Séance \+1,25 % · Semaine -3,00 %/); assert.match(shown, /On suppose un marché « neutre » pendant l’échéance de 3 mois ; état actuel de ce titre : stress \(forte volatilité, ou baisse de plus de 20 % depuis le plus haut\)\./); await reader2.close();
    console.log('ok - the page of a company says what its price did, and speaks of its own state');

    // The home page gives the change of the session and of the week, with a dash when it is not known.
    await page.route('**/api/v1/overview', withAccounts({ companies: [{ ticker: 'A.PA', name: 'A', sector: 'Industrie', currency: 'EUR', latest_close: 10, latest_date: '2026-12-24', latest_source: 'x', latest_close_verified: false, day_change_pct: -1.5, week_change_pct: null, latest_p50: null, latest_action: null }] })); await open('/'); const line = page.locator('.c-dashboard-table tbody tr'); assert.equal(await line.count(), 1);
    assert.deepEqual(await line.locator('[data-label="Session"], [data-label="Week"]').allInnerTexts(), ['-1.50 %', '—']); assert.match(await line.locator('[data-label="Session"]').getAttribute('class'), /t-down/); await page.unroute('**/api/v1/overview');
    console.log('ok - the home page says what the price of each stock did');

    // The home page gives the official releases of the followed companies, in the language of the page, with their document; nothing when there is none.
    await open('/'); assert.equal(await page.getByRole('heading', { name: 'Releases of the followed companies' }).count(), 0, 'the demo has none'); const said = (title) => [{ ticker: 'AIR.PA', date: '2026-12-22', title, url: 'https://fr.ftp.opendatasoft.com/a.pdf' }, { ticker: 'SAF.PA', date: '2026-12-21', title: '<b>Bold</b>', url: 'http://elsewhere.example/a.pdf' }];
    await page.route('**/api/v1/overview', withAccounts({ releases: { en: said('Airbus buys a company'), 'fr-FR': said('Airbus achète une société') } })); await open('/'); const releases = page.locator('section', { has: page.getByRole('heading', { name: 'Releases of the followed companies' }) }); shown = await releases.innerText();
    assert.match(shown, /AIR\.PA · [\s\S]*Airbus buys a company/); assert.ok(shown.includes('<b>Bold</b>'), 'a title is a text'); assert.equal(await releases.locator('a[href^="http"]').count(), 1, 'an address without https is not a link'); assert.doesNotMatch(await page.locator('#app-main').innerText(), /unchecked/); await page.unroute('**/api/v1/overview');
    console.log('ok - the home page gives the releases of the followed companies');

    // A share of a few thousandths of a euro.
    const small = (value) => (value === null ? null : Number((value / 20_000).toPrecision(3))); const shrink = (row) => ({ ...row, ...Object.fromEntries(['open', 'high', 'low', 'close', 'p10', 'p50', 'p90', 'reference_price'].filter((name) => name in row).map((name) => [name, small(row[name])])) });
    await page.route('**/api/v1/companies/AIR.PA**', async (route) => { const answer = await route.fetch(); const data = await answer.json(); for (const list of ['quotes', 'forecasts', 'bars']) if (data[list]) data[list] = data[list].map(shrink); return route.fulfill({ response: answer, json: data }); });
    await open('/analyses/AIR.PA'); await page.locator('[data-chart-canvas] canvas').first().waitFor(); const text = await page.locator('#app-main').innerText(); const close = (await read('/api/v1/companies/AIR.PA')).quotes[0].close; assert.ok(text.includes(`${small(close)} EUR`), `${small(close)}: ${text.slice(0, 200)}`); assert.doesNotMatch(text, /\b0\.0[01] EUR/); assert.match(await page.locator('[data-chart-legend]').innerText(), /C 0\.0\d{3}/);
    await page.unroute('**/api/v1/companies/AIR.PA**'); console.log(`ok - a share of ${small(close)} euro is not shown as ${small(close).toFixed(2)}`);

    // The files hold what the page shows, in the numbers of Excel in French.
    const file = async (address, label, format) => { await open(address); const table = page.locator('table.c-table').first(); await table.waitFor(); const wait = page.waitForEvent('download'); await page.getByRole('button', { name: format }).first().click(); return { label, text: fs.readFileSync(await (await wait).path(), 'utf8') }; };
    const decisions = await file('/decisions', 'decisions', /Excel/); assert.match(decisions.text, /;-?\d+,\d+/, 'a decimal comma'); assert.doesNotMatch(decisions.text, /;-?\d+\.\d+[;\r]/, decisions.text.slice(0, 300)); const overview = await file('/', 'overview', /CSV/); assert.doesNotMatch(overview.text, /[A-Z]{3}\d{4}-\d{2}-\d{2}/, 'the price and its date are apart'); console.log('ok - exports: a decimal comma for Excel, and one line for each thing in a cell');

    // The language changes everywhere, and the header knows when the session has ended.
    await open('/parametres'); const [notice, footer] = [page.locator('#degraded-banner-text'), page.locator('#footer-health')]; const before = [await notice.innerText(), await footer.innerText()]; await page.locator('[data-locale="fr-FR"]').click(); await page.waitForFunction(([a, b]) => document.getElementById('degraded-banner-text').innerText !== a && document.getElementById('footer-health').innerText !== b, before, { timeout: 5000 });
    assert.match(await page.locator('#session-badge').innerText(), /Session/); await page.locator('[data-locale="en"]').click(); await page.waitForFunction((a) => document.getElementById('degraded-banner-text').innerText === a, before[0], { timeout: 5000 });
    await open('/alertes'); const badge = page.locator('#session-badge'); const signedIn = await badge.innerText(); await context.request.post(`${base}/api/v1/auth/logout`, { headers: { 'X-Requested-With': 'aegis-spa' } }); await page.locator('#alerts-evaluate').click(); await page.waitForFunction((a) => document.getElementById('session-badge').textContent !== a, signedIn, { timeout: 5000 });
    assert.deepEqual(errors, []); console.log('ok - the notice, the footer and the session follow the language and the end of the session');
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
