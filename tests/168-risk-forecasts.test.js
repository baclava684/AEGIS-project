import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../src/engine/statistics.js';
import { standardNormal } from '../src/engine/validation/synthetic.js';
import { evaluateRiskForecasts, verdict } from '../src/engine/validation/riskForecasts.js';

const SESSIONS = 260 + 21 * 20;
const OPTIONS = { lookback: 260, sizes: [10], portfolios: 6, iterations: 300 };
/** One market factor and an independent part, whose volatility is multiplied by `shock(t)`. The right answer is known. */
function market({ stocks = 30, shock = () => 1, seed = 5 } = {}) {
  const random = mulberry32(seed); const series = Array.from({ length: stocks }, () => []);
  for (let t = 0; t < SESSIONS; t += 1) { const common = standardNormal(random); for (const s of series) s.push((0.006 * common + 0.012 * standardNormal(random)) * shock(t)); }
  return series;
}

test('A market that does not change: the predicted risk is the realised one', () => {
  const { forecasts, var_95: loss } = evaluateRiskForecasts(market(), OPTIONS).by_size[10];
  for (const name of ['page_250', 'ledoit_wolf_500', 'ewma_097']) assert.ok(Math.abs(forecasts[name].ratio.value - 1) < 0.08, `${name}: ${forecasts[name].ratio.value}`);
  assert.ok(Math.abs(loss.breach_rate.value - 0.05) < 0.02, `${loss.breach_rate.value}`);
});

test('A volatility that keeps rising is reported as an underestimated risk, and the reverse as overestimated', () => {
  const growing = evaluateRiskForecasts(market({ shock: (t) => 1.004 ** t }), OPTIONS).by_size[10];
  assert.equal(growing.forecasts.page_250.verdict, 'underestimates');
  assert.equal(growing.var_95.verdict, 'underestimates');
  assert.ok(growing.forecasts.ewma_094.qlike_minus_page.high < 0, 'a forecast that reacts faster is recognised as better');
  assert.equal(evaluateRiskForecasts(market({ shock: (t) => 0.996 ** t }), OPTIONS).by_size[10].forecasts.page_250.verdict, 'overestimates');
});

test('Weights chosen on the past promise more calm than they deliver', () => {
  // Identical, independent stocks: no weights are calmer than equal weights. What the optimisation finds is noise.
  const random = mulberry32(9); const twins = Array.from({ length: 30 }, () => Array.from({ length: SESSIONS }, () => 0.01 * standardNormal(random)));
  const { calmer } = evaluateRiskForecasts(twins, { ...OPTIONS, sizes: [20], maxPosition: 0.8 }).by_size[20];
  assert.ok(calmer.shortfall.low > 0, `promised ${calmer.promised}, delivered ${calmer.delivered.value}`);
});

test('No look-ahead: changing the last window changes no earlier window', () => {
  const series = market(); const changed = series.map((s) => s.map((r, t) => (t >= SESSIONS - 21 ? r * 9 : r)));
  const [a, b] = [series, changed].map((s) => evaluateRiskForecasts(s, OPTIONS).by_size[10].dates);
  assert.deepEqual(a.slice(0, -1), b.slice(0, -1));
  assert.ok(b.at(-1)['page_250.variance_ratio'] > 20 * a.at(-1)['page_250.variance_ratio'], 'the last window sees the shock, and its forecast does not');
});

test('The verdict needs the whole interval on one side, and too short a history is refused', () => {
  assert.deepEqual([[1.01, 1.2], [0.7, 0.99], [0.9, 1.4]].map(([low, high]) => verdict({ low, high }, 1)), ['underestimates', 'overestimates', 'no_bias_shown']);
  assert.throws(() => evaluateRiskForecasts(market().map((s) => s.slice(0, 400)), OPTIONS), /At least 10 windows/);
});
