import test from 'node:test';
import assert from 'node:assert/strict';
import { PURCHASE_TAX_LIMIT, historicalBacktest } from '../src/engine/backtest.js';
import { runBacktestSweep } from '../src/engine/backtestSweep.js';
import { purchaseTax } from '../src/engine/purchaseTax.js';
import { proposeStrategy } from '../src/engine/strategies.js';
import { STORED_TEXTS } from '../src/storedTexts.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/** The trial of a strategy left out the taxes on purchases: 0.4 % in France, four times its fees. Worked out apart in Python on forty random portfolios of six kinds of shares: the same curves. */
const ISIN = { LISTED: 'FR0000120271', EXEMPT: 'FR0099999999', DUTCH: 'NL0000235190', ITALIAN: 'IT0003128367', BRITISH: 'GB0005405286' }; // TotalEnergies is on the French lists
const NOW = new Date('2026-12-05T10:00:00Z');
const attest = (db) => db.exec("UPDATE quotes_daily SET close_verified_at = date || 'T19:00:00.000Z', close_verification = 'x'");
function market(t, stocks, days, price = () => 10) {
  const db = freshDb(); t.after(() => db.close()); db.exec('BEGIN');
  for (const [ticker, isin] of Object.entries(stocks)) { addCompany(db, ticker, { isin }); days.forEach((date, i) => addBar(db, ticker, date, { close: price(ticker, i, date) })); }
  attest(db); db.exec('COMMIT'); return db;
}
const trial = (db, weights, options) => historicalBacktest(db, Object.entries(weights).map(([ticker, weight]) => ({ ticker, weight })), { now: NOW, years: 1, purchaseTaxes: true, ...options });

test('Rates of the day: each change of France and Italy, and a company exempt or based elsewhere', () => {
  const bps = (isin, date) => purchaseTax({ ticker: 'X.PA', isin }, date).bps;
  assert.deepEqual(['2016-12-31', '2017-01-01', '2025-03-31', '2025-04-01', '2026-12-04'].map((day) => bps(ISIN.LISTED, day)), [20, 30, 30, 40, 40]);
  assert.deepEqual(['2025-12-31', '2026-01-01'].map((day) => bps(ISIN.ITALIAN, day)), [10, 20]);
  assert.deepEqual([ISIN.EXEMPT, ISIN.DUTCH, ISIN.BRITISH].map((isin) => bps(isin, '2026-12-04')), [0, 0, 50]);
});

test('First purchase: each share pays the tax of its country, on top of the fees', (t) => {
  const db = market(t, { 'A.PA': ISIN.LISTED, 'B.PA': ISIN.DUTCH }, ['2026-11-30', '2026-12-01', '2026-12-02']);
  const run = (options) => trial(db, { 'A.PA': 0.5, 'B.PA': 0.5 }, options);
  // Half of 100 pays 0.4 %: 0.20. With fees of 10 bp: 0.10 more.
  assert.deepEqual([run().curve, run({ transactionCostBps: 10 }).curve], [[100, 99.8, 99.8], [100, 99.7, 99.7]]);
  const { rebalancing, risk_metrics: m, limitations } = run({ transactionCostBps: 10 }).methodology;
  assert.deepEqual(rebalancing.purchase_taxes, [{ ticker: 'A.PA', bps: 40, status: 'listed' }, { ticker: 'B.PA', bps: 0, status: 'none' }]);
  assert.deepEqual([m.initial_cost_pct, m.initial_tax_pct, m.purchase_tax_pct], [0.1, 0.2, 0.2]);
  assert.ok(limitations.includes(PURCHASE_TAX_LIMIT)); assert.ok(limitations.includes('Raw closes, excluding dividends and FX; fees of 10 bp and the taxes on purchases are simulated.')); assert.match(rebalancing.note, /Taxes on purchases are added\.$/);
});

