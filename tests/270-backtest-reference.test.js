import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { historicalBacktest } from '../src/engine/backtest.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/**
 * Worked out apart in Python with pandas: 29 measures on forty random portfolios gave the same figures, to their rounding. Six of them are kept; their prices are drawn again here, the same
 * ones. The last stock is the reference of the comparison.
 */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/backtest-reference.json', import.meta.url), 'utf8'));
const NOW = new Date('2026-12-05T10:00:00Z');

function randomPortfolio(db, { seed, stocks: count, length }) {
  const next = mulberry32(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const days = sessions(length, '2026-12-04');
  const stocks = Array.from({ length: count + 1 }, (_, i) => {
    const ticker = `S${i}.PA`; addCompany(db, ticker);
    let close = 5 + next() * 90; const noise = 0.005 + next() * 0.02; const drift = (next() - 0.4) * 0.002; const bars = [];
    for (const date of days) { close = Math.max(0.05, close * (1 + drift + normal() * noise)); if (next() < 0.004 && i < count) continue; const shown = Number(close.toFixed(4)); addBar(db, ticker, date, { close: shown }); bars.push([date, shown]); }
    return { ticker, bars };
  });
  const parts = Array.from({ length: count }, () => 0.1 + next()); const sum = parts.reduce((a, b) => a + b, 0);
  return { stocks, allocations: parts.map((part, i) => ({ ticker: `S${i}.PA`, weight: part / sum })) };
}
const attest = (db) => db.exec("UPDATE quotes_daily SET close_verified_at = date || 'T19:00:00.000Z', close_verification = 'x'");
const half = (digits) => 0.5001 * 10 ** -digits;
const shown = (seen, expected, digits, label) => (expected === null ? assert.equal(seen, null, label) : assert.ok(Number.isFinite(seen) && Math.abs(seen - expected) <= half(digits), `${label}: ${seen}, expected ${expected}`));

for (const { draw, options, expected } of REFERENCE) {
  test(`${draw.stocks} stock(s), ${draw.length} sessions, ${options.rebalance}, ${options.transactionCostBps} bp: the figures of the reference`, (t) => {
    const db = freshDb(); t.after(() => db.close());
    db.exec('BEGIN'); const { allocations } = randomPortfolio(db, draw); attest(db); db.exec('COMMIT');
    const seen = historicalBacktest(db, allocations, { ...options, years: 3, now: NOW });
    const m = seen.methodology.risk_metrics;
    const read = { observations: [seen.observations, 0], total_return: [seen.total_return, 2], cagr: [seen.cagr, 2], volatility: [seen.volatility, 2], max_drawdown: [seen.max_drawdown, 2], sharpe: [seen.sharpe, 4], sortino: [m.sortino, 4], calmar: [m.calmar, 2],
      downside: [m.downside_volatility_annualized_pct, 2], daily: [m.daily_volatility_pct, 4], var: [m.value_at_risk_95_daily_pct, 4], es: [m.expected_shortfall_95_daily_pct, 4], tail: [m.tail_ratio, 4], omega: [m.omega_ratio, 4], ulcer: [m.ulcer_index_pct, 4], best: [m.best_day_pct, 4], worst: [m.worst_day_pct, 4],
      days_up: [m.positive_days_pct, 2], months: [m.monthly_returns.length, 0], months_up: [m.positive_months_pct, 2], month: [m.average_month_pct, 4], turnover: [m.turnover_pct, 4], rebalancings: [m.rebalance_count, 0], longest: [m.longest_drawdown_observations, 0],
      last: [seen.curve.at(-1), 4], middle: [seen.curve[Math.floor(seen.curve.length / 2)], 4], reference: [seen.methodology.benchmark.benchmark_total_return_pct ?? null, 6], excess: [seen.methodology.benchmark.excess_total_return_pct ?? null, 6], beta: [seen.methodology.benchmark.statistics?.beta ?? null, 6] };
    for (const [name, [value, digits]] of Object.entries(read)) shown(value, expected[name], digits, name);
    assert.deepEqual([seen.curve[0], seen.start_date, seen.end_date], [100, expected.start, expected.end]);
    expected.monthly.forEach((value, i) => shown(m.monthly_returns[i].return_pct, value, 4, `month ${i + 1}`));
  });
}

test('Costs: every purchase and every sale pays, the first purchase included', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA'); addCompany(db, 'B.PA');
  // A doubles in November, then nothing moves. Half in each: 100 → 150, of which 100 in A. In December 25 are sold and 25 bought.
  for (const [date, a] of [['2026-11-02', 10], ['2026-11-30', 20], ['2026-12-01', 20], ['2026-12-02', 20]]) { addBar(db, 'A.PA', date, { close: a }); addBar(db, 'B.PA', date, { close: 10 }); }
  attest(db);
  const run = (options) => historicalBacktest(db, [{ ticker: 'A.PA', weight: 0.5 }, { ticker: 'B.PA', weight: 0.5 }], { now: NOW, years: 1, ...options });
  assert.deepEqual(run({ rebalance: 'monthly' }).curve, [100, 150, 150, 150]);
  // 1 %: 99 are invested, worth 148.50; 24.75 are sold and as much bought: 0.495 of costs.
  const { curve, methodology } = run({ rebalance: 'monthly', transactionCostBps: 100 });
  assert.deepEqual(curve, [100, 148.5, 148.005, 148.005]);
  assert.deepEqual([methodology.risk_metrics.turnover_pct, methodology.risk_metrics.rebalance_count, methodology.risk_metrics.initial_cost_pct], [16.6667, 1, 1], 'the turnover shown is half of what is exchanged');
  assert.match(methodology.rebalancing.note, /100 bp on every purchase and on every sale/);
  assert.deepEqual(run({ transactionCostBps: 100 }).curve, [100, 148.5, 148.5, 148.5]);
  assert.deepEqual(['daily', 'quarterly', 'annually'].map((rebalance) => run({ rebalance }).methodology.risk_metrics.rebalance_count), [3, 0, 0]);
});

