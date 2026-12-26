/**
 * Validation statistique des découvertes à grande échelle.
 *
 * Le module implémente les garde-fous nécessaires quand des milliers de
 * candidats sont comparés : FDR Benjamini–Hochberg/Yekutieli, PSR/DSR,
 * PBO par validation croisée combinatoire symétrique (CSCV), et Reality
 * Check de White par bootstrap de blocs. Aucune fonction ne se contente
 * d'un Sharpe historique brut.
 *
 * Références méthodologiques : Benjamini & Hochberg (1995), Benjamini &
 * Yekutieli (2001), Bailey & López de Prado (PSR/DSR, PBO), White (2000), Lazarus, Lewis, Stock &
 * Watson, “HAR Inference: Recommendations for Practice”, JBES 36(4), 2018 (returns that overlap).
 *
 * @module engine/discovery/statistics
 */

import { normalCdf } from '../quant/linalg.js';
import { mean, normalQuantile, quantileLerp, studentTCdf } from '../statistics.js';
import { averageRanks, clamp, seededRandom, spearman, standardDeviationDdof } from './canonical.js';

/**
 * Variance de long terme de Newey–West (noyau de Bartlett) sur des résidus
 * déjà centrés : γ0 + 2·Σ_{l=1..L} (1 − l/(L+1))·γl, avec γl = Σ r_t·r_{t−l} / n.
 * Source unique du noyau HAC (P4-12) : `research/statistics.hacMeanTest`
 * l'appelle avec sa propre bande passante automatique.
 */
export function neweyWestLongRunVariance(residuals, maxLag) {
  const n = residuals.length;
  if (!n) return null;
  let longRunVariance = mean(residuals.map((value) => value ** 2));
  for (let order = 1; order <= maxLag; order += 1) {
    let covariance = 0;
    for (let index = order; index < n; index += 1) covariance += residuals[index] * residuals[index - order];
    covariance /= n;
    const weight = 1 - order / (maxLag + 1);
    longRunVariance += 2 * weight * covariance;
  }
  return longRunVariance;
}

/** Test de moyenne avec erreur standard de Newey–West (HAC). */
export function neweyWestTest(series, { lag = 0, nullMean = 0 } = {}) {
  const clean = series.filter(Number.isFinite);
  const n = clean.length;
  if (n < 4) return { n, mean: null, standard_error: null, t_statistic: null, p_value: null, lag };
  const avg = mean(clean);
  const residuals = clean.map((value) => value - avg);
  const maxLag = Math.max(0, Math.min(Math.floor(lag), n - 2));
  const longRunVariance = Math.max(neweyWestLongRunVariance(residuals, maxLag), 1e-24);
  const standardError = Math.sqrt(longRunVariance / n);
  const tStatistic = (avg - nullMean) / standardError;
  const pValue = 2 * (1 - normalCdf(Math.abs(tStatistic)));
  return {
    n,
    mean: avg,
    standard_error: standardError,
    t_statistic: tStatistic,
    p_value: clamp(pValue, 0, 1),
    lag: maxLag,
  };
}

/**
 * Variance of the mean of a series whose values share days with their neighbours: one figure a day, each looking `overlap` days ahead. Projection on the first cosines, all with the same weight,
 * then Student with as many degrees of freedom (Lazarus, Lewis, Stock and Watson, 2018). They are kept below the frequency of the overlap, where the series looks independent.
 *
 * Measured on noise, for 120 to 500 days, returns of 2 to 10 days and forecasts from one day to for ever: 8 to 12 % of the tests pass at 10 %, against 10 to 23 % with Newey and West and
 * `overlap - 1` lags, which was used before. Counting one value out of `overlap` instead gives 0 to 11 %, and finds three times fewer real effects when the forecasts change every day.
 * @param {number[]} values @param {number} overlap
 * @returns {{ variance: number, degrees: number } | null} `variance`: long-run variance of one value; null when the series is too short to tell
 */
