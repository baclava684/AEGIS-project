/**
 * Sélection de variables strictement ajustée sur l'échantillon d'entraînement.
 *
 * Trois filtres complémentaires :
 * 1. couverture/variance (variables non mesurables ou constantes) ;
 * 2. pertinence (IC de Spearman par date, test HAC de Newey–West, FDR) ;
 * 3. redondance (corrélation maximale avec les variables déjà retenues).
 *
 * Une sélection par stabilité sur plusieurs plis chronologiques mesure la
 * fréquence de sélection. Une ACP ajustée sur le train fournit une réduction
 * de dimension sans utiliser les rendements du test.
 *
 * @module engine/discovery/featureSelection
 */

import { falseDiscoveryRate, neweyWestTest } from './statistics.js';
import { mean, quantileLerp } from '../statistics.js';
import { averageRanks, pearson, seededRandom, spearman, standardDeviationDdof } from './canonical.js';
import { profileFeature } from './features.js';

/** Vecteur de cibles aligné sur les lignes du jeu de variables. */
export function labelVector(dataset, horizon = 1, field = 'value') {
  const key = `h${horizon}`;
  return dataset.rows.map((row) => {
    const label = row.labels?.[key];
    if (!label) return null;
    const value = field === 'value' ? label.value : label[field];
    return Number.isFinite(value) ? value : null;
  });
}

/** One value a day, between the securities; below `minCrossSection` of them, one value for each security, over time (ADR-052). */
export function informationCoefficientSeries(dataset, featureId, targets, indices, {
  method = 'spearman',
  minCrossSection = 4,
} = {}) {
  const symbols = new Set(indices.map((index) => dataset.rows[index].symbol));
  const correlation = method === 'spearman' ? spearman : pearson;
  if (symbols.size < minCrossSection) {
    return [...symbols].flatMap((symbol) => {
      const members = indices.filter((index) => dataset.rows[index].symbol === symbol && Number.isFinite(dataset.rows[index].features[featureId]) && Number.isFinite(targets[index]));
      if (members.length < 4) return [];
      const value = correlation(members.map((index) => dataset.rows[index].features[featureId]), members.map((index) => targets[index]));
      return Number.isFinite(value) ? [{ date: dataset.rows[members[0]].date || null, date_index: 0, ic: value, n: members.length }] : [];
    });
  }
  const byDate = new Map();
  for (const index of indices) {
    const row = dataset.rows[index];
    if (!Number.isFinite(row.features[featureId]) || !Number.isFinite(targets[index])) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(index);
  }
  const series = [];
  for (const [date, members] of byDate) {
    if (members.length < minCrossSection) continue;
    const featureValues = members.map((index) => dataset.rows[index].features[featureId]);
    const targetValues = members.map((index) => targets[index]);
    const ic = correlation(featureValues, targetValues);
    if (Number.isFinite(ic)) series.push({ date, date_index: dataset.rows[members[0]].date_index, ic, n: members.length });
  }
  return series.sort((left, right) => left.date_index - right.date_index);
}

/** Test univarié : IC moyen, ICIR, HAC, stabilité de signe. */
export function univariateFeatureTest(dataset, featureId, targets, indices, {
  method = 'spearman',
  hacLag = 3,
  minCrossSection = 4,
} = {}) {
  const profile = profileFeature(dataset, featureId, indices);
  const series = informationCoefficientSeries(dataset, featureId, targets, indices, { method, minCrossSection });
  const values = series.map((item) => item.ic);
  const test = neweyWestTest(values, { lag: Math.min(hacLag, Math.max(0, Math.floor(values.length / 4))) });
  const half = values.length < 4 ? 0 : Math.floor(values.length / 2);
  const firstMean = half >= 2 ? mean(values.slice(0, half)) : null;
  const secondMean = half >= 2 ? mean(values.slice(half)) : null;
  return {
    feature_id: featureId,
    method,
    observations: profile.n,
    coverage: profile.coverage,
    constant: profile.constant,
    dates: values.length,
    ic_mean: test.mean ?? (values.length ? mean(values) : null), // too few values to be tested: still what the ranking falls back on
    ic_std: standardDeviationDdof(values, { ddof: 1 }),
    icir: test.mean !== null && standardDeviationDdof(values, { ddof: 1 }) > 1e-12
      ? test.mean / standardDeviationDdof(values, { ddof: 1 }) : null,
    t_statistic: test.t_statistic,
    p_value: test.p_value,
    hac_lag: test.lag,
    first_half_ic: firstMean,
    second_half_ic: secondMean,
    sign_stable: firstMean !== null && secondMean !== null ? Math.sign(firstMean) === Math.sign(secondMean) : null,
  };
}

