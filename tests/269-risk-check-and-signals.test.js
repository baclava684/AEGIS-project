import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rollingVarBacktest } from '../src/engine/riskModel.js';
import { computeMarketSignals, signalsForSeries } from '../src/engine/marketSignals.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/** Worked out apart in Python: empirical quantile, likelihood ratios of Kupiec (1995) and Christoffersen (1998), chi-squared law of scipy. */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/var-reference.json', import.meta.url), 'utf8'));

test('Is the loss announced reliable? The counts and the three tests are those of the reference', () => {
  for (const { returns, window, confidence, expected } of REFERENCE) {
    const seen = rollingVarBacktest(returns, { window, confidence });
    const label = `${returns.length} returns, ${confidence}`;
    assert.equal(seen.status, 'calculated');
    assert.deepEqual([seen.observations, seen.violations, seen.expected_violations, seen.violation_rate, seen.expected_violation_rate], [expected.observations, expected.violations, expected.expected_violations, expected.violation_rate, Number((1 - confidence).toFixed(4))], label);
    for (const [name, key] of [['kupiec', 'kupiec'], ['independence', 'independence'], ['conditional_coverage', 'conditional']]) {
      const [statistic, p] = expected[key];
      assert.ok(Math.abs(seen[name].statistic - statistic) < 2e-6 && Math.abs(seen[name].p_value - p) < 2e-6, `${label}, ${name}: ${JSON.stringify(seen[name])}`);
      assert.equal(seen[name].rejected, p < 0.05, `${label}, ${name}`);
    }
  }
});

test('Too few returns, or too short a window: no verdict, and why', () => {
  const returns = Array.from({ length: 310 }, (_, i) => ((i * 7) % 11 - 5) / 1_000);
  const status = (values, options) => { const { status: seen, violations, kupiec, reason } = rollingVarBacktest(values, options); if (seen !== 'calculated') { assert.deepEqual([violations, kupiec], [null, null]); assert.ok(reason); } return seen; };
  assert.deepEqual([status(returns), status(returns.slice(1)), status([...returns.slice(1), NaN]), status(returns, { window: 30 }), status(returns, { window: 29 }), status(returns, { window: NaN }), status(null)], ['calculated', 'insufficient_data', 'insufficient_data', 'calculated', 'insufficient_data', 'insufficient_data', 'insufficient_data']);
});

const LAST = '2026-12-04';
/** From the latest to the oldest, as the database gives them. */
const series = (count, change = {}) => sessions(count, LAST).reverse().map((date, i) => ({ date, open: 100, close: 100, volume: 1_000, ...change[i] }));

test('Signals of a stock: highest and lowest of the year, gap, volume, each at its exact limit', () => {
  const signals = (rows, asOf = LAST) => signalsForSeries(rows, asOf);
  assert.deepEqual([signals([]).reasons, signals(series(5), '2026-12-08').reasons.includes('stale_observation'), signals(series(5), '2026-12-09').reasons], [['no_eligible_quote'], false, ['stale_observation']]);
  const high = signals(series(230, { 0: { close: 110 }, 5: { close: 105 } }));
  assert.ok(Math.abs(high.high_52w.beyond_pct - (110 / 105 - 1) * 100) < 1e-9); assert.deepEqual([high.high_52w.previous_high, high.high_52w.observations, high.low_52w], [105, 229, null]);
  const low = signals(series(230, { 0: { close: 90 }, 5: { close: 95 } }));
  assert.ok(Math.abs(low.low_52w.beyond_pct - (1 - 90 / 95) * 100) < 1e-9); assert.equal(low.high_52w, null);
  assert.deepEqual([signals(series(230)).high_52w, signals(series(230)).low_52w], [null, null], 'as high as before is not higher');
  assert.deepEqual([201, 200].map((count) => signals(series(count, { 0: { close: 110 } })).high_52w !== null), [true, false], '200 earlier prices');
  assert.equal(signals(series(300, { 0: { close: 110 }, 280: { close: 500 } })).high_52w.previous_high, 100, 'a price of more than a year ago does not count');
  const gap = signals(series(3, { 0: { open: 97 } })).gap;
  assert.ok(Math.abs(gap.gap_pct + 3) < 1e-9); assert.deepEqual([signals(series(3, { 0: { open: 0 } })).gap, signals(series(3, { 0: { open: null } })).gap, signals(series(1)).gap], [null, null, null]);
  const volume = (rows) => signals(rows).relative_volume?.ratio ?? null;
  assert.deepEqual([volume(series(21, { 0: { volume: 2_500 } })), volume(series(20, { 0: { volume: 2_500 } })), volume(series(21, { 3: { volume: null } })), volume(series(21, { 0: { volume: null } }))], [2.5, null, null, null]);
});

test('Signals of a stock: its volatility of twenty sessions against the sixty before', () => {
  // Prices that go up and down by the same amount: +x and −x in turn, a deviation of x·√(n / (n − 1)).
  const swing = (count, recent, before) => { let level = 100; const closes = [level]; for (let i = 0; i < count - 1; i += 1) { level *= Math.exp((i % 2 ? 1 : -1) * (i < 20 ? recent : before)); closes.push(level); } return Object.fromEntries(closes.map((close, i) => [i, { close }])); };
  const { volatility_change: change } = signalsForSeries(series(81, swing(81, 0.02, 0.01)), LAST);
  assert.ok(Math.abs(change.recent_20_annualized_pct - 0.02 * Math.sqrt(20 / 19) * Math.sqrt(252) * 100) < 1e-6);
  assert.ok(Math.abs(change.prior_60_annualized_pct - 0.01 * Math.sqrt(60 / 59) * Math.sqrt(252) * 100) < 1e-6);
  assert.ok(Math.abs(change.ratio - 2 * Math.sqrt((20 / 19) / (60 / 59))) < 1e-9);
  assert.equal(signalsForSeries(series(80, swing(80, 0.02, 0.01)), LAST).volatility_change, null);
  assert.equal(signalsForSeries(series(81), LAST).volatility_change, null, 'a price that has not moved has no volatility to compare with');
});

test('Lists: the largest first, whatever the sign of a gap, and only the stocks asked for', (t) => {
  const db = freshDb(); t.after(() => db.close());
  const days = sessions(3, LAST);
  for (const [ticker, open] of [['A.PA', 102], ['B.PA', 95], ['C.PA', 99], ['D.PA', 95]]) { addCompany(db, ticker); days.forEach((date, i) => addBar(db, ticker, date, { close: 100, open: i === 2 ? open : 100 })); }
  addCompany(db, 'OLD.PA'); addBar(db, 'OLD.PA', '2026-11-20', { close: 5 }); addCompany(db, 'NONE.PA');
  const seen = computeMarketSignals(db, { date: LAST });
  assert.deepEqual([seen.largest_gaps.map((row) => row.ticker), seen.coverage], [['B.PA', 'D.PA', 'A.PA', 'C.PA'], { companies: 6, evaluated: 4, stale_or_missing: 2 }]);
  assert.deepEqual([computeMarketSignals(db, { date: LAST, limit: 1 }).largest_gaps.length, computeMarketSignals(db, { date: LAST, country: 'DE' }).coverage.companies], [1, 0]);
  for (const options of [{ date: '2026-02-30' }, { date: LAST, limit: 0 }, { date: LAST, limit: 101 }, { date: LAST, limit: 1.5 }, { date: LAST, country: 'fr' }]) assert.throws(() => computeMarketSignals(db, options), { statusCode: 400 }, JSON.stringify(options));
});
