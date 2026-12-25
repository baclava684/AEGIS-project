import test from 'node:test';
import assert from 'node:assert/strict';
import { listModels, recordStudy } from '../src/engine/modelRegistry.js';
import { purchaseTax } from '../src/engine/purchaseTax.js';
import { runEventBacktest } from '../src/engine/simulation/engine.js';
import { runWalkForwardBacktest } from '../src/engine/simulation/validation.js';
import { equalWeightStrategy } from '../src/engine/simulation/strategies.js';
import { CONFIRMATION, STUDY_CONFIG, STUDY_VERSION, loadStudyBars, runConfirmation, runValidationStudy } from '../src/engine/validationStudy.js';
import { addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

/** The validation study compared strategies without the taxes that a buyer of French, Italian or British shares pays: the one that trades the most gained the most from it. */
const near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) <= d, `${a} and ${b}`);
const days = ['2025-03-28', '2025-03-31', '2025-04-01', '2025-04-02', '2025-04-03', '2025-04-04'];
const market = () => new Map(['A', 'B'].map((ticker, k) => [ticker, days.map((date, i) => ({ ticker, date, open: 10 + k + i, high: 11 + k + i, low: 9 + k + i, close: 10 + k + i, volume: 1e6 }))]));
/** A tax on A only, doubled from 1 April. */
const taxOnA = (ticker, date) => (ticker === 'A' ? (date < '2025-04-01' ? 30 : 60) : 0);
const orders = (plan) => ({ date }) => ({ orders: plan[date] ?? [] });
const run = (strategy, options = {}) => runEventBacktest({ bars: market(), strategy, initialCash: 100_000, feeBps: 10, ...options });

test('The buyer pays the rate of the day of the purchase, apart from the fees; the seller pays nothing', () => {
  const plan = { '2025-03-28': [{ ticker: 'A', side: 'buy', quantity: 100 }, { ticker: 'B', side: 'buy', quantity: 100 }], '2025-03-31': [{ ticker: 'A', side: 'buy', quantity: 100 }], '2025-04-02': [{ ticker: 'A', side: 'sell', quantity: 150 }] };
  const free = run(orders(plan)); const taxed = run(orders(plan), { purchaseTaxBps: taxOnA });
  // A is bought at 11 on 31 March, then at 12 on 1 April: decided the day before, it pays the new rate. It is sold at 14 on 3 April; B is not taxed.
  assert.deepEqual(taxed.fills.map((f) => [f.date, f.ticker, f.side, Number(f.tax.toFixed(6)), Number(f.fee.toFixed(6))]), [['2025-03-31', 'A', 'buy', 3.3, 1.1], ['2025-03-31', 'B', 'buy', 0, 1.2], ['2025-04-01', 'A', 'buy', 7.2, 1.2], ['2025-04-03', 'A', 'sell', 0, 2.1]]);
  assert.equal(taxed.metrics.total_taxes, 10.5); assert.equal(taxed.metrics.total_fees, free.metrics.total_fees); assert.equal(free.metrics.total_taxes, 0);
  near(free.daily.at(-1).equity - taxed.daily.at(-1).equity, 10.5); near(taxed.daily.reduce((sum, d) => sum + d.taxes, 0), 10.5);
  near(taxed.orders.reduce((sum, o) => sum + o.taxes, 0), 10.5);
  assert.deepEqual([free.config.purchaseTaxes, taxed.config.purchaseTaxes], [false, true]); assert.doesNotThrow(() => structuredClone(taxed.config));
  assert.throws(() => run(orders({}), { purchaseTaxBps: 30 }), RangeError);
});

test('An order for all the cash leaves room for the tax: the account never goes below zero', () => {
  for (const fractional of [true, false]) {
    const all = run(() => ({ targets: { A: 1 } }), { purchaseTaxBps: () => 500, fractional }); assert.ok(all.fills.length);
    for (const d of all.daily) assert.ok(d.cash >= -1e-9, `${d.date} ${d.cash}`);
    const [first] = all.fills; assert.ok(first.notional + first.fee + first.tax <= 100_000 + 1e-6); assert.ok(first.notional > 100_000 / 1.051 - 11 * 2, 'and no more room than needed');
  }
});

test('Period by period, the taxes follow the capital as the fees do', () => {
  const long = sessions(300, '2024-06-28'); const bars = new Map([['A', long.map((date, i) => ({ ticker: 'A', date, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1e6 }))]]);
  // One purchase in each period and no sale: a tax of 20 bp is then worth exactly a fee of 20 bp.
  const once = () => { let done = false; return () => { if (done) return undefined; done = true; return { orders: [{ ticker: 'A', side: 'buy', quantity: 30 }] }; }; };
  const walk = (extra) => runWalkForwardBacktest({ bars, strategyFactory: once, folds: 2, trainSize: 100, testSize: 80, initialCash: 10_000, ...extra });
  const taxed = walk({ purchaseTaxBps: () => 20 }); const fees = walk({ feeBps: 20 }); const total = taxed.out_of_sample.metrics.total_taxes;
  assert.ok(total > 0); assert.equal(total, fees.out_of_sample.metrics.total_fees); assert.equal(taxed.out_of_sample.metrics.total_fees, 0); assert.equal(taxed.out_of_sample.metrics.total_return_pct, fees.out_of_sample.metrics.total_return_pct);
  assert.ok(total > taxed.folds.reduce((sum, f) => sum + f.metrics.total_taxes, 0) + 1, 'the second period starts from the capital of the first');
});

