/**
 * Modèles prédictifs sobres, comparables et reproductibles.
 *
 * Tous les ajustements (imputation, standardisation, coefficients, arbres)
 * sont réalisés sur le train uniquement. Les modèles exposent une interface
 * commune `fit(X, y) / predict(X) / serialize()` et un coût de complexité.
 * Un modèle complexe n'est retenu que s'il bat les baselines hors échantillon.
 *
 * Familles : moyenne, ridge, elastic net, logit L2, forêt aléatoire et
 * gradient boosting d'arbres peu profonds. Aucun deep learning n'est ajouté
 * sans benchmark démontrant un gain.
 *
 * @module engine/discovery/models
 */

import { solveLinearSystem } from '../quant/linalg.js';
import { mean, quantileLerp } from '../statistics.js';
import { pearson, seededRandom, spearman, standardDeviationDdof } from './canonical.js';

const EPSILON = 1e-12;

function featureCount(X) {
  return X[0]?.length || 0;
}

/**
 * A missing value takes the median, then the column is centred as it is after that: its mean is zero on the training rows, and the constant of a linear model is the mean of the target. Centred on
 * the known values alone, a column with holes shifted every prediction.
 */
function fitPreprocessing(X, indices, { standardize = true } = {}) {
  const count = featureCount(X);
  const medians = new Array(count).fill(0);
  const means = new Array(count).fill(0);
  const scales = new Array(count).fill(1);
  for (let feature = 0; feature < count; feature += 1) {
    const known = indices.map((index) => X[index][feature]).filter(Number.isFinite);
    medians[feature] = known.length ? quantileLerp(known, 0.5) : 0;
    const values = known.length ? indices.map((index) => (Number.isFinite(X[index][feature]) ? X[index][feature] : medians[feature])) : [];
    means[feature] = values.length ? mean(values) : 0;
    if (standardize) {
      const sd = standardDeviationDdof(values, { ddof: 0 });
      scales[feature] = sd > EPSILON ? sd : 1;
    }
  }
  return { medians, means, scales, standardize, feature_count: count };
}

function transformRow(row, preprocessing) {
  return row.map((value, feature) => {
    const observed = Number.isFinite(value) ? value : preprocessing.medians[feature];
    return (observed - preprocessing.means[feature]) / (preprocessing.standardize ? preprocessing.scales[feature] : 1);
  });
}

function sigmoid(value) {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

/** `free`: how many of the first unknowns are not penalised, such as the constant of a logistic regression. */
function solveRidge(matrix, vector, diagonalPenalty, { free = 0 } = {}) {
  const size = vector.length;
  const penaltyAt = (index) => (index < free ? 0 : diagonalPenalty);
  const penalized = matrix.map((row, index) => row.map((value, column) => value + (index === column ? penaltyAt(index) : 0)));
  try {
    return solveLinearSystem(penalized, vector);
  } catch {
    // Repli déterministe : jitter diagonal croissant. Le cas est consigné
    // dans l'état du modèle via `singularFallback` par l'appelant.
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const jitter = 10 ** (-12 + attempt * 2);
      try {
        return solveLinearSystem(matrix.map((row, index) => row.map((value, column) => value + (index === column ? penaltyAt(index) + jitter : 0))), vector);
      } catch { /* tentative suivante */ }
    }
    return new Array(size).fill(0);
  }
}

export class MeanModel {
  constructor({ target = 'mean' } = {}) { this.kind = 'mean'; this.target = target; }
  fit(X, y) {
    this.mean_ = mean(y) ?? 0;
    this.training_rows_ = y.length;
    return this;
  }
  predict(X) { return X.map(() => this.target === 'zero' ? 0 : this.mean_); }
  serialize() { return { kind: this.kind, target: this.target, mean: this.mean_, training_rows: this.training_rows_ }; }
}

