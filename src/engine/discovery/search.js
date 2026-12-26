import { mapOrdered } from './evaluatorPool.js';
/**
 * Exploration de grands espaces de configurations.
 *
 * Le module distingue les candidats générés, évalués, promus et élagués.
 * Il fournit : espace de recherche versionné, déduplication par empreinte,
 * échantillonnage aléatoire, TPE (Parzen), NSGA-II multi-objectif,
 * successive halving et Hyperband. Les callbacks d'évaluation peuvent être
 * synchrones, asynchrones ou adossés à un pool de workers.
 *
 * @module engine/discovery/search
 */

import { canonicalize, normalFromRandom, seededRandom, sha256, standardDeviationDdof } from './canonical.js';

export class SearchSpace {
  constructor(dimensions = {}, { version = '1.0.0', name = 'search-space' } = {}) {
    this.dimensions = {};
    this.version = version;
    this.name = name;
    for (const [name, specification] of Object.entries(dimensions)) this.add(name, specification);
  }

  add(name, specification) {
    if (!specification || typeof specification !== 'object') throw new TypeError(`Invalid dimension: ${name}`);
    const type = specification.type;
    if (!['float', 'int', 'categorical', 'bool'].includes(type)) throw new RangeError(`Unknown dimension type: ${type}`);
    if (['float', 'int'].includes(type)) {
      if (!Number.isFinite(specification.min) || !Number.isFinite(specification.max) || specification.min > specification.max) {
        throw new RangeError(`Invalid bounds for ${name}.`);
      }
      if (specification.log && (!(specification.min > 0) || !(specification.max > 0))) throw new RangeError(`Log requires bounds > 0: ${name}`);
    }
    if (type === 'categorical' && (!Array.isArray(specification.choices) || !specification.choices.length)) {
      throw new RangeError(`Empty choices for ${name}.`);
    }
    this.dimensions[name] = { ...specification };
    return this;
  }

  get versionHash() {
    return sha256({ name: this.name, version: this.version, dimensions: this.dimensions });
  }

  sample(random) {
    const config = {};
    for (const [name, specification] of Object.entries(this.dimensions)) {
      if (specification.type === 'float') {
        const u = random();
        let value;
        if (specification.log) value = Math.exp(Math.log(specification.min) + u * (Math.log(specification.max) - Math.log(specification.min)));
        else value = specification.min + u * (specification.max - specification.min);
        config[name] = specification.round ? Number(value.toFixed(specification.round)) : value;
      } else if (specification.type === 'int') {
        const value = Math.floor(specification.min + random() * (specification.max - specification.min + 1));
        config[name] = Math.min(specification.max, Math.max(specification.min, value));
      } else if (specification.type === 'bool') {
        config[name] = random() < (specification.probability ?? 0.5);
      } else {
        config[name] = specification.choices[Math.floor(random() * specification.choices.length)];
      }
    }
    return config;
  }

  normalize(config) {
    const normalized = {};
    for (const [name, specification] of Object.entries(this.dimensions)) {
      let value = config[name];
      if (value === undefined || value === null) {
        if (specification.default !== undefined) value = specification.default;
        else throw new RangeError(`Missing dimension: ${name}`);
      }
      if (specification.type === 'float') {
        value = Number(value);
        if (!Number.isFinite(value) || value < specification.min || value > specification.max) throw new RangeError(`${name} out of bounds.`);
      } else if (specification.type === 'int') {
        value = Math.round(Number(value));
        if (!Number.isFinite(value) || value < specification.min || value > specification.max) throw new RangeError(`${name} out of bounds.`);
      } else if (specification.type === 'bool') {
        value = Boolean(value);
      } else if (!specification.choices.some((choice) => canonicalize(choice) === canonicalize(value))) {
        throw new RangeError(`${name}: invalid choice.`);
      }
      normalized[name] = value;
    }
    return normalized;
  }

