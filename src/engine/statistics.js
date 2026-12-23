/**
 * Socle statistique sans dépendance d’AEGIS.
 *
 * Toutes les fonctions sont pures, déterministes et tolérantes aux échantillons
 * incomplets : une donnée non finie est ignorée, jamais remplacée par zéro.
 * Les rendements sont exprimés en décimales (0,01 = 1 %) sauf suffixe `_pct`.
 */

export const TRADING_DAYS_PER_YEAR = 252;
export const CALENDAR_DAYS_PER_YEAR = 365.25;
const EPSILON = 1e-12;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function finiteValues(values) {
  return Array.from(values || []).filter(Number.isFinite);
}

export function mean(values) {
  const clean = finiteValues(values);
  return clean.length ? clean.reduce((sum, value) => sum + value, 0) / clean.length : null;
}

/**
 * Plain mean: a missing value makes the result NaN, where `mean` skips it. For computations on complete series (risk, regime, allocation),
 * where a hole must be seen rather than hidden.
 * @param {readonly number[]} values
 * @returns {number}
 */
export function arithmeticMean(values) {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

export function variance(values, { sample = false } = {}) {
  const clean = finiteValues(values);
  if (clean.length < 2) return null;
  const avg = mean(clean);
  const denominator = sample ? clean.length - 1 : clean.length;
  return clean.reduce((sum, value) => sum + (value - avg) ** 2, 0) / denominator;
}

export function standardDeviation(values, options) {
  const result = variance(values, options);
  return result === null ? null : Math.sqrt(Math.max(0, result));
}

export function quantile(values, probability) {
  const clean = finiteValues(values).sort((a, b) => a - b);
  if (!clean.length) return null;
  if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
    throw new RangeError('The quantile must be between 0 and 1.');
  }
  if (clean.length === 1 || probability === 0) return clean[0];
  if (probability === 1) return clean.at(-1);
  const position = (clean.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return clean[lower];
  const fraction = position - lower;
  return clean[lower] * (1 - fraction) + clean[upper] * fraction;
}

/**
 * Same quantile, interpolated as `a + (b − a)·t` (NumPy, pandas) instead of `a·(1 − t) + b·t`. The last digit can differ: recorded studies and
 * experiments depend on it, so both are kept.
 */
export function quantileLerp(values, probability) {
  const clean = finiteValues(values).sort((left, right) => left - right);
  if (!clean.length) return null;
  if (clean.length === 1) return clean[0];
  const position = (clean.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return clean[lower];
  return clean[lower] + (clean[upper] - clean[lower]) * (position - lower);
}

/**
 * @param {ReadonlyArray<number | null | undefined>} values
 * @returns {number | null} null sans aucune valeur finie
 */
export function median(values) {
  return quantile(values, 0.5);
}

export function weightedMean(values, weights) {
  let sum = 0;
  let weightSum = 0;
  for (let index = 0; index < (values?.length || 0); index += 1) {
    const value = values[index];
    const weight = weights?.[index];
    if (!Number.isFinite(value) || !Number.isFinite(weight) || weight <= 0) continue;
    sum += value * weight;
    weightSum += weight;
  }
  return weightSum > 0 ? sum / weightSum : null;
}

export function effectiveSampleSize(weights) {
  const clean = finiteValues(weights).filter((weight) => weight > 0);
  const sum = clean.reduce((total, weight) => total + weight, 0);
  const squares = clean.reduce((total, weight) => total + weight * weight, 0);
  return squares > 0 ? sum * sum / squares : 0;
}

export function weightedQuantile(values, weights, probability) {
  const pairs = [];
  for (let index = 0; index < (values?.length || 0); index += 1) {
    if (Number.isFinite(values[index]) && Number.isFinite(weights?.[index]) && weights[index] > 0) {
      pairs.push({ value: values[index], weight: weights[index] });
    }
  }
  if (!pairs.length) return null;
  pairs.sort((a, b) => a.value - b.value);
  const total = pairs.reduce((sum, pair) => sum + pair.weight, 0);
  const target = clamp(probability, 0, 1) * total;
  let cumulative = 0;
  for (const pair of pairs) {
    cumulative += pair.weight;
    if (cumulative >= target) return pair.value;
  }
  return pairs.at(-1).value;
}

export function medianAbsoluteDeviation(values, { normalConsistent = true } = {}) {
  const center = median(values);
  if (center === null) return null;
  const deviations = finiteValues(values).map((value) => Math.abs(value - center));
  const mad = median(deviations);
  return mad === null ? null : mad * (normalConsistent ? 1.482602218505602 : 1);
}

/** Winsorisation symétrique par quantiles ; aucune observation n'est supprimée. */
export function winsorize(values, lowerProbability = 0.05, upperProbability = 0.95) {
  const clean = finiteValues(values);
  if (clean.length < 5) return clean.slice();
  const lower = quantile(clean, lowerProbability);
  const upper = quantile(clean, upperProbability);
  return clean.map((value) => clamp(value, lower, upper));
}

export function simpleReturns(closes) {
  const clean = finiteValues(closes);
  const returns = [];
  for (let index = 1; index < clean.length; index += 1) {
    if (clean[index - 1] > 0 && clean[index] > 0) returns.push(clean[index] / clean[index - 1] - 1);
  }
  return returns;
}

export function logReturns(closes) {
  const clean = finiteValues(closes);
  const returns = [];
  for (let index = 1; index < clean.length; index += 1) {
    if (clean[index - 1] > 0 && clean[index] > 0) returns.push(Math.log(clean[index] / clean[index - 1]));
  }
  return returns;
}

/** Variance EWMA de type RiskMetrics, amorcée sur la variance non conditionnelle. */
export function ewmaVariance(returns, { lambda = 0.94 } = {}) {
  const clean = finiteValues(returns);
  if (!clean.length) return null;
  if (clean.length === 1) return clean[0] * clean[0];
  const decay = clamp(lambda, 0.5, 0.999);
  let current = variance(clean) ?? clean[0] * clean[0];
  for (const value of clean) current = decay * current + (1 - decay) * value * value;
  return Math.max(0, current);
}

export function downsideDeviation(returns, minimumAcceptableReturn = 0, annualization = 1) {
  const clean = finiteValues(returns);
  if (!clean.length) return null;
  const downside = clean.map((value) => Math.min(0, value - minimumAcceptableReturn) ** 2);
  return Math.sqrt(downside.reduce((sum, value) => sum + value, 0) / clean.length) * Math.sqrt(annualization);
}

/**
 * Sharpe and Sortino: one definition for the whole of AEGIS (ADR-027), recorded beside each result. A result without it was computed with the
 * earlier formula, (annual growth rate − rate) / volatility, which is lower by about half the volatility.
 */
export const RATIO_DEFINITION = 'arithmetic-excess';
const MIN_RATIO_OBSERVATIONS = 20;

/** Annual rate in percent to rate per period, compounded. */
export function periodicRate(annualPct, periods = TRADING_DAYS_PER_YEAR) {
  return (1 + annualPct / 100) ** (1 / periods) - 1;
}

/** Mean return above the rate / sample standard deviation (n − 1), annualized. Null under `minObservations` or without dispersion. */
export function annualizedSharpe(returns, { rfPerPeriod = 0, periods = TRADING_DAYS_PER_YEAR, minObservations = MIN_RATIO_OBSERVATIONS } = {}) {
  const clean = finiteValues(returns);
  if (clean.length < minObservations) return null;
  const deviation = standardDeviation(clean, { sample: true });
  return deviation > EPSILON ? (mean(clean) - rfPerPeriod) / deviation * Math.sqrt(periods) : null;
}

/** Same numerator / downside deviation: only the returns below the rate, squared, averaged over all observations. */
export function annualizedSortino(returns, { rfPerPeriod = 0, periods = TRADING_DAYS_PER_YEAR, minObservations = MIN_RATIO_OBSERVATIONS } = {}) {
  const clean = finiteValues(returns);
  if (clean.length < minObservations) return null;
  const downside = downsideDeviation(clean, rfPerPeriod);
  return downside > EPSILON ? (mean(clean) - rfPerPeriod) * periods / (downside * Math.sqrt(periods)) : null;
}

export function autocorrelation(values, lag = 1) {
  const clean = finiteValues(values);
  if (clean.length <= lag + 2) return null;
  const avg = mean(clean);
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < clean.length; index += 1) {
    denominator += (clean[index] - avg) ** 2;
    if (index >= lag) numerator += (clean[index] - avg) * (clean[index - lag] - avg);
  }
  return denominator > EPSILON ? clamp(numerator / denominator, -1, 1) : null;
}

/** Régression linéaire y = a + b*x, x étant l'indice chronologique. */
export function trendRegression(values) {
  const clean = finiteValues(values);
  if (clean.length < 3) return { slope: null, intercept: null, r_squared: null, observations: clean.length };
  const xMean = (clean.length - 1) / 2;
  const yMean = mean(clean);
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < clean.length; index += 1) {
    numerator += (index - xMean) * (clean[index] - yMean);
    denominator += (index - xMean) ** 2;
  }
  if (denominator <= EPSILON) return { slope: 0, intercept: yMean, r_squared: 0, observations: clean.length };
  const slope = numerator / denominator;
  const intercept = yMean - slope * xMean;
  let residual = 0;
  let total = 0;
  for (let index = 0; index < clean.length; index += 1) {
    residual += (clean[index] - (intercept + slope * index)) ** 2;
    total += (clean[index] - yMean) ** 2;
  }
  return {
    slope,
    intercept,
    r_squared: total > EPSILON ? clamp(1 - residual / total, 0, 1) : 0,
    observations: clean.length,
  };
}

