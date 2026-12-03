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
 * Yekutieli (2001), Bailey & López de Prado (PSR/DSR, PBO), White (2000).
 *
 * @module engine/discovery/statistics
 */

import { normalCdf } from '../quant/linalg.js';
import { normalQuantile } from '../statistics.js';
import { averageRanks, clamp, mean, quantile, seededRandom, spearman, standardDeviation } from './canonical.js';

/** Test de moyenne avec erreur standard de Newey–West (HAC). */
export function neweyWestTest(series, { lag = 0, nullMean = 0 } = {}) {
  const clean = series.filter(Number.isFinite);
  const n = clean.length;
  if (n < 4) return { n, mean: null, standard_error: null, t_statistic: null, p_value: null, lag };
  const avg = mean(clean);
  const residuals = clean.map((value) => value - avg);
  let longRunVariance = mean(residuals.map((value) => value ** 2));
  const maxLag = Math.max(0, Math.min(Math.floor(lag), n - 2));
  for (let order = 1; order <= maxLag; order += 1) {
    let covariance = 0;
    for (let index = order; index < n; index += 1) covariance += residuals[index] * residuals[index - order];
    covariance /= n;
    const weight = 1 - order / (maxLag + 1);
    longRunVariance += 2 * weight * covariance;
  }
  longRunVariance = Math.max(longRunVariance, 1e-24);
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
 * FDR Benjamini–Hochberg (indépendance/PRDS) ou Benjamini–Yekutieli
 * (dépendance arbitraire, plus conservateur).
 */
export function falseDiscoveryRate(pValues, { alpha = 0.05, method = 'BH' } = {}) {
  if (!(alpha > 0 && alpha < 1)) throw new RangeError('alpha doit être dans (0,1).');
  if (!['BH', 'BY'].includes(method)) throw new RangeError('Méthode FDR inconnue (BH ou BY).');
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
  const sd = standardDeviation(clean, { ddof: 1 });
  if (!(sd > 1e-18)) return null;
  return mean(clean) / sd * Math.sqrt(annualization);
}

function moments(returns) {
  const clean = returns.filter(Number.isFinite);
  const n = clean.length;
  if (n < 4) return null;
  const avg = mean(clean);
  const sd = standardDeviation(clean, { ddof: 1 });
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
 */
export function probabilisticSharpeRatio(returns, { benchmarkSharpe = 0 } = {}) {
  const stats = moments(returns);
  if (!stats) return { psr: null, observations: returns.length, sharpe: null, benchmark_sharpe: benchmarkSharpe };
  const { n, sharpe, skewness, excess_kurtosis: excessKurtosis } = stats;
  const varianceTerm = Math.max(1e-12, 1 - skewness * sharpe + ((excessKurtosis + 2) / 4) * sharpe * sharpe);
  const z = (sharpe - benchmarkSharpe) * Math.sqrt(n - 1) / Math.sqrt(varianceTerm);
  return {
    psr: clamp(normalCdf(z), 0, 1),
    observations: n,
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
  const variance = clean.length > 1 ? standardDeviation(clean, { ddof: 1 }) ** 2 : 0;
  if (!(variance > 0)) return 0;
  const eulerGamma = 0.5772156649015329;
  const first = normalQuantile(1 - 1 / count);
  const second = normalQuantile(1 - 1 / (count * Math.E));
  return Math.sqrt(variance) * ((1 - eulerGamma) * first + eulerGamma * second);
}

/**
 * Deflated Sharpe Ratio : PSR contre le maximum attendu sous l'hypothèse
 * nulle après `trialCount` essais. Le nombre d'essais DOIT inclure les
 * candidats rejetés, pas seulement le vainqueur.
 */
export function deflatedSharpeRatio(returns, { trialSharpes = [], trialCount = null, annualization = 1 } = {}) {
  const stats = moments(returns);
  if (!stats) return { dsr: null, expected_max_sharpe: null, observations: returns.length, trial_count: trialCount ?? trialSharpes.length };
  const count = trialCount ?? trialSharpes.length;
  const benchmark = expectedMaxSharpe(trialSharpes, { trialCount: count });
  const psr = probabilisticSharpeRatio(returns, { benchmarkSharpe: benchmark });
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
  const stats = moments(returns);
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

function scoreVector(matrix, metric) {
  const scores = [];
  for (let column = 0; column < matrix[0].length; column += 1) {
    const values = matrix.map((row) => row[column]).filter(Number.isFinite);
    if (metric === 'sharpe') scores.push(sharpeRatio(values) ?? 0);
    else scores.push(mean(values) ?? -Infinity);
  }
  return scores;
}

/**
 * Probability of Backtest Overfitting par CSCV.
 *
 * `performanceMatrix[t][n]` = rendement (ou statistique) du candidat n à la
 * période t. Les lignes doivent être chronologiques. Chaque combinaison
 * choisit S/2 blocs comme « train », le complément comme « test », sélectionne
 * le meilleur candidat IS puis mesure son rang OOS. PBO = fraction des
 * logits <= 0 (le gagnant IS finit sous la médiane OOS).
 */
export function probabilityOfBacktestOverfitting(performanceMatrix, {
  partitions = 8,
  metric = 'sharpe',
  maxCombinations = 5000,
} = {}) {
  if (!Array.isArray(performanceMatrix) || performanceMatrix.length < 4) throw new RangeError('Matrice de performance insuffisante.');
  const columns = performanceMatrix[0]?.length || 0;
  if (columns < 2) throw new RangeError('PBO exige au moins deux candidats.');
  if (performanceMatrix.some((row) => !Array.isArray(row) || row.length !== columns)) throw new RangeError('Matrice de performance irrégulière.');
  if (!Number.isInteger(partitions) || partitions < 2 || partitions % 2 !== 0) throw new RangeError('partitions doit être un entier pair >= 2.');
  if (!['sharpe', 'mean'].includes(metric)) throw new RangeError('Métrique PBO inconnue.');
  const boundaries = Array.from({ length: partitions + 1 }, (_, index) => Math.floor(index * performanceMatrix.length / partitions));
  if (new Set(boundaries).size !== boundaries.length) throw new RangeError('Pas assez de périodes pour le nombre de partitions.');
  const blocks = Array.from({ length: partitions }, (_, index) => performanceMatrix.slice(boundaries[index], boundaries[index + 1]));
  // Fixer le bloc 0 côté train évite de compter deux fois une partition et
  // son complément exact, qui portent la même information.
  const remaining = Array.from({ length: partitions - 1 }, (_, index) => index + 1);
  const trainCombinations = combinations(remaining, partitions / 2 - 1).map((rest) => [0, ...rest]);
  if (trainCombinations.length > maxCombinations) throw new RangeError(`Trop de combinaisons PBO (${trainCombinations.length} > ${maxCombinations}).`);
  const logits = [];
  const rankCorrelations = [];
  const selected = [];
  for (const trainBlocks of trainCombinations) {
    const trainSet = new Set(trainBlocks);
    const testBlocks = Array.from({ length: partitions }, (_, index) => index).filter((index) => !trainSet.has(index));
    const trainMatrix = trainBlocks.flatMap((index) => blocks[index]);
    const testMatrix = testBlocks.flatMap((index) => blocks[index]);
    const trainScores = scoreVector(trainMatrix, metric);
    const testScores = scoreVector(testMatrix, metric);
    let best = 0;
    for (let index = 1; index < columns; index += 1) if (trainScores[index] > trainScores[best]) best = index;
    const ranks = averageRanks(testScores);
    const rank = ranks[best];
    const omega = rank / (columns + 1);
    const logit = Math.log(omega / (1 - omega));
    logits.push(logit);
    rankCorrelations.push(spearman(trainScores, testScores));
    selected.push({ train_blocks: trainBlocks, test_blocks: testBlocks, best_candidate: best, train_score: trainScores[best], test_score: testScores[best], test_rank: rank, logit });
  }
  const overfit = logits.filter((value) => value <= 0).length;
  const finiteRanks = rankCorrelations.filter(Number.isFinite);
  return {
    method: 'CSCV',
    partitions,
    metric,
    candidates: columns,
    combinations: logits.length,
    pbo: overfit / logits.length,
    overfit_combinations: overfit,
    logits,
    mean_rank_correlation: finiteRanks.length ? mean(finiteRanks) : null,
    median_logit: quantile(logits, 0.5),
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
  if (!Array.isArray(performanceMatrix) || performanceMatrix.length < 8) throw new RangeError('Série insuffisante pour le Reality Check.');
  const columns = performanceMatrix[0]?.length || 0;
  if (!columns) throw new RangeError('Aucune stratégie candidate.');
  if (performanceMatrix.some((row) => row.length !== columns)) throw new RangeError('Matrice irrégulière.');
  const benchmark = benchmarkReturns || new Array(performanceMatrix.length).fill(0);
  if (benchmark.length !== performanceMatrix.length) throw new RangeError('Benchmark non aligné.');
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
    bootstrap_quantile_95: quantile(bootstrapMaxima, 0.95),
    significant_at_95: (extreme + 1) / (iterations + 1) <= 0.05,
  };
}