/** Ten shares, the rate of France going from 0.30% to 0.40% on 1 April 2025, inside the period: T0 is exempt, T1 to T4 are taxed, the German ones have no such tax. */
function panel() {
  const db = freshDb(); const calendar = sessions(1000, '2025-12-19'); const rand = rng(21); const mkt = calendar.map(() => (rand() - 0.49) * 0.02);
  for (let i = 0; i < 10; i += 1) { const t = i < 5 ? `T${i}.PA` : `T${i}.DE`; addCompany(db, t); db.prepare('UPDATE companies SET isin = ? WHERE ticker = ?').run(i === 0 ? 'FR0000000000' : null, t); addSeries(db, t, calendar, { seed: i + 5, vol: 0.008, market: mkt, beta: 1, volume: 1_000_000 + i }); }
  return db;
}
const CONFIG = { ...STUDY_CONFIG, universe: 10, warmup_sessions: 300, folds: 3, bootstrap: 200 };

test('Study: every strategy and its benchmark pay them, and without them the former figures come back', () => {
  const db = panel(); const taxed = runValidationStudy(db, { config: CONFIG }); const free = runValidationStudy(db, { config: { ...CONFIG, purchase_taxes: false } });
  assert.equal(taxed.study_version, STUDY_VERSION); assert.ok(STUDY_CONFIG.purchase_taxes);
  assert.ok(taxed.limitations.some((text) => /^Taxes on purchases of French/.test(text))); assert.ok(!taxed.limitations.some((text) => /not counted: a strategy/.test(text)));
  for (const [i, s] of taxed.strategies.entries()) {
    const f = free.strategies[i].metrics; assert.equal(f.total_taxes, 0); if (s.metrics.total_fees) assert.ok(s.metrics.total_taxes > 0, s.name);
  }
  assert.ok(taxed.strategies[0].metrics.cagr_pct < free.strategies[0].metrics.cagr_pct);

  // The purchases of the benchmark, taxed apart from the study: the company by its ISIN, the rate of each day.
  const data = loadStudyBars(db, { universe: CONFIG.universe, warmup: CONFIG.warmup_sessions });
  const apart = (rate, shares = /^T[1-4]\.PA$/) => runWalkForwardBacktest({ bars: data.bars, strategyFactory: () => equalWeightStrategy(data.tickers), folds: CONFIG.folds, trainSize: CONFIG.warmup_sessions, testSize: Math.floor((data.bars.get(data.tickers[0]).length - CONFIG.warmup_sessions - CONFIG.embargo) / CONFIG.folds),
    embargo: CONFIG.embargo, initialCash: CONFIG.initial_cash, feeBps: CONFIG.fee_bps, slippageBps: CONFIG.slippage_bps, maxVolumeShare: CONFIG.max_volume_share, purchaseTaxBps: (ticker, date) => (shares.test(ticker) ? rate(date) : 0) }).out_of_sample.metrics.total_taxes;
  const study = taxed.strategies[0].metrics.total_taxes; const real = (date) => (date < '2025-04-01' ? 30 : 40);
  assert.equal(study, apart(real)); assert.ok(study > apart(() => 30) && study < apart(() => 40)); assert.ok(study < apart(real, /\.PA$/), 'the exempt one pays nothing');
  recordStudy(db, taxed); assert.ok(listModels(db).filter((m) => m.kind === 'strategy').every((m) => m.parameters.costs.purchase_taxes === true)); db.close();
});

test('The confirmation test keeps its protocol, written before the computation: no tax', () => {
  const db = freshDb(); const calendar = sessions(1000, '2024-06-28'); const rand = rng(4); const mkt = calendar.map(() => (rand() - 0.49) * 0.02);
  for (let i = 0; i < 15; i += 1) { addCompany(db, `T${i}.PA`); db.prepare('UPDATE companies SET isin = NULL WHERE ticker = ?').run(`T${i}.PA`); addSeries(db, `T${i}.PA`, calendar, { seed: i + 5, vol: 0.008, market: mkt, beta: 1, volume: 1_000_000 + i }); }
  const config = { ...CONFIG, universe: 5 }; const asked = runConfirmation(db, { config }); assert.equal(asked.universes.length, CONFIRMATION.universes);
  assert.deepEqual(asked, runConfirmation(db, { config: { ...config, purchase_taxes: false } }));
  assert.equal(purchaseTax({ ticker: 'T7.PA', isin: null }, '2024-01-02').bps, 30, 'these shares are taxed elsewhere'); db.close();
});
