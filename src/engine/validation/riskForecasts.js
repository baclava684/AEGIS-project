/**
 * Out-of-sample check of the risk figures shown on the Risk page.
 *
 * At each date, portfolios are drawn at random and the figures of the page are computed with the functions of production, on the past only
 * (`src/risk/stress.js`: 500 sessions, 250 for the volatility). They are then compared with the following sessions, at constant weights.
 *
 *  - `ratio`: square root of the mean of (realised variance / predicted variance). 1 is right; above 1, the risk was underestimated;
 *  - `qlike`: loss for comparing two volatility forecasts (Patton, 2011); lower is better, and it does not depend on the noise of the realised variance;
 *  - `calmer`: volatility of the calmest weights divided by that of the current weights, as promised by the page and as delivered afterwards;
 *  - `breach_rate`: share of the sessions with a loss above the 95 % VaR. 5 % is right; above, the loss was underestimated.
 *
 * Portfolios of one date share the same market: the dates are resampled, never the portfolios.
 *
 * @module engine/validation/riskForecasts
 */
import { annualVolatilityPct } from '../../risk/marketFacts.js';
import { ledoitWolfConstantCorrelation, minimumVariance } from '../quant/allocation.js';
import { historicalVar } from '../quant/risk.js';
import { arithmeticMean, ewmaVariance, mulberry32 } from '../statistics.js';

export const RISK_FORECAST_DEFAULTS = Object.freeze({ lookback: 500, horizon: 21, sizes: Object.freeze([5, 10, 20]), portfolios: 40, grossExposure: 0.8, maxPosition: 0.1, iterations: 2000, seed: 20261223 });
export const VOLATILITY_FORECASTS = Object.freeze(['page_250', 'ledoit_wolf_500', 'ewma_097', 'ewma_094', 'calmest_weights']);

const variancePerSession = (annualPct) => (annualPct / 100) ** 2 / 252;
const portfolio = (series, weights, from, to) => Array.from({ length: to - from }, (_, t) => weights.reduce((s, w, i) => s + w * series[i][from + t], 0));
const quadratic = (S, w) => w.reduce((s, a, i) => s + a * w.reduce((q, b, j) => q + S[i][j] * b, 0), 0);
const meanSquare = (values) => arithmeticMean(values.map((v) => v * v));

/** Random weights that sum to 1, never above `cap`: uniform draws, the excess is spread over the others. */
function drawWeights(random, size, cap) {
  let weights = Array.from({ length: size }, () => 0.2 + random());
  const limit = Math.max(cap, 1 / size);
  for (let k = 0; k < 50; k += 1) {
    const total = weights.reduce((a, b) => a + b, 0);
    weights = weights.map((w) => Math.min(limit, w / total));
  }
  return weights;
}

function drawStocks(random, count, size) {
  const picked = new Set();
  while (picked.size < size) picked.add(Math.floor(random() * count));
  return [...picked];
}

/** Forecasts at `start`, then what the next `horizon` sessions gave, for one portfolio. */
function observe(series, weights, start, { lookback, horizon, cap }) {
  const past = portfolio(series, weights, start - lookback, start);
  const next = portfolio(series, weights, start, start + horizon);
  const estimate = ledoitWolfConstantCorrelation(series.map((s) => s.slice(start - lookback, start)));
  if (!estimate) return null;
  const calm = minimumVariance(estimate.covariance, cap);
  const realised = meanSquare(next);
  const volatility = {
    page_250: [variancePerSession(annualVolatilityPct(past.map((value) => ({ value })), 250)), realised],
    ledoit_wolf_500: [quadratic(estimate.covariance, weights), realised],
    ewma_097: [ewmaVariance(past, { lambda: 0.97 }), realised],
    ewma_094: [ewmaVariance(past, { lambda: 0.94 }), realised],
    calmest_weights: [quadratic(estimate.covariance, calm), meanSquare(portfolio(series, calm, start, start + horizon))],
  };
  const limit = historicalVar(past, 0.95);
  return { volatility, breaches: next.filter((r) => -r > limit).length / horizon };
}