export function overlappingVariance(values, overlap) {
  const n = values.length; const degrees = Math.min(Math.floor(0.4 * n ** (2 / 3)), Math.floor(n / (2 * overlap)));
  if (degrees < 2) return null;
  const centre = mean(values); let total = 0;
  for (let j = 1; j <= degrees; j += 1) {
    let projection = 0;
    for (let i = 0; i < n; i += 1) projection += (values[i] - centre) * Math.cos(Math.PI * j * (i + 0.5) / n);
    total += 2 / n * projection * projection;
  }
  return { variance: total / degrees, degrees };
}

/** Same answer as `neweyWestTest`, for values that overlap. A series too short to tell has a probability of 1. */
export function overlappingMeanTest(series, overlap) {
  const values = series.filter(Number.isFinite); const n = values.length; const method = 'equal_weighted_cosines';
  if (n < 4) return { n, mean: null, standard_error: null, t_statistic: null, p_value: null, lag: null, method };
  const average = mean(values); const longRun = overlappingVariance(values, overlap);
  if (!longRun || !(longRun.variance > 1e-24)) return { n, mean: average, standard_error: null, t_statistic: null, p_value: 1, lag: null, method };
  const standardError = Math.sqrt(longRun.variance / n); const tStatistic = average / standardError;
  return { n, mean: average, standard_error: standardError, t_statistic: tStatistic, p_value: clamp(2 * (1 - studentTCdf(Math.abs(tStatistic), longRun.degrees)), 0, 1), lag: null, degrees_of_freedom: longRun.degrees, method };
}

/**
 * FDR Benjamini–Hochberg (indépendance/PRDS) ou Benjamini–Yekutieli
 * (dépendance arbitraire, plus conservateur).
 */
export function falseDiscoveryRate(pValues, { alpha = 0.05, method = 'BH' } = {}) {
  if (!(alpha > 0 && alpha < 1)) throw new RangeError('alpha must be in (0,1).');
  if (!['BH', 'BY'].includes(method)) throw new RangeError('Unknown FDR method (BH or BY).');
  const clean = pValues.map((value, index) => ({ index, p: value }))
    .filter((item) => Number.isFinite(item.p) && item.p >= 0 && item.p <= 1)
    .sort((left, right) => left.p - right.p || left.index - right.index);
  const m = clean.length;
  if (!m) return { method, alpha, tested: 0, rejected: 0, results: [] };
  const harmonic = method === 'BY' ? Array.from({ length: m }, (_, index) => index + 1).reduce((sum, value) => sum + 1 / value, 0) : 1;
  const adjusted = new Array(m);
  let running = 1;
  for (let position = m - 1; position >= 0; position -= 1) {
    const p = clean[position].p;
    const value = Math.min(1, p * m * harmonic / (position + 1));
    running = Math.min(running, value);
    adjusted[position] = running;
  }
  let lastRejected = -1;
  for (let position = 0; position < m; position += 1) {
    if (clean[position].p <= (position + 1) / m * alpha / harmonic) lastRejected = position;
  }
  const results = pValues.map((p, index) => ({ index, p_value: p, q_value: null, rejected: false, rank: null }));
  clean.forEach((item, position) => {
    results[item.index] = {
      index: item.index,
      p_value: item.p,
      q_value: adjusted[position],
      rejected: position <= lastRejected,
      rank: position + 1,
    };
  });
  return { method, alpha, tested: m, rejected: lastRejected + 1, harmonic_factor: harmonic, results };
}

/** Ratio de Sharpe par période (non annualisé par défaut). */
export function sharpeRatio(returns, { annualization = 1, riskFreePerPeriod = 0 } = {}) {
  const clean = returns.filter(Number.isFinite).map((value) => value - riskFreePerPeriod);
  if (clean.length < 3) return null;
  const sd = standardDeviationDdof(clean, { ddof: 1 });
  if (!(sd > 1e-18)) return null;
  return mean(clean) / sd * Math.sqrt(annualization);
}

