/**
 * Régression symbolique par programmation génétique.
 *
 * Les hypothèses sont des arbres d'expressions sur les variables du registre.
 * La recherche utilise tournoi, croisement de sous-arbres, mutation, élitisme
 * et pénalité de complexité. La sélection d'expression se fait sur une
 * validation interne chronologique ; le holdout du moteur reste intouché.
 *
 * Les opérateurs protégés renvoient `null` plutôt qu'une valeur infinie.
 * Les expressions sont simplifiées, canonicalisées et dédupliquées.
 *
 * @module engine/discovery/symbolic
 */

import { mean, seededRandom, spearman, stableId } from './canonical.js';

const BINARY_OPERATORS = ['add', 'subtract', 'multiply', 'protected_div', 'max', 'min'];
const UNARY_OPERATORS = ['neg', 'abs', 'tanh', 'square', 'sign', 'log_abs', 'sqrt_abs'];
const CONSTANTS = [-2, -1, -0.5, 0.5, 1, 2];

function randomChoice(values, random) {
  return values[Math.floor(random() * values.length)];
}

function isConstant(node) {
  return node?.type === 'constant';
}

function constant(value) {
  return { type: 'constant', value };
}

function safeConstant(value) {
  return Number.isFinite(value) ? constant(Number(value.toFixed(8))) : null;
}

/** Simplification algébrique conservative (ne change pas la sémantique). */
export function simplifyExpression(node) {
  if (!node) return node;
  if (node.type === 'constant' || node.type === 'feature') return { ...node };
  if (node.type === 'unary') {
    const child = simplifyExpression(node.child);
    if (isConstant(child)) {
      const value = evaluateExpression(node.op === 'neg' ? { type: 'unary', op: node.op, child } : { type: 'unary', op: node.op, child }, []);
      const folded = safeConstant(value);
      if (folded) return folded;
    }
    if (node.op === 'neg' && child.type === 'unary' && child.op === 'neg') return child.child;
    if (node.op === 'abs' && child.type === 'unary' && child.op === 'abs') return child;
    return { type: 'unary', op: node.op, child };
  }
  const left = simplifyExpression(node.left);
  const right = simplifyExpression(node.right);
  if (isConstant(left) && isConstant(right)) {
    const folded = safeConstant(evaluateExpression({ type: 'binary', op: node.op, left, right }, []));
    if (folded) return folded;
  }
  if (node.op === 'add') {
    if (isConstant(left) && left.value === 0) return right;
    if (isConstant(right) && right.value === 0) return left;
  }
  if (node.op === 'subtract') {
    if (isConstant(right) && right.value === 0) return left;
    if (isConstant(left) && left.value === 0 && right.type === 'unary' && right.op === 'neg') return right.child;
  }
  if (node.op === 'multiply') {
    if (isConstant(left) && left.value === 0) return constant(0);
    if (isConstant(right) && right.value === 0) return constant(0);
    if (isConstant(left) && left.value === 1) return right;
    if (isConstant(right) && right.value === 1) return left;
  }
  if (node.op === 'protected_div') {
    if (isConstant(right) && right.value === 1) return left;
    if (isConstant(left) && left.value === 0) return constant(0);
  }
  return { type: 'binary', op: node.op, left, right };
}

export function expressionKey(node) {
  return stableId('expr', simplifyExpression(node));
}

export function expressionComplexity(node) {
  if (!node) return 0;
  if (node.type === 'constant') return 0.25;
  if (node.type === 'feature') return 1;
  if (node.type === 'unary') return 1 + expressionComplexity(node.child);
  return 1 + expressionComplexity(node.left) + expressionComplexity(node.right);
}

export function countNodes(node) {
  if (!node) return 0;
  if (node.type === 'constant' || node.type === 'feature') return 1;
  if (node.type === 'unary') return 1 + countNodes(node.child);
  return 1 + countNodes(node.left) + countNodes(node.right);
}

export function expressionToFormula(node, featureNames = {}) {
  if (!node) return 'null';
  if (node.type === 'constant') return String(node.value);
  if (node.type === 'feature') return featureNames[node.index] || `x${node.index}`;
  if (node.type === 'unary') {
    const child = expressionToFormula(node.child, featureNames);
    const symbols = { neg: `-(${child})`, abs: `abs(${child})`, tanh: `tanh(${child})`, square: `(${child})²`, sign: `sign(${child})`, log_abs: `log(abs(${child}))`, sqrt_abs: `sqrt(abs(${child}))` };
    return symbols[node.op];
  }
  const left = expressionToFormula(node.left, featureNames);
  const right = expressionToFormula(node.right, featureNames);
  const symbols = { add: '+', subtract: '-', multiply: '*', protected_div: '/', max: 'max', min: 'min' };
  return `(${left} ${symbols[node.op]} ${right})`;
}