/** Information mutuelle bivariée par histogramme de quantiles. */
export function mutualInformation(featureValues, targetValues, { bins = 8 } = {}) {
  const pairs = featureValues.map((value, index) => [value, targetValues[index]])
    .filter(([feature, target]) => Number.isFinite(feature) && Number.isFinite(target));
  if (pairs.length < Math.max(20, bins * 2)) return null;
  const edges = (values) => {
    const unique = [...new Set(values)].sort((left, right) => left - right);
    if (unique.length <= 1) return null;
    const actualBins = Math.min(bins, unique.length);
    const thresholds = [];
    for (let index = 1; index < actualBins; index += 1) thresholds.push(quantileLerp(unique, index / actualBins));
    return [...new Set(thresholds)].sort((left, right) => left - right);
  };
  const xEdges = edges(pairs.map(([value]) => value));
  const yEdges = edges(pairs.map(([, value]) => value));
  if (!xEdges || !yEdges) return 0;
  const bin = (value, thresholds) => {
    let low = 0;
    let high = thresholds.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (value > thresholds[middle]) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const counts = new Map();
  const xCounts = new Map();
  const yCounts = new Map();
  for (const [x, y] of pairs) {
    const xb = bin(x, xEdges);
    const yb = bin(y, yEdges);
    const key = `${xb}|${yb}`;
    counts.set(key, (counts.get(key) || 0) + 1);
    xCounts.set(xb, (xCounts.get(xb) || 0) + 1);
    yCounts.set(yb, (yCounts.get(yb) || 0) + 1);
  }
  const n = pairs.length;
  let mi = 0;
  for (const [key, count] of counts) {
    const [xb, yb] = key.split('|').map(Number);
    const joint = count / n;
    const independent = (xCounts.get(xb) / n) * (yCounts.get(yb) / n);
    mi += joint * Math.log(joint / independent);
  }
  return Math.max(0, mi);
}

export function featureCorrelation(dataset, leftId, rightId, indices) {
  const left = [];
  const right = [];
  for (const index of indices) {
    const a = dataset.rows[index].features[leftId];
    const b = dataset.rows[index].features[rightId];
    if (Number.isFinite(a) && Number.isFinite(b)) { left.push(a); right.push(b); }
  }
  return left.length >= 4 ? pearson(left, right) : null;
}

/**
 * Applique FDR et sélection gloutonne à des tests univariés déjà calculés.
 *
 * Cette séparation est importante à grande échelle : les tests univariés ne
 * dépendent que du pli et de la cible, alors que `maxFeatures`, `fdrAlpha` et
 * `maxCorrelation` varient entre candidats. Un cache de diagnostics évite de
 * recalculer les mêmes IC des milliers de fois sans changer la sémantique.
 */
export function selectFromFeatureTests(dataset, targets, trainIndices, eligible, {
  maxFeatures = 12,
  maxCorrelation = 0.85,
  fdrAlpha = 0.10,
  fdrMethod = 'BH',
  requireSignificance = false,
  method = 'spearman',
} = {}) {
  const fdr = falseDiscoveryRate(eligible.map((test) => test.p_value), { alpha: fdrAlpha, method: fdrMethod });
  const diagnostics = eligible.map((test, index) => ({
    ...test,
    q_value: fdr.results[index]?.q_value ?? null,
    fdr_rejected: fdr.results[index]?.rejected ?? false,
  }));
  let ranked = diagnostics.slice();
  if (requireSignificance) {
    ranked = ranked.filter((test) => test.fdr_rejected);
    if (!ranked.length) ranked = diagnostics.slice();
  }
  ranked.sort((left, right) => {
    const leftScore = Number.isFinite(left.t_statistic) ? Math.abs(left.t_statistic) : Math.abs(left.ic_mean || 0);
    const rightScore = Number.isFinite(right.t_statistic) ? Math.abs(right.t_statistic) : Math.abs(right.ic_mean || 0);
    return rightScore - leftScore || left.feature_id.localeCompare(right.feature_id);
  });
  const selected = [];
  const rejected = [];
  // Rangs précalculés une fois par variable sur l'échantillon d'entraînement :
  // la corrélation gloutonne entre variables retenues devient O(n) sans tri ni
  // allocation par paire. Repli sur le calcul complet si une colonne contient
  // des valeurs manquantes (les paires doivent alors être appariées).
  const rankCache = new Map();
  const rankedColumn = (featureId) => {
    const cached = rankCache.get(featureId);
    if (cached) return cached;
    const values = trainIndices.map((index) => dataset.rows[index].features[featureId]);
    const entry = values.every(Number.isFinite)
      ? { complete: true, ranks: averageRanks(values) }
      : { complete: false };
    rankCache.set(featureId, entry);
    return entry;
  };
  const rankCorrelation = (leftId, rightId) => {
    const left = rankedColumn(leftId);
    const right = rankedColumn(rightId);
    if (!left.complete || !right.complete) return featureCorrelation(dataset, leftId, rightId, trainIndices);
    let sumLeft = 0;
    let sumRight = 0;
    const n = left.ranks.length;
    for (let index = 0; index < n; index += 1) { sumLeft += left.ranks[index]; sumRight += right.ranks[index]; }
    const meanLeft = sumLeft / n;
    const meanRight = sumRight / n;
    let numerator = 0;
    let squaresLeft = 0;
    let squaresRight = 0;
    for (let index = 0; index < n; index += 1) {
      const dl = left.ranks[index] - meanLeft;
      const dr = right.ranks[index] - meanRight;
      numerator += dl * dr;
      squaresLeft += dl * dl;
      squaresRight += dr * dr;
    }
    return squaresLeft > 1e-12 && squaresRight > 1e-12 ? numerator / Math.sqrt(squaresLeft * squaresRight) : null;
  };
  for (const test of ranked) {
    if (selected.length >= maxFeatures) { rejected.push({ feature_id: test.feature_id, reason: 'budget' }); continue; }
    let maxObserved = 0;
    let mostCorrelated = null;
    for (const other of selected) {
      const correlation = rankCorrelation(test.feature_id, other);
      if (Number.isFinite(correlation) && Math.abs(correlation) > maxObserved) {
        maxObserved = Math.abs(correlation);
        mostCorrelated = other;
      }
    }
    if (maxObserved > maxCorrelation) {
      rejected.push({ feature_id: test.feature_id, reason: 'redundancy', correlated_with: mostCorrelated, correlation: maxObserved });
      continue;
    }
    selected.push(test.feature_id);
  }
  return {
    selected,
    diagnostics,
    rejected,
    fdr: { method: fdrMethod, alpha: fdrAlpha, tested: fdr.tested, rejected: fdr.rejected },
    method,
    train_observations: trainIndices.length,
  };
}

/**
 * Sélection d'un sous-ensemble compact sur des indices TRAIN uniquement.
 *
 * Le classement utilise |t HAC| (ou |IC| si le test est indisponible), puis
 * ajoute gloutonnement les variables dont la corrélation absolue avec celles
 * déjà retenues reste <= `maxCorrelation`. Les p-values sont corrigées par FDR
 * sur l'ensemble des variables testées, y compris celles éliminées ensuite.
 */
export function selectFeatures(dataset, targets, trainIndices, {
  featureIds = null,
  maxFeatures = 12,
  minCoverage = 0.7,
  maxCorrelation = 0.85,
  fdrAlpha = 0.10,
  fdrMethod = 'BH',
  requireSignificance = false,
  method = 'spearman',
  minCrossSection = 4,
  hacLag = 3,
} = {}) {
  const candidates = featureIds || dataset.featureIds;
  const eligible = [];
  for (const featureId of candidates) {
    const test = univariateFeatureTest(dataset, featureId, targets, trainIndices, { method, minCrossSection, hacLag });
    if (test.coverage < minCoverage || test.constant) continue;
    eligible.push(test);
  }
  return selectFromFeatureTests(dataset, targets, trainIndices, eligible, {
    maxFeatures, maxCorrelation, fdrAlpha, fdrMethod, requireSignificance, method,
  });
}

/** Fréquence de sélection sur plusieurs plis chronologiques. */
export function stabilitySelection(dataset, targets, folds, {
  featureIds = null,
  selection = {},
  minFrequency = 0.6,
} = {}) {
  const counts = new Map();
  const foldResults = [];
  for (const fold of folds) {
    const result = selectFeatures(dataset, targets, fold.train, { featureIds, ...selection });
    foldResults.push({ selected: result.selected, train: fold.train, test: fold.test });
    for (const featureId of result.selected) counts.set(featureId, (counts.get(featureId) || 0) + 1);
  }
  const frequencies = [...counts].map(([feature_id, count]) => ({ feature_id, count, frequency: count / folds.length }))
    .sort((left, right) => right.frequency - left.frequency || left.feature_id.localeCompare(right.feature_id));
  return {
    folds: folds.length,
    frequencies,
    stable: frequencies.filter((item) => item.frequency >= minFrequency).map((item) => item.feature_id),
    fold_results: foldResults,
  };
}

function medianImputer(X, indices, featureCount) {
  const medians = new Array(featureCount).fill(0);
  for (let feature = 0; feature < featureCount; feature += 1) {
    const values = indices.map((index) => X[index][feature]).filter(Number.isFinite);
    medians[feature] = values.length ? quantileLerp(values, 0.5) : 0;
  }
  return medians;
}

/**
 * ACP par itération de puissance avec orthogonalisation de Gram–Schmidt.
 * Ajustement sur `trainIndices` uniquement, standardisation incluse.
 */
export function fitPca(X, trainIndices, { components = 5, iterations = 200, tolerance = 1e-9 } = {}) {
  if (!trainIndices.length) throw new RangeError('PCA: empty sample.');
  const featureCount = X[0]?.length || 0;
  const count = Math.min(components, featureCount);
  const medians = medianImputer(X, trainIndices, featureCount);
  const means = new Array(featureCount).fill(0);
  const scales = new Array(featureCount).fill(1);
  const clean = trainIndices.map((index) => X[index].map((value, feature) => Number.isFinite(value) ? value : medians[feature]));
  for (let feature = 0; feature < featureCount; feature += 1) {
    means[feature] = mean(clean.map((row) => row[feature])) ?? 0;
    const sd = standardDeviationDdof(clean.map((row) => row[feature]), { ddof: 0 });
    scales[feature] = sd > 1e-12 ? sd : 1;
  }
  const standardized = clean.map((row) => row.map((value, feature) => (value - means[feature]) / scales[feature]));
  const n = standardized.length;
  const covariance = Array.from({ length: featureCount }, () => new Array(featureCount).fill(0));
  for (let left = 0; left < featureCount; left += 1) {
    for (let right = left; right < featureCount; right += 1) {
      let sum = 0;
      for (const row of standardized) sum += row[left] * row[right];
      covariance[left][right] = sum / Math.max(1, n - 1);
      covariance[right][left] = covariance[left][right];
    }
  }
  const vectors = [];
  const eigenvalues = [];
  for (let component = 0; component < count; component += 1) {
    // Départ uniforme légèrement perturbé (graine fixe) : un départ exactement uniforme est
    // orthogonal à certaines composantes (deux variables opposées) et ne les trouve jamais.
    const jitter = seededRandom(component + 1);
    let vector = Array.from({ length: featureCount }, () => (1 + 1e-3 * (jitter() - 0.5)) / Math.sqrt(featureCount));
    let eigenvalue = 0;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const next = new Array(featureCount).fill(0);
      for (let row = 0; row < featureCount; row += 1) {
        for (let column = 0; column < featureCount; column += 1) next[row] += covariance[row][column] * vector[column];
      }
      // Réorthogonalisation contre les composantes déjà extraites.
      for (const previous of vectors) {
        const projection = next.reduce((sum, value, index) => sum + value * previous[index], 0);
        for (let index = 0; index < featureCount; index += 1) next[index] -= projection * previous[index];
      }
      const norm = Math.sqrt(next.reduce((sum, value) => sum + value * value, 0));
      if (!(norm > tolerance)) { vector = null; break; }
      for (let index = 0; index < featureCount; index += 1) next[index] /= norm;
      const difference = Math.sqrt(next.reduce((sum, value, index) => sum + (value - vector[index]) ** 2, 0));
      vector = next;
      eigenvalue = vector.reduce((sum, value, index) => {
        let quadratic = 0;
        for (let column = 0; column < featureCount; column += 1) quadratic += covariance[index][column] * vector[column];
        return sum + value * quadratic;
      }, 0);
      if (difference < tolerance) break;
    }
    if (!vector || !(eigenvalue > tolerance)) break;
    vectors.push(vector);
    eigenvalues.push(eigenvalue);
  }
  const totalVariance = covariance.reduce((sum, row, index) => sum + row[index], 0);
  return {
    kind: 'pca',
    medians,
    means,
    scales,
    components: vectors,
    eigenvalues,
    explained_variance_ratio: eigenvalues.map((value) => value / Math.max(totalVariance, 1e-12)),
    n_components: vectors.length,
    train_observations: trainIndices.length,
  };
}

