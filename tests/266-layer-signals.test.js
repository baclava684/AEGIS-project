import test from 'node:test';
import assert from 'node:assert/strict';
import { LAYER_SIGNALS, weighLayer } from '../src/engine/pipeline/layers.js';
import { loadInputs } from '../src/engine/pipeline/inputs.js';
import { latestDividend } from '../src/engine/dividends.js';
import { proposeStrategy } from '../src/engine/strategies.js';
import { addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const signalOf = Object.fromEntries(LAYER_SIGNALS);
const run = { ticker: 'A.PA', company: { currency: 'EUR', sector: 'Energy' }, today: '2026-12-10', nowIso: NOW.toISOString(), nowMs: NOW.getTime(), now: NOW, timezone: 'Europe/Paris' };
const before = (days) => new Date(NOW.getTime() - days * 864e5).toISOString();
const near = (seen, expected, label) => assert.ok(Math.abs(seen - expected) < 1e-9, `${label ?? ''} ${seen}, expected ${expected}`);

/** `[days before today, amount, more]` */
function withDividends(t, payments) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA');
  payments.forEach(([days, amount, { source = 'live:yahoo-dividends', label = 'x', currency = 'EUR', status = 'unknown', created = '2026-01-01T00:00:00Z' } = {}], i) => db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated)
    VALUES (?, 'A.PA', 2026, ?, ?, ?, ?, ?, ?, ?, ?)`).run(`d${i}`, `${label}${i}`, amount, before(days).slice(0, 10), currency, status, source, created, before(5)));
  const latestDiv = { id: 'd0', amount: 1, currency: 'EUR', ex_date: '2026-06-01', announce_date: null, updated: before(5), yield_pct: null };
  return signalOf.dividendes({ db, run, market: { refPrice: 100 }, inputs: { latestDiv } });
}

test('Dividend layer: the yield is that of the Dividends page, neither cancelled payments nor the same one twice', (t) => {
  const direction = (payments) => withDividends(t, payments)?.direction ?? null;
  near(direction([[24, 2], [364, 1.5]]), 0.5, 'two payments, 3.5 %');
  near(direction([[23, 3.5], [364, 3.4]]), 0.5, 'a yearly dividend paid earlier than the year before: once');
  near(direction([[23, 3.5], [364, 0.9]]), 0.5, 'the same, with another amount');
  for (const count of [12, 13]) near(direction(Array.from({ length: count }, (_, i) => [1 + i * 30.2, 3.5 / 12])), 0.5, `${count} monthly payments: a year of them`);
  near(direction([[23, 0.5], [115, 1], [205, 1], [296, 1], [364, 0.5]]), 0.5, 'five quarterly payments: four');
  near(direction([[23, 0.5], [205, 3], [364, 0.4]]), 0.5, 'three half-yearly payments: two');
  near(direction([[20, 3.5], [365, 1], [366, 1]]), 0.5, 'a year, to the day');
  near(direction([[10, 3.5], [100, 2, { source: 'seed:demo' }]]), 0.5, 'a demonstration payment beside a real one');
  near(direction([[10, 3.5, { source: 'seed:demo' }]]), 0.5, 'demonstration payments alone, as in the demonstration');
  assert.equal(direction([[10, 3.5, { source: 'seed:demo' }], [500, 3]]), null, 'a real company that has paid nothing for a year');
  near(direction([[10, 3.5], [100, 2, { status: 'cancelled' }]]), 0.5, 'a cancelled payment');
  near(direction([[10, 3.5], [100, 2, { status: 'estimated' }]]), 0.5, 'an estimated payment');
  near(direction([[10, 3.5], [10, 3.5, { source: 'live:dividends-feed' }]]), 0.5, 'the same payment from two sources');
  near(direction([[10, 3], [10, 0.5]]), 0.5, 'an ordinary and a special payment of the same day');
  near(direction([[10, 3.5], [20, 1, { created: '2026-12-11T00:00:00Z' }]]), 0.5, 'a payment not known yet');
  assert.deepEqual([direction([[10, 3.5], [10, 3.6, { source: 'live:dividends-feed' }]]), direction([[10, 3.5], [100, 1, { currency: 'USD' }]]), direction([[10, 3.5, { status: 'cancelled' }]]), direction([]), direction([[10, 8]])], [null, null, null, null, null],
    'sources that disagree, two currencies, nothing paid, eight per cent');
  near(direction([[10, 7.99]]), 0.85); near(direction([[10, 0.1]]), -0.35);
});

const earnings = (row, history = []) => {
  const db = { prepare: () => ({ all: () => history, get: () => undefined }) };
  return signalOf.fondamentaux({ db, run, inputs: { latestEarn: { id: 'e', period: '2026-Q3', source: 'live:x', date_publication: '2026-11-10', revenue: null, revenue_est: null, eps: null, eps_est: null, ebit_margin_pct: null, fcf: null, ...row } } });
};

test('Last dividend: neither cancelled nor estimated, the latest of the year, and its yield for a year only', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA');
  const add = (id, year, exDate, more = {}) => db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, currency, status, source, created, updated)
    VALUES (?, 'A.PA', ?, ?, 1, ?, ?, ?, 'EUR', ?, ?, ?, 'x')`).run(id, year, more.label ?? id, more.yield ?? null, more.announced ?? null, exDate, more.status ?? 'paid', more.source ?? 'live:x', more.created ?? '2026-01-01T00:00:00Z');
  const last = () => { const row = latestDividend(db, 'A.PA', run); const loaded = loadInputs(db, { ...run, regime: 'neutre' }, { reference: null, quotes: [] }).latestDiv; assert.equal(loaded?.id, row?.id, 'the forecast reads the same one'); return row?.id ?? null; };
  assert.equal(last(), null);
  add('older', 2024, '2025-11-01', { yield: 6 }); assert.equal(last(), 'older');
  add('z-first', 2026, '2026-05-01'); add('a-second', 2026, '2026-10-01'); assert.equal(last(), 'a-second', 'by date, whatever the label');
  add('cancelled', 2027, '2026-11-01', { status: 'cancelled' }); add('estimated', 2027, '2027-05-01', { status: 'estimated' });
  add('announced-tomorrow', 2027, '2027-05-02', { announced: '2026-12-11' }); add('recorded-tomorrow', 2027, '2027-05-03', { created: '2026-12-11T00:00:00Z' });
  assert.equal(last(), 'a-second');
  add('demo', 2028, '2026-12-01', { source: 'seed:demo', yield: 6 }); add('unverified', 2028, '2026-12-02', { source: 'unverified:legacy', yield: 6 });
  assert.equal(last(), 'a-second', 'a demonstration row beside real ones');

  // The yield of a provider: a year, to the day, from the ex-date or else from the announcement.
  const other = freshDb(); t.after(() => other.close());
  const yieldOf = (ticker, exDate, announced = null, value = 5) => {
    addCompany(other, ticker);
    other.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, currency, status, source, created, updated) VALUES (?, ?, 2026, 'x', 1, ?, ?, ?, 'EUR', 'paid', 'live:x', '2026-01-01T00:00:00Z', ?)`).run(ticker, ticker, value, announced, exDate, before(5));
    return latestDividend(other, ticker, run).yield_pct;
  };
  assert.deepEqual([yieldOf('B.PA', '2025-12-11'), yieldOf('C.PA', '2025-12-10'), yieldOf('D.PA', null, '2025-12-01'), yieldOf('E.PA', '2027-05-01', '2025-01-01'), yieldOf('F.PA', null), yieldOf('G.PA', '2026-05-01', null, null)], [5, null, null, 5, 5, null]);
  const layer = (ticker) => signalOf.dividendes({ db: other, run: { ...run, ticker }, market: { refPrice: 100 }, inputs: { latestDiv: latestDividend(other, ticker, run) } });
  near(layer('B.PA').direction, 0.85, 'published: 5 %'); near(layer('G.PA').direction, -0.125, 'worked out: 1 %');
  assert.equal(layer('C.PA'), null, 'nothing within a year');
});

test('Accounts layer: surprise against what was expected, a result of zero included', () => {
  near(earnings({ revenue: 102, revenue_est: 100, eps: 1.05, eps_est: 1 }).direction, 0.02 * 8 + 0.05 * 4);
  near(earnings({ revenue: 102, revenue_est: 100 }).direction, 0.02 * 12, 'without earnings per share, those of the revenue');
  near(earnings({ eps: 1.05, eps_est: 1 }).direction, 0.2);
  near(earnings({ eps: -0.9, eps_est: -1 }).direction, 0.4, 'a smaller loss is a good surprise');
  assert.equal(earnings({ revenue: 100, revenue_est: 100, eps: 0, eps_est: 0.5 }).direction, -1, 'nothing earned where 0.50 was expected');
  assert.equal(earnings({ revenue: 0, revenue_est: 100, eps: 1, eps_est: 1 }).direction, -1, 'nothing sold where 100 were expected');
  near(earnings({ revenue: 100, revenue_est: 100, eps: 0.1, eps_est: 0 }).direction, 0, 'zero expected: no ratio');
  assert.deepEqual([earnings({ ebit_margin_pct: 15 }).direction, earnings({ ebit_margin_pct: 14.9 }).direction, earnings({}).direction, earnings({ revenue: 300, revenue_est: 100 }).direction, signalOf.fondamentaux({ inputs: {} })], [0.25, 0.05, 0, 1, null]);
  const { intensity, seriousness, sourceConfidence, ageDays, evidence } = earnings({});
  assert.deepEqual([intensity, seriousness, sourceConfidence, ageDays, evidence], [0.8, 0.9, 0.95, 30.5, ['e']]);
});

test('Accounts layer: without anything expected, the growth declared from one year to the next, at 40 %', (t) => {
  const growth = (row, history) => {
    const db = freshDb(); t.after(() => db.close());
    addCompany(db, 'A.PA');
    for (const { period, revenue, eps } of history) db.prepare("INSERT INTO earnings (id, ticker, period, date_publication, revenue, eps, source, created, updated) VALUES ('p', 'A.PA', ?, '2025-03-01', ?, ?, 'live:x', '2025-03-01T00:00:00Z', 'x')").run(period, revenue, eps);
    return signalOf.fondamentaux({ db, run, inputs: { latestEarn: { id: 'e', period: 'FY2025', source: 'live:x', date_publication: '2026-03-01', revenue: null, revenue_est: null, eps: null, eps_est: null, ebit_margin_pct: null, fcf: null, ...row } } });
  };
  const previous = [{ period: 'FY2024', revenue: 100, eps: 1 }];
  near(growth({ revenue: 105, eps: 1.1 }, previous).direction, 0.05 * 0.4 * 8 + 0.1 * 0.4 * 4);
  near(growth({ revenue: 105 }, previous).direction, 0.05 * 0.4 * 12);
  near(growth({ eps: 0.9 }, previous).direction, -0.1 * 0.4 * 4);
  assert.deepEqual([growth({ revenue: 105 }, []).direction, growth({ revenue: 105 }, [{ ...previous[0], period: 'FY2023' }]).direction], [0, 0]);
});

const newsItem = (days, sentiment, impact = 'moyen', more) => ({ id: `${days}`, date: before(days), sentiment, impact, title: 'Title', regulation: 0, ...more });

test('News and regulation layers: weighted by their importance and their age, halved every 14 days', () => {
  const news = signalOf.actualites({ run, inputs: { recentNews: [newsItem(0, 1, 'fort'), newsItem(14, -1, 'moyen'), newsItem(28, 0.5, 'faible'), newsItem(0, -1, 'fort', { regulation: 1 })] } });
  // Weights of 3, 1 and 0.25.
  near(news.direction, (3 - 1 + 0.125) / 4.25); near(news.ageDays, (14 + 7) / 4.25);
  assert.deepEqual([news.intensity, news.seriousness, news.sourceConfidence, news.evidence.length], [0.75, 0.9, 0.8, 3]);
  assert.equal(signalOf.actualites({ run, inputs: { recentNews: [newsItem(1, 1)] } }).seriousness, 0.65);
  assert.equal(signalOf.actualites({ run, inputs: { recentNews: [newsItem(1, 1, 'fort', { regulation: 1 })] } }), null);
  const rule = signalOf.politique({ run, inputs: { recentNews: [newsItem(14, -0.5, 'fort', { regulation: 1 }), newsItem(0, 1)] } });
  near(rule.direction, -0.5); near(rule.ageDays, 14);
  assert.deepEqual([rule.intensity, rule.seriousness, rule.sourceConfidence, rule.evidence], [0.8, 0.85, 0.85, ['14']]);
  assert.deepEqual([signalOf.politique({ run, inputs: { recentNews: [newsItem(1, 1)] } }).direction, signalOf.politique({ run, inputs: { recentNews: [] } }), signalOf.secteur()], [0, null, null]);
});

test('Macro layer: weighted by the severity, for the sector of the stock only', () => {
  const item = (id, direction, severity, days, sectors = [], duration = 30) => ({ id, direction, severity, created: before(days), sectors_json: JSON.stringify(sectors), impact_duration_days: duration });
  const signal = signalOf.macro({ run, inputs: { allMacros: [item('a', 1, 0.6, 10), item('b', -0.5, 0.2, 2, ['Energy'], 61), item('c', -1, 1, 0, ['Banks'])] } });
  near(signal.direction, 0.5 / 0.8); near(signal.ageDays, 6.4 / 0.8); near(signal.seriousness, 0.4);
  assert.deepEqual([signal.intensity, signal.sourceConfidence, signal.horizonDays, signal.evidence], [0.75, 0.85, 46, ['a', 'b']]);
  assert.equal(signalOf.macro({ run, inputs: { allMacros: [item('c', -1, 1, 0, ['Banks'])] } }), null);
});

test('Discord layer: only the contributors who have proved themselves, weighted, and as old as all of their calls', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA');
  const insert = db.prepare(`INSERT INTO discord_forecasts (id, raw_text, author, posted_at, ticker, direction, reference_price, deadline, extraction_confidence, needs_human_review, status, resolved_price, source, created, updated,
    outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification) VALUES (?, 'A.PA, cours : 100 EUR', ?, ?, 'A.PA', 'bull', 100, ?, 1, 0, 'réalisée', ?, 'live:discord', 'x', ?, ?, 'live:quotes_primary', ?, 'x')`);
  // Forty calls each: Good is right 40 times, Fair 30 times. New has only nineteen.
  const record = (author, right, count = 40) => { for (let i = 0; i < count; i += 1) insert.run(`${author}${i}`, author, '2026-10-01T10:00:00Z', '2026-11-10', i < right ? 110 : 90, '2026-11-10T19:00:00Z', '2026-11-10', '2026-11-10T18:30:00Z'); };
  record('Good', 40); record('Fair', 30); record('New', 19, 19);
  const call = (id, author, direction, days, more) => ({ id, author, direction, posted_at: before(days), deadline: '2027-01-10', needs_human_review: 0, raw_text: 'A.PA, cours : 100 EUR', reference_price: 100, source: 'live:discord', ...more });
  const signal = (...discordFcs) => signalOf.discord({ db, run, inputs: { discordFcs } });
  // Shrunk scores of 0.8333 and 0.6667, less a half, times √(40/60).
  const [good, fair] = [0.2721, 0.1361];
  for (const calls of [[call('a', 'Good', 'bull', 40), call('b', 'Fair', 'bear', 1)], [call('b', 'Fair', 'bear', 1), call('a', 'Good', 'bull', 40)]]) {
    const both = signal(...calls);
    near(both.direction, (good - fair) / (good + fair)); near(both.intensity, 0.8); near(both.ageDays, (40 * good + fair) / (good + fair), 'whatever the order');
  }
  near(signal(call('b', 'Fair', 'bear', 1)).intensity, 2 * fair);
  const none = signal(call('n', 'New', 'bull', 1), call('r', 'Good', 'bull', 1, { needs_human_review: 1 }), call('l', 'Good', 'bull', 1, { deadline: '2026-12-09' }), call('f', 'Good', 'bull', -1), call('d', 'Good', 'bull', 1, { source: 'seed:demo' }), call('p', 'Good', 'bull', 1, { reference_price: 101 }), call('u', 'Good', 'flat', 1));
  assert.deepEqual([none.direction, none.intensity, none.evidence], [0, 0, []]);
});

test('Weight of a layer in the score: the product of its parts, halved at each half-life', () => {
  const weigh = (signal, cfg = { weight: 0.25, decay_days: 30 }) => weighLayer('x', { direction: 0.5, intensity: 0.8, seriousness: 0.9, sourceConfidence: 0.95, ageDays: 30, label: 'l', ...signal }, cfg, run);
  const seen = weigh();
  assert.deepEqual([seen.decay, seen.contribution, seen.horizon_days, seen.expires_at, seen.evidence, seen.llm], [0.5, 0.0428, 30, '2027-01-09', [], null]);
  assert.deepEqual([weigh({ ageDays: 0 }).decay, weigh({ ageDays: -5 }).decay, weigh({ ageDays: undefined }).decay, weigh({ ageDays: 1 }, { weight: 1, decay_days: 0 }).decay], [1, 1, 1, 0.5]);
  const wild = weigh({ direction: -3, intensity: 2, seriousness: -1, sourceConfidence: 5, horizonDays: 90 });
  assert.deepEqual([wild.direction, wild.intensity, wild.seriousness, wild.source_confidence, wild.horizon_days], [-1, 1, 0, 1, 90]);
});

test('Strategies: the yield of a stock comes from the same last dividend', async (t) => {
  const db = freshDb(); t.after(() => db.close());
  const day = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const dates = sessions(300, day(1));
  ['A.PA', 'B.PA', 'C.PA'].forEach((ticker, i) => {
    addCompany(db, ticker, { sector: `S${i}` }); addSeries(db, ticker, dates, { seed: i + 1 });
    const add = (id, year, exDate, yieldPct, status) => db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, ex_date, currency, status, source, created, updated) VALUES (?, ?, ?, ?, 1, ?, ?, 'EUR', ?, 'live:x', '2026-01-01T00:00:00Z', 'x')`).run(`${id}${ticker}`, ticker, year, id, yieldPct, exDate, status);
    if (ticker === 'A.PA') { add('paid', 2098, day(30), 3, 'paid'); add('cancelled', 2099, day(20), 7, 'cancelled'); }
    if (ticker === 'B.PA') add('old', 2098, day(400), 6, 'paid');
  });
  const { allocations } = await proposeStrategy(db, null);
  assert.deepEqual(Object.fromEntries(allocations.map((row) => [row.ticker, row.dividend_yield]).sort()), { 'A.PA': 3, 'B.PA': null, 'C.PA': null });
});
