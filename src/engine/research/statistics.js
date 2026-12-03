const SQRT_2PI = Math.sqrt(2 * Math.PI);
const EULER_MASCHERONI = 0.5772156649015329;

export function finiteValues(values) {
  return Array.from(values || [], Number).filter(Number.isFinite);
}

export function mean(values) {
  const clean = finiteValues(values);
  if (!clean.length) return null;
  return clean.reduce((sum, value) => sum + value, 0) / clean.length;
}

export function sampleVariance(values) {
  const clean = finiteValues(values);
  if (clean.length < 2) return null;
  const center = clean.reduce((sum, value) => sum + value, 0) / clean.length;
  return clean.reduce((sum, value) => sum + (value - center) ** 2, 0) / (clean.length - 1);
}

export function sampleStandardDeviation(values) {
  const variance = sampleVariance(values);
  return variance === null ? null : Math.sqrt(variance);
}

export function pearsonCorrelation(left, right) {
  const x = [];
  const y = [];
  const n = Math.min(left?.length || 0, right?.length || 0);
  for (let i = 0; i < n; i += 1) {
    const a = Number(left[i]);
    const b = Number(right[i]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      x.push(a);
      y.push(b);
    }
  }
  if (x.length < 3) return null;
  const mx = mean(x), my = mean(y);
  let covariance = 0, vx = 0, vy = 0;
  for (let i = 0; i < x.length; i += 1) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    covariance += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (!(vx > 0) || !(vy > 0)) return null;
  return Math.max(-1, Math.min(1, covariance / Math.sqrt(vx * vy)));
}

