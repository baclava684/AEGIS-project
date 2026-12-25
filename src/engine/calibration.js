/**
 * Calibration probabiliste et contrôle de couverture des prévisions.
 *
 * Les échantillons doivent déjà être filtrés par l'appelant sur la provenance
 * (résultats attestés uniquement). Les pondérations temporelles évitent qu'un
 * régime ancien domine indéfiniment les diagnostics courants.
 */

import {
  clamp,
  effectiveSampleSize,
  logLoss,
  mean,
  sigmoid,
  logit,
  weightedMean,
  weightedQuantile,
} from './statistics.js';

const DAY_MS = 86400000;

function parseInstant(value) {
  const timestamp = Date.parse(value || '');
  return Number.isFinite(timestamp) ? timestamp : null;
}

function temporalWeights(rows, now, halfLifeDays) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  return rows.map((row) => {
    const timestamp = parseInstant(row.resolved_at || row.updated || row.created);
    if (!Number.isFinite(nowMs) || timestamp === null || timestamp > nowMs) return 0;
    const age = Math.max(0, (nowMs - timestamp) / DAY_MS);
    return Math.exp(-Math.LN2 * age / Math.max(1, halfLifeDays));
  });
}

/**
 * Ajuste P(direction correcte) = sigmoid(a * logit(confiance) + b).
 * La régularisation tire (a, b) vers l'identité (1, 0), ce qui empêche une
 * recalibration brutale sur un petit échantillon. Un rétrécissement explicite
 * complète ce dispositif : l'identité prévaut en dessous de 20 observations.
 */
export function fitPlattCalibrator(samples, { regularization = 8, minSamples = 20 } = {}) {
  const clean = (samples || []).filter((sample) => Number.isFinite(sample?.probability) &&
    (sample.outcome === 0 || sample.outcome === 1) && Number.isFinite(sample.weight) && sample.weight > 0);
  const identity = {
    kind: 'identity',
    a: 1,
    b: 0,
    n: clean.length,
    effective_sample_size: effectiveSampleSize(clean.map((sample) => sample.weight)),
    regularization,
    predict: (probability) => clamp(probability, 0.001, 0.999),
  };
  if (clean.length < minSamples) return identity;

  const rawWeights = clean.map((sample) => sample.weight);
  const weightTotal = rawWeights.reduce((sum, value) => sum + value, 0);
  if (!(weightTotal > 0)) return identity;
  const weights = rawWeights.map((weight) => weight * clean.length / weightTotal);
  const x = clean.map((sample) => logit(sample.probability));
  const y = clean.map((sample) => sample.outcome);

  const objective = (a, b) => {
    let loss = 0;
    for (let index = 0; index < clean.length; index += 1) {
      const prediction = clamp(sigmoid(a * x[index] + b), 1e-12, 1 - 1e-12);
      loss += weights[index] * logLoss(prediction, y[index]);
    }
    return loss + regularization * ((a - 1) ** 2 + b * b);
  };

  /** Newton's method on `a` and `b`, or on one of them when the other is held on a bound. The loss is convex: there is one minimum. */
  const minimize = (startA, startB, { holdA = false, holdB = false } = {}) => {
    let a = startA;
    let b = startB;
    for (let iteration = 0; iteration < 60; iteration += 1) {
      let gradientA = 2 * regularization * (a - 1);
      let gradientB = 2 * regularization * b;
      let hessianAA = 2 * regularization;
      let hessianAB = 0;
      let hessianBB = 2 * regularization;
      for (let index = 0; index < clean.length; index += 1) {
        const prediction = sigmoid(a * x[index] + b);
        const information = weights[index] * Math.max(1e-9, prediction * (1 - prediction));
        const residual = prediction - y[index];
        gradientA += weights[index] * residual * x[index];
        gradientB += weights[index] * residual;
        hessianAA += information * x[index] * x[index];
        hessianAB += information * x[index];
        hessianBB += information;
      }
      if (holdA) { gradientA = 0; hessianAB = 0; }
      if (holdB) { gradientB = 0; hessianAB = 0; }
      const determinant = hessianAA * hessianBB - hessianAB * hessianAB;
      if (!(Math.abs(determinant) > 1e-12)) break;
      const newtonA = (hessianBB * gradientA - hessianAB * gradientB) / determinant;
      const newtonB = (hessianAA * gradientB - hessianAB * gradientA) / determinant;
      // At most 0.5 on `a` and 0.75 on `b`, in the same direction: cut one by one, they can point to where the loss grows, and the search stopped at its first step.
      const excess = Math.max(1, Math.abs(newtonA) / 0.5, Math.abs(newtonB) / 0.75);
      const [stepA, stepB] = [newtonA / excess, newtonB / excess];
      const currentObjective = objective(a, b);
      let learningRate = 1;
      while (learningRate >= 1 / 64 && !(objective(a - learningRate * stepA, b - learningRate * stepB) <= currentObjective)) learningRate /= 2;
      if (learningRate < 1 / 64) break;
      a -= learningRate * stepA;
      b -= learningRate * stepB;
      if (learningRate * (Math.abs(stepA) + Math.abs(stepB)) < 1e-8) break;
    }
    return [a, b];
  };

  let [a, b] = minimize(1, 0);
  const [boundA, boundB] = [clamp(a, 0, 4), clamp(b, -3, 3)];
  if (boundA !== a || boundB !== b) {
    // Outside its bounds, the best allowed point is on one of them, where the other parameter has a best value of its own: cutting both would leave it beside.
    const sides = [];
    if (boundA !== a) sides.push([boundA, clamp(minimize(boundA, boundB, { holdA: true })[1], -3, 3)]);
    if (boundB !== b) sides.push([clamp(minimize(boundA, boundB, { holdB: true })[0], 0, 4), boundB]);
    [a, b] = sides.reduce((best, side) => (objective(...side) < objective(...best) ? side : best));
  }

  const strength = clean.length / (clean.length + 25);
  const shrunkA = 1 + (a - 1) * strength;
  const shrunkB = b * strength;
  return {
    kind: 'platt_regularized',
    a: Number(shrunkA.toFixed(6)),
    b: Number(shrunkB.toFixed(6)),
    n: clean.length,
    effective_sample_size: Number(effectiveSampleSize(weights).toFixed(2)),
    regularization,
    shrinkage: Number(strength.toFixed(4)),
    predict: (probability) => clamp(sigmoid(shrunkA * logit(probability) + shrunkB), 0.001, 0.999),
  };
}