/**
 * Moments d'échantillon d'une série de rendements : Sharpe par période
 * (moyenne / écart-type ddof=1), asymétrie et excès de kurtosis (moments
 * centrés de population). `null` si moins de `minObservations` valeurs finies
 * ou variance numériquement nulle (écart-type <= 1e-18).
 */
export function returnMoments(returns, { minObservations = 4 } = {}) {
  const clean = returns.filter(Number.isFinite);
  const n = clean.length;
  if (n < Math.max(2, minObservations)) return null;
  const avg = mean(clean);
  const sd = standardDeviationDdof(clean, { ddof: 1 });
  if (!(sd > 1e-18)) return null;
  const central = clean.map((value) => value - avg);
  const m2 = mean(central.map((value) => value ** 2));
  const m3 = mean(central.map((value) => value ** 3));
  const m4 = mean(central.map((value) => value ** 4));
  if (!(m2 > 1e-24)) return null;
  return {
    n,
    mean: avg,
    std: sd,
    sharpe: avg / sd,
    skewness: m3 / (m2 ** 1.5),
    excess_kurtosis: m4 / (m2 * m2) - 3,
  };
}

/**
 * Probabilistic Sharpe Ratio : probabilité que le vrai Sharpe dépasse
 * `benchmarkSharpe`, en tenant compte de la non-normalité et de la longueur.
 * `overlap`: days that each return covers, when there is one a day. Neighbours then share most of their
 * days: the length counted is the one of independent returns that would know the mean as well.
 */
export function probabilisticSharpeRatio(returns, { benchmarkSharpe = 0, minObservations = 4, overlap = 1 } = {}) {
  const stats = returnMoments(returns, { minObservations });
  if (!stats) return { psr: null, observations: returns.length, sharpe: null, benchmark_sharpe: benchmarkSharpe };
  const { n, sharpe, skewness, excess_kurtosis: excessKurtosis } = stats;
  const varianceTerm = Math.max(1e-12, 1 - skewness * sharpe + ((excessKurtosis + 2) / 4) * sharpe * sharpe);
  const longRun = overlap > 1 ? overlappingVariance(returns.filter(Number.isFinite), overlap) : null;
  const independent = longRun ? Math.min(n, n * stats.std ** 2 / longRun.variance) : n;
  if (overlap > 1 && (!longRun || !(independent >= 2))) return { psr: null, observations: n, effective_observations: null, sharpe, benchmark_sharpe: benchmarkSharpe };
  const z = (sharpe - benchmarkSharpe) * Math.sqrt(independent - 1) / Math.sqrt(varianceTerm);
  return {
    psr: clamp(longRun ? studentTCdf(z, longRun.degrees) : normalCdf(z), 0, 1),
    observations: n,
    effective_observations: independent,
    sharpe,
    benchmark_sharpe: benchmarkSharpe,
    skewness,
    excess_kurtosis: excessKurtosis,
    z_statistic: z,
  };
}

/**
 * Espérance du maximum de `trialCount` Sharpes sous l'hypothèse nulle,
 * à partir de la dispersion des Sharpes effectivement essayés.
 */
export function expectedMaxSharpe(trialSharpes, { trialCount = null } = {}) {
  const clean = (trialSharpes || []).filter(Number.isFinite);
  const count = trialCount ?? clean.length;
  if (!(count > 1)) return 0;
  const variance = clean.length > 1 ? standardDeviationDdof(clean, { ddof: 1 }) ** 2 : 0;
  return expectedMaxSharpeFromVariance(variance, count);
}

/**
 * Formule de Bailey & López de Prado (2014) pour E[max SR] sous H0 :
 * √V · ((1−γ)·Φ⁻¹(1 − 1/N) + γ·Φ⁻¹(1 − 1/(N·e))), γ = constante d'Euler–Mascheroni.
 * `variance` est la variance des Sharpes entre essais : empirique dans
 * `expectedMaxSharpe`, théorique 1/(T−1) dans la façade `research/` (P4-12).
 */