/** Approximation rationnelle d'Acklam, précision suffisante pour les quantiles financiers usuels. */
export function normalQuantile(probability) {
  if (!(probability > 0 && probability < 1)) {
    if (probability === 0) return -Infinity;
    if (probability === 1) return Infinity;
    throw new RangeError('Normal probability outside [0, 1].');
  }
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  const high = 1 - low;
  let result;
  if (probability < low) {
    const q = Math.sqrt(-2 * Math.log(probability));
    result = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (probability > high) {
    const q = Math.sqrt(-2 * Math.log1p(-probability));
    result = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = probability - 0.5;
    const r = q * q;
    result = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  return result;
}

export function normalCdf(value) {
  // Abramowitz-Stegun 7.1.26, erreur absolue < 7,5e-8.
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

export function logGamma(value) {
  const coefficients = [
    676.5203681218851, -1259.1392167224028, 771.3234287776531,
    -176.6150291621406, 12.507343278686905, -0.13857109526572012,
    9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (value < 0.5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * value)) - logGamma(1 - value);
  const z = value - 1;
  let series = 0.9999999999998099;
  for (let index = 0; index < coefficients.length; index += 1) series += coefficients[index] / (z + index + 1);
  const t = z + coefficients.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(series);
}

function betaContinuedFraction(a, b, x) {
  const maxIterations = 250;
  const epsilon = 3e-14;
  const floor = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < floor) d = floor;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let coefficient = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + coefficient * d;
    if (Math.abs(d) < floor) d = floor;
    c = 1 + coefficient / c;
    if (Math.abs(c) < floor) c = floor;
    d = 1 / d;
    h *= d * c;
    coefficient = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + coefficient * d;
    if (Math.abs(d) < floor) d = floor;
    c = 1 + coefficient / c;
    if (Math.abs(c) < floor) c = floor;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < epsilon) break;
  }
  return h;
}