/** Edges of equal bins. `3 / 5` and not `3 * 0.2`, which gives 0.6000000000000001 and put a probability of 0.6 in the bin that ends there. */
const binEdges = (bins, min, max) => Array.from({ length: bins + 1 }, (_, i) => (i === bins ? max : min + ((max - min) * i) / bins));
/** A bin holds its lower edge and not its upper one, except the last. */
const inBin = (edges, index, probability) => probability >= edges[index] && (index === edges.length - 2 ? probability <= edges[index + 1] : probability < edges[index + 1]);

export function reliabilityBins(samples, { bins = 5, minProbability = 0, maxProbability = 1 } = {}) {
  const result = [];
  const edges = binEdges(bins, minProbability, maxProbability);
  for (let index = 0; index < bins; index += 1) {
    const members = (samples || []).filter((sample) => Number.isFinite(sample?.probability) &&
      (sample.outcome === 0 || sample.outcome === 1) && inBin(edges, index, sample.probability));
    const probabilities = members.map((sample) => sample.probability);
    const outcomes = members.map((sample) => sample.outcome);
    const meanPredicted = mean(probabilities);
    const observed = mean(outcomes);
    result.push({
      bin: index + 1,
      lower: Number(edges[index].toFixed(3)),
      upper: Number(edges[index + 1].toFixed(3)),
      n: members.length,
      mean_predicted: meanPredicted === null ? null : Number(meanPredicted.toFixed(4)),
      observed_frequency: observed === null ? null : Number(observed.toFixed(4)),
      gap: meanPredicted === null || observed === null ? null : Number((observed - meanPredicted).toFixed(4)),
    });
  }
  return result;
}

