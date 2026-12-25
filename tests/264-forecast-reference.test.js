import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildMarketFeatures, projectForecastDistribution } from '../src/engine/forecasting.js';
import { FORECAST_HORIZON_DAYS } from '../src/engine/horizons.js';
import { sessions } from './helpers/market-fixture.js';

/**
 * `forecast-reference.json` was worked out apart, in Python with numpy and scipy, from the rules written in docs/ALGORITHM.md. 300 other series drawn at random, from one price
 * to three hundred and from 0.0004 to 900 euros, gave the same levels to the last decimal.
 */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/forecast-reference.json', import.meta.url), 'utf8'));
const NOW = new Date('2026-12-04T19:00:00Z');
const near = (seen, expected, gap, label) => (expected === null ? assert.equal(seen, null, label) : assert.ok(Math.abs(seen - expected) <= gap, `${label}: ${seen}, expected ${expected}`));

const quotesOf = ({ end, closes, attested_from: first, untrusted }) => sessions(closes.length, end).map((date, i) => ({
  date, close: closes[i], source: untrusted.includes(i) ? 'unverified:x' : 'live:x',
  ...(i >= first && !untrusted.includes(i) ? { close_verified_at: `${date}T18:50:00.000Z`, close_verification: 'x' } : {}),
}));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
function calibrationOf(c) {
  if (!c) return null;
  return { n: c.n_directional, n_directional: c.n_directional, brier_skill_score: c.bss, intervals: { location_bias: c.location_bias, interval_scale: c.interval_scale },
    calibrator: { kind: 'x', a: c.a, b: c.b, predict: (p) => sigmoid(c.a * Math.log(p / (1 - p)) + c.b) } };
}

for (const [i, reference] of REFERENCE.entries()) {
  test(`Forecast ${i + 1}, ${reference.closes.length} prices, ${reference.options.horizon}: the measures of the market and the levels are those of the reference`, () => {
    const seen = buildMarketFeatures(quotesOf(reference), { now: NOW, ticker: 'AIR.PA' });
    const { features, projection, options } = reference;
    assert.deepEqual([seen.volatility.annualized, seen.volatility.measured, seen.quality.score, seen.last_close], [features.volatility, features.measured, features.quality, reference.closes.at(-1)]);
    const measures = { annual_trend: seen.trend.annualized_return, r_squared: seen.trend.r_squared, autocorrelation: seen.autocorrelation_1, excess_kurtosis: seen.excess_kurtosis, ...seen.momentum, drawdown: seen.drawdown_from_peak };
    for (const name of ['annual_trend', 'r_squared', 'autocorrelation', 'excess_kurtosis', 'm21', 'm63', 'm126', 'drawdown']) near(measures[name], features[name], 2e-8, name);
    near(seen.momentum.risk_adjusted_63, features.risk_adjusted_63, 0.0011, 'risk_adjusted_63');

    const out = projectForecastDistribution(seen, { compositeScore: options.score, signalCoverage: options.coverage, horizonDays: FORECAST_HORIZON_DAYS[options.horizon], lessonPenalty: options.penalty, calibration: calibrationOf(options.calibration), now: NOW });
    assert.deepEqual([out.p10, out.p50, out.p90], [projection.p10, projection.p50, projection.p90]);
    near(out.confidence, projection.confidence, 0.00501, 'confidence');
    near(out.probability_up, projection.probability_up, 5.1e-5, 'probability_up');
    near(out.scenarios.bull, projection.bull, 0.00501, 'bull'); near(out.scenarios.bear, projection.bear, 0.00501, 'bear');
    near(out.scenarios.bull + out.scenarios.bear + out.scenarios.base, 1, 1e-9, 'the three scenarios');
    near(out.mean_return_pct, projection.mean_return_pct, 0.00501, 'mean_return_pct');
    near(out.expected_return, projection.p50 / reference.closes.at(-1) - 1, 1e-12, 'expected_return');
    near(out.model.log_drift, projection.log_drift, 5.1e-7, 'log_drift'); near(out.model.log_scale, projection.log_scale, 5.1e-7, 'log_scale');
    near(out.model.degrees_of_freedom, projection.degrees_of_freedom, 0.00501, 'degrees_of_freedom');
  });
}

test('Prices: one row a day, none of tomorrow, none without a value, the last 260', () => {
  const days = sessions(300, '2026-12-04');
  const quotes = days.map((date, i) => ({ date, close: 100 + i, source: 'live:x' }));
  const measure = (list) => buildMarketFeatures(list, { now: NOW, ticker: 'AIR.PA' });
  const whole = measure(quotes);
  assert.deepEqual([whole.observations, whole.first_date, whole.last_date, whole.last_close], [260, days[40], days[299], 399]);
  const odd = [{ date: days[299], close: 1, source: 'live:x' }, null, { date: '2026-02-30', close: 5 }, { date: days[298], close: 0 }, { date: days[298], close: NaN }, { date: '2026-12-07', close: 999, source: 'live:x' }];
  assert.deepEqual(measure([...odd, ...[...quotes].reverse()]), whole);
  const empty = measure([]);
  assert.deepEqual([empty.observations, empty.last_close, empty.last_age_days, empty.volatility.annualized, empty.volatility.measured, empty.quality.status, measure(null).observations], [0, null, null, 0.2, false, 'insufficient', 0]);
  for (const features of [empty, null, { last_close: 0 }, { last_close: -1 }]) assert.throws(() => projectForecastDistribution(features), /Invalid reference price/);
});