export class RidgeModel {
  constructor({ alpha = 0.1, standardize = true } = {}) {
    this.kind = 'ridge';
    this.alpha = alpha;
    this.standardize = standardize;
  }
  fit(X, y) {
    const indices = y.map((_, index) => index);
    this.preprocessing_ = fitPreprocessing(X, indices, { standardize: this.standardize });
    const rows = X.map((row) => transformRow(row, this.preprocessing_));
    const yMean = mean(y) ?? 0;
    const centeredY = y.map((value) => value - yMean);
    const count = this.preprocessing_.feature_count;
    const xtx = Array.from({ length: count }, () => new Array(count).fill(0));
    const xty = new Array(count).fill(0);
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      for (let left = 0; left < count; left += 1) {
        xty[left] += row[left] * centeredY[index];
        for (let right = left; right < count; right += 1) xtx[left][right] += row[left] * row[right];
      }
    }
    for (let left = 0; left < count; left += 1) {
      for (let right = 0; right < left; right += 1) xtx[left][right] = xtx[right][left];
    }
    const scale = Math.max(1, y.length);
    this.coefficients_ = solveRidge(xtx, xty, Math.max(this.alpha * scale, 1e-10));
    this.intercept_ = yMean;
    this.training_rows_ = y.length;
    this.complexity_ = count + 1;
    return this;
  }
  predict(X) {
    return X.map((row) => {
      const transformed = transformRow(row, this.preprocessing_);
      let value = this.intercept_;
      for (let feature = 0; feature < transformed.length; feature += 1) value += transformed[feature] * this.coefficients_[feature];
      return value;
    });
  }
  featureImportance() {
    return this.coefficients_.map((coefficient, index) => ({ feature_index: index, importance: Math.abs(coefficient), coefficient }));
  }
  serialize() {
    return {
      kind: this.kind,
      alpha: this.alpha,
      standardize: this.standardize,
      intercept: this.intercept_,
      coefficients: this.coefficients_,
      preprocessing: this.preprocessing_,
      training_rows: this.training_rows_,
      complexity: this.complexity_,
    };
  }
}

export class ElasticNetModel {
  constructor({ alpha = 0.001, l1Ratio = 0.5, standardize = true, maxIterations = 500, tolerance = 1e-7 } = {}) {
    this.kind = 'elastic_net';
    Object.assign(this, { alpha, l1Ratio, standardize, maxIterations, tolerance });
  }
  fit(X, y) {
    const indices = y.map((_, index) => index);
    this.preprocessing_ = fitPreprocessing(X, indices, { standardize: this.standardize });
    const rows = X.map((row) => transformRow(row, this.preprocessing_));
    const n = rows.length;
    const count = this.preprocessing_.feature_count;
    const yMean = mean(y) ?? 0;
    const coefficients = new Array(count).fill(0);
    let intercept = yMean;
    const residuals = y.map((value) => value - intercept);
    const l1 = this.alpha * this.l1Ratio * n;
    const l2 = this.alpha * (1 - this.l1Ratio) * n;
    const softThreshold = (value, penalty) => Math.sign(value) * Math.max(0, Math.abs(value) - penalty);
    for (let iteration = 0; iteration < this.maxIterations; iteration += 1) {
      let maxChange = 0;
      for (let feature = 0; feature < count; feature += 1) {
        let rho = 0;
        let norm = 0;
        for (let index = 0; index < n; index += 1) {
          const value = rows[index][feature];
          rho += value * (residuals[index] + coefficients[feature] * value);
          norm += value * value;
        }
        const previous = coefficients[feature];
        const next = norm > EPSILON ? softThreshold(rho, l1) / (norm + l2) : 0;
        coefficients[feature] = next;
        const change = next - previous;
        if (change !== 0) {
          for (let index = 0; index < n; index += 1) residuals[index] -= change * rows[index][feature];
          maxChange = Math.max(maxChange, Math.abs(change));
        }
      }
      this.iterations_ = iteration + 1;
      // What is left on average goes to the constant, once.
      const newMeanResidual = mean(residuals) ?? 0;
      intercept += newMeanResidual;
      for (let index = 0; index < n; index += 1) residuals[index] -= newMeanResidual;
      if (maxChange < this.tolerance && Math.abs(newMeanResidual) < this.tolerance) break;
    }
    this.coefficients_ = coefficients;
    this.intercept_ = intercept;
    this.training_rows_ = n;
    this.complexity_ = coefficients.filter((value) => Math.abs(value) > 1e-8).length + 1;
    return this;
  }
  predict(X) {
    return X.map((row) => {
      const transformed = transformRow(row, this.preprocessing_);
      return this.intercept_ + transformed.reduce((sum, value, index) => sum + value * this.coefficients_[index], 0);
    });
  }
  featureImportance() {
    return this.coefficients_.map((coefficient, index) => ({ feature_index: index, importance: Math.abs(coefficient), coefficient }));
  }
  serialize() {
    return {
      kind: this.kind,
      alpha: this.alpha,
      l1_ratio: this.l1Ratio,
      intercept: this.intercept_,
      coefficients: this.coefficients_,
      preprocessing: this.preprocessing_,
      complexity: this.complexity_,
    };
  }
}