export function summarizeBinaryCalibration(samples, { bins = 5 } = {}) {
  const clean = (samples || []).filter((sample) => Number.isFinite(sample?.probability) &&
    (sample.outcome === 0 || sample.outcome === 1));
  if (!clean.length) {
    return {
      n: 0,
      brier: null,
      log_loss: null,
      brier_skill_score: null,
      expected_calibration_error: null,
      maximum_calibration_error: null,
      base_rate: null,
      mean_probability: null,
      reliability: reliabilityBins([], { bins }),
    };
  }
  const probabilities = clean.map((sample) => sample.probability);
  const outcomes = clean.map((sample) => sample.outcome);
  const weights = clean.map((sample) => Number.isFinite(sample.weight) && sample.weight > 0 ? sample.weight : 1);
  const brierValues = clean.map((sample) => (sample.probability - sample.outcome) ** 2);
  const brier = weightedMean(brierValues, weights);
  const baseRate = weightedMean(outcomes, weights);
  const reference = weightedMean(outcomes.map((outcome) => (baseRate - outcome) ** 2), weights);
  const curve = reliabilityBins(clean, { bins });
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  let ece = 0;
  let mce = 0;
  // Each forecast counts in the bin where it is, with its own weight: the figures of the curve, rounded to be read, are not used again.
  const edges = binEdges(bins, 0, 1);
  for (let bin = 0; bin < bins; bin += 1) {
    const members = clean.map((_, i) => i).filter((i) => inBin(edges, bin, probabilities[i]));
    if (!members.length) continue;
    const share = members.map((i) => weights[i]);
    const gap = Math.abs(weightedMean(members.map((i) => outcomes[i] - probabilities[i]), share));
    ece += share.reduce((sum, value) => sum + value, 0) / totalWeight * gap;
    mce = Math.max(mce, gap);
  }
  return {
    n: clean.length,
    brier: brier === null ? null : Number(brier.toFixed(6)),
    log_loss: Number(weightedMean(clean.map((sample) => logLoss(sample.probability, sample.outcome)), weights).toFixed(6)),
    brier_skill_score: reference > 1e-12 ? Number((1 - brier / reference).toFixed(6)) : null,
    expected_calibration_error: Number(ece.toFixed(6)),
    maximum_calibration_error: Number(mce.toFixed(6)),
    base_rate: Number(baseRate.toFixed(6)),
    mean_probability: Number(weightedMean(probabilities, weights).toFixed(6)),
    reliability: curve,
  };
}

/**
 * Estime deux corrections hors échantillon sur les prévisions déjà résolues :
 * - un biais de localisation, borné à ±5 % ;
 * - une échelle d'intervalle central, bornée à [0,5 ; 3].
 * Le rétrécissement vers la valeur neutre dépend de la taille effective.
 */
const HORIZON_DAYS = { '1M': 30, '3M': 90, '6M': 180, '1A': 365 };
const BAND_TO_VOLATILITY = 1.5;

/** Volatilité annualisée implicite dans la largeur P10–P90 d'une prévision. */
export function impliedAnnualVolatility(row) {
  const horizonDays = HORIZON_DAYS[row?.horizon] ?? 90;
  const reference = Number(row?.reference_price);
  const lower = Number(row?.p10);
  const upper = Number(row?.p90);
  if (!(reference > 0) || !Number.isFinite(lower) || !Number.isFinite(upper) || upper <= lower) return null;
  const halfWidth = (upper - lower) / (2 * reference);
  const horizonFraction = horizonDays / 252;
  return halfWidth / (BAND_TO_VOLATILITY * Math.sqrt(horizonFraction));
}

