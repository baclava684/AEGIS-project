/**
 * Moteur de validation — métriques de prévision et inférence dépendante.
 *
 * Pourquoi ce module existe : un banc de prévision financière n'a presque
 * jamais d'observations indépendantes. Deux fuites de dépendance reviennent
 * systématiquement :
 *
 * 1. **Chevauchement temporel** — une prévision à horizon h émise tous les
 *    `step` jours partage `h/step − 1` séances avec les suivantes. Les erreurs
 *    sont autocorrélées : 846 prévisions à 90 séances espacées de 5 ne
 *    contiennent qu'une poignée de blocs indépendants.
 * 2. **Dépendance transversale** — plusieurs titres évalués à la même date
 *    partagent le même facteur de marché. Compter chaque titre comme une
 *    observation indépendante gonfle artificiellement la significativité.
 *
 * Conséquence : un test de permutation ou un bootstrap qui traite les
 * observations comme iid produit des p-values et des intervalles de confiance
 * trop étroits. Les fonctions de ce module travaillent donc sur des **blocs
 * de dates contiguës** (longueur ≥ `horizon / step`), ce qui neutralise les
 * deux dépendances à la fois.
 *
 * Toutes les fonctions sont pures et déterministes (graine explicite).
 *
 * @module engine/validation/metrics
 */

import { intervalScore, mean, mulberry32, pinballLoss, standardDeviation } from '../statistics.js';

/**
 * @typedef {Object} ForecastRecord
 * @property {string} date          Date d'émission (ISO `YYYY-MM-DD`).
 * @property {number} dateIndex     Rang chronologique de la date dans le banc.
 * @property {string} ticker        Identifiant de la valeur.
 * @property {number} covered       1 si le réalisé est dans [p10, p90].
 * @property {number} interval      Interval score normalisé (% du prix de référence).
 * @property {number} pinball       Pinball moyen normalisé (%).
 * @property {number} width         Largeur P10–P90 normalisée (%).
 * @property {number} absError      |p50 − réalisé| normalisé (%).
 * @property {number} sqError       Erreur quadratique normalisée (%²).
 * @property {number|null} direction 1/0 si un appel directionnel est émis, sinon null.
 */

/**
 * Évalue une prévision individuelle. Les grandeurs sont normalisées par le
 * prix de référence et exprimées en pourcentage, comme dans le banc historique.
 *
 * @param {{p10:number,p50:number,p90:number}} forecast
 * @param {number} actual           Prix réalisé à l'horizon.
 * @param {number} referencePrice   Prix de référence à l'émission.
 * @returns {Omit<ForecastRecord,'date'|'dateIndex'|'ticker'>}
 */
export function scoreForecast(forecast, actual, referencePrice) {
  if (!(referencePrice > 0)) throw new RangeError('The reference price must be strictly positive.');
  const scale = referencePrice;
  const pinball = (pinballLoss(actual, forecast.p10, 0.1)
    + pinballLoss(actual, forecast.p50, 0.5)
    + pinballLoss(actual, forecast.p90, 0.9)) / 3 / scale * 100;
  const interval = intervalScore(actual, forecast.p10, forecast.p90, 0.2) / scale * 100;
  const predictedMove = forecast.p50 - referencePrice;
  const actualMove = actual - referencePrice;
  const absError = Math.abs(forecast.p50 - actual) / scale * 100;
  return {
    covered: actual >= forecast.p10 && actual <= forecast.p90 ? 1 : 0,
    interval,
    pinball,
    width: (forecast.p90 - forecast.p10) / scale * 100,
    absError,
    sqError: absError * absError,
    // P50 = référence → aucun appel directionnel : null, jamais 0.
    direction: predictedMove === 0 ? null : ((predictedMove > 0) === (actualMove > 0) ? 1 : 0),
  };
}

/**
 * Regroupe les enregistrements par date d'émission, dans l'ordre chronologique.
 * Les sommes par date suffisent à toutes les statistiques de moyenne.
 *
 * @param {ForecastRecord[]} records
 * @returns {{dates: string[], indexByDate: Map<string, number>, sums: Object[]}}
 */
