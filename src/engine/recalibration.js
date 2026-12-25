/**
 * Recalibration bornée des sept couches.
 *
 * Améliorations par rapport au comptage brut historique :
 * - pondération temporelle (demi-vie 240 jours) ;
 * - force du signal prise en compte, sans compter deux fois sa direction ;
 * - réussite comparée à celle que le hasard donnerait à la même couche, et non à la part de hausses (ADR-050) ;
 * - rétrécissement bayésien vers cette réussite de hasard ;
 * - chaque résultat ne compte qu'une fois, même si la recalibration tourne chaque semaine (ADR-050) ;
 * - Brier/log-loss et taille effective par couche ;
 * - normalisation dans les bornes, par plus forts restes pour une somme exactement égale à 1.
 */

import { hasVerifiedOutcome } from './marketQuotes.js';
import {
  clamp,
  effectiveSampleSize,
  weightedMean,
} from './statistics.js';
import { summarizeBinaryCalibration } from './calibration.js';

const DAY_MS = 86400000;
const HALF_LIFE_DAYS = 240;
const PRIOR_STRENGTH = 12;
const [LEAST, MOST] = [0.05, 0.35];
const RULE = 'Bounded v3 recalibration';
const EARLIER_RULE = 'Bounded v2 recalibration';

function temporalWeight(row, nowMs) {
  const timestamp = Date.parse(row.resolved_at || row.updated || row.created || '');
  if (!Number.isFinite(timestamp) || timestamp > nowMs) return 0;
  const age = Math.max(0, (nowMs - timestamp) / DAY_MS);
  return Math.exp(-Math.LN2 * age / HALF_LIFE_DAYS);
}

function parseDrivers(row) {
  try {
    const parsed = JSON.parse(row.drivers_json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function normalizeWeightRows(rows, { decimals = 4 } = {}) {
  if (!rows.length) return [];
  const scale = 10 ** decimals;
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.weight), 0);
  if (!(total > 0)) return rows.map((row) => ({ ...row, weight: Number((1 / rows.length).toFixed(decimals)) }));
  const rawUnits = rows.map((row) => Math.max(0, row.weight) / total * scale);
  const units = rawUnits.map(Math.floor);
  let remainder = scale - units.reduce((sum, value) => sum + value, 0);
  const order = rawUnits.map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; remainder > 0 && index < order.length; index += 1) {
    units[order[index].index] += 1;
    remainder -= 1;
  }
  for (let index = 0; remainder > 0; index = (index + 1) % units.length) {
    units[index] += 1;
    remainder -= 1;
  }
  return rows.map((row, index) => ({ ...row, weight: Number((units[index] / scale).toFixed(decimals)) }));
}

/** Same proportions with a sum of 1, no weight leaving its bounds: a plain division would push a weight of 0.35 above them. */
function withinBounds(rows) {
  if (rows.length * MOST < 1 || rows.length * LEAST > 1) return rows;
  const scaled = (factor) => rows.map((row) => ({ ...row, weight: clamp(row.weight * factor, LEAST, MOST) }));
  let [low, high] = [0, MOST / LEAST];
  for (let i = 0; i < 60; i += 1) {
    const middle = (low + high) / 2;
    if (scaled(middle).reduce((sum, row) => sum + row.weight, 0) < 1) low = middle;
    else high = middle;
  }
  return scaled(high);
}

/**
 * Where the weights start from, and since when the results are new. A weight never recalibrated counts them all. One that the earlier rule moved starts again from its
 * default: that rule rewarded a layer for saying "down" in a market that falls, and counted the same results every week.
 */
function startingPoint(rows) {
  if (rows.some((row) => row.justification?.startsWith(EARLIER_RULE))) return { since: '', weights: rows.map((row) => ({ ...row, weight: row.default_weight })) };
  return { since: rows.some((row) => row.n_observations > 0) ? rows.map((row) => row.updated_at).sort().at(-1) : '', weights: rows };
}

