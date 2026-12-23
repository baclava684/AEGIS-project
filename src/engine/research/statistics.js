/**
 * Façade statistique de `research/` (API /api/v1/admin/research/*).
 *
 * P4-12 : les calculs inférentiels (FDR BH/BY, noyau HAC de Newey–West,
 * moments + PSR, E[max SR] du DSR, PBO CSCV, Pearson, loi normale) délèguent
 * au noyau `src/engine/discovery/` (et à `quant/linalg.normalCdf`). Ce module
 * ne conserve que les contrats publics de `research/` : formes d'entrée
 * (enregistrements, matrice candidats × périodes), garde-fous, raisons
 * d'échec, noms de champs et conventions documentées (variance théorique
 * 1/(T−1) pour E[max SR], rang ordinal et règle λ < 0 pour le PBO).
 * Mesures avant/après : docs/experiments/P4-12-statistics-comparison.json.
 */
import { pearson } from '../discovery/canonical.js';
import {
  expectedMaxSharpeFromVariance,
  falseDiscoveryRate,
  neweyWestLongRunVariance,
  probabilisticSharpeRatio,
  probabilityOfBacktestOverfitting as cscvProbabilityOfBacktestOverfitting,
} from '../discovery/statistics.js';
import { normalCdf as exactNormalCdf } from '../quant/linalg.js';
import { normalQuantile } from '../statistics.js';

/**
 * Valeurs numériques finies. Une donnée manquante (`null`, `undefined`, chaîne
 * vide) ou un booléen est ignoré, jamais compté comme 0 (AGENTS.md : « null
 * jamais 0 »). Les chaînes numériques (« 0.01 ») restent acceptées, comme avant.
 */
export function numericValues(values) {
  return Array.from(values || [], toFiniteOrNaN).filter(Number.isFinite);
}

function toFiniteOrNaN(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return Number.NaN;
  if (typeof value === 'string' && value.trim() === '') return Number.NaN;
  return Number(value);
}

export function numericMean(values) {
  const clean = numericValues(values);
  if (!clean.length) return null;
  return clean.reduce((sum, value) => sum + value, 0) / clean.length;
}

export function sampleVariance(values) {
  const clean = numericValues(values);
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
  const correlation = pearson(x, y);
  return correlation === null ? null : Math.max(-1, Math.min(1, correlation));
}

/**
 * CDF normale standard. Délègue à `quant/linalg.normalCdf` (précision
 * machine) ; l'ancienne approximation Abramowitz–Stegun 7.1.26 s'écartait
 * jusqu'à ~7e-8 (P4-12). Contrat conservé : `null` pour NaN.
 */
export function normalCdf(value) {
  if (Number.isNaN(value) || typeof value !== 'number') return null;
  return exactNormalCdf(value);
}

/** Inverse de la CDF normale standard (Acklam, via `statistics.normalQuantile`). */
export function inverseNormalCdf(probability) {
  if (!(probability > 0 && probability < 1)) throw new RangeError('probability must be in (0, 1).');
  return normalQuantile(probability);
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
  if (!Array.isArray(records)) throw new TypeError('records must be an array.');
  // Contrat research/ : une p-value null/undefined reste absente (jamais p=0),
  // les chaînes numériques sont acceptées. Le calcul des q-values est celui
  // du noyau (c(m) = Σ 1/i pour BY) ; alpha n'influe pas sur les q-values.
  const pValues = records.map((record) => {
    const raw = record?.[pKey];
    return raw === null || raw === undefined ? NaN : Number(raw);
  });
  const adjusted = falseDiscoveryRate(pValues, { alpha: 0.05, method });
  return records.map((record, index) => ({ ...record, q_value: adjusted.results[index]?.q_value ?? null }));
}

/**
 * Newey–West HAC test de moyenne nulle pour une série temporelle.
 * Le p-value utilise l'approximation normale asymptotique ; il ne remplace pas
 * une inférence par blocs lorsque l'échantillon est court ou très dépendant.
 * Bande automatique floor(4·(n/100)^(2/9)) ; noyau de Bartlett du noyau
 * `discovery/` (`neweyWestLongRunVariance`).
 */