export function aggregateByDate(records) {
  const indexByDate = new Map();
  const sums = [];
  for (const record of records) {
    let index = indexByDate.get(record.date);
    if (index === undefined) {
      index = sums.length;
      indexByDate.set(record.date, index);
      sums.push({ n: 0, covered: 0, interval: 0, pinball: 0, width: 0, absError: 0, sqError: 0, directional: 0, directionHits: 0 });
    }
    const bucket = sums[index];
    bucket.n += 1;
    bucket.covered += record.covered;
    bucket.interval += record.interval;
    bucket.pinball += record.pinball;
    bucket.width += record.width;
    bucket.absError += record.absError;
    bucket.sqError += record.sqError;
    if (record.direction === 0 || record.direction === 1) {
      bucket.directional += 1;
      bucket.directionHits += record.direction;
    }
  }
  return { dates: [...indexByDate.keys()], indexByDate, sums };
}

/**
 * Statistiques descriptives d'un ensemble d'enregistrements.
 *
 * @param {ForecastRecord[]} records
 * @returns {Object} Métriques globales (les IC sont calculés séparément).
 */
export function summarizeRecords(records) {
  if (!records.length) {
    return {
      n: 0, dates: 0, coverage_pct: null, interval_score_pct: null, pinball_pct: null,
      width_pct: null, mae_pct: null, rmse_pct: null, hit_rate_pct: null, directional_calls: 0,
    };
  }
  const { sums } = aggregateByDate(records);
  const total = sums.reduce((acc, s) => acc + s.n, 0);
  const sum = (key) => sums.reduce((acc, s) => acc + s[key], 0);
  const directional = sum('directional');
  return {
    n: total,
    dates: sums.length,
    coverage_pct: round(sum('covered') / total * 100, 2),
    interval_score_pct: round(sum('interval') / total, 4),
    pinball_pct: round(sum('pinball') / total, 4),
    width_pct: round(sum('width') / total, 4),
    mae_pct: round(sum('absError') / total, 4),
    rmse_pct: round(Math.sqrt(sum('sqError') / total), 4),
    hit_rate_pct: directional ? round(sum('directionHits') / directional * 100, 2) : null,
    directional_calls: directional,
  };
}

/**
 * Longueur de bloc (en dates) neutralisant le chevauchement d'horizon.
 * Un bloc couvre au moins `horizonDays / stepDays` dates d'émission.
 *
 * @param {number} horizonDays
 * @param {number} stepDays
 * @returns {number} Entier ≥ 1.
 */
export function overlapBlockLength(horizonDays, stepDays) {
  if (!(horizonDays > 0) || !(stepDays > 0)) return 1;
  return Math.max(1, Math.ceil(horizonDays / stepDays));
}

/**
 * Bootstrap par blocs mobiles sur les dates d'émission.
 *
 * Les blocs sont des segments de dates **contiguës** (pas des observations
 * isolées) : ils conservent la dépendance transversale (toutes les valeurs
 * d'une date restent ensemble) et la dépendance temporelle (les dates voisines
 * restent voisines). La statistique est recalculée sur chaque rééchantillon.
 *
 * @param {ForecastRecord[]} records
 * @param {Object} options
 * @param {number} options.blockLength   Longueur de bloc en dates.
 * @param {number} [options.iterations=2000]
 * @param {number} [options.confidence=0.95]
 * @param {number} [options.seed=20261202]
 * @returns {{coverage_pct:Object, interval_score_pct:Object, pinball_pct:Object, width_pct:Object, mae_pct:Object, hit_rate_pct:Object, block_length:number, blocks:number, dates:number}}
 */