/** Fonction bêta incomplète régularisée I_x(a, b). */
export function regularizedIncompleteBeta(x, a, b) {
  if (!(a > 0) || !(b > 0)) return null;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x));
  if (x < (a + 1) / (a + b + 2)) return front * betaContinuedFraction(a, b, x) / a;
  return 1 - front * betaContinuedFraction(b, a, 1 - x) / b;
}

export function studentTCdf(value, degreesOfFreedom) {
  const df = Number(degreesOfFreedom);
  if (!Number.isFinite(value)) return value > 0 ? 1 : 0;
  if (!(df > 0)) return null;
  if (!Number.isFinite(df) || df > 1e7) return normalCdf(value);
  if (value === 0) return 0.5;
  const z = df / (df + value * value);
  const tail = 0.5 * regularizedIncompleteBeta(z, df / 2, 0.5);
  return value > 0 ? 1 - tail : tail;
}

const studentTQuantileCache = new Map();

export function studentTQuantile(probability, degreesOfFreedom) {
  const p = Number(probability);
  const df = Number(degreesOfFreedom);
  if (!(p > 0 && p < 1)) {
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    throw new RangeError('Student probability outside [0, 1].');
  }
  if (!(df > 0)) throw new RangeError('Invalid Student degrees of freedom.');
  if (df > 1e7) return normalQuantile(p);
  const key = `${p.toFixed(8)}|${df.toFixed(4)}`;
  if (studentTQuantileCache.has(key)) return studentTQuantileCache.get(key);
  let low = -1;
  let high = 1;
  while (studentTCdf(low, df) > p) low *= 2;
  while (studentTCdf(high, df) < p) high *= 2;
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const middle = (low + high) / 2;
    if (studentTCdf(middle, df) < p) low = middle;
    else high = middle;
  }
  const result = (low + high) / 2;
  if (studentTQuantileCache.size > 500) studentTQuantileCache.clear();
  studentTQuantileCache.set(key, result);
  return result;
}