export function normalCdf(value) {
  if (!Number.isFinite(value)) return value === Infinity ? 1 : value === -Infinity ? 0 : null;
  // Approximation de Abramowitz & Stegun, précision absolue ~7.5e-8.
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/** Approximation rationnelle d'Acklam pour l'inverse de la CDF normale standard. */
export function inverseNormalCdf(probability) {
  if (!(probability > 0 && probability < 1)) throw new RangeError('probability doit appartenir à (0, 1).');
  const a = [-3.969683028665376e+1, 2.209460984245205e+2, -2.759285104469687e+2, 1.383577518672690e+2, -3.066479806614716e+1, 2.506628277459239];
  const b = [-5.447609879822406e+1, 1.615858368580409e+2, -1.556989798598866e+2, 6.680131188771972e+1, -1.328068155288572e+1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  const high = 1 - low;
  if (probability < low) {
    const q = Math.sqrt(-2 * Math.log(probability));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (probability > high) {
    const q = Math.sqrt(-2 * Math.log(1 - probability));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = probability - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** FDR Benjamini–Hochberg (contrôle sous indépendance ou dépendance positive). */
export function benjaminiHochberg(records, { pKey = 'p_value' } = {}) {
  return adjustFalseDiscoveryRate(records, { pKey, method: 'BH' });
}

/** FDR Benjamini–Yekutieli, plus conservateur et valide sous dépendance arbitraire. */
export function benjaminiYekutieli(records, { pKey = 'p_value' } = {}) {
  return adjustFalseDiscoveryRate(records, { pKey, method: 'BY' });
}

function adjustFalseDiscoveryRate(records, { pKey, method }) {
  if (!Array.isArray(records)) throw new TypeError('records doit être un tableau.');
  const valid = records.map((record, index) => ({ index, raw: record?.[pKey], p: Number(record?.[pKey]) }))
    .filter((item) => item.raw !== null && item.raw !== undefined && Number.isFinite(item.p) && item.p >= 0 && item.p <= 1)
    .sort((a, b) => a.p - b.p || a.index - b.index);
  const result = records.map((record) => ({ ...record, q_value: null }));
  if (!valid.length) return result;
  const n = valid.length;
  const harmonic = method === 'BY' ? Array.from({ length: n }, (_, i) => 1 / (i + 1)).reduce((a, b) => a + b, 0) : 1;
  let adjusted = 1;
  for (let i = n - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    adjusted = Math.min(adjusted, valid[i].p * n * harmonic / rank);
    result[valid[i].index].q_value = Math.max(0, Math.min(1, adjusted));
  }
  return result;
}

/**
 * Newey–West HAC test de moyenne nulle pour une série temporelle.
 * Le p-value utilise l'approximation normale asymptotique ; il ne remplace pas
 * une inférence par blocs lorsque l'échantillon est court ou très dépendant.
 */
export function hacMeanTest(values, { maxLag = null } = {}) {
  const sample = finiteValues(values);
  const n = sample.length;
  if (n < 3) return { n, mean: n ? mean(sample) : null, standard_error: null, t_statistic: null, p_value: null, bandwidth: 0 };
  const center = mean(sample);
  const bandwidth = Math.min(n - 1, maxLag === null ? Math.floor(4 * (n / 100) ** (2 / 9)) : Math.max(0, Math.floor(maxLag)));
  let longRunVariance = sample.reduce((sum, value) => sum + (value - center) ** 2, 0) / n;
  for (let lag = 1; lag <= bandwidth; lag += 1) {
    let covariance = 0;
    for (let i = lag; i < n; i += 1) covariance += (sample[i] - center) * (sample[i - lag] - center);
    covariance /= n;
    const weight = 1 - lag / (bandwidth + 1);
    longRunVariance += 2 * weight * covariance;
  }
  longRunVariance = Math.max(0, longRunVariance);
  const standardError = Math.sqrt(longRunVariance / n);
  if (!(standardError > 0)) return { n, mean: center, standard_error: 0, t_statistic: null, p_value: null, bandwidth };
  const tStatistic = center / standardError;
  return {
    n,
    mean: center,
    standard_error: standardError,
    t_statistic: tStatistic,
    p_value: Math.min(1, 2 * (1 - normalCdf(Math.abs(tStatistic)))),
    bandwidth,
  };
}

function momentShape(values) {
  const n = values.length;
  const center = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - center) ** 2, 0) / n;
  if (!(variance > 0)) return { skewness: 0, excess_kurtosis: 0 };
  const sd = Math.sqrt(variance);
  const third = values.reduce((sum, value) => sum + ((value - center) / sd) ** 3, 0) / n;
  const fourth = values.reduce((sum, value) => sum + ((value - center) / sd) ** 4, 0) / n;
  return { skewness: third, excess_kurtosis: fourth - 3 };
}

function sharpe(values) {
  const sample = finiteValues(values);
  if (sample.length < 2) return null;
  const sd = sampleStandardDeviation(sample);
  return sd > 0 ? mean(sample) / sd : null;
}

/**
 * Probabilité de Sharpe (PSR) contre le Sharpe nul attendu au maximum après N essais.
 * C'est une approximation de Deflated Sharpe Ratio ; les rendements doivent être
 * alignés temporellement et les essais réellement explorés doivent alimenter `trials`.
 */
export function deflatedSharpeRatio(values, { trials = 1, benchmarkSharpe = 0 } = {}) {
  const sample = finiteValues(values);
  if (sample.length < 3 || !Number.isInteger(trials) || trials < 1 || !Number.isFinite(benchmarkSharpe)) {
    return { probability: null, sharpe: null, benchmark_sharpe: null, n: sample.length, trials, reason: 'insufficient_or_invalid_inputs' };
  }
  const observed = sharpe(sample);
  if (!Number.isFinite(observed)) return { probability: null, sharpe: null, benchmark_sharpe: null, n: sample.length, trials, reason: 'zero_variance' };
  const { skewness, excess_kurtosis } = momentShape(sample);
  let expectedMaximum = benchmarkSharpe;
  if (trials > 1) {
    const z1 = inverseNormalCdf(1 - 1 / trials);
    const z2 = inverseNormalCdf(1 - 1 / (trials * Math.E));
    const expectedNullSharpeSpread = 1 / Math.sqrt(Math.max(1, sample.length - 1));
    expectedMaximum = Math.max(benchmarkSharpe, expectedNullSharpeSpread * ((1 - EULER_MASCHERONI) * z1 + EULER_MASCHERONI * z2));
  }
  const denominatorSquared = 1 - skewness * observed + ((excess_kurtosis + 2) / 4) * observed * observed;
  const denominator = Math.sqrt(Math.max(1e-12, denominatorSquared));
  const z = (observed - expectedMaximum) * Math.sqrt(sample.length - 1) / denominator;
  return {
    probability: Math.max(0, Math.min(1, normalCdf(z))),
    sharpe: observed,
    benchmark_sharpe: expectedMaximum,
    n: sample.length,
    trials,
    skewness,
    excess_kurtosis,
    method: 'PSR_with_expected_maximum_sharpe_approximation',
  };
}

function combinations(items, choose, start = 0, prefix = [], output = []) {
  if (prefix.length === choose) {
    output.push([...prefix]);
    return output;
  }
  for (let i = start; i <= items.length - (choose - prefix.length); i += 1) {
    prefix.push(items[i]);
    combinations(items, choose, i + 1, prefix, output);
    prefix.pop();
  }
  return output;
}

/**
 * Probability of Backtest Overfitting par CSCV.
 * `returnsByCandidate` contient une série alignée par candidat ; la partition est
 * symétrique, et chaque split compare le gagnant in-sample à son rang out-of-sample.
 */
export function probabilityOfBacktestOverfitting(returnsByCandidate, { partitions = 6 } = {}) {
  if (!Array.isArray(returnsByCandidate) || returnsByCandidate.length < 2 || !Number.isInteger(partitions) || partitions < 4 || partitions > 10 || partitions % 2 !== 0) {
    return { pbo: null, splits: 0, median_oos_rank: null, reason: 'invalid_or_insufficient_candidates' };
  }
  const lengths = returnsByCandidate.map((row) => Array.isArray(row) || ArrayBuffer.isView(row) ? row.length : 0);
  const commonLength = Math.min(...lengths);
  if (commonLength < partitions * 2) return { pbo: null, splits: 0, median_oos_rank: null, reason: 'insufficient_observations' };
  const matrix = returnsByCandidate.map((row) => Array.from(row).slice(0, commonLength).map(Number));
  if (matrix.some((row) => row.some((value) => !Number.isFinite(value)))) return { pbo: null, splits: 0, median_oos_rank: null, reason: 'non_finite_or_unaligned_returns' };
  const blocks = Array.from({ length: partitions }, (_, block) => {
    const start = Math.floor(block * commonLength / partitions);
    const end = Math.floor((block + 1) * commonLength / partitions);
    return [start, end];
  });
  const splitSets = combinations(Array.from({ length: partitions }, (_, i) => i), partitions / 2);
  const ranks = [];
  for (const inBlocks of splitSets) {
    const inSet = new Set(inBlocks);
    const inIndices = blocks.filter((_, index) => inSet.has(index)).flatMap(([start, end]) => Array.from({ length: end - start }, (_, offset) => start + offset));
    const outIndices = blocks.filter((_, index) => !inSet.has(index)).flatMap(([start, end]) => Array.from({ length: end - start }, (_, offset) => start + offset));
    const inSharpe = matrix.map((row) => sharpe(inIndices.map((index) => row[index])) ?? -Infinity);
    let winner = 0;
    for (let i = 1; i < inSharpe.length; i += 1) if (inSharpe[i] > inSharpe[winner]) winner = i;
    const outSharpe = matrix.map((row) => sharpe(outIndices.map((index) => row[index])) ?? -Infinity);
    const ordered = outSharpe.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value || a.index - b.index);
    const rankIndex = ordered.findIndex((item) => item.index === winner);
    ranks.push((rankIndex + 0.5) / ordered.length); // 0=moins bon, 1=meilleur
  }
  const pbo = ranks.filter((rank) => rank < 0.5).length / ranks.length;
  const sortedRanks = [...ranks].sort((a, b) => a - b);
  return {
    pbo,
    splits: ranks.length,
    median_oos_rank: sortedRanks[Math.floor(sortedRanks.length / 2)],
    partitions,
    method: 'combinatorially_symmetric_cross_validation',
  };
}