test('Rebalancing dates: the first session of a new month, quarter or year', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA'); addCompany(db, 'B.PA');
  sessions(780, '2026-12-04').forEach((date, i) => { addBar(db, 'A.PA', date, { close: 10 + (i % 5) }); addBar(db, 'B.PA', date, { close: 10 }); }); attest(db);
  const count = (rebalance) => historicalBacktest(db, [{ ticker: 'A.PA', weight: 0.5 }, { ticker: 'B.PA', weight: 0.5 }], { now: NOW, years: 3, rebalance }).methodology.risk_metrics.rebalance_count;
  // From 4 December 2023 to 4 December 2026: 36 new months, 12 new quarters, 3 new years.
  assert.deepEqual([count('none'), count('monthly'), count('quarterly'), count('annually')], [0, 36, 12, 3]);
});

test('What cannot be measured is absent, and what makes no sense is refused', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA'); addCompany(db, 'US', { currency: 'USD' });
  sessions(30, '2026-12-04').forEach((date) => { addBar(db, 'A.PA', date, { close: 10 }); addBar(db, 'US', date, { close: 10 }); });
  const run = (allocations, options) => historicalBacktest(db, allocations, { now: NOW, years: 1, ...options });
  const alone = [{ ticker: 'A.PA', weight: 1 }];
  assert.deepEqual([run(alone).total_return, run(alone).methodology.status], [null, 'insufficient_data'], 'prices that nobody has attested');
  attest(db);
  const flat = run(alone, { riskFreeRatePct: 2, benchmarkTicker: 'US' });
  assert.deepEqual([flat.total_return, flat.cagr, flat.volatility, flat.sharpe, flat.max_drawdown, flat.methodology.benchmark.status], [0, null, 0, null, 0, 'incompatible_currencies']);
  assert.equal(run([{ ticker: 'A.PA', weight: 0.5 }, { ticker: 'US', weight: 0.5 }]).methodology.status, 'incompatible_currencies');
  for (const allocations of [[], null, [{ ticker: 'A.PA', weight: 0.99 }], [{ ticker: 'A.PA', weight: 0.5 }, { ticker: 'A.PA', weight: 0.5 }], [{ ticker: 'A.PA', weight: -1 }, { ticker: 'US', weight: 2 }], [{ ticker: '', weight: 1 }]]) assert.throws(() => run(allocations), /Invalid allocation/);
  for (const options of [{ rebalance: 'weekly' }, { transactionCostBps: -1 }, { transactionCostBps: 501 }, { transactionCostBps: NaN }]) assert.throws(() => run(alone, options), /Invalid/);
});