/** Évalue une expression sur une ligne. Renvoie null si non calculable. */
export function evaluateExpression(node, row) {
  if (!node) return null;
  if (node.type === 'constant') return node.value;
  if (node.type === 'feature') return Number.isFinite(row[node.index]) ? row[node.index] : null;
  if (node.type === 'unary') {
    const value = evaluateExpression(node.child, row);
    if (!Number.isFinite(value)) return null;
    switch (node.op) {
      case 'neg': return -value;
      case 'abs': return Math.abs(value);
      case 'tanh': return Math.tanh(value);
      case 'square': return value * value;
      case 'sign': return Math.sign(value);
      case 'log_abs': return Math.abs(value) > 1e-12 ? Math.log(Math.abs(value)) : null;
      case 'sqrt_abs': return Math.sqrt(Math.abs(value));
      default: return null;
    }
  }
  const left = evaluateExpression(node.left, row);
  const right = evaluateExpression(node.right, row);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  switch (node.op) {
    case 'add': return left + right;
    case 'subtract': return left - right;
    case 'multiply': return left * right;
    case 'protected_div': return Math.abs(right) > 1e-8 ? left / right : null;
    case 'max': return Math.max(left, right);
    case 'min': return Math.min(left, right);
    default: return null;
  }
}

function randomTree(featureCount, random, maxDepth, depth = 0) {
  const leaf = depth >= maxDepth || random() < 0.3;
  if (leaf) {
    if (random() < 0.7) return { type: 'feature', index: Math.floor(random() * featureCount) };
    return constant(randomChoice(CONSTANTS, random));
  }
  if (random() < 0.35) {
    return { type: 'unary', op: randomChoice(UNARY_OPERATORS, random), child: randomTree(featureCount, random, maxDepth, depth + 1) };
  }
  return {
    type: 'binary',
    op: randomChoice(BINARY_OPERATORS, random),
    left: randomTree(featureCount, random, maxDepth, depth + 1),
    right: randomTree(featureCount, random, maxDepth, depth + 1),
  };
}

function collectPaths(node, path = [], output = []) {
  if (!node) return output;
  if (node.type === 'unary') {
    output.push({ path: [...path, 'child'], node: node.child });
    collectPaths(node.child, [...path, 'child'], output);
  } else if (node.type === 'binary') {
    output.push({ path: [...path, 'left'], node: node.left });
    output.push({ path: [...path, 'right'], node: node.right });
    collectPaths(node.left, [...path, 'left'], output);
    collectPaths(node.right, [...path, 'right'], output);
  }
  return output;
}

function getAtPath(node, path) {
  return path.reduce((current, key) => current?.[key], node);
}

function replaceAtPath(node, path, replacement) {
  if (!path.length) return replacement;
  const clone = Array.isArray(node) ? node.slice() : { ...node };
  const [head, ...rest] = path;
  clone[head] = replaceAtPath(clone[head], rest, replacement);
  return clone;
}

function crossover(left, right, random) {
  const leftPaths = collectPaths(left);
  const rightPaths = collectPaths(right);
  if (!leftPaths.length || !rightPaths.length) return left;
  const leftPath = randomChoice(leftPaths, random).path;
  const rightPath = randomChoice(rightPaths, random).path;
  return replaceAtPath(left, leftPath, getAtPath(right, rightPath));
}

function mutate(node, featureCount, random, maxDepth) {
  const paths = [{ path: [], node }, ...collectPaths(node)];
  const target = randomChoice(paths, random);
  const replacement = randomTree(featureCount, random, Math.max(1, maxDepth - target.path.length), 0);
  return replaceAtPath(node, target.path, replacement);
}

function scoreExpression(node, X, y, indices) {
  const actual = [];
  const predicted = [];
  for (const index of indices) {
    const prediction = evaluateExpression(node, X[index]);
    if (!Number.isFinite(prediction) || !Number.isFinite(y[index])) continue;
    actual.push(y[index]);
    predicted.push(prediction);
  }
  if (actual.length < 8) return { score: -Infinity, n: actual.length };
  const correlation = spearman(actual, predicted);
  return { score: Number.isFinite(correlation) ? correlation : -Infinity, n: actual.length };
}