export function expectedMaxSharpeFromVariance(variance, trialCount) {
  if (!(trialCount > 1) || !(variance > 0)) return 0;
  const eulerGamma = 0.5772156649015329;
  const first = normalQuantile(1 - 1 / trialCount);
  const second = normalQuantile(1 - 1 / (trialCount * Math.E));
  return Math.sqrt(variance) * ((1 - eulerGamma) * first + eulerGamma * second);
}

/**
 * Deflated Sharpe Ratio : PSR contre le maximum attendu sous l'hypothèse
 * nulle après `trialCount` essais. Le nombre d'essais DOIT inclure les
 * candidats rejetés, pas seulement le vainqueur.
 */
export function deflatedSharpeRatio(returns, { trialSharpes = [], trialCount = null, annualization = 1, overlap = 1 } = {}) {
  const stats = returnMoments(returns);
  if (!stats) return { dsr: null, expected_max_sharpe: null, observations: returns.length, trial_count: trialCount ?? trialSharpes.length };
  const count = trialCount ?? trialSharpes.length;
  const benchmark = expectedMaxSharpe(trialSharpes, { trialCount: count });
  const psr = probabilisticSharpeRatio(returns, { benchmarkSharpe: benchmark, overlap });
  return {
    ...psr,
    dsr: psr.psr,
    expected_max_sharpe: benchmark,
    trial_count: count,
    annualized_sharpe: stats.sharpe * Math.sqrt(annualization),
    annualization,
    significant_at_95: psr.psr !== null ? psr.psr >= 0.95 : null,
  };
}

/** Longueur minimale d'historique pour qu'un Sharpe soit significatif. */
export function minimumTrackRecordLength(returns, { benchmarkSharpe = 0, confidence = 0.95 } = {}) {
  const stats = returnMoments(returns);
  if (!stats || !(stats.sharpe > benchmarkSharpe)) return { observations_required: null, current_observations: stats?.n ?? 0, sufficient: false };
  const z = normalQuantile(confidence);
  const varianceTerm = Math.max(1e-12, 1 - stats.skewness * stats.sharpe + ((stats.excess_kurtosis + 2) / 4) * stats.sharpe ** 2);
  const required = 1 + (z * Math.sqrt(varianceTerm) / (stats.sharpe - benchmarkSharpe)) ** 2;
  return {
    observations_required: Math.ceil(required),
    current_observations: stats.n,
    sufficient: stats.n >= required,
    confidence,
  };
}

function combinations(values, choose) {
  const result = [];
  const visit = (start, current) => {
    if (current.length === choose) { result.push(current.slice()); return; }
    for (let index = start; index <= values.length - (choose - current.length); index += 1) {
      current.push(values[index]);
      visit(index + 1, current);
      current.pop();
    }
  };
  visit(0, []);
  return result;
}

function scoreVector(matrix, metric, undefinedSharpe = 0) {
  const scores = [];
  for (let column = 0; column < matrix[0].length; column += 1) {
    const values = matrix.map((row) => row[column]).filter(Number.isFinite);
    if (metric === 'sharpe') scores.push(sharpeRatio(values) ?? undefinedSharpe);
    else scores.push(mean(values) ?? -Infinity);
  }
  return scores;
}

/** Rang ordinal 1..n : ex æquo départagés par l'indice (le plus petit d'abord). */
function ordinalRank(values, target) {
  let rank = 1;
  for (let index = 0; index < values.length; index += 1) {
    if (values[index] < values[target] || (values[index] === values[target] && index < target)) rank += 1;
  }
  return rank;
}

