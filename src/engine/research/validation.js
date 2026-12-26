import { median } from '../statistics.js';
import { hacMeanTest, numericMean, pearsonCorrelation, sampleStandardDeviation } from './statistics.js';
import { isCivilDate } from '../../civilDate.js';

function clamp(value, lower, upper) {
  return Math.max(lower, Math.min(upper, value));
}

function validClose(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0;
}

/** Alignement du feature au close t avec la cible log(C_(t+h)/C_t). */
export function buildForwardReturnSamples(bars, horizon, { stride = horizon } = {}) {
  if (!Array.isArray(bars) || bars.length < 2) throw new RangeError('At least two candles are required.');
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 2520 || !Number.isInteger(stride) || stride < horizon) {
    throw new RangeError('horizon must be positive and stride must be ≥ horizon (non-overlapping labels).');
  }
  for (let index = 0; index < bars.length; index += 1) {
    const date = bars[index]?.date;
    if (!isCivilDate(date)) throw new RangeError(`Invalid bar date at index ${index}: expected YYYY-MM-DD.`);
    if (index > 0 && date <= bars[index - 1].date) {
      throw new RangeError(`Bar series not chronological or duplicate date at index ${index}.`);
    }
  }
  const samples = [];
  for (let index = 0; index + horizon < bars.length; index += stride) {
    const start = Number(bars[index]?.close);
    const end = Number(bars[index + horizon]?.close);
    if (!validClose(start) || !validClose(end)) continue;
    samples.push({
      sample_index: samples.length,
      bar_index: index,
      label_end_index: index + horizon,
      date: String(bars[index].date),
      label_end_date: String(bars[index + horizon].date),
      forward_log_return: Math.log(end / start),
    });
  }
  return samples;
}

function fitDirectionalFactor(samples, featureValues, trainEndExclusive, firstTestIndex, { minTrainingSamples = 20 } = {}) {
  const training = [];
  const testBarIndex = samples[firstTestIndex]?.bar_index;
  for (let i = 0; i < trainEndExclusive; i += 1) {
    const sample = samples[i];
    if (sample.label_end_index > testBarIndex) continue; // purge des labels qui touchent le test
    const x = Number(featureValues[sample.bar_index]);
    if (Number.isFinite(x)) training.push({ x, y: sample.forward_log_return });
  }
  if (training.length < minTrainingSamples) return { status: 'insufficient_training', n: training.length };
  const xMean = training.reduce((sum, row) => sum + row.x, 0) / training.length;
  let xSumSquares = 0;
  for (const row of training) xSumSquares += (row.x - xMean) ** 2;
  const xVariance = xSumSquares / (training.length - 1);
  if (!(xVariance > 1e-18)) return { status: 'constant_feature', n: training.length };
  const yMean = training.reduce((sum, row) => sum + row.y, 0) / training.length;
  let covariance = 0;
  let ySumSquares = 0;
  for (const row of training) {
    covariance += (row.x - xMean) * (row.y - yMean);
    ySumSquares += (row.y - yMean) ** 2;
  }
  const correlation = ySumSquares > 1e-18 ? covariance / Math.sqrt(xSumSquares * ySumSquares) : 0;
  return {
    status: 'ok',
    n: training.length,
    x_mean: xMean,
    x_std: Math.sqrt(xVariance),
    training_correlation: clamp(correlation, -1, 1),
    direction: Math.sign(correlation),
  };
}

/**
 * A market regime is one trend and one volatility, four regimes at most. Every indicator of the matrix was taken until 26 December 2026, twelve of them: almost each
 * period had a regime of its own, 106 for 153 periods, and the results by regime meant nothing. The window nearest a quarter gives the trend, a month the volatility.
 */