/** Recherche génétique d'expressions sur des indices d'entraînement/validation. */
export function symbolicSearch(X, y, {
  trainIndices = null,
  validationIndices = null,
  featureCount = X[0]?.length || 0,
  featureNames = {},
  populationSize = 80,
  generations = 15,
  maxDepth = 4,
  maxNodes = 40,
  tournamentSize = 4,
  eliteCount = 4,
  crossoverRate = 0.6,
  mutationRate = 0.3,
  immigrantRate = 0.1,
  parsimonyPenalty = 0.002,
  seed = 1,
  onGeneration = null,
} = {}) {
  const random = seededRandom(seed);
  const train = trainIndices || y.map((_, index) => index);
  const validation = validationIndices || [];
  if (!validation.length) throw new RangeError('La régression symbolique exige une validation interne.');
  let population = Array.from({ length: populationSize }, () => simplifyExpression(randomTree(featureCount, random, maxDepth)));
  const cache = new Map();
  const evaluate = (node) => {
    const key = expressionKey(node);
    if (!cache.has(key)) {
      const trainScore = scoreExpression(node, X, y, train);
      const validationScore = scoreExpression(node, X, y, validation);
      const complexity = expressionComplexity(node);
      const fitness = validationScore.score - parsimonyPenalty * complexity;
      cache.set(key, {
        key,
        expression: node,
        formula: expressionToFormula(node, featureNames),
        complexity,
        nodes: countNodes(node),
        train_rank_ic: trainScore.score,
        validation_rank_ic: validationScore.score,
        fitness,
        validation_n: validationScore.n,
      });
    }
    return cache.get(key);
  };
  const tournament = (evaluated) => {
    let best = null;
    for (let index = 0; index < tournamentSize; index += 1) {
      const candidate = evaluated[Math.floor(random() * evaluated.length)];
      if (!best || candidate.fitness > best.fitness) best = candidate;
    }
    return candidateOr(best, evaluated);
  };
  const candidateOr = (candidate, evaluated) => candidate || evaluated[0];
  const history = [];
  let evaluated = population.map(evaluate);
  for (let generation = 0; generation < generations; generation += 1) {
    evaluated.sort((left, right) => right.fitness - left.fitness);
    const next = evaluated.slice(0, eliteCount).map((item) => item.expression);
    while (next.length < populationSize) {
      const draw = random();
      if (draw < immigrantRate || !next.length) {
        next.push(simplifyExpression(randomTree(featureCount, random, maxDepth)));
        continue;
      }
      const parent = tournament(evaluated).expression;
      let child;
      if (random() < crossoverRate) child = crossover(parent, tournament(evaluated).expression, random);
      else child = parent;
      if (random() < mutationRate) child = mutate(child, featureCount, random, maxDepth);
      child = simplifyExpression(child);
      if (countNodes(child) > maxNodes) child = simplifyExpression(randomTree(featureCount, random, 2));
      next.push(child);
    }
    population = next;
    evaluated = population.map(evaluate);
    const best = evaluated.slice().sort((left, right) => right.fitness - left.fitness)[0];
    history.push({ generation, unique: cache.size, best_fitness: best.fitness, best_validation_ic: best.validation_rank_ic, best_complexity: best.complexity });
    if (onGeneration) onGeneration(history.at(-1));
  }
  const ranked = [...cache.values()].sort((left, right) => right.fitness - left.fitness || left.complexity - right.complexity || left.key.localeCompare(right.key));
  // Front de Pareto (validation IC à maximiser, complexité à minimiser).
  const pareto = ranked.filter((candidate, index) => !ranked.some((other, otherIndex) => otherIndex !== index
    && other.validation_rank_ic >= candidate.validation_rank_ic
    && other.complexity <= candidate.complexity
    && (other.validation_rank_ic > candidate.validation_rank_ic || other.complexity < candidate.complexity)));
  return {
    method: 'genetic_programming',
    evaluated: cache.size,
    best: ranked[0],
    pareto_front: pareto,
    candidates: ranked,
    history,
    seed,
    parsimony_penalty: parsimonyPenalty,
  };
}

/** Modèle compatible avec l'interface du moteur, basé sur une expression. */
export class SymbolicModel {
  constructor({
    seed = 1,
    populationSize = 80,
    generations = 15,
    maxDepth = 4,
    maxNodes = 40,
    parsimonyPenalty = 0.002,
    validationFraction = 0.25,
    validationGap = 0,
    featureNames = {},
  } = {}) {
    this.kind = 'symbolic';
    Object.assign(this, { seed, populationSize, generations, maxDepth, maxNodes, parsimonyPenalty, validationFraction, validationGap, featureNames });
  }

  fit(X, y, { trainIndices = null, validationIndices = null, horizon = 1 } = {}) {
    const indices = trainIndices || y.map((_, index) => index);
    const ordered = indices.slice().sort((left, right) => left - right);
    const validationStart = Math.max(1, Math.floor(ordered.length * (1 - this.validationFraction)));
    const internalValidation = validationIndices || ordered.slice(validationStart);
    const internalTrain = ordered.slice(0, Math.max(1, validationStart - Math.max(this.validationGap, horizon)));
    if (!internalTrain.length || !internalValidation.length) throw new RangeError('Échantillon insuffisant pour la régression symbolique.');
    this.search_ = symbolicSearch(X, y, {
      trainIndices: internalTrain,
      validationIndices: internalValidation,
      featureCount: X[0]?.length || 0,
      featureNames: this.featureNames,
      populationSize: this.populationSize,
      generations: this.generations,
      maxDepth: this.maxDepth,
      maxNodes: this.maxNodes,
      parsimonyPenalty: this.parsimonyPenalty,
      seed: this.seed,
    });
    this.expression_ = this.search_.best.expression;
    this.training_rows_ = internalTrain.length;
    this.complexity_ = this.search_.best.complexity;
    return this;
  }

  predict(X) { return X.map((row) => evaluateExpression(this.expression_, row) ?? 0); }
  serialize() {
    return {
      kind: this.kind,
      expression: this.expression_,
      formula: expressionToFormula(this.expression_, this.featureNames),
      complexity: this.complexity_,
      training_rows: this.training_rows_,
      validation_rank_ic: this.search_.best.validation_rank_ic,
      evaluated: this.search_.evaluated,
    };
  }
}