  mutate(config, random, { rate = 0.25, scale = 0.2 } = {}) {
    const result = { ...config };
    for (const [name, specification] of Object.entries(this.dimensions)) {
      if (random() >= rate) continue;
      const value = config[name];
      if (specification.type === 'float') {
        if (specification.log) {
          const logValue = Math.log(Math.max(value, specification.min));
          const logRange = Math.log(specification.max) - Math.log(specification.min);
          result[name] = Math.exp(logValue + normalFromRandom(random) * scale * logRange);
        } else {
          result[name] = value + normalFromRandom(random) * scale * (specification.max - specification.min);
        }
        result[name] = Math.min(specification.max, Math.max(specification.min, result[name]));
      } else if (specification.type === 'int') {
        const drawn = normalFromRandom(random) * scale * (specification.max - specification.min);
        const delta = (drawn < 0 ? -1 : 1) * Math.max(1, Math.round(Math.abs(drawn))); // at least one step, in either direction
        result[name] = Math.min(specification.max, Math.max(specification.min, value + delta));
      } else if (specification.type === 'bool') {
        result[name] = !value;
      } else {
        const alternatives = specification.choices.filter((choice) => canonicalize(choice) !== canonicalize(value));
        result[name] = alternatives.length ? alternatives[Math.floor(random() * alternatives.length)] : value;
      }
    }
    return this.normalize(result);
  }

  crossover(left, right, random) {
    const child = {};
    for (const name of Object.keys(this.dimensions)) {
      const a = left[name];
      const b = right[name];
      if (typeof a === 'number' && typeof b === 'number') {
        const weight = random();
        child[name] = a * weight + b * (1 - weight);
      } else {
        child[name] = random() < 0.5 ? a : b;
      }
    }
    return this.normalize(child);
  }

  grid({ maxPoints = 100000 } = {}) {
    const entries = Object.entries(this.dimensions);
    let configs = [{}];
    for (const [name, specification] of entries) {
      let values;
      if (specification.type === 'categorical') values = specification.choices;
      else if (specification.type === 'bool') values = [false, true];
      else {
        const steps = specification.steps || (specification.type === 'int' ? specification.max - specification.min + 1 : 5);
        values = Array.from({ length: steps }, (_, index) => {
          if (specification.type === 'int') return Math.round(specification.min + index * (specification.max - specification.min) / Math.max(1, steps - 1));
          return specification.min + index * (specification.max - specification.min) / Math.max(1, steps - 1);
        });
      }
      configs = configs.flatMap((config) => values.map((value) => ({ ...config, [name]: value })));
      if (configs.length > maxPoints) throw new RangeError(`Grille trop grande : > ${maxPoints}`);
    }
    return configs.map((config) => this.normalize(config));
  }
}

export function configHash(config) {
  return sha256(config);
}

/** Échantillonneur TPE simple : l(x)/g(x), bons vs mauvais essais. */
export class TpeSampler {
  constructor(space, { seed = 1, startupTrials = 12, candidates = 32, gamma = 0.25 } = {}) {
    this.space = space;
    this.random = seededRandom(seed);
    this.startupTrials = startupTrials;
    this.candidates = candidates;
    this.gamma = gamma;
    this.observations = [];
  }

  tell(config, score) {
    if (!Number.isFinite(score)) return;
    this.observations.push({ config: this.space.normalize(config), score });
  }