export function blockBootstrapCi(records, { blockLength = 1, iterations = 2000, confidence = 0.95, seed = 20261202 } = {}) {
  const { sums } = aggregateByDate(records);
  const dates = sums.length;
  const length = Math.max(1, Math.min(Math.floor(blockLength) || 1, Math.max(1, dates)));
  const blocks = Math.max(1, Math.floor(dates / length));
  const random = mulberry32(seed);
  const metrics = ['coverage_pct', 'interval_score_pct', 'pinball_pct', 'width_pct', 'mae_pct', 'hit_rate_pct'];
  const samples = Object.fromEntries(metrics.map((key) => [key, []]));
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let n = 0;
    let covered = 0;
    let interval = 0;
    let pinball = 0;
    let width = 0;
    let absError = 0;
    let directional = 0;
    let directionHits = 0;
    let taken = 0;
    while (taken < dates) {
      // Bloc contigu circulaire : conserve l'adjacence, jamais l'iid.
      const start = Math.floor(random() * dates);
      for (let offset = 0; offset < length && taken < dates; offset += 1) {
        const bucket = sums[(start + offset) % dates];
        n += bucket.n;
        covered += bucket.covered;
        interval += bucket.interval;
        pinball += bucket.pinball;
        width += bucket.width;
        absError += bucket.absError;
        directional += bucket.directional;
        directionHits += bucket.directionHits;
        taken += 1;
      }
    }
    if (!n) continue;
    samples.coverage_pct.push(covered / n * 100);
    samples.interval_score_pct.push(interval / n);
    samples.pinball_pct.push(pinball / n);
    samples.width_pct.push(width / n);
    samples.mae_pct.push(absError / n);
    if (directional) samples.hit_rate_pct.push(directionHits / directional * 100);
  }
  const alpha = (1 - confidence) / 2;
  const result = { block_length: length, blocks, dates, iterations, confidence };
  for (const key of metrics) {
    const values = samples[key].sort((a, b) => a - b);
    if (!values.length) {
      result[key] = { mean: null, ci_low: null, ci_high: null };
      continue;
    }
    result[key] = {
      mean: round(mean(values), 4),
      ci_low: round(values[Math.max(0, Math.floor(alpha * values.length))], 4),
      ci_high: round(values[Math.min(values.length - 1, Math.floor((1 - alpha) * values.length))], 4),
    };
  }
  return result;
}

/**
 * Test de permutation apparié **par blocs de dates** (signes).
 *
 * Pour chaque date, on calcule la différence moyenne entre deux règles
 * (A − B) sur les mêmes valeurs — appariement exact. Les dates sont ensuite
 * regroupées en blocs contigus ; le test permute le signe de blocs entiers.
 * Hypothèse nulle : la différence moyenne est nulle, la dépendance interne
 * des blocs étant conservée.
 *
 * Puissance honnête : avec `blocks` blocs, il n'existe que 2^blocks
 * configurations de signes. La p-value minimale atteignable est donc
 * `2 / 2^blocks` (test bilatéral) ; elle est renvoyée dans `min_p_value` pour
 * interdire de lire « p = 0,0005 » quand le banc ne peut pas descendre
 * sous 0,01.
 *
 * @param {ForecastRecord[]} recordsA  Enregistrements de la règle A.
 * @param {ForecastRecord[]} recordsB  Enregistrements de la règle B (même ordre).
 * @param {Object} options
 * @param {string} options.metric       Clé comparée (`interval`, `pinball`, `absError`, `covered`).
 * @param {number} options.blockLength
 * @param {number} [options.iterations=2000]
 * @param {number} [options.seed=20261202]
 * @returns {{p_value:number|null, min_p_value:number, observed_mean_diff:number|null, blocks:number, dates:number, block_length:number, iterations:number, exact:boolean}}
 */