/**
 * Probability of Backtest Overfitting par CSCV (Bailey, Borwein, López de
 * Prado & Zhu, 2017).
 *
 * `performanceMatrix[t][n]` = rendement (ou statistique) du candidat n à la
 * période t. Les lignes doivent être chronologiques. Les S blocs sont combinés
 * de TOUTES les C(S, S/2) façons : chaque combinaison sert de « train », son
 * complément de « test » ; le meilleur candidat IS est repéré puis son rang
 * OOS mesuré, ω = rang/(N+1), λ = ln(ω/(1−ω)). PBO = fraction des λ <= 0
 * (le gagnant IS finit à ou sous la médiane OOS).
 *
 * Conventions paramétrables (défauts = définition de référence du noyau) :
 * - `ranking` : 'average' (rangs moyens des ex æquo) ou 'ordinal' (ex æquo
 *   départagés par l'indice, convention historique de `research/`) ;
 * - `overfitRule` : 'lambda_le_0' (défaut, conservateur) ou 'lambda_lt_0'
 *   (la médiane exacte, possible si N impair, n'est pas comptée) ;
 * - `undefinedSharpe` : score d'un candidat dont le Sharpe est indéfini
 *   (variance nulle) ; 0 par défaut, -Infinity côté `research/`.
 */
export function probabilityOfBacktestOverfitting(performanceMatrix, {
  partitions = 8,
  metric = 'sharpe',
  maxCombinations = 5000,
  ranking = 'average',
  overfitRule = 'lambda_le_0',
  undefinedSharpe = 0,
} = {}) {
  if (!Array.isArray(performanceMatrix) || performanceMatrix.length < 4) throw new RangeError('Insufficient performance matrix.');
  const columns = performanceMatrix[0]?.length || 0;
  if (columns < 2) throw new RangeError('PBO requires at least two candidates.');
  if (performanceMatrix.some((row) => !Array.isArray(row) || row.length !== columns)) throw new RangeError('Irregular performance matrix.');
  if (!Number.isInteger(partitions) || partitions < 2 || partitions % 2 !== 0) throw new RangeError('partitions must be an even integer >= 2.');
  if (!['sharpe', 'mean'].includes(metric)) throw new RangeError('Unknown PBO metric.');
  if (!['average', 'ordinal'].includes(ranking)) throw new RangeError('Unknown PBO ranking (average or ordinal).');
  if (!['lambda_le_0', 'lambda_lt_0'].includes(overfitRule)) throw new RangeError('Unknown PBO rule (lambda_le_0 or lambda_lt_0).');
  const boundaries = Array.from({ length: partitions + 1 }, (_, index) => Math.floor(index * performanceMatrix.length / partitions));
  if (new Set(boundaries).size !== boundaries.length) throw new RangeError('Not enough periods for the number of partitions.');
  const blocks = Array.from({ length: partitions }, (_, index) => performanceMatrix.slice(boundaries[index], boundaries[index + 1]));
  // P4-12 : toutes les C(S, S/2) combinaisons, comme dans CSCV. Une
  // combinaison et son complément ne portent PAS la même information : les
  // rôles train/test sont inversés, donc le gagnant IS change. L'ancienne
  // version (bloc 0 fixé côté train, C(S-1, S/2-1) combinaisons) s'écartait
  // de la définition jusqu'à 0,5 de PBO sur des fixtures identiques
  // (docs/experiments/P4-12-statistics-comparison.json).
  const allBlocks = Array.from({ length: partitions }, (_, index) => index);
  const trainCombinations = combinations(allBlocks, partitions / 2);
  if (trainCombinations.length > maxCombinations) throw new RangeError(`Trop de combinaisons PBO (${trainCombinations.length} > ${maxCombinations}).`);
  const logits = [];
  const rankCorrelations = [];
  const selected = [];
  for (const trainBlocks of trainCombinations) {
    const trainSet = new Set(trainBlocks);
    const testBlocks = Array.from({ length: partitions }, (_, index) => index).filter((index) => !trainSet.has(index));
    const trainMatrix = trainBlocks.flatMap((index) => blocks[index]);
    const testMatrix = testBlocks.flatMap((index) => blocks[index]);
    const trainScores = scoreVector(trainMatrix, metric, undefinedSharpe);
    const testScores = scoreVector(testMatrix, metric, undefinedSharpe);
    let best = 0;
    for (let index = 1; index < columns; index += 1) if (trainScores[index] > trainScores[best]) best = index;
    const rank = ranking === 'ordinal' ? ordinalRank(testScores, best) : averageRanks(testScores)[best];
    const omega = rank / (columns + 1);
    const logit = Math.log(omega / (1 - omega));
    logits.push(logit);
    rankCorrelations.push(spearman(trainScores, testScores));
    selected.push({ train_blocks: trainBlocks, test_blocks: testBlocks, best_candidate: best, train_score: trainScores[best], test_score: testScores[best], test_rank: rank, logit });
  }
  // Comparaison exacte sur les rangs (2·rang vs N+1) plutôt que sur le logit
  // flottant : λ <= 0 ⇔ rang <= (N+1)/2 ; λ < 0 ⇔ rang < (N+1)/2.
  const overfit = selected.filter(({ test_rank: rank }) => (overfitRule === 'lambda_le_0' ? 2 * rank <= columns + 1 : 2 * rank < columns + 1)).length;
  const finiteRanks = rankCorrelations.filter(Number.isFinite);
  return {
    method: 'CSCV',
    partitions,
    metric,
    ranking,
    overfit_rule: overfitRule,
    candidates: columns,
    combinations: logits.length,
    pbo: overfit / logits.length,
    overfit_combinations: overfit,
    logits,
    mean_rank_correlation: finiteRanks.length ? mean(finiteRanks) : null,
    median_logit: quantileLerp(logits, 0.5),
    splits: selected,
    interpretation: overfit / logits.length > 0.5 ? 'risque_eleve' : 'risque_non_dominant',
  };
}

