import crypto from 'node:crypto';
import { configurationId, randomConfigurations } from './search.js';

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

function stableSignature(configuration) {
  const stable = JSON.stringify(Object.fromEntries(Object.entries(configuration).sort(([a], [b]) => a.localeCompare(b))));
  return crypto.createHash('sha256').update(stable).digest('hex');
}

function draw(values, counts, priorWeight, random) {
  const total = values.reduce((sum, value) => sum + (counts.get(JSON.stringify(value)) || 0) + priorWeight, 0);
  let target = random() * total;
  for (const value of values) {
    target -= (counts.get(JSON.stringify(value)) || 0) + priorWeight;
    if (target <= 0) return value;
  }
  return values.at(-1);
}

/**
 * Proposition TPE-like sur axes discrets : estime p(x|bon) et p(x|mauvais),
 * puis explore les configurations à plus grand log-ratio. Les axes continus doivent
 * être discrétisés explicitement ; il ne s'agit pas d'un optimiseur bayésien général.
 */
export function* tpeInspiredSuggestions(observations, dimensions, {
  count = 100,
  seed = 20261203,
  goodFraction = 0.2,
  priorWeight = 1,
  explorationFraction = 0.1,
  maxAttempts = count * 50,
} = {}) {
  const axes = Object.entries(dimensions || {});
  if (!axes.length || axes.some(([, values]) => !Array.isArray(values) || values.length === 0)) throw new RangeError('Dimensions de TPE vides ou invalides.');
  if (!Array.isArray(observations) || !Number.isInteger(count) || count < 0 || !Number.isInteger(seed) ||
      !(goodFraction > 0 && goodFraction < 1) || !(priorWeight > 0) || !(explorationFraction >= 0 && explorationFraction <= 1) ||
      !Number.isInteger(maxAttempts) || maxAttempts < count) throw new RangeError('Paramètres de TPE invalides.');
  const valid = observations.map((item) => ({ configuration: item?.configuration || item, score: Number(item?.score) }))
    .filter((item) => item.configuration && Number.isFinite(item.score));
  if (valid.length < 4) {
    yield* randomConfigurations(dimensions, { samples: count, seed, maxAttempts });
    return;
  }
  const ordered = [...valid].sort((a, b) => b.score - a.score);
  const goodCount = Math.max(1, Math.min(ordered.length - 1, Math.ceil(ordered.length * goodFraction)));
  const good = ordered.slice(0, goodCount);
  const bad = ordered.slice(goodCount);
  const counts = new Map();
  for (const [name, values] of axes) {
    const tally = (sample) => {
      const map = new Map();
      for (const row of sample) {
        const key = JSON.stringify(row.configuration[name]);
        map.set(key, (map.get(key) || 0) + 1);
      }
      return map;
    };
    counts.set(name, { good: tally(good), bad: tally(bad), values });
  }
  const known = new Set(valid.map((item) => stableSignature(item.configuration)));
  const random = mulberry32(seed);
  const proposals = new Map();
  let attempts = 0;
  while (proposals.size < Math.max(count, count * 8) && attempts < maxAttempts) {
    attempts += 1;
    const configuration = {};
    let logRatio = 0;
    const useRandom = random() < explorationFraction;
    for (const [name, values] of axes) {
      if (useRandom) {
        configuration[name] = values[Math.floor(random() * values.length)];
        continue;
      }
      const model = counts.get(name);
      const selected = draw(values, model.good, priorWeight, random);
      configuration[name] = selected;
      const key = JSON.stringify(selected);
      const pGood = ((model.good.get(key) || 0) + priorWeight) / (good.length + priorWeight * values.length);
      const pBad = ((model.bad.get(key) || 0) + priorWeight) / (bad.length + priorWeight * values.length);
      logRatio += Math.log(pGood / pBad);
    }
    const id = configurationId(configuration);
    if (known.has(stableSignature(configuration)) || proposals.has(id)) continue;
    proposals.set(id, { id, configuration, acquisition_score: logRatio });
  }
  const selected = [...proposals.values()].sort((a, b) => b.acquisition_score - a.acquisition_score || a.id.localeCompare(b.id)).slice(0, count);
  yield* selected;
}