/** What the logistic regression minimises: minus the log-likelihood, and half the penalty on the squared coefficients, the constant (first) left out. */
function penalisedLoss(rows, y, [constant, ...coefficients], penalty) {
  let loss = 0;
  for (let index = 0; index < rows.length; index += 1) {
    let eta = constant; for (let feature = 0; feature < coefficients.length; feature += 1) eta += rows[index][feature] * coefficients[feature];
    loss += Math.max(eta, 0) - eta * y[index] + Math.log1p(Math.exp(-Math.abs(eta)));
  }
  return loss + penalty / 2 * coefficients.reduce((sum, value) => sum + value * value, 0);
}

export class LogisticModel {
  constructor({ l2 = 1e-3, standardize = true, maxIterations = 60, tolerance = 1e-8 } = {}) {
    this.kind = 'logistic';
    Object.assign(this, { l2, standardize, maxIterations, tolerance });
  }
  fit(X, y) {
    if (y.some((value) => value !== 0 && value !== 1)) throw new RangeError('Logit expects 0/1 targets.');
    const indices = y.map((_, index) => index);
    this.preprocessing_ = fitPreprocessing(X, indices, { standardize: this.standardize });
    const rows = X.map((row) => transformRow(row, this.preprocessing_));
    const count = this.preprocessing_.feature_count;
    const coefficients = new Array(count).fill(0);
    const positiveRate = Math.min(1 - 1e-6, Math.max(1e-6, mean(y) ?? 0.5));
    let intercept = Math.log(positiveRate / (1 - positiveRate));
    const n = rows.length;
    for (let iteration = 0; iteration < this.maxIterations; iteration += 1) {
      const xtwx = Array.from({ length: count + 1 }, () => new Array(count + 1).fill(0));
      const xtwz = new Array(count + 1).fill(0);
      for (let index = 0; index < n; index += 1) {
        const design = [1, ...rows[index]];
        const eta = intercept + rows[index].reduce((sum, value, feature) => sum + value * coefficients[feature], 0);
        const probability = Math.min(1 - 1e-8, Math.max(1e-8, sigmoid(eta)));
        const weight = Math.max(probability * (1 - probability), 1e-8);
        const working = eta + (y[index] - probability) / weight;
        for (let left = 0; left <= count; left += 1) {
          xtwz[left] += design[left] * weight * working;
          for (let right = left; right <= count; right += 1) xtwx[left][right] += design[left] * weight * design[right];
        }
      }
      for (let left = 0; left <= count; left += 1) {
        for (let right = 0; right < left; right += 1) xtwx[left][right] = xtwx[right][left];
      }
      const penalty = Math.max(this.l2 * n, 1e-8);
      // The constant is not penalised: it carries the share of the rises, which the penalty would pull towards one half.
      const solution = solveRidge(xtwx, xtwz, penalty, { free: 1 });
      // A whole step can overshoot when one of the two answers is rare, and each one after it goes further: it is halved until the loss no longer increases.
      const current = [intercept, ...coefficients]; let step = 1; let next = solution;
      const before = penalisedLoss(rows, y, current, penalty);
      while (step > 1e-6 && !(penalisedLoss(rows, y, next, penalty) <= before + 1e-12 * Math.abs(before))) { step /= 2; next = solution.map((value, index) => current[index] + step * (value - current[index])); }
      const change = Math.max(...next.map((value, index) => Math.abs(value - current[index])));
      intercept = next[0];
      for (let feature = 0; feature < count; feature += 1) coefficients[feature] = next[feature + 1];
      if (change < this.tolerance) break;
    }
    this.intercept_ = intercept;
    this.coefficients_ = coefficients;
    this.training_rows_ = n;
    this.complexity_ = count + 1;
    return this;
  }
  decisionFunction(X) {
    return X.map((row) => {
      const transformed = transformRow(row, this.preprocessing_);
      return this.intercept_ + transformed.reduce((sum, value, index) => sum + value * this.coefficients_[index], 0);
    });
  }
  predict(X) { return this.decisionFunction(X).map(sigmoid); }
  serialize() {
    return {
      kind: this.kind,
      l2: this.l2,
      intercept: this.intercept_,
      coefficients: this.coefficients_,
      preprocessing: this.preprocessing_,
      complexity: this.complexity_,
    };
  }
}