export function pairedBlockPermutation(recordsA, recordsB, { metric, blockLength = 1, iterations = 2000, seed = 20261202 } = {}) {
  if (recordsA.length !== recordsB.length) throw new RangeError('Both rules must be evaluated on the same observations.');
  const byDate = new Map();
  for (let index = 0; index < recordsA.length; index += 1) {
    const a = recordsA[index];
    const b = recordsB[index];
    if (a.date !== b.date || a.ticker !== b.ticker) throw new RangeError('Invalid pairing: the records do not match.');
    // `direction = null` signifie « aucun appel directionnel » : la paire
    // est exclue, jamais convertie en succès ou échec par coercition JS.
    if (metric === 'direction' && !((a.direction === 0 || a.direction === 1) && (b.direction === 0 || b.direction === 1))) continue;
    const difference = a[metric] - b[metric];
    if (!Number.isFinite(difference)) continue;
    if (!byDate.has(a.date)) byDate.set(a.date, { sum: 0, n: 0 });
    const bucket = byDate.get(a.date);
    bucket.sum += difference;
    bucket.n += 1;
  }
  const perDate = [...byDate.values()].map((bucket) => bucket.sum / bucket.n);
  const dates = perDate.length;
  if (dates < 4) return { p_value: null, min_p_value: 1, observed_mean_diff: null, blocks: 0, dates, block_length: blockLength, iterations, exact: false };
  const length = Math.max(1, Math.min(Math.floor(blockLength) || 1, dates));
  // Sums, not means: the last block can be shorter, and each date must weigh the same in the permutations as in the observed mean.
  const blockSums = [];
  for (let start = 0; start < dates; start += length) {
    blockSums.push(perDate.slice(start, start + length).reduce((sum, value) => sum + value, 0));
  }
  const blocks = blockSums.length;
  const observed = mean(perDate);
  // Énumération exacte quand le nombre de configurations reste raisonnable.
  const exact = blocks <= 16;
  const random = mulberry32(seed);
  let extreme = 0;
  let total = 0;
  if (exact) {
    for (let mask = 0; mask < 2 ** blocks; mask += 1) {
      let sum = 0;
      for (let index = 0; index < blocks; index += 1) sum += (mask >> index) & 1 ? -blockSums[index] : blockSums[index];
      if (Math.abs(sum / dates) >= Math.abs(observed) - 1e-12) extreme += 1;
      total += 1;
    }
  } else {
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      let sum = 0;
      for (let index = 0; index < blocks; index += 1) sum += random() < 0.5 ? -blockSums[index] : blockSums[index];
      if (Math.abs(sum / dates) >= Math.abs(observed) - 1e-12) extreme += 1;
      total += 1;
    }
  }
  return {
    // Énumération exacte : la p-value est la fraction exacte des configurations
    // au moins aussi extrêmes. La correction de Monte-Carlo (+1) ne s'applique
    // qu'aux tirages aléatoires, où elle évite de rapporter p = 0.
    p_value: exact ? round(extreme / total, 6) : round((extreme + 1) / (total + 1), 4),
    min_p_value: round(2 / 2 ** blocks, 6),
    observed_mean_diff: round(observed, 4),
    blocks,
    dates,
    block_length: length,
    iterations: total,
    exact,
  };
}

/**
 * Test de signe **par blocs** sur une série chronologique de statistiques
 * (IC par date, prime de risque par période, écart de couverture…).
 *
 * Hypothèse nulle : la moyenne de la série est nulle. Le test permute le
 * signe de blocs contigus, ce qui conserve l'autocorrélation interne des
 * blocs. Énumération exacte quand `2^blocks` reste raisonnable, sinon
 * tirages de Monte-Carlo avec correction +1.
 *
 * @param {number[]} series        Statistiques ordonnées chronologiquement.
 * @param {Object} [options]
 * @param {number} [options.blockLength=1]
 * @param {number} [options.iterations=2000]
 * @param {number} [options.seed=20261202]
 * @returns {{p_value:number|null, min_p_value:number, observed_mean:number|null, blocks:number, observations:number, block_length:number, iterations:number, exact:boolean}}
 */
export function meanSignFlipTest(series, { blockLength = 1, iterations = 2000, seed = 20261202 } = {}) {
  const clean = (series || []).filter(Number.isFinite);
  const n = clean.length;
  if (n < 4) {
    return { p_value: null, min_p_value: 1, observed_mean: n ? round(mean(clean), 6) : null, blocks: 0, observations: n, block_length: blockLength, iterations: 0, exact: false };
  }
  const length = Math.max(1, Math.min(Math.floor(blockLength) || 1, n));
  // Sums, not means: the last block can be shorter, and each date must weigh the same in the permutations as in the observed mean.
  const blockSums = [];
  for (let start = 0; start < n; start += length) blockSums.push(clean.slice(start, start + length).reduce((sum, value) => sum + value, 0));
  const blocks = blockSums.length;
  const observed = mean(clean);
  const exact = blocks <= 16;
  const random = mulberry32(seed);
  let extreme = 0;
  let total = 0;
  if (exact) {
    for (let mask = 0; mask < 2 ** blocks; mask += 1) {
      let sum = 0;
      for (let index = 0; index < blocks; index += 1) sum += (mask >> index) & 1 ? -blockSums[index] : blockSums[index];
      if (Math.abs(sum / n) >= Math.abs(observed) - 1e-12) extreme += 1;
      total += 1;
    }
  } else {
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      let sum = 0;
      for (let index = 0; index < blocks; index += 1) sum += random() < 0.5 ? -blockSums[index] : blockSums[index];
      if (Math.abs(sum / n) >= Math.abs(observed) - 1e-12) extreme += 1;
      total += 1;
    }
  }
  return {
    p_value: exact ? round(extreme / total, 6) : round((extreme + 1) / (total + 1), 4),
    min_p_value: round(2 / 2 ** blocks, 6),
    observed_mean: round(observed, 6),
    blocks,
    observations: n,
    block_length: length,
    iterations: total,
    exact,
  };
}