/** Projette des lignes dans l'espace ACP appris. */
export function transformPca(model, X) {
  return X.map((row) => model.components.map((component) => {
    let value = 0;
    for (let feature = 0; feature < component.length; feature += 1) {
      const observed = Number.isFinite(row[feature]) ? row[feature] : model.medians[feature];
      value += ((observed - model.means[feature]) / model.scales[feature]) * component[feature];
    }
    return value;
  }));
}

/** Sélection par importance de permutation sur un score de validation. */
export function permutationImportance(predict, X, y, scoreFunction, {
  featureCount = X[0]?.length || 0,
  repetitions = 5,
  seed = 1,
} = {}) {
  const random = seededRandom(seed);
  const baseline = scoreFunction(y, predict(X));
  const result = [];
  for (let feature = 0; feature < featureCount; feature += 1) {
    const losses = [];
    for (let repetition = 0; repetition < repetitions; repetition += 1) {
      const permuted = X.map((row) => row.slice());
      const values = permuted.map((row) => row[feature]);
      const shuffled = values.slice();
      for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const other = Math.floor(random() * (index + 1));
        [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
      }
      permuted.forEach((row, index) => { row[feature] = shuffled[index]; });
      losses.push(baseline - scoreFunction(y, predict(permuted)));
    }
    result.push({ feature_index: feature, importance: mean(losses), std: standardDeviationDdof(losses, { ddof: 1 }) });
  }
  return { baseline, features: result.sort((left, right) => right.importance - left.importance) };
}