function regimeIndicators(contextFeatures) {
  const nearest = (kind, days) => Object.keys(contextFeatures).map((name) => ({ name, days: Number(new RegExp(`^${kind}_(\\d+)d$`).exec(name)?.[1]) })).filter((x) => x.days > 0)
    .sort((a, b) => Math.abs(a.days - days) - Math.abs(b.days - days) || a.days - b.days)[0]?.name;
  return [nearest('(?:momentum|trend)', 63), nearest('volatility', 20)].filter(Boolean);
}

function buildRegimeThresholds(samples, trainEndExclusive, firstTestIndex, contextFeatures, horizon) {
  const thresholds = {};
  if (!contextFeatures) return thresholds;
  for (const name of regimeIndicators(contextFeatures)) {
    const values = contextFeatures[name];
    const trainingValues = [];
    const testBarIndex = samples[firstTestIndex]?.bar_index;
    for (let i = 0; i < trainEndExclusive; i += 1) {
      const sample = samples[i];
      if (sample.label_end_index > testBarIndex) continue;
      const value = Number(values[sample.bar_index]);
      if (Number.isFinite(value)) trainingValues.push(value);
    }
    if (trainingValues.length >= Math.max(10, horizon)) thresholds[name] = median(trainingValues);
  }
  return thresholds;
}

function labelRegime(sample, contextFeatures, thresholds) {
  const labels = [];
  if (!contextFeatures) return 'unknown';
  for (const [name, threshold] of Object.entries(thresholds)) {
    const value = Number(contextFeatures[name]?.[sample.bar_index]);
    if (!Number.isFinite(value) || !Number.isFinite(threshold)) continue;
    if (/volatility/i.test(name)) labels.push(value > threshold ? 'volatilite_haute' : 'volatilite_basse');
    else if (/momentum|trend/i.test(name)) labels.push(value >= 0 ? 'tendance_positive' : 'tendance_negative');
  }
  return labels.length === 2 ? labels.join('+') : 'unknown'; // one of the two is not known yet at that date
}

function summarize(records, horizon) {
  if (!records.length) {
    return {
      n: 0,
      gross_mean_return: null,
      net_mean_return: null,
      net_mean_return_bps: null,
      annualized_net_sharpe: null,
      p_value_hac: null,
      p_value_bandwidth: 0,
      hit_rate: null,
      active_fraction: null,
      turnover_per_period: null,
      total_turnover: 0,
      information_coefficient: null,
      direction_accuracy: null,
      cost_return_drag: null,
    };
  }
  const gross = records.map((row) => row.gross_return);
  const net = records.map((row) => row.net_return);
  const sd = sampleStandardDeviation(net);
  const sharpe = sd > 0 ? numericMean(net) / sd * Math.sqrt(252 / horizon) : null;
  const hac = hacMeanTest(net);
  const ic = pearsonCorrelation(records.map((row) => row.feature), records.map((row) => row.forward_return));
  const directional = records.filter((row) => Math.abs(row.position) > 1e-12);
  const correct = directional.filter((row) => Math.sign(row.position) === Math.sign(row.forward_return)).length;
  return {
    n: records.length,
    gross_mean_return: numericMean(gross),
    net_mean_return: numericMean(net),
    net_mean_return_bps: numericMean(net) * 10000,
    annualized_net_sharpe: sharpe,
    p_value_hac: hac.p_value,
    p_value_bandwidth: hac.bandwidth,
    hit_rate: directional.length ? correct / directional.length : null,
    active_fraction: directional.length / records.length,
    turnover_per_period: records.reduce((sum, row) => sum + row.turnover, 0) / records.length,
    total_turnover: records.reduce((sum, row) => sum + row.turnover, 0),
    information_coefficient: ic,
    direction_accuracy: directional.length ? correct / directional.length : null,
    cost_return_drag: numericMean(gross) - numericMean(net),
  };
}

function splitIndices(start, end, count) {
  const length = end - start;
  const folds = Math.min(count, length);
  const groups = [];
  for (let fold = 0; fold < folds; fold += 1) {
    const from = start + Math.floor(fold * length / folds);
    const to = start + Math.floor((fold + 1) * length / folds);
    if (to > from) groups.push([from, to]);
  }
  return groups;
}