/**
 * Nombre effectif d'observations indépendantes d'une série temporelle de
 * moyennes par date, estimé par le temps d'autocorrélation intégré (Geyer,
 * tronqué au premier lag où l'autocorrélation devient négative).
 *
 * @param {number[]} series  Série chronologique (une valeur par date).
 * @returns {{n:number, n_effective:number, autocorr_lag1:number|null, integrated_autocorr_time:number|null}}
 */
export function effectiveIndependentCount(series) {
  const clean = series.filter(Number.isFinite);
  const n = clean.length;
  if (n < 4) return { n, n_effective: n, autocorr_lag1: null, integrated_autocorr_time: null };
  const avg = mean(clean);
  const centered = clean.map((value) => value - avg);
  const variance = centered.reduce((sum, value) => sum + value * value, 0) / n;
  if (!(variance > 1e-18)) return { n, n_effective: n, autocorr_lag1: null, integrated_autocorr_time: null };
  const autocorrelationAt = (lag) => {
    if (lag >= n) return 0;
    let sum = 0;
    for (let index = lag; index < n; index += 1) sum += centered[index] * centered[index - lag];
    return sum / n / variance;
  };
  const rho1 = autocorrelationAt(1);
  let tau = 1;
  for (let lag = 1; lag < Math.min(n, 200); lag += 1) {
    const rho = autocorrelationAt(lag);
    if (rho <= 0) break;
    tau += 2 * rho;
  }
  return {
    n,
    n_effective: round(n / tau, 2),
    autocorr_lag1: round(rho1, 4),
    integrated_autocorr_time: round(tau, 3),
  };
}

/**
 * Série des moyennes par date d'une métrique (pour diagnostics de dépendance).
 *
 * @param {ForecastRecord[]} records
 * @param {string} metric
 * @returns {number[]}
 */
export function perDateMeans(records, metric) {
  const { sums } = aggregateByDate(records);
  return sums.map((bucket) => bucket[metric] / bucket.n);
}

/**
 * Résumé par sous-population (régime, secteur, période…).
 *
 * @param {ForecastRecord[]} records
 * @param {(record: ForecastRecord) => string|null} keyOf
 * @returns {Object<string, Object>} Métriques par clé, triées.
 */
export function summarizeBy(records, keyOf) {
  const groups = new Map();
  for (const record of records) {
    const key = keyOf(record);
    if (key === null || key === undefined) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return Object.fromEntries([...groups.entries()]
    .sort(([left], [right]) => String(left).localeCompare(String(right)))
    .map(([key, rows]) => [key, summarizeRecords(rows)]));
}

/**
 * Stabilité temporelle : métriques par fenêtre chronologique de taille égale.
 *
 * @param {ForecastRecord[]} records
 * @param {number} windows
 * @returns {{windows:number, coverage_by_window:number[], interval_score_by_window:number[], consistency_rate_pct:number|null, target_pct:number}}
 */
export function temporalStability(records, windows = 5, target = 0.8) {
  if (!records.length) return { windows: 0, coverage_by_window: [], interval_score_by_window: [], consistency_rate_pct: null, target_pct: target * 100 };
  const { sums } = aggregateByDate(records);
  const size = Math.ceil(sums.length / windows);
  const coverage = [];
  const interval = [];
  for (let index = 0; index < windows; index += 1) {
    const slice = sums.slice(index * size, (index + 1) * size);
    if (!slice.length) continue;
    const n = slice.reduce((acc, s) => acc + s.n, 0);
    coverage.push(round(slice.reduce((acc, s) => acc + s.covered, 0) / n * 100, 2));
    interval.push(round(slice.reduce((acc, s) => acc + s.interval, 0) / n, 4));
  }
  const bar = target * 100 - 10;
  return {
    windows: coverage.length,
    coverage_by_window: coverage,
    interval_score_by_window: interval,
    consistency_rate_pct: coverage.length ? round(coverage.filter((value) => value >= bar).length / coverage.length * 100, 2) : null,
    target_pct: target * 100,
  };
}

/**
 * Écart-type d'échantillon (dénominateur n−1) — utilitaire de synthèse.
 * @param {number[]} values
 * @returns {number|null}
 */
export function sampleStd(values) {
  return standardDeviation(values, { sample: true });
}

function round(value, digits) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}