export function recalibrateLayerWeights(db, { regime = 'neutre', now = new Date().toISOString(), timezone = 'Europe/Paris' } = {}) {
  const nowDate = new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new Error('Invalid recalibration date.');
  const resolved = db.prepare("SELECT * FROM forecasts WHERE status = 'resolved' AND regime = ?").all(regime)
    .filter((row) => hasVerifiedOutcome(row, { now: nowDate, timezone }));
  const currentWeights = db.prepare('SELECT * FROM layer_weights WHERE regime = ?').all(regime);

  // Règle stricte §9.6 : pas de modification si n < 30 dans le régime courant.
  if (resolved.length < 30) {
    return {
      recalibrated: false,
      reason: `Insufficient sample in regime “${regime}” (n = ${resolved.length} < 30). Default weights kept.`,
      n_observations: resolved.length,
      weights: currentWeights,
    };
  }
  if (!currentWeights.length) {
    return {
      recalibrated: false,
      reason: `No weighting is configured for regime “${regime}”.`,
      n_observations: resolved.length,
      weights: [],
    };
  }

  const nowMs = nowDate.getTime();
  const timeWeights = resolved.map((row) => temporalWeight(row, nowMs));
  const outcomes = resolved.map((row) => (row.outcome_price - row.reference_price) >= 0 ? 1 : 0);
  const upShare = weightedMean(outcomes, timeWeights) ?? 0.5;
  const { since, weights: startingWeights } = startingPoint(currentWeights);
  const isNew = resolved.map((row) => !since || Date.parse(row.resolved_at) > Date.parse(since));
  const newShare = weightedMean(isNew.map(Number), timeWeights) ?? 0;
  const stats = new Map(startingWeights.map((row) => [row.layer, {
    layer: row.layer,
    current_weight: row.weight,
    weighted_total: 0,
    weighted_hits: 0,
    weighted_up: 0,
    weighted_called_up: 0,
    probabilities: [],
    outcomes: [],
    sample_weights: [],
  }]));

  for (let index = 0; index < resolved.length; index += 1) {
    const row = resolved[index];
    const timeWeight = timeWeights[index];
    if (!(timeWeight > 0)) continue;
    const actualSign = (row.outcome_price - row.reference_price) >= 0 ? 1 : -1;
    for (const driver of parseDrivers(row)) {
      if (!stats.has(driver.layer) || !Number.isFinite(driver.direction) || driver.direction === 0) continue;
      const intensity = Number.isFinite(driver.intensity) ? clamp(driver.intensity, 0, 1) : 1;
      const seriousness = Number.isFinite(driver.seriousness) ? clamp(driver.seriousness, 0, 1) : 1;
      const sourceConfidence = Number.isFinite(driver.source_confidence) ? clamp(driver.source_confidence, 0, 1) : 1;
      const strength = clamp(Math.abs(driver.direction) * intensity * seriousness * sourceConfidence, 0, 1);
      if (strength < 0.03) continue;
      const sampleWeight = timeWeight * strength;
      const hit = Math.sign(driver.direction) === actualSign ? 1 : 0;
      const probability = clamp(0.5 + 0.45 * driver.direction, 0.05, 0.95);
      const stat = stats.get(driver.layer);
      stat.weighted_total += sampleWeight;
      stat.weighted_hits += sampleWeight * hit;
      stat.weighted_up += sampleWeight * outcomes[index];
      stat.weighted_called_up += sampleWeight * (driver.direction > 0 ? 1 : 0);
      stat.probabilities.push(probability);
      stat.outcomes.push(outcomes[index]);
      stat.sample_weights.push(sampleWeight);
    }
  }

  const proposed = [];
  for (const current of startingWeights) {
    const stat = stats.get(current.layer);
    const nEff = effectiveSampleSize(stat.sample_weights);
    const rawAccuracy = stat.weighted_total > 0 ? stat.weighted_hits / stat.weighted_total : null;
    // What chance gives to a layer that says "up" as often as this one does (Pesaran and Timmermann 1992): a layer that always says the same thing has no skill.
    const [up, calledUp] = stat.weighted_total > 0 ? [stat.weighted_up / stat.weighted_total, stat.weighted_called_up / stat.weighted_total] : [0.5, 0.5];
    const chanceAccuracy = up * calledUp + (1 - up) * (1 - calledUp);
    const shrunkAccuracy = (stat.weighted_hits + PRIOR_STRENGTH * chanceAccuracy) / (stat.weighted_total + PRIOR_STRENGTH);
    const binary = summarizeBinaryCalibration(stat.probabilities.map((probability, index) => ({
      probability,
      outcome: stat.outcomes[index],
      weight: stat.sample_weights[index],
    })), { bins: 5 });
    const skill = shrunkAccuracy - chanceAccuracy;
    const significance = nEff / (nEff + 15);
    const brierComponent = Number.isFinite(binary.brier_skill_score) ? clamp(binary.brier_skill_score, -1, 1) * 0.015 : 0;
    const delta = clamp((skill * 0.10 + brierComponent) * significance, -0.03, 0.03) * newShare;
    const bounded = clamp(current.weight + delta, LEAST, MOST);
    proposed.push({
      layer: current.layer,
      weight: bounded,
      accuracy: Number(shrunkAccuracy.toFixed(4)),
      raw_accuracy: rawAccuracy === null ? null : Number(rawAccuracy.toFixed(4)),
      chance_accuracy: Number(chanceAccuracy.toFixed(4)),
      delta: Number(delta.toFixed(5)),
      effective_observations: Number(nEff.toFixed(2)),
      brier: binary.brier,
      log_loss: binary.log_loss,
      brier_skill_score: binary.brier_skill_score,
      calibration_error: binary.expected_calibration_error,
      n_directional: binary.n,
    });
  }

  const normalized = normalizeWeightRows(withinBounds(proposed));
  const update = db.prepare(`
    UPDATE layer_weights
    SET weight = ?, n_observations = ?, updated_at = ?, justification = ?, updated = ?
    WHERE layer = ? AND regime = ?
  `);
  const updatedWeights = [];
  const newCount = isNew.filter(Boolean).length;
  for (const item of normalized) {
    const justification = `${RULE} on n=${resolved.length} (${newCount} new, n_eff=${item.effective_observations}, acc=${(item.accuracy * 100).toFixed(1)}% for ${(item.chance_accuracy * 100).toFixed(1)}% by chance, Brier=${item.brier ?? 'N/A'}, half-life ${HALF_LIFE_DAYS} d)`;
    update.run(item.weight, resolved.length, now, justification, now, item.layer, regime);
    updatedWeights.push({
      layer: item.layer,
      weight: item.weight,
      accuracy: Number(item.accuracy.toFixed(3)),
      raw_accuracy: item.raw_accuracy,
      chance_accuracy: item.chance_accuracy,
      delta: item.delta,
      effective_observations: item.effective_observations,
      brier: item.brier,
      brier_skill_score: item.brier_skill_score,
      calibration_error: item.calibration_error,
    });
  }

  return {
    recalibrated: true,
    regime,
    n_observations: resolved.length,
    new_observations: newCount,
    effective_observations: Number(effectiveSampleSize(timeWeights).toFixed(2)),
    up_share: Number(upShare.toFixed(4)),
    half_life_days: HALF_LIFE_DAYS,
    weights: updatedWeights,
  };
}