function evaluateTestGroup(samples, featureValues, contextFeatures, groupStart, groupEnd, horizon, costsBps, previousPosition, minTrainingSamples) {
  const fit = fitDirectionalFactor(samples, featureValues, groupStart, groupStart, { minTrainingSamples });
  if (fit.status !== 'ok') return { status: fit.status, fit, records: [], previous_position: previousPosition };
  const regimeThresholds = buildRegimeThresholds(samples, groupStart, groupStart, contextFeatures, horizon);
  const records = [];
  let prior = previousPosition;
  for (let i = groupStart; i < groupEnd; i += 1) {
    const sample = samples[i];
    const rawFeature = Number(featureValues[sample.bar_index]);
    let position = 0;
    if (Number.isFinite(rawFeature)) {
      const z = (rawFeature - fit.x_mean) / fit.x_std;
      position = fit.direction * clamp(z / 2, -1, 1);
    }
    const turnover = Math.abs(position - prior);
    const gross = position * sample.forward_log_return;
    const net = gross - costsBps / 10000 * turnover;
    records.push({
      date: sample.date,
      feature: rawFeature,
      forward_return: sample.forward_log_return,
      position,
      gross_return: gross,
      net_return: net,
      turnover,
      regime: labelRegime(sample, contextFeatures, regimeThresholds),
      training_correlation: fit.training_correlation,
    });
    prior = position;
  }
  return { status: 'ok', fit, records, previous_position: prior };
}

function aggregateRegimes(records, horizon) {
  const grouped = new Map();
  for (const row of records) {
    const key = row.regime || 'unknown';
    const values = grouped.get(key) || [];
    values.push(row);
    grouped.set(key, values);
  }
  return Object.fromEntries([...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([regime, rows]) => [regime, summarize(rows, horizon)]));
}

function splitSampleBounds(samples) {
  const n = samples.length;
  const devStart = Math.floor(n * 0.5);
  const devEnd = Math.floor(n * 0.8);
  return { n, devStart, devEnd, lockedStart: devEnd };
}

/**
 * Chronological expanding walk-forward on the development interval. The last 20%
 * of non-overlapping labels is deliberately withheld for a separate locked evaluation.
 */