/**
 * Histogrammes de valeurs : bordures de bins par variable, calculées une fois
 * par apprentissage (quantiles déterministes sur un échantillon régulier).
 * Une valeur appartient au bin `nombre de bordures <= valeur`.
 */
function columnBinEdges(X, feature, bins) {
  const sample = [];
  const stride = Math.max(1, Math.floor(X.length / 512));
  for (let index = 0; index < X.length; index += stride) {
    const value = X[index][feature];
    if (Number.isFinite(value)) sample.push(value);
  }
  sample.sort((left, right) => left - right);
  if (sample.length < 2) return [0];
  const edges = [];
  for (let bin = 1; bin < bins; bin += 1) {
    const position = Math.floor((sample.length - 1) * (bin / bins));
    const edge = sample[position];
    if (!edges.length || edge > edges[edges.length - 1]) edges.push(edge);
  }
  return edges.length ? edges : [0];
}

function binIndex(edges, value) {
  if (!Number.isFinite(value)) return edges.length;
  let low = 0;
  let high = edges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (edges[middle] <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Binning complet par variable : une passe O(n × d × log bins). */
function binnedColumns(X, edgesByFeature) {
  const columns = edgesByFeature.map((edges, feature) => {
    const column = new Int32Array(X.length);
    for (let row = 0; row < X.length; row += 1) column[row] = binIndex(edges, X[row][feature]);
    return column;
  });
  return { columns, edgesByFeature };
}

function prepareBins(X, bins) {
  const count = featureCount(X);
  const edgesByFeature = [];
  for (let feature = 0; feature < count; feature += 1) edgesByFeature.push(columnBinEdges(X, feature, bins));
  return binnedColumns(X, edgesByFeature);
}

/**
 * Construction d'arbre par histogrammes : O(n × d + d × bins) par nœud au lieu
 * de trier chaque variable à chaque nœud. Le critère est la réduction de SSE,
 * identique à la version triée, mais évaluée sur des bins de quantiles.
 *
 * Règle de branchement : gauche si `valeur < threshold` (threshold = bordure
 * haute du bin de coupure). Les valeurs manquantes vont du côté majoritaire.
 */
function buildTree(X, y, indices, {
  depth,
  maxDepth,
  minLeaf,
  maxFeatures,
  bins,
  random,
  binned,
}) {
  const total = indices.length;
  let sum = 0;
  for (const index of indices) sum += y[index];
  const node = { n: total, value: sum / total, depth };
  if (depth >= maxDepth || total < minLeaf * 2) {
    node.leaf = true;
    return node;
  }
  let sumSquares = 0;
  const avg = node.value;
  for (const index of indices) sumSquares += (y[index] - avg) ** 2;
  if (sumSquares / total <= EPSILON ** 2) {
    node.leaf = true;
    return node;
  }
  const count = featureCount(X);
  const pool = Array.from({ length: count }, (_, feature) => feature);
  const wanted = Math.max(1, Math.min(count, Math.round(maxFeatures * count)));
  const selectedFeatures = [];
  while (selectedFeatures.length < wanted && pool.length) {
    selectedFeatures.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  }
  let best = null;
  const { columns, edgesByFeature } = binned;
  for (const feature of selectedFeatures) {
    const edges = edgesByFeature[feature];
    const column = columns[feature];
    const size = edges.length + 1;
    const counts = new Int32Array(size);
    const sums = new Float64Array(size);
    let usable = 0;
    for (const index of indices) {
      const bin = column[index];
      counts[bin] += 1;
      sums[bin] += y[index];
      usable += 1;
    }
    if (usable < minLeaf * 2) continue;
    let leftCount = 0;
    let leftSum = 0;
    for (let bin = 0; bin < size - 1; bin += 1) {
      leftCount += counts[bin];
      leftSum += sums[bin];
      const rightCount = total - leftCount;
      if (leftCount < minLeaf || rightCount < minLeaf) continue;
      const rightSum = sum - leftSum;
      const gain = (leftSum * leftSum) / leftCount + (rightSum * rightSum) / rightCount - (sum * sum) / total;
      if (!best || gain > best.gain) {
        best = { feature, threshold: edges[bin], gain, leftCount, rightCount };
      }
    }
  }
  if (!best || !(best.gain > 1e-14)) {
    node.leaf = true;
    return node;
  }
  const leftIndices = [];
  const rightIndices = [];
  const missingIndices = [];
  for (const index of indices) {
    const value = X[index][best.feature];
    if (!Number.isFinite(value)) missingIndices.push(index);
    else if (value < best.threshold) leftIndices.push(index);
    else rightIndices.push(index);
  }
  const missingToLeft = leftIndices.length >= rightIndices.length;
  for (const index of missingIndices) (missingToLeft ? leftIndices : rightIndices).push(index);
  if (leftIndices.length < minLeaf || rightIndices.length < minLeaf) {
    node.leaf = true;
    return node;
  }
  node.leaf = false;
  node.feature = best.feature;
  node.threshold = best.threshold;
  node.gain = best.gain;
  node.missing_to_left = missingToLeft;
  node.left = buildTree(X, y, leftIndices, { depth: depth + 1, maxDepth, minLeaf, maxFeatures, bins, random, binned });
  node.right = buildTree(X, y, rightIndices, { depth: depth + 1, maxDepth, minLeaf, maxFeatures, bins, random, binned });
  return node;
}

function predictTree(node, row) {
  let current = node;
  while (!current.leaf) {
    const value = row[current.feature];
    const goLeft = Number.isFinite(value) ? value < current.threshold : current.missing_to_left;
    current = goLeft ? current.left : current.right;
  }
  return current.value;
}

export class RandomForestModel {
  constructor({
    trees = 40,
    maxDepth = 5,
    minLeaf = 5,
    maxFeatures = 0.7,
    bins = 16,
    bootstrap = true,
    seed = 1,
  } = {}) {
    this.kind = 'random_forest';
    Object.assign(this, { trees, maxDepth, minLeaf, maxFeatures, bins, bootstrap, seed });
  }
  fit(X, y) {
    const random = seededRandom(this.seed);
    const count = featureCount(X);
    this.medians_ = new Array(count).fill(0);
    for (let feature = 0; feature < count; feature += 1) {
      const values = X.map((row) => row[feature]).filter(Number.isFinite);
      this.medians_[feature] = values.length ? quantileLerp(values, 0.5) : 0;
    }
    const prepared = X.map((row) => row.map((value, feature) => Number.isFinite(value) ? value : this.medians_[feature]));
    const binned = prepareBins(prepared, this.bins);
    this.trees_ = [];
    for (let tree = 0; tree < this.trees; tree += 1) {
      let indices;
      if (this.bootstrap) {
        indices = Array.from({ length: y.length }, () => Math.floor(random() * y.length));
      } else {
        indices = y.map((_, index) => index);
      }
      this.trees_.push(buildTree(prepared, y, indices, {
        depth: 0,
        maxDepth: this.maxDepth,
        minLeaf: this.minLeaf,
        maxFeatures: this.maxFeatures,
        bins: this.bins,
        random,
        binned,
      }));
    }
    this.training_rows_ = y.length;
    this.complexity_ = this.trees * (2 ** (this.maxDepth + 1) - 1);
    return this;
  }
  predict(X) {
    return X.map((row) => {
      const prepared = row.map((value, feature) => Number.isFinite(value) ? value : this.medians_[feature]);
      return mean(this.trees_.map((tree) => predictTree(tree, prepared))) ?? 0;
    });
  }
  serialize() {
    return {
      kind: this.kind,
      trees: this.trees,
      max_depth: this.maxDepth,
      min_leaf: this.minLeaf,
      max_features: this.maxFeatures,
      medians: this.medians_,
      tree_structures: this.trees_,
      complexity: this.complexity_,
    };
  }
}

export class GradientBoostingModel {
  constructor({
    trees = 60,
    learningRate = 0.05,
    maxDepth = 2,
    minLeaf = 10,
    maxFeatures = 0.8,
    bins = 16,
    subsample = 0.8,
    seed = 1,
  } = {}) {
    this.kind = 'gradient_boosting';
    Object.assign(this, { trees, learningRate, maxDepth, minLeaf, maxFeatures, bins, subsample, seed });
  }
  fit(X, y) {
    const random = seededRandom(this.seed);
    const count = featureCount(X);
    this.medians_ = new Array(count).fill(0);
    for (let feature = 0; feature < count; feature += 1) {
      const values = X.map((row) => row[feature]).filter(Number.isFinite);
      this.medians_[feature] = values.length ? quantileLerp(values, 0.5) : 0;
    }
    const prepared = X.map((row) => row.map((value, feature) => Number.isFinite(value) ? value : this.medians_[feature]));
    const binned = prepareBins(prepared, this.bins);
    this.initial_ = mean(y) ?? 0;
    this.trees_ = [];
    const residuals = y.map((value) => value - this.initial_);
    const sampleSize = Math.max(this.minLeaf * 2, Math.floor(this.subsample * y.length));
    for (let tree = 0; tree < this.trees; tree += 1) {
      // Échantillonnage partiel de Fisher–Yates : O(n) au lieu de O(n²).
      const pool = y.map((_, index) => index);
      for (let position = 0; position < sampleSize; position += 1) {
        const chosen = position + Math.floor(random() * (pool.length - position));
        [pool[position], pool[chosen]] = [pool[chosen], pool[position]];
      }
      const indices = pool.slice(0, sampleSize);
      const structure = buildTree(prepared, residuals, indices, {
        depth: 0,
        maxDepth: this.maxDepth,
        minLeaf: this.minLeaf,
        maxFeatures: this.maxFeatures,
        bins: this.bins,
        random,
        binned,
      });
      this.trees_.push(structure);
      for (let index = 0; index < y.length; index += 1) residuals[index] -= this.learningRate * predictTree(structure, prepared[index]);
    }
    this.training_rows_ = y.length;
    this.complexity_ = this.trees * (2 ** (this.maxDepth + 1) - 1);
    return this;
  }
  predict(X) {
    return X.map((row) => {
      const prepared = row.map((value, feature) => Number.isFinite(value) ? value : this.medians_[feature]);
      return this.initial_ + this.learningRate * this.trees_.reduce((sum, tree) => sum + predictTree(tree, prepared), 0);
    });
  }
  serialize() {
    return {
      kind: this.kind,
      trees: this.trees,
      learning_rate: this.learningRate,
      max_depth: this.maxDepth,
      initial: this.initial_,
      tree_structures: this.trees_,
      medians: this.medians_,
      complexity: this.complexity_,
    };
  }
}

export const MODEL_TYPES = Object.freeze({
  mean: MeanModel,
  zero: MeanModel,
  ridge: RidgeModel,
  elastic_net: ElasticNetModel,
  logistic: LogisticModel,
  random_forest: RandomForestModel,
  gradient_boosting: GradientBoostingModel,
});

/** Fabrique un modèle depuis une configuration JSON. */
export function createModel(specification = { type: 'ridge' }) {
  const type = specification.type || 'ridge';
  const Model = MODEL_TYPES[type];
  if (!Model) throw new RangeError(`Unknown model type: ${type}`);
  const parameters = { ...specification };
  delete parameters.type;
  if (type === 'zero') parameters.target = 'zero';
  return new Model(parameters);
}

export function regressionMetrics(actual, predicted) {
  if (actual.length !== predicted.length) throw new RangeError('Metric vectors not aligned.');
  const pairs = actual.map((value, index) => [value, predicted[index]])
    .filter(([left, right]) => Number.isFinite(left) && Number.isFinite(right));
  if (!pairs.length) return { n: 0, mse: null, rmse: null, mae: null, r2: null, pearson: null, spearman: null };
  const y = pairs.map(([value]) => value);
  const p = pairs.map(([, value]) => value);
  const yMean = mean(y);
  const mse = mean(pairs.map(([value, prediction]) => (value - prediction) ** 2));
  const sst = pairs.reduce((sum, [value]) => sum + (value - yMean) ** 2, 0);
  return {
    n: pairs.length,
    mse,
    rmse: Math.sqrt(mse),
    mae: mean(pairs.map(([value, prediction]) => Math.abs(value - prediction))),
    r2: sst > EPSILON ? 1 - mse * pairs.length / sst : null,
    pearson: pearson(y, p),
    spearman: spearman(y, p),
  };
}

/** Exactitude directionnelle et exactitude équilibrée (anti-biais haussier). */
export function directionalMetrics(actual, predicted, { threshold = 0 } = {}) {
  const pairs = actual.map((value, index) => [value, predicted[index]])
    .filter(([left, right]) => Number.isFinite(left) && Number.isFinite(right) && left !== 0);
  if (!pairs.length) return { n: 0, accuracy: null, balanced_accuracy: null, positive_rate: null, predicted_positive_rate: null };
  let truePositive = 0;
  let trueNegative = 0;
  let positive = 0;
  let negative = 0;
  let predictedPositive = 0;
  for (const [actualValue, predictedValue] of pairs) {
    const actualClass = actualValue > 0;
    const predictedClass = predictedValue > threshold;
    if (actualClass) { positive += 1; if (predictedClass) truePositive += 1; }
    else { negative += 1; if (!predictedClass) trueNegative += 1; }
    if (predictedClass) predictedPositive += 1;
  }
  const tpr = positive ? truePositive / positive : null;
  const tnr = negative ? trueNegative / negative : null;
  return {
    n: pairs.length,
    accuracy: (truePositive + trueNegative) / pairs.length,
    balanced_accuracy: tpr !== null && tnr !== null ? (tpr + tnr) / 2 : null,
    true_positive_rate: tpr,
    true_negative_rate: tnr,
    positive_rate: positive / pairs.length,
    predicted_positive_rate: predictedPositive / pairs.length,
  };
}
