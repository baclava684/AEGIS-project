import test from 'node:test';
import assert from 'node:assert/strict';
import { historicalBacktest } from '../src/engine/backtest.js';
import { runBacktestSweep } from '../src/engine/backtestSweep.js';
import { deflatedSharpeRatio } from '../src/engine/research/statistics.js';
import { runEventBacktest } from '../src/engine/simulation/engine.js';
import { equalWeightStrategy } from '../src/engine/simulation/strategies.js';
import { runWalkForwardBacktest } from '../src/engine/simulation/validation.js';
import { mean, mulberry32, periodicRate } from '../src/engine/statistics.js';
import { meanSignFlipTest } from '../src/engine/validation/metrics.js';
import { addCompany, freshDb, sessions } from './helpers/market-fixture.js';

const gauss = (random) => () => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());

test('Sign test by blocks: with a last block that is shorter, p is never 0, and noise is rejected as often as announced', () => {
  const short = meanSignFlipTest([1, 1, 1, 1, 0.1], { blockLength: 4 });
  assert.deepEqual([short.p_value, short.min_p_value], [0.5, 0.5]);
  const next = gauss(mulberry32(7));
  let rejected = 0;
  for (let i = 0; i < 4000; i += 1) {
    const { p_value: p, min_p_value: least } = meanSignFlipTest(Array.from({ length: 9 }, next), { blockLength: 2 });
    assert.ok(p >= least);
    if (p <= 0.0625) rejected += 1;
  }
  assert.ok(Math.abs(rejected / 4000 - 0.0625) < 0.012, `${rejected / 4000}`);
});

test('Walk-forward: a loss of the first test day is in the drawdown, the volatility and the shortfall, not only in the return', () => {
  const days = sessions(60, '2026-11-30');
  const bars = ['AAA', 'BBB'].flatMap((ticker) => days.map((date, i) => {
    const [open, close] = [i <= 40 ? 100 : 80, i < 40 ? 100 : 80];
    return { ticker, date, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 1e6 };
  }));
  const result = runWalkForwardBacktest({ bars, strategyFactory: () => equalWeightStrategy(['AAA', 'BBB']), folds: 1, trainSize: 40, testSize: 20, embargo: 0, initialCash: 1e6, riskFreeRatePct: 0 });
  for (const metrics of [result.out_of_sample.metrics, result.folds[0].metrics]) {
    assert.deepEqual([metrics.total_return_pct, metrics.max_drawdown_pct, metrics.expected_shortfall_95_daily_pct], [-20, -20, -20]);
    assert.ok(metrics.volatility_annualized_pct > 50);
    assert.equal(metrics.observations, 20);
  }
});

/** One order given after the first session, on ten flat sessions but the fifth. */
function oneOrder(order, options = {}) {
  const prices = [100, 100, 100, 100, 94, 100, 100, 100, 100, 100];
  const bars = sessions(10, '2026-11-30').map((date, i) => ({ ticker: 'AAA', date, open: prices[i], high: Math.max(prices[i], 101), low: prices[i], close: prices[i], volume: 1000 }));
  const strategy = (context) => {
    if (context.state.sent) return undefined;
    context.state.sent = true;
    return { orders: [{ ticker: 'AAA', side: 'buy', ...order }] };
  };
  const run = runEventBacktest({ bars, strategy, initialCash: 1e5, ...options });
  return { orders: run.orders.map((sent) => [sent.status, sent.reason ?? null, sent.filledQuantity]), counted: [run.metrics.orders, run.metrics.filled_orders, run.metrics.fills] };
}

test('Simulator: an order "until cancelled" waits for its price, and is one order however many days it takes', () => {
  assert.deepEqual(oneOrder({ quantity: 10, type: 'limit', limitPrice: 95, timeInForce: 'gtc' }), { orders: [['filled', null, 10]], counted: [1, 1, 1] });
  assert.deepEqual(oneOrder({ quantity: 200, timeInForce: 'gtc' }, { maxVolumeShare: 0.05 }), { orders: [['filled', null, 200]], counted: [1, 1, 4] });
  assert.deepEqual(oneOrder({ quantity: 10, type: 'limit', limitPrice: 50, timeInForce: 'gtc' }).orders, [['cancelled', 'backtest_ended', 0]]);
  assert.deepEqual(oneOrder({ quantity: 10, type: 'limit', limitPrice: 95, timeInForce: 'day' }).orders, [['expired', 'not_triggered', 0]]);
});

test('Sweep: the deflated Sharpe takes the risk-free rate off, like the Sharpe next to it', () => {
  const db = freshDb();
  const days = sessions(765, '2026-11-30');
  const write = db.prepare(`INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, close_verified_at, close_verification, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1000000, 'fixture:cours', ?, 'fixture', 'x', 'x')`);
  const next = gauss(mulberry32(5));
  for (const ticker of ['AAA.PA', 'BBB.PA']) {
    addCompany(db, ticker);
    const noise = days.map(next);
    let close = 100;
    days.forEach((date, i) => { close *= 1.00078 + 0.008 * (noise[i] - mean(noise)); write.run(`q_${ticker}_${date}`, ticker, date, close, close, close, close, `${date}T19:00:00Z`); });
  }
  const allocations = [{ ticker: 'AAA.PA', weight: 0.5 }, { ticker: 'BBB.PA', weight: 0.5 }];
  const now = new Date('2026-12-02T20:00:00Z');
  const shown = [0, 4].map((rate) => {
    const { verdict, configs } = runBacktestSweep(db, allocations, { now, years: 3, riskFreeRatePct: rate, bootstrapSamples: 200 });
    const best = configs.find((config) => config.id === verdict.best_config);
    const { curve } = historicalBacktest(db, allocations, { now, years: 3, rebalance: best.rebalance, transactionCostBps: best.cost_bps });
    const excess = curve.slice(1).map((value, i) => value / curve[i] - 1 - periodicRate(rate));
    assert.ok(Math.abs(verdict.deflated_sharpe_probability - deflatedSharpeRatio(excess, { trials: configs.length }).probability) < 1e-3);
    return verdict.deflated_sharpe_probability;
  });
  assert.ok(shown[1] < shown[0] - 0.02, shown.join(' then '));
});