export function evaluateFactorWalkForward({
  bars,
  featureValues,
  horizon = 5,
  costsBps = 10,
  folds = 4,
  evaluationFraction = 1,
  minSamples = 60,
  minTrainingSamples = 20,
  contextFeatures = null,
}) {
  if (!Array.isArray(bars) || !featureValues || typeof featureValues.length !== 'number' || featureValues.length !== bars.length) {
    throw new TypeError('bars and featureValues must be aligned.');
  }
  if (!Number.isInteger(folds) || folds < 1 || folds > 20) throw new RangeError('folds must be between 1 and 20.');
  if (!(evaluationFraction > 0 && evaluationFraction <= 1) || !Number.isFinite(costsBps) || costsBps < 0) throw new RangeError('Invalid validation parameters.');
  const samples = buildForwardReturnSamples(bars, horizon);
  const bounds = splitSampleBounds(samples);
  const requestedTestCount = bounds.devEnd - bounds.devStart;
  if (samples.length < minSamples || requestedTestCount < 4) {
    return {
      status: 'insufficient_data',
      sample_count: samples.length,
      development: null,
      locked_out_of_sample: { status: 'not_evaluated' },
      reason: `At least ${minSamples} non-overlapping observations are required; ${samples.length} available.`,
    };
  }
  const evaluationStart = bounds.devStart + Math.floor(requestedTestCount * (1 - evaluationFraction));
  const groups = splitIndices(evaluationStart, bounds.devEnd, folds);
  const records = [];
  const foldResults = [];
  let priorPosition = 0;
  for (const [start, end] of groups) {
    const evaluated = evaluateTestGroup(samples, featureValues, contextFeatures, start, end, horizon, costsBps, priorPosition, minTrainingSamples);
    foldResults.push({
      status: evaluated.status,
      date_start: samples[start]?.date ?? null,
      date_end: samples[end - 1]?.date ?? null,
      training_observations: evaluated.fit?.n ?? 0,
      training_correlation: evaluated.fit?.training_correlation ?? null,
      metrics: summarize(evaluated.records, horizon),
    });
    records.push(...evaluated.records);
    priorPosition = evaluated.previous_position;
  }
  const successfulFolds = foldResults.filter((fold) => fold.status === 'ok');
  const foldSharpes = successfulFolds.map((fold) => fold.metrics.annualized_net_sharpe).filter(Number.isFinite);
  const development = {
    status: records.length ? 'evaluated' : 'insufficient_training',
    date_start: records[0]?.date ?? samples[evaluationStart]?.date ?? null,
    date_end: records.at(-1)?.date ?? samples[bounds.devEnd - 1]?.date ?? null,
    folds: foldResults,
    metrics: summarize(records, horizon),
    regime_metrics: aggregateRegimes(records, horizon),
    // Of all the folds: one that could not be trained, for want of history, has proved nothing. Counted apart, a single good fold of four made a stable signal.
    stable_positive_folds: foldResults.length ? successfulFolds.filter((fold) => (fold.metrics.annualized_net_sharpe ?? -Infinity) > 0).length / foldResults.length : null,
    fold_sharpe_dispersion: foldSharpes.length >= 2 ? sampleStandardDeviation(foldSharpes) : null,
    return_series: records.map((row) => row.net_return),
    return_dates: records.map((row) => row.date),
  };
  return {
    status: development.status,
    sample_count: samples.length,
    split: {
      train_and_discovery_fraction: 0.5,
      walk_forward_development_fraction: 0.3,
      locked_out_of_sample_fraction: 0.2,
      train_discovery_start_sample: 0,
      walk_forward_start_sample: bounds.devStart,
      locked_start_sample: bounds.lockedStart,
      locked_start_date: samples[bounds.lockedStart]?.date ?? null,
      horizon,
      stride: horizon,
      purged_labels: true,
    },
    development,
    _samples: samples,
    _bounds: bounds,
  };
}

/** Over how many periods the choices of a signal are really spread (inverse of their concentration): 1 when it differs from its mean position a single time. */
function periodsThatCount(departures) {
  const squares = departures.map((d) => d * d); const total = squares.reduce((sum, s) => sum + s, 0); const fourth = squares.reduce((sum, s) => sum + s * s, 0);
  return total > 1e-12 * departures.length ? total * total / fourth : 0; // below: a constant position, but for its rounding
}

