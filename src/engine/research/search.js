import crypto from 'node:crypto';

function stableJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
}

export function configurationId(configuration) {
  return `cfg_${crypto.createHash('sha256').update(stableJson(configuration)).digest('hex').slice(0, 24)}`;
}

/** Taille exacte du produit cartésien, sans allouer ses éléments. */
export function searchSpaceSize(dimensions) {
  if (!dimensions || typeof dimensions !== 'object' || Array.isArray(dimensions)) throw new TypeError('dimensions doit être un objet axe → valeurs.');
  let count = 1n;
  const axes = Object.entries(dimensions);
  if (!axes.length) return '0';
  for (const [name, values] of axes) {
    if (!Array.isArray(values) || values.length === 0) throw new RangeError(`L’axe ${name} doit contenir au moins une valeur.`);
    count *= BigInt(values.length);
  }
  return count.toString();
}

/** Générateur lazy d'une grille, arrêté dès `limit` sans construire de tableau complet. */
export function* iterateGrid(dimensions, { limit = Infinity } = {}) {
  const axes = Object.entries(dimensions || {});
  if (!axes.length) return;
  if (!(limit === Infinity || Number.isInteger(limit) && limit >= 0)) throw new RangeError('limit invalide.');
  if (axes.some(([, values]) => !Array.isArray(values) || values.length === 0)) throw new RangeError('Chaque axe doit être non vide.');
  let yielded = 0;
  const walk = function* (index, current) {
    if (yielded >= limit) return;
    if (index >= axes.length) {
      yielded += 1;
      yield { ...current };
      return;
    }
    const [name, values] = axes[index];
    for (const value of values) {
      current[name] = value;
      yield* walk(index + 1, current);
      if (yielded >= limit) break;
    }
    delete current[name];
  };
  yield* walk(0, {});
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Baseline random-search déterministe avec déduplication exacte des configurations. */
export function* randomConfigurations(dimensions, { samples = 1000, seed = 20261203, maxAttempts = samples * 30 } = {}) {
  const axes = Object.entries(dimensions || {});
  if (!axes.length || axes.some(([, values]) => !Array.isArray(values) || values.length === 0)) throw new RangeError('Dimensions de recherche vides ou invalides.');
  if (!Number.isInteger(samples) || samples < 0 || !Number.isInteger(seed) || !Number.isInteger(maxAttempts) || maxAttempts < samples) throw new RangeError('Paramètres de random search invalides.');
  const random = mulberry32(seed);
  const seen = new Set();
  let attempts = 0;
  while (seen.size < samples && attempts < maxAttempts) {
    attempts += 1;
    const configuration = {};
    for (const [name, values] of axes) configuration[name] = values[Math.floor(random() * values.length)];
    const id = configurationId(configuration);
    if (seen.has(id)) continue;
    seen.add(id);
    yield { id, configuration };
  }
}

/**
 * Déduplication de configurations déjà évaluées ou numériquement quasi-identiques.
 * Les axes numériques sont normalisés par leur étendue observée ; les catégories
 * doivent correspondre exactement. La stratégie de distance ne remplace pas la
 * déduplication par corrélation des sorties lorsque l'on cherche des features.
 */
export function deduplicateConfigurations(configurations, { numericTolerance = 0 } = {}) {
  if (!Array.isArray(configurations)) throw new TypeError('configurations doit être un tableau.');
  if (!Number.isFinite(numericTolerance) || numericTolerance < 0) throw new RangeError('numericTolerance invalide.');
  const axes = [...new Set(configurations.flatMap((item) => Object.keys(item?.configuration || item || {})))].sort();
  const ranges = new Map(axes.map((axis) => {
    let min = Infinity, max = -Infinity;
    for (const item of configurations) {
      const value = Number((item?.configuration || item)?.[axis]);
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    return [axis, max >= min ? max - min : 0];
  }));
  const accepted = [];
  const rejected = [];
  for (const item of configurations) {
    const configuration = item?.configuration || item;
    const duplicate = accepted.find((prior) => axes.every((axis) => {
      const a = configuration[axis];
      const b = prior.configuration[axis];
      if (typeof a === 'number' && typeof b === 'number' && ranges.get(axis) > 0) {
        return Math.abs(a - b) / ranges.get(axis) <= numericTolerance;
      }
      return a === b;
    }));
    if (duplicate) rejected.push({ item, duplicate_of: duplicate.id });
    else accepted.push({ id: item?.id || configurationId(configuration), configuration, item });
  }
  return { accepted, rejected };
}

function defaultScore(result, scoreKey) {
  const raw = result?.[scoreKey] ?? result?.metrics?.[scoreKey] ?? result?.score;
  return Number.isFinite(Number(raw)) ? Number(raw) : -Infinity;
}

/**
 * Successive halving synchrone : all candidates receive a low-fidelity budget,
 * puis seules les meilleures configurations reçoivent davantage de données/coût.
 */
export function successiveHalving(candidates, evaluate, {
  budgets = [0.25, 0.5, 1],
  eta = 3,
  scoreKey = 'score',
  scoreFn = null,
  idFn = (candidate) => candidate?.id || configurationId(candidate?.configuration || candidate),
} = {}) {
  if (!Array.isArray(candidates) || typeof evaluate !== 'function') throw new TypeError('candidates et evaluate requis.');
  if (!Array.isArray(budgets) || budgets.length < 1 || budgets.some((value, index) => !Number.isFinite(value) || value <= 0 || value > 1 || index > 0 && value <= budgets[index - 1])) {
    throw new RangeError('budgets doit être croissant, dans (0, 1].');
  }
  if (!Number.isInteger(eta) || eta < 2) throw new RangeError('eta doit être un entier ≥ 2.');
  const seen = new Set();
  let active = candidates.filter((candidate) => {
    const id = idFn(candidate);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const evaluated = new Map();
  const stageSummaries = [];
  for (let stage = 0; stage < budgets.length && active.length; stage += 1) {
    const budget = budgets[stage];
    const scored = active.map((candidate) => {
      let result;
      try {
        result = evaluate(candidate, { budget, stage, stage_count: budgets.length });
      } catch (error) {
        result = { error: String(error?.message || error), score: -Infinity };
      }
      const score = scoreFn ? scoreFn(result, candidate) : defaultScore(result, scoreKey);
      const entry = { id: idFn(candidate), candidate, budget, stage, score, result };
      const previous = evaluated.get(entry.id) || [];
      previous.push(entry);
      evaluated.set(entry.id, previous);
      return entry;
    });
    scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const nextCount = stage === budgets.length - 1 ? 0 : Math.max(1, Math.ceil(scored.length / eta));
    stageSummaries.push({ stage, budget, evaluated: scored.length, promoted: nextCount,
      top: scored.slice(0, Math.min(5, scored.length)).map(({ id, score }) => ({ id, score })) });
    active = scored.slice(0, nextCount).map((entry) => entry.candidate);
  }
  return {
    stages: stageSummaries,
    evaluations: [...evaluated.entries()].map(([id, history]) => ({ id, history })),
    finalists: stageSummaries.length ? stageSummaries.at(-1).top.map((entry) => entry.id) : [],
    unique_candidates: seen.size,
  };
}

/** Populations de configurations mutées autour des meilleurs parents (algorithme évolutionnaire simple). */
export function* evolutionaryConfigurations(parents, dimensions, { count = 100, seed = 20261203, mutationRate = 0.35 } = {}) {
  if (!Array.isArray(parents) || parents.length === 0) throw new RangeError('Au moins un parent est requis.');
  if (!Number.isInteger(count) || count < 0 || !Number.isInteger(seed) || !(mutationRate > 0 && mutationRate <= 1)) throw new RangeError('Paramètres évolutionnaires invalides.');
  const axes = Object.entries(dimensions || {});
  if (axes.some(([, values]) => !Array.isArray(values) || values.length === 0)) throw new RangeError('Axe évolutionnaire vide.');
  const rng = mulberry32(seed);
  const seen = new Set();
  for (let i = 0, attempts = 0; i < count && attempts < count * 20 + 20; attempts += 1) {
    const source = parents[Math.floor(rng() * parents.length)];
    const parent = source?.configuration || source;
    const configuration = { ...parent };
    let changed = false;
    for (const [name, values] of axes) {
      if (rng() >= mutationRate) continue;
      const options = values.filter((value) => value !== parent[name]);
      if (!options.length) continue;
      configuration[name] = options[Math.floor(rng() * options.length)];
      changed = true;
    }
    if (!changed) continue;
    const id = configurationId(configuration);
    if (seen.has(id)) continue;
    seen.add(id);
    i += 1;
    yield { id, configuration, parent_id: source?.id || configurationId(parent) };
  }
}