/**
 * White Reality Check par bootstrap circulaire de blocs.
 * Matrice T×N de rendements ; `benchmarkReturns` est retranché si fourni.
 * Les colonnes sont recentrées sous H0 avant de calculer le max bootstrap.
 */
export function whiteRealityCheck(performanceMatrix, {
  benchmarkReturns = null,
  blockLength = 5,
  iterations = 2000,
  seed = 1,
} = {}) {
  if (!Array.isArray(performanceMatrix) || performanceMatrix.length < 8) throw new RangeError('Series too short for the Reality Check.');
  const columns = performanceMatrix[0]?.length || 0;
  if (!columns) throw new RangeError('No candidate strategy.');
  if (performanceMatrix.some((row) => row.length !== columns)) throw new RangeError('Irregular matrix.');
  const benchmark = benchmarkReturns || new Array(performanceMatrix.length).fill(0);
  if (benchmark.length !== performanceMatrix.length) throw new RangeError('Benchmark not aligned.');
  const excess = performanceMatrix.map((row, index) => row.map((value, column) => {
    const base = benchmark[index]?.[column] ?? benchmark[index] ?? 0;
    return (Number.isFinite(value) ? value : 0) - (Number.isFinite(base) ? base : 0);
  }));
  const means = Array.from({ length: columns }, (_, column) => mean(excess.map((row) => row[column])) ?? 0);
  const observed = Math.max(...means);
  const centered = excess.map((row) => row.map((value, column) => value - means[column]));
  const n = centered.length;
  const length = Math.max(1, Math.min(Math.floor(blockLength), n));
  const random = seededRandom(seed);
  let extreme = 0;
  const bootstrapMaxima = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sums = new Array(columns).fill(0);
    let taken = 0;
    while (taken < n) {
      const start = Math.floor(random() * n);
      for (let offset = 0; offset < length && taken < n; offset += 1) {
        const row = centered[(start + offset) % n];
        for (let column = 0; column < columns; column += 1) sums[column] += row[column];
        taken += 1;
      }
    }
    const maxMean = Math.max(...sums.map((sum) => sum / n));
    bootstrapMaxima.push(maxMean);
    if (maxMean >= observed - 1e-15) extreme += 1;
  }
  return {
    method: 'white_reality_check_block_bootstrap',
    candidates: columns,
    observations: n,
    block_length: length,
    iterations,
    observed_max_mean: observed,
    p_value: (extreme + 1) / (iterations + 1),
    bootstrap_quantile_95: quantileLerp(bootstrapMaxima, 0.95),
    significant_at_95: (extreme + 1) / (iterations + 1) <= 0.05,
  };
}