/** Évalue une seule fois le segment chronologique final, non utilisé au classement de découverte. */
export function evaluateLockedOutOfSample({
  bars,
  featureValues,
  horizon = 5,
  costsBps = 10,
  minSamples = 60,
  minTrainingSamples = 20,
  contextFeatures = null,
}) {
  if (!Array.isArray(bars) || !featureValues || featureValues.length !== bars.length) throw new TypeError('bars and featureValues must be aligned.');
  const samples = buildForwardReturnSamples(bars, horizon);
  const bounds = splitSampleBounds(samples);
  const start = bounds.lockedStart;
  if (samples.length < minSamples || samples.length - start < 4) {
    return { status: 'insufficient_data', date_start: samples[start]?.date ?? null, metrics: summarize([], horizon), cost_sensitivity: {}, return_series: [], return_dates: [] };
  }
  const fit = fitDirectionalFactor(samples, featureValues, start, start, { minTrainingSamples });
  if (fit.status !== 'ok') {
    return { status: fit.status, date_start: samples[start]?.date ?? null, metrics: summarize([], horizon), cost_sensitivity: {}, return_series: [], return_dates: [], training_observations: fit.n ?? 0 };
  }
  const regimeThresholds = buildRegimeThresholds(samples, start, start, contextFeatures, horizon);
  const positions = [];
  let priorPosition = 0;
  for (let i = start; i < samples.length; i += 1) {
    const sample = samples[i];
    const x = Number(featureValues[sample.bar_index]);
    const z = Number.isFinite(x) ? (x - fit.x_mean) / fit.x_std : 0;
    const position = Number.isFinite(x) ? fit.direction * clamp(z / 2, -1, 1) : 0;
    const turnover = Math.abs(position - priorPosition);
    positions.push({
      date: sample.date,
      feature: x,
      forward_return: sample.forward_log_return,
      position,
      turnover,
      regime: labelRegime(sample, contextFeatures, regimeThresholds),
      gross_return: position * sample.forward_log_return,
    });
    priorPosition = position;
  }
  const withCosts = (rate) => positions.map((row) => ({ ...row, net_return: row.gross_return - rate / 10000 * row.turnover }));
  const baseRecords = withCosts(costsBps);
  const benchmarkRecords = positions.map((row, index) => ({ ...row, position: 1, turnover: index === 0 ? 1 : 0,
    gross_return: row.forward_return,
    net_return: row.forward_return - (index === 0 ? costsBps / 10000 : 0),
  }));
  const costSensitivity = {};
  for (const multiplier of [1, 2, 5]) {
    const rate = costsBps * multiplier;
    costSensitivity[`${multiplier}x`] = {
      costs_bps: rate,
      ...summarize(withCosts(rate), horizon),
    };
  }
  const metrics = summarize(baseRecords, horizon);
  const meanPosition = numericMean(positions.map((row) => row.position));
  return {
    status: 'evaluated',
    date_start: positions[0]?.date ?? null,
    date_end: positions.at(-1)?.date ?? null,
    training_observations: fit.n,
    training_correlation: fit.training_correlation,
    metrics,
    regime_metrics: aggregateRegimes(baseRecords, horizon),
    cost_sensitivity: costSensitivity,
    benchmarks: {
      cash: { n: baseRecords.length, net_mean_return: 0, annualized_net_sharpe: 0, p_value_hac: null },
      buy_and_hold: summarize(benchmarkRecords, horizon),
    },
    return_series: baseRecords.map((row) => row.net_return),
    // What the moments chosen add to holding the stock all along in the same mean proportion: a stock that rises by itself makes any signal that mostly buys look good.
    timing_series: baseRecords.map((row) => row.net_return - meanPosition * row.forward_return),
    timing_periods: periodsThatCount(positions.map((row) => row.position - meanPosition)),
    return_dates: baseRecords.map((row) => row.date),
    raw_records: baseRecords,
  };
}

/** Résumé sérialisable des métriques : les séries individuelles sont volontairement exclues. */
export function summarizeValidationResult(result) {
  if (!result || typeof result !== 'object') return null;
  return {
    status: result.status,
    sample_count: result.sample_count ?? null,
    split: result.split ?? null,
    development: result.development ? {
      status: result.development.status,
      date_start: result.development.date_start,
      date_end: result.development.date_end,
      folds: result.development.folds,
      metrics: result.development.metrics,
      regime_metrics: result.development.regime_metrics,
      stable_positive_folds: result.development.stable_positive_folds,
      fold_sharpe_dispersion: result.development.fold_sharpe_dispersion,
    } : null,
    locked_out_of_sample: result.locked_out_of_sample ? {
      status: result.locked_out_of_sample.status,
      date_start: result.locked_out_of_sample.date_start,
      date_end: result.locked_out_of_sample.date_end,
      training_observations: result.locked_out_of_sample.training_observations,
      training_correlation: result.locked_out_of_sample.training_correlation,
      metrics: result.locked_out_of_sample.metrics,
      regime_metrics: result.locked_out_of_sample.regime_metrics,
      cost_sensitivity: result.locked_out_of_sample.cost_sensitivity,
      benchmarks: result.locked_out_of_sample.benchmarks,
    } : null,
    reason: result.reason,
  };
}