/** Mean over the portfolios of a date of each quantity that is later averaged over the dates. */
function summarizeDate(observations) {
  const row = { breach_rate: arithmeticMean(observations.map((o) => o.breaches)) };
  for (const name of VOLATILITY_FORECASTS) {
    const ratios = observations.map((o) => o.volatility[name][1] / o.volatility[name][0]);
    row[`${name}.variance_ratio`] = arithmeticMean(ratios);
    row[`${name}.qlike`] = arithmeticMean(ratios.map((r) => r - Math.log(r) - 1));
  }
  for (const [at, key] of ['calmer.promised', 'calmer.delivered'].entries()) row[key] = arithmeticMean(observations.map((o) => Math.sqrt(o.volatility.calmest_weights[at] / o.volatility.ledoit_wolf_500[at])));
  return row;
}

/** Interval at 95 % of a statistic of the dates, by resampling blocks of consecutive dates. */
export function dateInterval(rows, statistic, { iterations, seed, blockLength = 3 }) {
  const random = mulberry32(seed); const values = [];
  for (let k = 0; k < iterations; k += 1) {
    const sample = [];
    while (sample.length < rows.length) { const at = Math.floor(random() * rows.length); for (let j = 0; j < blockLength && sample.length < rows.length; j += 1) sample.push(rows[(at + j) % rows.length]); }
    values.push(statistic(sample));
  }
  values.sort((a, b) => a - b);
  return { value: statistic(rows), low: values[Math.floor(0.025 * iterations)], high: values[Math.min(iterations - 1, Math.floor(0.975 * iterations))] };
}

const meanOfColumn = (key) => (rows) => arithmeticMean(rows.map((r) => r[key]));
const rootOf = (statistic) => (rows) => Math.sqrt(statistic(rows));

/** Rule fixed before the computation: a bias is declared only when the whole interval is on one side of the right value. */
export const verdict = ({ low, high }, right) => (low > right ? 'underestimates' : high < right ? 'overestimates' : 'no_bias_shown');

/**
 * @param {number[][]} series daily returns, one line per stock, same sessions for all, oldest first
 * @param {Partial<typeof RISK_FORECAST_DEFAULTS>} [options]
 * @returns results by portfolio size; `starts` gives the index of the first session of each window
 */
export function evaluateRiskForecasts(series, options = {}) {
  const o = { ...RISK_FORECAST_DEFAULTS, ...options };
  const length = series[0].length; const starts = [];
  for (let t = o.lookback; t + o.horizon <= length; t += o.horizon) starts.push(t);
  if (starts.length < 10) throw new RangeError(`At least 10 windows are needed: ${starts.length} with ${length} sessions.`);
  const cap = Math.min(1, o.maxPosition / o.grossExposure);
  const bySize = {};
  for (const size of o.sizes) {
    const random = mulberry32(o.seed + size);
    const dates = starts.map((start) => summarizeDate(Array.from({ length: o.portfolios }, () => {
      const chosen = drawStocks(random, series.length, size);
      return observe(chosen.map((i) => series[i]), drawWeights(random, size, cap), start, { ...o, cap });
    }).filter(Boolean)));
    const bootstrap = { iterations: o.iterations, seed: o.seed };
    const forecasts = {};
    for (const name of VOLATILITY_FORECASTS) {
      const ratio = dateInterval(dates, rootOf(meanOfColumn(`${name}.variance_ratio`)), bootstrap);
      forecasts[name] = { ratio, verdict: verdict(ratio, 1), qlike: meanOfColumn(`${name}.qlike`)(dates),
        // Same portfolios, same dates: a negative difference is better than the page. The calmest weights are other portfolios, so no comparison.
        qlike_minus_page: ['page_250', 'calmest_weights'].includes(name) ? null : dateInterval(dates, (rows) => meanOfColumn(`${name}.qlike`)(rows) - meanOfColumn('page_250.qlike')(rows), bootstrap) };
    }
    const breach = dateInterval(dates, meanOfColumn('breach_rate'), bootstrap);
    const calmer = { promised: meanOfColumn('calmer.promised')(dates), delivered: dateInterval(dates, meanOfColumn('calmer.delivered'), bootstrap),
      shortfall: dateInterval(dates, (rows) => meanOfColumn('calmer.delivered')(rows) - meanOfColumn('calmer.promised')(rows), bootstrap) };
    bySize[size] = { forecasts, calmer, var_95: { breach_rate: breach, verdict: verdict(breach, 0.05) }, dates };
  }
  return { options: { ...o, cap }, windows: starts.length, starts, by_size: bySize };
}