  ask() {
    if (this.observations.length < this.startupTrials) return this.space.sample(this.random);
    const sorted = this.observations.slice().sort((left, right) => right.score - left.score);
    const split = Math.max(1, Math.floor(sorted.length * this.gamma));
    const good = sorted.slice(0, split).map((item) => item.config);
    const bad = sorted.slice(split).map((item) => item.config);
    const config = {};
    for (const [name, specification] of Object.entries(this.space.dimensions)) {
      if (specification.type === 'categorical' || specification.type === 'bool') {
        const choices = specification.type === 'bool' ? [false, true] : specification.choices;
        const goodProbabilities = choices.map((choice) => (good.filter((item) => canonicalize(item[name]) === canonicalize(choice)).length + 1) / (good.length + choices.length));
        const badProbabilities = choices.map((choice) => (bad.filter((item) => canonicalize(item[name]) === canonicalize(choice)).length + 1) / (bad.length + choices.length));
        const candidates = Array.from({ length: this.candidates }, () => {
          const u = this.random();
          let cumulative = 0;
          for (let index = 0; index < choices.length; index += 1) {
            cumulative += goodProbabilities[index];
            if (u <= cumulative) return choices[index];
          }
          return choices.at(-1);
        });
        let best = candidates[0];
        let bestRatio = -Infinity;
        for (const candidate of candidates) {
          const index = choices.findIndex((choice) => canonicalize(choice) === canonicalize(candidate));
          const ratio = goodProbabilities[index] / Math.max(badProbabilities[index], 1e-12);
          if (ratio > bestRatio) { bestRatio = ratio; best = candidate; }
        }
        config[name] = best;
        continue;
      }
      const transform = (value) => specification.log ? Math.log(value) : value;
      const inverse = (value) => specification.log ? Math.exp(value) : value;
      const low = transform(specification.min);
      const high = transform(specification.max);
      const goodValues = good.map((item) => transform(item[name]));
      const badValues = bad.length ? bad.map((item) => transform(item[name])) : [transform(specification.min), transform(specification.max)];
      const bandwidthFor = (values) => {
        const sd = standardDeviationDdof(values, { ddof: 1 }) || (high - low) / 6;
        return Math.max(sd * values.length ** (-0.2), (high - low) * 0.03, 1e-6);
      };
      const goodBandwidth = bandwidthFor(goodValues);
      const badBandwidth = bandwidthFor(badValues);
      const normalDensity = (value, center, bandwidth) => Math.exp(-0.5 * ((value - center) / bandwidth) ** 2) / (bandwidth * Math.sqrt(2 * Math.PI));
      let bestValue = goodValues[0];
      let bestRatio = -Infinity;
      for (let candidateIndex = 0; candidateIndex < this.candidates; candidateIndex += 1) {
        const center = goodValues[Math.floor(this.random() * goodValues.length)];
        const value = Math.min(high, Math.max(low, center + normalFromRandom(this.random) * goodBandwidth));
        const goodDensity = goodValues.reduce((sum, item) => sum + normalDensity(value, item, goodBandwidth), 0) / goodValues.length;
        const badDensity = badValues.reduce((sum, item) => sum + normalDensity(value, item, badBandwidth), 0) / badValues.length;
        const ratio = goodDensity / Math.max(badDensity, 1e-12);
        if (ratio > bestRatio) { bestRatio = ratio; bestValue = value; }
      }
      config[name] = specification.type === 'int' ? Math.round(inverse(bestValue)) : inverse(bestValue);
    }
    return this.space.normalize(config);
  }
}

function objectiveValues(item, directions) {
  const source = item.objectives || item;
  return Object.entries(directions).map(([name, direction]) => {
    const value = source[name];
    if (!Number.isFinite(value)) return -Infinity;
    return direction === 'min' ? -value : value;
  });
}

export function dominates(left, right, directions) {
  const a = objectiveValues(left, directions);
  const b = objectiveValues(right, directions);
  let strictlyBetter = false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] < b[index]) return false;
    if (a[index] > b[index]) strictlyBetter = true;
  }
  return strictlyBetter;
}

export function nonDominatedSort(items, directions) {
  const dominated = new Map();
  const counts = new Array(items.length).fill(0);
  const fronts = [[]];
  for (let left = 0; left < items.length; left += 1) {
    dominated.set(left, []);
    for (let right = 0; right < items.length; right += 1) {
      if (left === right) continue;
      if (dominates(items[left], items[right], directions)) dominated.get(left).push(right);
      else if (dominates(items[right], items[left], directions)) counts[left] += 1;
    }
    if (counts[left] === 0) fronts[0].push(left);
  }
  let front = 0;
  while (fronts[front]?.length) {
    const next = [];
    for (const index of fronts[front]) {
      for (const other of dominated.get(index)) {
        counts[other] -= 1;
        if (counts[other] === 0) next.push(other);
      }
    }
    front += 1;
    if (next.length) fronts.push(next);
    else break;
  }
  return fronts;
}