export function empiricalIntervalCalibration(rows, {
  now = new Date(),
  halfLifeDays = 240,
  narrowingResistance = 0.4,
  maximumNarrowing = 0.1,
  regimeVolatility = null,
  regimeBandwidth = 0.45,
  targetCoverage = 0.8,
} = {}) {
  const eligible = (rows || []).filter((row) => Number.isFinite(row?.outcome_price) && row.outcome_price > 0 &&
    Number.isFinite(row?.p10) && Number.isFinite(row?.p50) && Number.isFinite(row?.p90) &&
    row.p10 < row.p50 && row.p50 < row.p90 && Number.isFinite(row?.reference_price) && row.reference_price > 0);
  const eligibleWeights = temporalWeights(eligible, now, halfLifeDays);
  // Pondération par similarité de régime : un échantillon issu d'une volatilité
  // très différente de la volatilité courante ne doit pas dicter l'échelle.
  const conditionalWeights = eligibleWeights.map((weight, index) => {
    if (!(regimeVolatility > 0) || !(weight > 0)) return weight;
    const implied = impliedAnnualVolatility(eligible[index]);
    if (!(implied > 0)) return weight;
    const distance = Math.abs(Math.log(implied / regimeVolatility));
    return weight * Math.max(1e-3, Math.exp(-distance / Math.max(0.05, regimeBandwidth)));
  });
  const usable = eligible.filter((_, index) => conditionalWeights[index] > 0);
  const weights = conditionalWeights.filter((weight) => weight > 0);
  const n = usable.length;
  const nEff = effectiveSampleSize(weights);
  if (!n) {
    return {
      n: 0,
      effective_sample_size: 0,
      interval_scale: 1,
      location_bias: 0,
      raw_interval_scale: null,
      coverage: null,
      median_standardized_error: null,
    };
  }
  const halfWidths = usable.map((row) => Math.max((row.p90 - row.p10) / 2, row.reference_price * 0.005, 0.01));
  const standardized = usable.map((row, index) => Math.abs(row.outcome_price - row.p50) / halfWidths[index]);
  const relativeErrors = usable.map((row) => (row.outcome_price - row.p50) / row.reference_price);
  const rawScale = weightedQuantile(standardized, weights, clamp(targetCoverage, 0.5, 0.98));
  const shrink = nEff / (nEff + 20);
  // Asymétrie assumée : élargir une bande est prudent, la réduire ne l'est pas.
  // Une baisse de volatilité peut être transitoire ; on ne resserre donc que
  // partiellement et jamais au-delà de `maximumNarrowing`.
  const directionalShrink = rawScale >= 1 ? shrink : shrink * clamp(narrowingResistance, 0, 1);
  const scale = clamp(1 + (rawScale - 1) * directionalShrink, 1 - clamp(maximumNarrowing, 0, 0.5), 3);
  const rawBias = weightedQuantile(relativeErrors, weights, 0.5);
  const bias = clamp(rawBias * shrink, -0.05, 0.05);
  const covered = usable.filter((row) => row.outcome_price >= row.p10 && row.outcome_price <= row.p90);
  return {
    n,
    effective_sample_size: Number(nEff.toFixed(2)),
    interval_scale: Number(scale.toFixed(4)),
    location_bias: Number(bias.toFixed(6)),
    raw_interval_scale: Number(rawScale.toFixed(4)),
    coverage: Number((covered.length / n).toFixed(4)),
    median_standardized_error: Number(weightedQuantile(standardized, weights, 0.5).toFixed(4)),
  };
}

/** Profil complet utilisé par le pipeline avant d'émettre une nouvelle prévision. */
export function buildCalibrationProfile(rows, {
  now = new Date(),
  timezone = 'Europe/Paris',
  halfLifeDays = 240,
  regimeVolatility = null,
  intervalOptions = {},
} = {}) {
  const sorted = (rows || []).slice().sort((a, b) => String(a.resolved_at || '').localeCompare(String(b.resolved_at || '')));
  const weights = temporalWeights(sorted, now, halfLifeDays);
  const binary = sorted.map((row, index) => ({
    probability: row.confidence,
    outcome: row.direction_correct === 1 || row.direction_correct === true ? 1 : row.direction_correct === 0 || row.direction_correct === false ? 0 : null,
    weight: weights[index],
    resolved_at: row.resolved_at,
  })).filter((sample) => sample.outcome !== null && sample.weight > 0);
  const calibrator = fitPlattCalibrator(binary);
  const summary = summarizeBinaryCalibration(binary);
  const intervals = empiricalIntervalCalibration(sorted, { now, halfLifeDays, regimeVolatility, ...intervalOptions });
  const outcomes = binary.map((sample) => sample.outcome);
  return {
    timezone,
    n: sorted.length,
    n_directional: binary.length,
    effective_sample_size: Number(effectiveSampleSize(weights).toFixed(2)),
    hit_rate: outcomes.length ? Number(mean(outcomes).toFixed(4)) : null,
    brier: summary.brier,
    brier_skill_score: summary.brier_skill_score,
    expected_calibration_error: summary.expected_calibration_error,
    calibrator,
    intervals,
    reliability: summary.reliability,
  };
}

export function applyCalibration(profile, probability) {
  if (!profile?.calibrator || typeof profile.calibrator.predict !== 'function') return clamp(probability, 0.001, 0.999);
  return profile.calibrator.predict(probability);
}

export function calibrationDiagnostics(profile) {
  if (!profile) return { n: 0, status: 'indisponible' };
  return {
    n: profile.n,
    n_directional: profile.n_directional,
    effective_sample_size: profile.effective_sample_size,
    hit_rate: profile.hit_rate,
    brier: profile.brier,
    brier_skill_score: profile.brier_skill_score,
    expected_calibration_error: profile.expected_calibration_error,
    calibrator: {
      kind: profile.calibrator.kind,
      a: profile.calibrator.a,
      b: profile.calibrator.b,
      shrinkage: profile.calibrator.shrinkage ?? 0,
    },
    intervals: profile.intervals,
  };
}