export function sigmoid(value) {
  if (value >= 0) {
    const exp = Math.exp(-value);
    return 1 / (1 + exp);
  }
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

export function logit(probability) {
  const p = clamp(probability, 1e-9, 1 - 1e-9);
  return Math.log(p / (1 - p));
}

export function logLoss(probability, outcome) {
  const p = clamp(probability, 1e-12, 1 - 1e-12);
  return outcome === 1 ? -Math.log(p) : -Math.log(1 - p);
}

export function pinballLoss(actual, forecast, probability) {
  if (![actual, forecast, probability].every(Number.isFinite)) return null;
  const error = actual - forecast;
  return error >= 0 ? probability * error : (probability - 1) * error;
}

/** Interval score de Gneiting-Raftery : plus bas = meilleur, pénalise les trous de couverture. */
export function intervalScore(actual, lower, upper, alpha = 0.2) {
  if (![actual, lower, upper, alpha].every(Number.isFinite) || !(alpha > 0 && alpha < 1)) return null;
  const width = upper - lower;
  const lowerPenalty = actual < lower ? 2 / alpha * (lower - actual) : 0;
  const upperPenalty = actual > upper ? 2 / alpha * (actual - upper) : 0;
  return width + lowerPenalty + upperPenalty;
}

/**
 * Ratio d'Omega au seuil donné : masse de gains au-dessus du seuil divisée
 * par la masse de pertes en dessous. Sensible à toute la distribution, pas
 * seulement à la variance ; renvoie null quand la masse de pertes est
 * nulle (convention Vibe-Trading, MIT — agent/backtest/metrics.py).
 */
export function omegaRatio(returns, threshold = 0) {
  const clean = finiteValues(returns);
  if (clean.length < 2) return null;
  let gains = 0;
  let losses = 0;
  for (const value of clean) {
    const excess = value - threshold;
    if (excess > 0) gains += excess;
    else if (excess < 0) losses -= excess;
  }
  if (losses <= 1e-12) return null;
  return Number((gains / losses).toFixed(4));
}

export function maxDrawdown(values) {
  const clean = finiteValues(values);
  if (!clean.length) return null;
  let peak = clean[0];
  let worst = 0;
  let peakIndex = 0;
  let longestDuration = 0;
  let currentDuration = 0;
  for (let index = 0; index < clean.length; index += 1) {
    if (clean[index] >= peak) {
      peak = clean[index];
      peakIndex = index;
      currentDuration = 0;
    } else {
      currentDuration = index - peakIndex;
      longestDuration = Math.max(longestDuration, currentDuration);
    }
    worst = Math.min(worst, clean[index] / peak - 1);
  }
  return { max_drawdown: worst, longest_duration_observations: longestDuration };
}

export function ulcerIndex(values) {
  const clean = finiteValues(values);
  if (!clean.length) return null;
  let peak = clean[0];
  const squared = [];
  for (const value of clean) {
    peak = Math.max(peak, value);
    squared.push(((value / peak - 1) * 100) ** 2);
  }
  return Math.sqrt(mean(squared));
}

export function historicalExpectedShortfall(returns, alpha = 0.05) {
  const threshold = quantile(returns, alpha);
  if (threshold === null) return { value_at_risk: null, expected_shortfall: null, observations: 0 };
  const tail = finiteValues(returns).filter((value) => value <= threshold);
  return {
    value_at_risk: threshold,
    expected_shortfall: tail.length ? mean(tail) : threshold,
    observations: tail.length,
  };
}

export function regularityMetrics(dates) {
  const timestamps = Array.from(new Set(dates || []))
    .map((date) => Date.parse(`${date}T00:00:00Z`))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (timestamps.length < 2) {
    return { observations: timestamps.length, span_days: 0, coverage: 0, max_gap_days: null, regular: false };
  }
  const gaps = timestamps.slice(1).map((value, index) => (value - timestamps[index]) / 86400000);
  const span = (timestamps.at(-1) - timestamps[0]) / 86400000;
  const expectedWeekdays = Math.max(1, span * 5 / 7);
  const coverage = clamp(timestamps.length / expectedWeekdays, 0, 1);
  const maxGap = Math.max(...gaps);
  return {
    observations: timestamps.length,
    span_days: span,
    coverage: Number(coverage.toFixed(4)),
    max_gap_days: maxGap,
    regular: timestamps.length >= 21 && span > 0 && timestamps.length / span * CALENDAR_DAYS_PER_YEAR >= 200 && maxGap <= 7,
  };
}

export function hashSeed(text) {
  let hash = 2166136261;
  for (const character of String(text)) {
    hash ^= codePointAt(character, 0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function codePointAt(character, index) {
  return character.codePointAt(index) || 0;
}

/** PRNG déterministe, uniquement pour les diagnostics bootstrap reproductibles. */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