export function crowdingDistance(items, indices, directions) {
  const distances = new Map(indices.map((index) => [index, 0]));
  if (indices.length <= 2) {
    for (const index of indices) distances.set(index, Infinity);
    return distances;
  }
  for (const name of Object.keys(directions)) {
    const sorted = indices.slice().sort((left, right) => {
      const a = items[left].objectives[name];
      const b = items[right].objectives[name];
      return (Number.isFinite(a) ? a : -Infinity) - (Number.isFinite(b) ? b : -Infinity);
    });
    const min = items[sorted[0]].objectives[name];
    const max = items[sorted.at(-1)].objectives[name];
    distances.set(sorted[0], Infinity);
    distances.set(sorted.at(-1), Infinity);
    if (!(max > min)) continue;
    for (let position = 1; position < sorted.length - 1; position += 1) {
      const previous = items[sorted[position - 1]].objectives[name];
      const next = items[sorted[position + 1]].objectives[name];
      if (Number.isFinite(previous) && Number.isFinite(next)) distances.set(sorted[position], distances.get(sorted[position]) + (next - previous) / (max - min));
    }
  }
  return distances;
}

export function paretoFront(items, directions) {
  if (!items.length) return [];
  const front = nonDominatedSort(items, directions)[0] || [];
  return front.map((index) => items[index]);
}

/** NSGA-II multi-objectif avec cache de configurations. */
export async function nsga2({
  space,
  evaluate,
  directions,
  populationSize = 32,
  generations = 10,
  seed = 1,
  mutationRate = 0.3,
  initialConfigs = [],
  onGeneration = null,
}) {
  const random = seededRandom(seed);
  const cache = new Map();
  const evaluateCached = async (config) => {
    const hash = configHash(config);
    if (!cache.has(hash)) cache.set(hash, await evaluate(config, hash));
    return cache.get(hash);
  };
  let population = [];
  const initial = initialConfigs.slice(0, populationSize);
  while (initial.length < populationSize) initial.push(space.sample(random));
  for (const config of initial) {
    const normalized = space.normalize(config);
    const result = await evaluateCached(normalized);
    population.push({ config: normalized, hash: configHash(normalized), ...result });
  }
  const history = [];
  for (let generation = 0; generation < generations; generation += 1) {
    const children = [];
    while (children.length < populationSize) {
      const fronts = nonDominatedSort(population, directions);
      const rank = new Map();
      fronts.forEach((front, index) => front.forEach((item) => rank.set(item, index)));
      const tournament = () => {
        const a = Math.floor(random() * population.length);
        const b = Math.floor(random() * population.length);
        return (rank.get(a) ?? 0) <= (rank.get(b) ?? 0) ? population[a] : population[b];
      };
      const childConfig = space.mutate(space.crossover(tournament().config, tournament().config, random), random, { rate: mutationRate });
      const result = await evaluateCached(childConfig);
      children.push({ config: childConfig, hash: configHash(childConfig), ...result });
    }
    const combined = [...population, ...children];
    const fronts = nonDominatedSort(combined, directions);
    const next = [];
    for (const front of fronts) {
      if (next.length + front.length <= populationSize) next.push(...front.map((index) => combined[index]));
      else {
        const distances = crowdingDistance(combined, front, directions);
        const sorted = front.slice().sort((left, right) => (distances.get(right) || 0) - (distances.get(left) || 0));
        next.push(...sorted.slice(0, populationSize - next.length).map((index) => combined[index]));
        break;
      }
    }
    population = next;
    const front = paretoFront(population, directions);
    history.push({ generation, evaluated: cache.size, pareto_size: front.length });
    if (onGeneration) await onGeneration({ generation, population, pareto: front, history });
  }
  const front = paretoFront(population, directions);
  return {
    method: 'nsga2',
    evaluated: cache.size,
    population,
    pareto_front: front,
    history,
    directions,
  };
}