export function hacMeanTest(values, { maxLag = null } = {}) {
  const sample = numericValues(values);
  const n = sample.length;
  if (n < 3) return { n, mean: n ? numericMean(sample) : null, standard_error: null, t_statistic: null, p_value: null, bandwidth: 0 };
  const center = numericMean(sample);
  const bandwidth = Math.min(n - 1, maxLag === null ? Math.floor(4 * (n / 100) ** (2 / 9)) : Math.max(0, Math.floor(maxLag)));
  const longRunVariance = Math.max(0, neweyWestLongRunVariance(sample.map((value) => value - center), bandwidth));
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

/**
 * Probabilité de Sharpe (PSR) contre le Sharpe nul attendu au maximum après N essais.
 * C'est une approximation de Deflated Sharpe Ratio ; les rendements doivent être
 * alignés temporellement et les essais réellement explorés doivent alimenter `trials`.
 *
 * Convention research/ (documentée, P4-12) : faute de Sharpes d'essais, la
 * variance inter-essais de E[max SR] est la variance théorique sous H0,
 * 1/(T−1) ; le noyau `discovery/` utilise la dispersion empirique des Sharpes
 * essayés. Formule E[max SR] et PSR : noyau `discovery/`.
 */
export function deflatedSharpeRatio(values, { trials = 1, benchmarkSharpe = 0 } = {}) {
  const sample = numericValues(values);
  if (sample.length < 3 || !Number.isInteger(trials) || trials < 1 || !Number.isFinite(benchmarkSharpe)) {
    return { probability: null, sharpe: null, benchmark_sharpe: null, n: sample.length, trials, reason: 'insufficient_or_invalid_inputs' };
  }
  let expectedMaximum = benchmarkSharpe;
  if (trials > 1) {
    const nullSharpeVariance = 1 / Math.max(1, sample.length - 1);
    expectedMaximum = Math.max(benchmarkSharpe, expectedMaxSharpeFromVariance(nullSharpeVariance, trials));
  }
  const psr = probabilisticSharpeRatio(sample, { benchmarkSharpe: expectedMaximum, minObservations: 3 });
  if (psr.psr === null) return { probability: null, sharpe: null, benchmark_sharpe: null, n: sample.length, trials, reason: 'zero_variance' };
  return {
    probability: psr.psr,
    sharpe: psr.sharpe,
    benchmark_sharpe: expectedMaximum,
    n: sample.length,
    trials,
    skewness: psr.skewness,
    excess_kurtosis: psr.excess_kurtosis,
    method: 'PSR_with_expected_maximum_sharpe_approximation',
  };
}

/**
 * Probability of Backtest Overfitting par CSCV.
 * `returnsByCandidate` contient une série alignée par candidat ; la partition est
 * symétrique (toutes les C(S, S/2) combinaisons), et chaque split compare le
 * gagnant in-sample à son rang out-of-sample. Calcul : noyau `discovery/`, avec
 * les conventions historiques de research/ (rang ordinal, λ < 0 strict,
 * Sharpe indéfini = -Infinity) pour garder des sorties inchangées.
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
  const periods = Array.from({ length: commonLength }, (_, time) => matrix.map((row) => row[time]));
  const cscv = cscvProbabilityOfBacktestOverfitting(periods, {
    partitions,
    metric: 'sharpe',
    ranking: 'ordinal',
    overfitRule: 'lambda_lt_0',
    undefinedSharpe: -Infinity,
  });
  const candidates = matrix.length;
  const ranks = cscv.splits.map((split) => (split.test_rank - 0.5) / candidates); // 0=moins bon, 1=meilleur
  const sortedRanks = [...ranks].sort((a, b) => a - b);
  return {
    pbo: cscv.pbo,
    splits: ranks.length,
    median_oos_rank: sortedRanks[Math.floor(sortedRanks.length / 2)],
    partitions,
    method: 'combinatorially_symmetric_cross_validation',
  };
}