test('Rebalancing: only what is bought is taxed, at the rate of that day', (t) => {
  // A falls by half on 1 December: 100 → 75. Bringing it back to a half buys 12.5 of A, taxed, and sells 12.5 of B.
  const days = ['2026-11-30', '2026-12-01', '2026-12-02']; const fall = (ticker, i) => (ticker === 'A.PA' && i >= 1 ? 5 : 10);
  const curve = (stocks, options) => trial(market(t, stocks, days, fall), { 'A.PA': 0.5, 'B.PA': 0.5 }, { rebalance: 'monthly', ...options });
  const taxed = curve({ 'A.PA': ISIN.LISTED, 'B.PA': ISIN.DUTCH });
  const invested = 99.8 * 0.75; assert.deepEqual(taxed.curve, [100, Number((invested - (invested / 6) * 0.004).toFixed(4)), Number((invested - (invested / 6) * 0.004).toFixed(4))]);
  assert.equal(taxed.methodology.risk_metrics.purchase_tax_pct, Number((0.2 + 100 / 6 * 0.004).toFixed(4)));
  // The other way round, the taxed share is the one that is sold: nothing more is due.
  const sold = curve({ 'A.PA': ISIN.DUTCH, 'B.PA': ISIN.LISTED }); assert.deepEqual([sold.curve, sold.methodology.risk_metrics.purchase_tax_pct], [[100, 74.85, 74.85], 0.2]);
  // The rate can change between two purchases: 0.3 % at the start, 0.4 % for what is bought on 1 April 2025.
  const crossing = market(t, { 'A.PA': ISIN.LISTED, 'B.PA': ISIN.DUTCH }, ['2025-03-28', '2025-03-31', '2025-04-01'], (ticker, i) => (ticker === 'A.PA' && i >= 1 ? 5 : 10));
  const seen = trial(crossing, { 'A.PA': 0.5, 'B.PA': 0.5 }, { now: new Date('2025-04-02T10:00:00Z'), rebalance: 'monthly' }); const before = 99.85 * 0.75;
  assert.deepEqual([seen.curve, seen.methodology.risk_metrics.purchase_tax_pct], [[100, Number(before.toFixed(4)), Number((before - (before / 6) * 0.004).toFixed(4))], Number((0.15 + 100 / 6 * 0.004).toFixed(4))]);
  // An Italian share bought before 2026 paid 0.1 %.
  const early = market(t, { 'A.PA': ISIN.ITALIAN }, ['2025-12-29', '2025-12-30', '2026-01-02']); assert.deepEqual(trial(early, { 'A.PA': 1 }).curve, [100, 99.9, 99.9]);
});

test('Without being asked for, nothing changes; and a portfolio that owes no tax keeps its figures', (t) => {
  const db = market(t, { 'A.PA': ISIN.LISTED, 'B.PA': ISIN.EXEMPT }, ['2026-11-30', '2026-12-01', '2026-12-02']);
  const plain = trial(db, { 'A.PA': 1 }, { purchaseTaxes: false });
  assert.deepEqual([plain.curve, plain.methodology.rebalancing.purchase_taxes, plain.methodology.risk_metrics.purchase_tax_pct], [[100, 100, 100], null, null]);
  assert.ok(plain.methodology.limitations.includes('Raw closes, excluding dividends, fees, taxes and FX; no total performance.')); assert.ok(!plain.methodology.limitations.includes(PURCHASE_TAX_LIMIT));
  const exempt = trial(db, { 'B.PA': 1 }); assert.deepEqual([exempt.curve, exempt.methodology.risk_metrics.purchase_tax_pct, exempt.methodology.rebalancing.purchase_taxes[0].status], [[100, 100, 100], 0, 'exempt']);
});

test('The Sweep counts them in every configuration and in both references, and says so in French too', (t) => {
  const days = sessions(260, '2026-12-04'); const db = market(t, { 'A.PA': ISIN.LISTED, 'B.PA': ISIN.LISTED }, days, (ticker, i) => 10 + (ticker === 'A.PA' ? i % 7 : (i % 5)) * 0.1);
  const half = [{ ticker: 'A.PA', weight: 0.5 }, { ticker: 'B.PA', weight: 0.5 }];
  const { configs, baselines, limitations } = runBacktestSweep(db, half, { now: NOW, years: 1, rebalance: ['none', 'monthly'], costsBps: [0], bootstrapSamples: 200 });
  // Each frequency against itself without taxes: at least the 0.4 % of the first purchase.
  const lost = (rebalance, { total_return_pct: taxed }) => historicalBacktest(db, half, { now: NOW, years: 1, rebalance }).total_return - taxed;
  assert.equal(configs.length, 2);
  for (const { rebalance, metrics } of configs) assert.ok(lost(rebalance, metrics) > 0.35, `${rebalance}: ${lost(rebalance, metrics)}`);
  assert.ok(lost('none', baselines[0].buy_and_hold) > 0.35); assert.ok(lost('monthly', baselines[0].equal_weight_monthly) > 0.35);
  for (const text of limitations) assert.ok(STORED_TEXTS[text], text);
});

test('A strategy proposed by the application counts them, with fees and a rebalancing every quarter', async (t) => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); const db = market(t, { 'A.PA': ISIN.LISTED, 'B.PA': ISIN.DUTCH, 'C.PA': ISIN.EXEMPT }, sessions(300, yesterday), (ticker, i) => 10 + ((i * (ticker.charCodeAt(0) - 60)) % 11) * 0.05);
  await proposeStrategy(db, null, { name: 'x', horizon: '1A' });
  const { frequency, transaction_cost_bps: fees, purchase_taxes: taxes } = JSON.parse(db.prepare('SELECT methodology_json FROM strategy_backtests').get().methodology_json).rebalancing;
  assert.deepEqual([frequency, fees], ['quarterly', 10]); assert.ok(taxes.length >= 2);
  for (const { ticker, bps, status } of taxes) assert.deepEqual([bps > 0, status], { 'A.PA': [true, 'listed'], 'B.PA': [false, 'none'], 'C.PA': [false, 'exempt'] }[ticker], ticker);
});