/** Successive halving synchrone : chaque rung élague les candidats faibles. */
export async function successiveHalving({
  candidates,
  evaluate,
  minResource = 1,
  maxResource = 4,
  reductionFactor = 3,
  direction = 'maximize',
  scoreKey = 'score',
  onRung = null,
  concurrency = 1,
}) {
  if (!candidates.length) return { method: 'successive_halving', rounds: [], promoted: [], pruned: [], evaluated: 0 };
  let active = candidates.map((candidate, index) => ({ candidate, index, hash: configHash(candidate) }));
  const rounds = [];
  const pruned = [];
  let evaluations = 0;
  let resource = minResource;
  while (active.length) {
    const evaluated = [];
    if (concurrency > 1) {
      // Évaluations simultanées, résultats remis dans l'ordre des candidats : le tri stable qui suit
      // produit exactement les mêmes promotions qu'en séquentiel.
      const results = await mapOrdered(active, concurrency, (item) => evaluate(item.candidate, resource, item.hash));
      active.forEach((item, i) => { evaluations += 1; evaluated.push({ ...item, resource, result: results[i] }); });
    } else {
      for (const item of active) {
        const result = await evaluate(item.candidate, resource, item.hash);
        evaluations += 1;
        evaluated.push({ ...item, resource, result });
      }
    }
    const score = (item) => {
      const value = item.result?.[scoreKey] ?? item.result?.objectives?.[scoreKey];
      const fallback = item.result?.score;
      const selected = Number.isFinite(value) ? value : (Number.isFinite(fallback) ? fallback : -Infinity);
      return direction === 'minimize' ? -selected : selected;
    };
    evaluated.sort((left, right) => score(right) - score(left));
    rounds.push({
      resource,
      evaluated: evaluated.length,
      best_score: score(evaluated[0]),
      median_score: score(evaluated[Math.floor(evaluated.length / 2)]),
    });
    if (resource >= maxResource || active.length === 1) {
      if (onRung) await onRung({ resource, evaluated, promoted: evaluated, pruned: [] });
      return { method: 'successive_halving', rounds, promoted: evaluated, pruned, evaluated: evaluations };
    }
    const promotedCount = Math.max(1, Math.floor(evaluated.length / reductionFactor));
    const promoted = evaluated.slice(0, promotedCount);
    const eliminated = evaluated.slice(promotedCount);
    pruned.push(...eliminated.map((item) => ({ ...item, status: 'pruned', pruned_at_resource: resource })));
    if (onRung) await onRung({ resource, evaluated, promoted, pruned: eliminated });
    active = promoted;
    resource = Math.min(maxResource, resource * reductionFactor);
  }
  return { method: 'successive_halving', rounds, promoted: active, pruned, evaluated: evaluations };
}

/** Hyperband : plusieurs brackets de successive halving. */
export async function hyperband({
  space,
  evaluate,
  minResource = 1,
  maxResource = 9,
  reductionFactor = 3,
  seed = 1,
  direction = 'maximize',
  scoreKey = 'score',
  onBracket = null,
}) {
  const random = seededRandom(seed);
  const sMax = Math.max(0, Math.floor(Math.log(maxResource / minResource) / Math.log(reductionFactor)));
  const brackets = [];
  let totalEvaluations = 0;
  for (let bracket = sMax; bracket >= 0; bracket -= 1) {
    const resource = maxResource * reductionFactor ** (-bracket);
    const candidatesCount = Math.ceil((sMax + 1) / (bracket + 1) * reductionFactor ** bracket);
    const candidates = Array.from({ length: candidatesCount }, () => space.sample(random));
    const result = await successiveHalving({
      candidates,
      evaluate,
      minResource: Math.max(minResource, Math.round(resource)),
      maxResource,
      reductionFactor,
      direction,
      scoreKey,
    });
    totalEvaluations += result.evaluated;
    brackets.push({ bracket, candidates: candidatesCount, ...result });
    if (onBracket) await onBracket(brackets.at(-1));
  }
  return { method: 'hyperband', brackets, evaluated: totalEvaluations };
}

/** Recherche aléatoire avec déduplication et journal de progression. */
export async function randomSearch({
  space,
  evaluate,
  budget,
  seed = 1,
  onCandidate = null,
}) {
  const random = seededRandom(seed);
  const seen = new Set();
  const results = [];
  let attempts = 0;
  while (results.length < budget && attempts < budget * 100) {
    attempts += 1;
    const config = space.sample(random);
    const hash = configHash(config);
    if (seen.has(hash)) continue;
    seen.add(hash);
    const result = await evaluate(config, hash);
    const item = { config, hash, ...result };
    results.push(item);
    if (onCandidate) await onCandidate(item, results.length);
  }
  return { method: 'random', generated: attempts, unique: results.length, results };
}
