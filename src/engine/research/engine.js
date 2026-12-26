import crypto from 'node:crypto';
import { hasVerifiedClose, isUntrustedSource } from '../marketQuotes.js';
import { alignPointInTimeEvents, buildMarketFeatureMatrix, validateDailyBars } from './featureCatalog.js';
import {
  describeExpression, evaluateExpression, generateExpressionCandidates, expressionId, estimateExpressionSpaceSize, EXPRESSION_GRAMMAR_VERSION,
} from './expressions.js';
import {
  benjaminiYekutieli, deflatedSharpeRatio, hacMeanTest, pearsonCorrelation, probabilityOfBacktestOverfitting,
} from './statistics.js';
import { successiveHalving } from './search.js';
import { evaluateFactorWalkForward, evaluateLockedOutOfSample, summarizeValidationResult } from './validation.js';
import { isCivilDate } from '../../civilDate.js';
import { rollBack } from '../../db/transaction.js';

export const RESEARCH_ENGINE_VERSION = 'aegis-research-engine-1.1.0';
const MIN_SAMPLES = 60;
/** Verified closes that an experiment needs: sixty returns that do not overlap. */
export const pricesNeeded = (horizon) => MIN_SAMPLES * horizon + 1;
const DEFAULT_CANDIDATE_LIMIT = 384;
const MAX_DIRECT_CANDIDATES = 10_000;
const MAX_DATABASE_CANDIDATES = 1_000;
const MAX_DATABASE_ROWS = 10_000;
const DEFAULT_HORIZON = 5;

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

function validationScore(evaluation) {
  const metrics = evaluation?.development?.metrics;
  if (!metrics || evaluation.status === 'insufficient_data') return -Infinity;
  const sharpe = Number.isFinite(metrics.annualized_net_sharpe) ? Math.max(-4, Math.min(4, metrics.annualized_net_sharpe)) : -4;
  const meanBps = Number.isFinite(metrics.net_mean_return_bps) ? Math.max(-100, Math.min(100, metrics.net_mean_return_bps)) : -100;
  const active = Number.isFinite(metrics.active_fraction) ? metrics.active_fraction : 0;
  return 0.35 * sharpe + 0.025 * meanBps - (active < 0.05 ? 0.25 : 0);
}

function stripDevelopmentSeries(result) {
  return result?.development ? {
    ...result.development,
    return_series: undefined,
    return_dates: undefined,
  } : null;
}

function stripLockedSeries(result) {
  if (!result) return null;
  const { return_series, return_dates, timing_series, timing_periods, raw_records, ...summary } = result;
  return summary;
}

function summarizeScreening(evaluation) {
  const development = evaluation?.development;
  return {
    status: evaluation?.status ?? 'error',
    sample_count: evaluation?.sample_count ?? 0,
    score: validationScore(evaluation),
    p_value: development?.metrics?.p_value_hac ?? null,
    date_start: development?.date_start ?? null,
    date_end: development?.date_end ?? null,
    metrics: development?.metrics ?? null,
    stable_positive_folds: development?.stable_positive_folds ?? null,
  };
}

function compareByRank(a, b) {
  const scoreA = Number.isFinite(a.latest_score) ? a.latest_score : -Infinity;
  const scoreB = Number.isFinite(b.latest_score) ? b.latest_score : -Infinity;
  return scoreB - scoreA || a.candidate.id.localeCompare(b.candidate.id);
}

function resultsCorrelation(left, right) {
  const leftDates = left?.development?.return_dates || [];
  const rightDates = right?.development?.return_dates || [];
  if (leftDates.length !== rightDates.length || leftDates.some((date, i) => date !== rightDates[i])) return null;
  return pearsonCorrelation(left.development.return_series, right.development.return_series);
}

function featureCorrelationOnDates(leftValues, rightValues, dates, barIndexByDate) {
  const left = [];
  const right = [];
  for (const date of dates || []) {
    const index = barIndexByDate.get(date);
    if (!Number.isInteger(index)) continue;
    left.push(leftValues[index]);
    right.push(rightValues[index]);
  }
  return pearsonCorrelation(left, right);
}

/** Returns of the finalists during the development, on the dates they share. */
function alignedReturnMatrix(states) {
  if (states.length < 2) return [];
  // `development` holds the whole evaluation; the returns are one level below. Read at the wrong level until 26 December 2026, they were always missing: no PBO, so
  // nothing could ever be kept, not even an obvious signal.
  const byDate = states.map((state) => { const { return_dates: dates = [], return_series: returns = [] } = state.development?.development ?? {}; return new Map(dates.map((date, index) => [date, returns[index]])); });
  const commonDates = [...byDate[0].keys()].filter((date) => byDate.every((returns) => returns.has(date)));
  return commonDates.length ? byDate.map((returns) => commonDates.map((date) => returns.get(date))) : [];
}

/** Chances of such a gain by luck. The test looks both ways: a proven loss is no proof of a gain, and helped the others through the correction for many tries. */
const gainPValue = (twoSided, mean) => (Number.isFinite(twoSided) && Number.isFinite(mean) ? (mean > 0 ? twoSided / 2 : 1 - twoSided / 2) : null);

/** Periods over which the choices of a signal must be spread for its timing to be judged. */
const MIN_TIMING_PERIODS = 20;

/** What the final test proves: a gain, and one that comes from the moments chosen, not from a stock that rises by itself. The harder of the two to prove counts. */
function lockedProof({ metrics, timing_series: series = [], timing_periods: periods = 0 }) {
  const { mean, p_value: twoSided } = hacMeanTest(series); const enough = periods >= MIN_TIMING_PERIODS; // fully invested but once: one lucky period is no proof
  const timing = { mean_return_bps: Number.isFinite(mean) ? mean * 10000 : null, periods: Math.round(periods), p_value: enough ? gainPValue(twoSided, mean) : null };
  const proofs = [gainPValue(metrics?.p_value_hac, metrics?.net_mean_return), timing.p_value];
  return { timing, p_value: proofs.every(Number.isFinite) ? Math.max(...proofs) : null };
}

/** At least, or at most, and known: a value that could not be computed never passes. */
const atLeast = (value, limit) => Number.isFinite(value) && value >= limit;
const atMost = (value, limit) => Number.isFinite(value) && value <= limit;

/** Every condition that a finalist does not meet, by its name; none: it goes to a person. */
function rejectionReasons({ point_in_time_safe: safe, locked, locked_q_value: lockedQ, screen_q_value: screenQ, deflated_sharpe: deflated, development, baseline_difference: baseline, timing }, pbo) {
  const metrics = locked?.metrics;
  return Object.entries({
    not_point_in_time: safe,
    no_net_gain: locked?.status === 'evaluated' && metrics?.net_mean_return > 0 && metrics?.annualized_net_sharpe > 0,
    locked_not_significant: atMost(lockedQ, 0.05),
    screen_not_significant: atMost(screenQ, 0.10),
    sharpe_may_be_luck: atLeast(deflated?.probability, 0.95),
    unstable: atLeast(development?.development?.stable_positive_folds, 0.75),
    overfitting: !Number.isFinite(pbo) || pbo <= 0.5,
    overfitting_unknown: Number.isFinite(pbo), // needs two finalists at least
    no_better_than_holding: atMost(timing?.p_value, 0.05),
    not_better_than_momentum: baseline?.mean_incremental_return > 0 && atMost(baseline?.p_value, 0.10),
  }).filter(([, met]) => !met).map(([reason]) => reason);
}

function adaptDateToCutoff(value) {
  const date = value || new Date().toISOString().slice(0, 10);
  if (!isCivilDate(date)) throw new RangeError('as_of must be a YYYY-MM-DD calendar date.');
  return date;
}


function mergeAdditionalFeatures(matrix, additionalFeatureSet) {
  if (!additionalFeatureSet) return [];
  if (additionalFeatureSet.dates && (additionalFeatureSet.dates.length !== matrix.dates.length ||
      additionalFeatureSet.dates.some((date, index) => date !== matrix.dates[index]))) {
    throw new RangeError('Additional features must be aligned exactly with the candle dates.');
  }
  if (!additionalFeatureSet.features || typeof additionalFeatureSet.features !== 'object') throw new TypeError('additionalFeatureSet.features is required.');
  const added = [];
  for (const [name, values] of Object.entries(additionalFeatureSet.features)) {
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name) || Object.hasOwn(matrix.features, name)) throw new RangeError(`Invalid or duplicate additional feature name: ${name}.`);
    if (!values || values.length !== matrix.bars.length) throw new RangeError(`Additional feature not aligned: ${name}.`);
    matrix.features[name] = Float64Array.from(values, (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : NaN);
    const supplied = additionalFeatureSet.definitions?.[name] || {};
    matrix.definitions[name] = {
      feature_id: name,
      mathematical_definition: supplied.mathematical_definition || 'External definition not provided; do not use without review.',
      source_data: Array.isArray(supplied.source_data) ? supplied.source_data : ['external:unspecified'],
      timestamp_requirements: supplied.timestamp_requirements || 'The caller must establish availability at date t, with no future leakage.',
      availability: supplied.availability || 'external_aligned_series',
      lookback_observations: Number.isInteger(supplied.lookback_observations) ? supplied.lookback_observations : 0,
      point_in_time_safe: supplied.point_in_time_safe === true,
      engine_version: supplied.engine_version || 'external',
      ...supplied,
    };
    added.push(name);
  }
  if (added.length) {
    const digest = crypto.createHash('sha256').update(matrix.dataset_version);
    for (const name of added.sort()) {
      digest.update(name).update(JSON.stringify(Array.from(matrix.features[name], (value) => Number.isFinite(value) ? value : null)));
      digest.update(stableStringify(matrix.definitions[name]));
    }
    matrix.dataset_version = `sha256:${digest.digest('hex')}`;
  }
  return added;
}

/**
 * Exécute une recherche alpha bornée sur des bougies fournies par l'appelant.
 * Aucun modèle de prévision/production n'est écrit ou modifié par cette fonction.
 */
export function runAlphaDiscovery({
  bars,
  ticker = 'UNIVERSE',
  asOf = new Date().toISOString().slice(0, 10),
  horizon = DEFAULT_HORIZON,
  candidateLimit = DEFAULT_CANDIDATE_LIMIT,
  windows = [5, 10, 20, 63, 126, 252],
  costsBps = 10,
  seed = 20261203,
  minSamples = MIN_SAMPLES,
  finalCandidateLimit = 20,
  requireVerified = false,
  additionalFeatureSet = null,
  hypothesis = 'Causal transforms of price, return, volatility and volume contain incremental predictive information after costs.',
}) {
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 252) throw new RangeError('horizon must be an integer between 1 and 252 trading sessions.');
  if (!Number.isInteger(candidateLimit) || candidateLimit < 1 || candidateLimit > MAX_DIRECT_CANDIDATES) throw new RangeError(`candidateLimit must be between 1 and ${MAX_DIRECT_CANDIDATES}.`);
  if (!Number.isFinite(costsBps) || costsBps < 0 || costsBps > 500) throw new RangeError('costsBps must be in [0, 500].');
  if (!Number.isInteger(seed)) throw new TypeError('seed must be an integer.');
  if (!Number.isInteger(minSamples) || minSamples < 30) throw new RangeError('minSamples must be an integer ≥ 30.');
  if (!Number.isInteger(finalCandidateLimit) || finalCandidateLimit < 1 || finalCandidateLimit > 100) throw new RangeError('Invalid finalCandidateLimit.');
  const cutoff = adaptDateToCutoff(asOf);
  const startedAt = performance.now();
  const matrix = buildMarketFeatureMatrix(bars, { windows, asOf: cutoff, requireVerified });
  const additionalFeatureNames = mergeAdditionalFeatures(matrix, additionalFeatureSet);
  const samplesCount = matrix.bars.length > horizon
    ? Math.floor((matrix.bars.length - 1) / horizon)
    : 0;
  const searchSpaceEstimate = generateExpressionCandidates(Object.keys(matrix.features), { limit: candidateLimit, seed, maxDepth: 3 });
  const candidates = [...searchSpaceEstimate];
  const common = {
    ticker: String(ticker).toUpperCase(),
    hypothesis: String(hypothesis).slice(0, 500),
    engine_version: RESEARCH_ENGINE_VERSION,
    feature_engine_version: matrix.engine_version,
    grammar_version: EXPRESSION_GRAMMAR_VERSION,
    dataset_version: matrix.dataset_version,
    data_cutoff: matrix.data_cutoff,
    source_names: matrix.source_names,
    accepted_rows: matrix.quality.accepted_rows,
    input_rows: matrix.quality.input_rows,
    as_of: cutoff,
    horizon,
    costs_bps: costsBps,
    candidate_budget: candidateLimit,
    candidates_generated: candidates.length,
    seed,
    feature_definitions: matrix.definitions,
    additional_feature_names: additionalFeatureNames,
    data_quality: matrix.quality,
  };
  if (samplesCount < minSamples || candidates.length === 0) {
    return {
      ...common,
      status: 'insufficient_data',
      decision: 'rejected_data_quality',
      search_space_estimate: null,
      experiment_count: 0,
      search: { stages: [], screened: 0, deep_validated: 0, independent_evaluations: 0 },
      statistical_protection: { fdr: 'Benjamini–Yekutieli', status: 'not_applied_insufficient_data' },
      pbo: { pbo: null, splits: 0, reason: 'insufficient_data' },
      benchmarks: {},
      candidates: [],
      compute_cost_ms: Number((performance.now() - startedAt).toFixed(3)),
      reproducibility: { seed, engine_version: RESEARCH_ENGINE_VERSION, deterministic: true },
    };
  }

  const vectorCache = new Map();
  const histories = new Map(candidates.map((candidate) => [candidate.id, { candidate, stages: [], screen_q_value: null, locked: null, decision: 'rejected_multi_fidelity' }]));
  const estimatedGrammarSpace = estimateExpressionSpaceSize(Object.keys(matrix.features).length, {
    maxDepth: 3,
    unaryOperatorCount: 7,
    binaryOperatorCount: 4,
  });
  const budgets = [0.25, 0.5, 1];
  const foldsByStage = [1, 2, 4];
  const search = successiveHalving(candidates, (candidate, { budget, stage }) => {
    let featureValues = vectorCache.get(candidate.id);
    if (!featureValues) {
      featureValues = evaluateExpression(candidate.expression, matrix.features);
      vectorCache.set(candidate.id, featureValues);
    }
    const evaluation = evaluateFactorWalkForward({
      bars: matrix.bars,
      featureValues,
      horizon,
      costsBps,
      folds: foldsByStage[stage],
      evaluationFraction: budget,
      minSamples,
      contextFeatures: matrix.features,
    });
    const summary = summarizeScreening(evaluation);
    const history = histories.get(candidate.id);
    history.stages.push({
      stage,
      budget,
      score: summary.score,
      p_value: summary.p_value,
      sample_count: summary.sample_count,
      status: summary.status,
      date_start: summary.date_start,
      date_end: summary.date_end,
      metrics: summary.metrics,
      stable_positive_folds: summary.stable_positive_folds,
    });
    if (stage === budgets.length - 1) {
      history.development = evaluation;
      history.latest_score = summary.score;
    }
    return { rank_score: summary.score, evaluation, summary };
  }, {
    budgets,
    eta: 3,
    scoreFn: (result) => Number.isFinite(result?.rank_score) ? result.rank_score : -Infinity,
  });

  // Every candidate counts in the correction, each with its test over the whole development. The first stage only sees a quarter of it, about forty returns for ten years of
  // prices: with its tests, even a strong signal was refused by the correction for 32 candidates.
  const screenPValues = candidates.map((candidate) => {
    const whole = histories.get(candidate.id).development ?? evaluateFactorWalkForward({
      bars: matrix.bars, featureValues: vectorCache.get(candidate.id), horizon, costsBps, folds: foldsByStage.at(-1), evaluationFraction: 1, minSamples, contextFeatures: null,
    });
    const { p_value_hac: twoSided, net_mean_return: mean } = whole.development?.metrics ?? {};
    return { id: candidate.id, p_value: gainPValue(twoSided, mean) };
  });
  const screenAdjusted = benjaminiYekutieli(screenPValues);
  for (const row of screenAdjusted) histories.get(row.id).screen_q_value = row.q_value;

  const finalStageCandidates = candidates.map((candidate) => histories.get(candidate.id))
    .filter((state) => state.development)
    .sort(compareByRank);
  const barIndexByDate = new Map(matrix.dates.map((date, index) => [date, index]));
  const featureRedundancy = (state) => {
    const dates = state.development?.development?.return_dates || [];
    const values = vectorCache.get(state.candidate.id);
    if (!values || !dates.length) return { max_abs_correlation: null, most_correlated_feature_id: null };
    let best = { max_abs_correlation: null, most_correlated_feature_id: null };
    for (const [featureId, peerValues] of Object.entries(matrix.features)) {
      if (state.candidate.expression.type === 'feature' && state.candidate.expression.name === featureId) continue;
      const correlation = featureCorrelationOnDates(values, peerValues, dates, barIndexByDate);
      if (Number.isFinite(correlation) && (best.max_abs_correlation === null || Math.abs(correlation) > best.max_abs_correlation)) {
        best = { max_abs_correlation: Math.abs(correlation), most_correlated_feature_id: featureId };
      }
    }
    for (const peer of finalStageCandidates) {
      if (peer.candidate.id === state.candidate.id) continue;
      const peerValues = vectorCache.get(peer.candidate.id);
      const correlation = featureCorrelationOnDates(values, peerValues, dates, barIndexByDate);
      if (Number.isFinite(correlation) && (best.max_abs_correlation === null || Math.abs(correlation) > best.max_abs_correlation)) {
        best = { max_abs_correlation: Math.abs(correlation), most_correlated_feature_id: peer.candidate.id };
      }
    }
    return best;
  };
  for (const state of finalStageCandidates) state.feature_redundancy = featureRedundancy(state);
  const diverseFinalCandidates = [];
  const redundantIds = new Map();
  for (const state of finalStageCandidates) {
    const near = diverseFinalCandidates.find((prior) => {
      const featureCorrelation = featureCorrelationOnDates(
        vectorCache.get(state.candidate.id), vectorCache.get(prior.candidate.id),
        state.development?.development?.return_dates || [], barIndexByDate,
      );
      const returnCorrelation = resultsCorrelation(state.development, prior.development);
      return Number.isFinite(featureCorrelation) && Math.abs(featureCorrelation) >= 0.985 ||
        Number.isFinite(returnCorrelation) && Math.abs(returnCorrelation) >= 0.985;
    });
    if (near) {
      redundantIds.set(state.candidate.id, near.candidate.id);
      state.decision = 'rejected_redundant';
      continue;
    }
    if (diverseFinalCandidates.length < finalCandidateLimit) diverseFinalCandidates.push(state);
    else state.decision = 'rejected_finalist_budget';
  }

  const baselineExpression = matrix.features.momentum_20d
    ? { type: 'feature', name: 'momentum_20d' }
    : { type: 'feature', name: Object.keys(matrix.features).find((name) => name.startsWith('momentum_')) || 'return_1d' };
  const baselineValues = evaluateExpression(baselineExpression, matrix.features);
  const baselineWalk = evaluateFactorWalkForward({
    bars: matrix.bars, featureValues: baselineValues, horizon, costsBps,
    folds: 4, evaluationFraction: 1, minSamples, contextFeatures: matrix.features,
  });
  const baselineLocked = evaluateLockedOutOfSample({
    bars: matrix.bars, featureValues: baselineValues, horizon, costsBps, minSamples, contextFeatures: matrix.features,
  });

  const lockedPValues = [];
  const finalRecords = [];
  for (const state of diverseFinalCandidates) {
    let values = vectorCache.get(state.candidate.id);
    if (!values) {
      values = evaluateExpression(state.candidate.expression, matrix.features);
      vectorCache.set(state.candidate.id, values);
    }
    const locked = evaluateLockedOutOfSample({
      bars: matrix.bars, featureValues: values, horizon, costsBps, minSamples, contextFeatures: matrix.features,
    });
    state.locked = locked;
    state.deflated_sharpe = deflatedSharpeRatio(locked.return_series || [], { trials: Math.max(1, candidates.length) });
    state.baseline_difference = null;
    if (baselineLocked.return_series?.length === locked.return_series?.length &&
        baselineLocked.return_dates?.every((date, index) => date === locked.return_dates[index])) {
      const incremental = locked.return_series.map((value, index) => value - baselineLocked.return_series[index]);
      state.baseline_difference = {
        mean_incremental_return: incremental.reduce((sum, value) => sum + value, 0) / incremental.length,
        mean_incremental_return_bps: incremental.reduce((sum, value) => sum + value, 0) / incremental.length * 10000,
        ...hacMeanTest(incremental),
      };
    }
    const proof = lockedProof(locked); state.timing = proof.timing; lockedPValues.push({ id: state.candidate.id, p_value: proof.p_value });
    finalRecords.push(state);
  }
  const lockedAdjusted = benjaminiYekutieli(lockedPValues);
  const lockedQById = new Map(lockedAdjusted.map((row) => [row.id, row.q_value]));
  const pboSeries = alignedReturnMatrix(diverseFinalCandidates);
  const pbo = probabilityOfBacktestOverfitting(pboSeries, { partitions: 6 });

  for (const state of finalRecords) {
    state.locked_q_value = lockedQById.get(state.candidate.id) ?? null;
    state.point_in_time_safe = describeExpression(state.candidate.expression, matrix.definitions).point_in_time_safe;
    state.rejection_reasons = rejectionReasons(state, pbo.pbo);
    state.decision = !state.rejection_reasons.length ? 'candidate_for_human_review' : state.point_in_time_safe ? 'rejected_validation' : 'rejected_point_in_time_safety';
  }

  for (const state of histories.values()) {
    if (state.decision === 'rejected_multi_fidelity' && state.stages.length > 0) {
      const bestScreen = state.stages[0];
      if (!Number.isFinite(bestScreen.score) || bestScreen.score <= 0) state.decision = 'rejected_screen';
    }
  }

  const candidateResults = candidates.map((candidate) => {
    const state = histories.get(candidate.id);
    const definition = describeExpression(candidate.expression, matrix.definitions);
    const stageSummaries = state.stages.map((stage) => ({
      stage: stage.stage,
      budget: stage.budget,
      score: Number.isFinite(stage.score) ? stage.score : null,
      p_value: stage.p_value,
      sample_count: stage.sample_count,
      status: stage.status,
      date_start: stage.date_start,
      date_end: stage.date_end,
      metrics: stage.metrics,
      stable_positive_folds: stage.stable_positive_folds,
    }));
    const fullDevelopment = state.development
      ? {
          status: state.development.status,
          sample_count: state.development.sample_count,
          split: state.development.split,
          development: stripDevelopmentSeries(state.development),
        }
      : null;
    return {
      candidate_id: candidate.id,
      feature_id: candidate.id,
      expression: candidate.expression,
      canonical_expression: candidate.canonical,
      family: candidate.family,
      complexity: candidate.complexity,
      feature_definition: definition,
      stages: stageSummaries,
      screen_q_value: state.screen_q_value,
      development: fullDevelopment,
      locked_out_of_sample: state.locked ? stripLockedSeries(state.locked) : null,
      locked_q_value: state.locked_q_value ?? null,
      deflated_sharpe: state.deflated_sharpe ?? null,
      baseline_difference: state.baseline_difference,
      feature_redundancy: state.feature_redundancy ?? null,
      redundant_of: redundantIds.get(candidate.id) || null,
      decision: state.decision,
      rejection_reasons: state.rejection_reasons ?? [],
      timing: state.timing ?? null,
    };
  });

  const passing = candidateResults.filter((candidate) => candidate.decision === 'candidate_for_human_review');
  const computeCost = Number((performance.now() - startedAt).toFixed(3));
  return {
    ...common,
    status: 'completed',
    decision: passing.length ? 'human_review_required' : 'no_candidate_passed',
    search_space_estimate: {
      grammar_candidates_approximate: estimatedGrammarSpace,
      generated_candidates: candidates.length,
      generated_candidate_limit: candidateLimit,
      grammar: EXPRESSION_GRAMMAR_VERSION,
      note: 'The number is an approximate syntactic bound (duplicates and equivalent expressions are possible). Only generated candidates are tested; the size of the space is not evidence of predictive ability.',
    },
    experiment_count: candidates.length,
    search: {
      strategy: 'seeded_symbolic_sampling_then_successive_halving',
      budgets,
      eta: 3,
      stages: search.stages,
      screened: candidates.length,
      deep_validated: finalStageCandidates.length,
      independent_evaluations: finalRecords.length,
      redundancy_rejected: redundantIds.size,
      finalists: diverseFinalCandidates.map((state) => state.candidate.id),
      candidate_search_space_estimate: null,
    },
    statistical_protection: {
      fdr_method: 'Benjamini–Yekutieli',
      screen_hypotheses: candidates.length,
      final_locked_hypotheses: diverseFinalCandidates.length,
      locked_q_threshold: 0.05,
      screen_q_threshold: 0.10,
      deflated_sharpe_trials: candidates.length,
      p_value_method: 'Newey–West HAC with asymptotic normal reference; diagnostic approximation, not a substitute for block inference.',
      locked_holdout_fraction: 0.20,
      holdout_reuse_warning: 'A historical sample reused across several experiments stops being independent; freeze a final window and log every trial.',
    },
    pbo,
    benchmarks: {
      cash: { net_mean_return: 0, annualized_net_sharpe: 0 },
      buy_and_hold: baselineLocked.benchmarks?.buy_and_hold ?? null,
      simple_momentum: {
        feature_id: expressionId(baselineExpression),
        feature: baselineExpression.name,
        development: summarizeValidationResult(baselineWalk)?.development ?? null,
        locked_out_of_sample: stripLockedSeries(baselineLocked),
      },
    },
    candidates: candidateResults,
    best_candidate_id: passing[0]?.candidate_id ?? finalRecords[0]?.candidate.id ?? null,
    compute_cost_ms: computeCost,
    reproducibility: {
      seed,
      deterministic: true,
      code_version: RESEARCH_ENGINE_VERSION,
      feature_engine_version: matrix.engine_version,
      expression_grammar_version: EXPRESSION_GRAMMAR_VERSION,
      dataset_version: matrix.dataset_version,
      input_digest_method: 'SHA-256 of ordered date, OHLCV source rows; no credentials or secrets included.',
      configuration_digest: crypto.createHash('sha256').update(stableStringify({ ticker, cutoff, horizon, costsBps, candidateLimit, windows, seed })).digest('hex'),
    },
  };
}

function parseJson(value, fallback = {}) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function experimentFromRow(row) {
  if (!row) return null;
  const jsonFields = [
    'feature_configuration_json', 'feature_definitions_json', 'model_configuration_json', 'hyperparameters_json',
    'training_methodology_json', 'validation_methodology_json', 'benchmark_results_json',
    'statistical_results_json', 'reproducibility_json',
  ];
  const output = { ...row };
  for (const field of jsonFields) {
    const target = field.replace(/_json$/, '');
    output[target] = parseJson(row[field], {});
    delete output[field];
  }
  return output;
}

export class QuantResearchEngine {
  constructor({ db, logger = null, now = () => new Date() }) {
    if (!db) throw new TypeError('db is required.');
    this.db = db;
    this.logger = logger;
    this.now = now;
  }

  #insertExperiment({ id, ticker, hypothesis, config, actor }) {
    const now = this.now().toISOString();
    this.db.prepare(`
      INSERT INTO research_experiments (
        id, ticker, hypothesis, status, dataset_version, data_cutoff,
        feature_configuration_json, model_configuration_json, hyperparameters_json,
        training_methodology_json, validation_methodology_json, benchmark_results_json,
        statistical_results_json, compute_cost_ms, final_decision, reproducibility_json,
        error_message, requested_by, started_at, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'running', NULL, NULL, ?, ?, ?, ?, ?, '{}', '{}', NULL, 'running', ?, NULL, ?, ?, NULL, ?, ?)
    `).run(
      id, ticker, hypothesis,
      JSON.stringify(config.featureConfiguration),
      JSON.stringify(config.modelConfiguration),
      JSON.stringify(config.hyperparameters),
      JSON.stringify(config.trainingMethodology),
      JSON.stringify(config.validationMethodology),
      JSON.stringify({ engine_version: RESEARCH_ENGINE_VERSION, seed: config.seed, deterministic: true }),
      actor || 'system', now, now, now,
    );
  }

  #updateExperiment(id, result, { status = 'completed', errorMessage = null } = {}) {
    const now = this.now().toISOString();
    this.db.prepare(`
      UPDATE research_experiments SET
        status = ?, dataset_version = ?, data_cutoff = ?,
        feature_configuration_json = ?, feature_definitions_json = ?, model_configuration_json = ?, hyperparameters_json = ?,
        training_methodology_json = ?, validation_methodology_json = ?, benchmark_results_json = ?,
        statistical_results_json = ?, compute_cost_ms = ?, final_decision = ?, reproducibility_json = ?,
        error_message = ?, completed_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      status,
      result?.dataset_version ?? null,
      result?.data_cutoff ?? null,
      JSON.stringify(result?.feature_configuration ?? {}),
      JSON.stringify(result?.feature_definitions ?? {}),
      JSON.stringify(result?.model_configuration ?? {}),
      JSON.stringify(result?.hyperparameters ?? {}),
      JSON.stringify(result?.training_methodology ?? {}),
      JSON.stringify(result?.validation_methodology ?? {}),
      JSON.stringify(result?.benchmarks ?? {}),
      JSON.stringify(result?.statistical_protection ? {
        statistical_protection: result.statistical_protection,
        pbo: result.pbo,
        candidate_count: result.experiment_count,
        search: result.search,
      } : {}),
      result?.compute_cost_ms ?? null,
      result?.decision ?? (status === 'failed' ? 'failed' : 'unknown'),
      JSON.stringify(result?.reproducibility ?? {}),
      errorMessage,
      now,
      now,
      id,
    );
  }

  #persistCandidateResults(experimentId, result) {
    const now = this.now().toISOString();
    const upsertDefinition = this.db.prepare(`
      INSERT INTO research_feature_catalog (feature_id, definition_json, created_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(feature_id) DO UPDATE SET definition_json = excluded.definition_json, updated_at = excluded.updated_at
    `);
    const upsertCandidate = this.db.prepare(`
      INSERT INTO research_candidate_results (
        id, experiment_id, candidate_id, feature_id, candidate_json, stages_json,
        development_json, out_of_sample_json, statistical_json, decision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(experiment_id, candidate_id) DO UPDATE SET
        candidate_json = excluded.candidate_json,
        stages_json = excluded.stages_json,
        development_json = excluded.development_json,
        out_of_sample_json = excluded.out_of_sample_json,
        statistical_json = excluded.statistical_json,
        decision = excluded.decision,
        updated_at = excluded.updated_at
    `);
    const upsertEvaluation = this.db.prepare(`
      INSERT INTO research_feature_evaluations (experiment_id, feature_id, metrics_json, decision, evaluated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(experiment_id, feature_id) DO UPDATE SET metrics_json = excluded.metrics_json, decision = excluded.decision, evaluated_at = excluded.evaluated_at
    `);
    this.db.exec('BEGIN;');
    try {
      for (const [featureId, definition] of Object.entries(result.feature_definitions || {})) {
        upsertDefinition.run(featureId, JSON.stringify(definition), now, now);
      }
      for (const candidate of result.candidates || []) {
        upsertDefinition.run(candidate.feature_id, JSON.stringify(candidate.feature_definition), now, now);
        const candidateJson = {
          expression: candidate.expression,
          canonical_expression: candidate.canonical_expression,
          family: candidate.family,
          complexity: candidate.complexity,
          feature_definition: candidate.feature_definition,
        };
        const stages = candidate.stages || [];
        const development = candidate.development || {};
        const locked = candidate.locked_out_of_sample || {};
        const stats = {
          screen_q_value: candidate.screen_q_value,
          locked_q_value: candidate.locked_q_value,
          deflated_sharpe: candidate.deflated_sharpe,
          baseline_difference: candidate.baseline_difference,
          feature_redundancy: candidate.feature_redundancy,
          redundant_of: candidate.redundant_of,
          rejection_reasons: candidate.rejection_reasons,
          timing: candidate.timing,
        };
        upsertCandidate.run(
          randomId('cand'), experimentId, candidate.candidate_id, candidate.feature_id,
          JSON.stringify(candidateJson), JSON.stringify(stages), JSON.stringify(development), JSON.stringify(locked), JSON.stringify(stats),
          candidate.decision, now, now,
        );
        upsertEvaluation.run(experimentId, candidate.feature_id, JSON.stringify({ feature_definition: candidate.feature_definition, stages, development, locked, stats }), candidate.decision, now);
      }
      this.db.exec('COMMIT;');
    } catch (error) {
      rollBack(this.db);
      throw error;
    }
  }

  /**
   * Charge les clôtures déclarées attestées et écrit systématiquement le registre,
   * y compris lorsqu'une expérience échoue ou ne passe pas le contrôle qualité.
   */
  run({
    ticker,
    horizon = DEFAULT_HORIZON,
    candidateLimit = DEFAULT_CANDIDATE_LIMIT,
    costsBps = 10,
    seed = 20261203,
    asOf = this.now().toISOString().slice(0, 10),
    allowUnverified = false,
    includePointInTimeEvents = false,
    windows = [5, 10, 20, 63, 126, 252],
    hypothesis = null,
    actor = 'api:admin',
    production = false,
  } = {}) {
    const cleanTicker = String(ticker || '').trim().toUpperCase();
    if (!/^[A-Z0-9.^_-]{1,32}$/.test(cleanTicker)) throw new RangeError('Invalid ticker.');
    if (!Number.isInteger(horizon) || horizon < 1 || horizon > 252) throw new RangeError('horizon must be between 1 and 252.');
    if (!Number.isInteger(candidateLimit) || candidateLimit < 1 || candidateLimit > MAX_DATABASE_CANDIDATES) throw new RangeError(`candidateLimit must be between 1 and ${MAX_DATABASE_CANDIDATES}.`);
    if (production && allowUnverified) throw new RangeError('Unverified data is forbidden in production.');
    if (typeof allowUnverified !== 'boolean' || typeof includePointInTimeEvents !== 'boolean') throw new TypeError('allowUnverified and includePointInTimeEvents must be booleans.');
    const cutoff = adaptDateToCutoff(asOf);
    const id = randomId('exp');
    const declaredHypothesis = String(hypothesis || `The causal features of ${cleanTicker} predict a future return over ${horizon} trading sessions after costs and chronological validation.`).slice(0, 500);
    const config = {
      featureConfiguration: { engine: FEATURE_CONFIGURATION_VERSION, windows, grammar: EXPRESSION_GRAMMAR_VERSION, candidate_limit: candidateLimit, include_point_in_time_events: includePointInTimeEvents },
      modelConfiguration: { model: 'univariate_directional_factor_v1', family: 'standardized_signal_with_train_only_direction' },
      hyperparameters: { horizon, costs_bps: costsBps, seed, max_candidates: candidateLimit, prices_needed: pricesNeeded(horizon) },
      trainingMethodology: { type: 'causal_expanding_walk_forward', label_stride: horizon, minimum_training_samples: 20, train_only_direction: true },
      validationMethodology: { type: 'development_then_locked_out_of_sample', development_folds: 4, holdout_fraction: 0.2, fdr: 'Benjamini–Yekutieli', deflated_sharpe: true, pbo: 'CSCV_if_enough_data' },
      seed,
    };
    this.#insertExperiment({ id, ticker: cleanTicker, hypothesis: declaredHypothesis, config, actor });
    const started = performance.now();
    try {
      const rows = this.db.prepare(`
        SELECT ticker, date, open, high, low, close, volume, source, close_verified_at, close_verification
        FROM quotes_daily
        WHERE ticker = ? AND date <= ?
        ORDER BY date DESC
        LIMIT ?
      `).all(cleanTicker, cutoff, MAX_DATABASE_ROWS);
      const untrusted = rows.filter((row) => isUntrustedSource(row.source));
      const eligible = allowUnverified
        ? rows.filter((row) => !isUntrustedSource(row.source))
        : rows.filter((row) => hasVerifiedClose(row, { now: this.now() }));
      const cleanBars = validateDailyBars(eligible, { asOf: cutoff, requireVerified: !allowUnverified }).bars;
      let additionalFeatureSet = null;
      if (includePointInTimeEvents) {
        const earnings = this.db.prepare(`
          SELECT date_publication, eps, revenue, eps_est, revenue_est, fcf, net_debt, per, ebit_margin_pct, source
          FROM earnings WHERE ticker = ? AND date_publication <= ?
          ORDER BY date_publication ASC, created ASC, period ASC
        `).all(cleanTicker, cutoff).filter((event) => !isUntrustedSource(event.source));
        if (earnings.length) {
          const aligned = alignPointInTimeEvents(cleanBars, earnings, {
            availabilityField: 'date_publication',
            sourceLabel: 'earnings',
            maxStalenessDays: 730,
            values: [
              { name: 'fundamental_eps', valueField: 'eps' },
              { name: 'fundamental_revenue', valueField: 'revenue' },
              { name: 'fundamental_eps_estimate', valueField: 'eps_est' },
              { name: 'fundamental_revenue_estimate', valueField: 'revenue_est' },
              { name: 'fundamental_free_cash_flow', valueField: 'fcf' },
              { name: 'fundamental_net_debt', valueField: 'net_debt' },
              { name: 'fundamental_per', valueField: 'per' },
              { name: 'fundamental_ebit_margin_pct', valueField: 'ebit_margin_pct' },
            ],
          });
          const presentFeatures = Object.fromEntries(Object.entries(aligned.features)
            .filter(([, values]) => values.some(Number.isFinite)));
          const presentDefinitions = Object.fromEntries(Object.keys(presentFeatures).map((name) => [name, aligned.definitions[name]]));
          if (Object.keys(presentFeatures).length) additionalFeatureSet = { dates: aligned.dates, features: presentFeatures, definitions: presentDefinitions };
        }
      }
      const result = runAlphaDiscovery({
        bars: cleanBars,
        additionalFeatureSet,
        ticker: cleanTicker,
        asOf: cutoff,
        horizon,
        candidateLimit,
        windows,
        costsBps,
        seed,
        requireVerified: !allowUnverified,
        hypothesis: declaredHypothesis,
      });
      result.verification = {
        mode: allowUnverified ? 'non_demo_unverified_exploratory' : 'attested_closes_required',
        source_rows_rejected_as_untrusted: untrusted.length,
        source_rows_loaded: rows.length,
        point_in_time_event_features: includePointInTimeEvents
          ? (result.additional_feature_names.length ? 'exploratory_only_not_vintage_safe' : 'requested_but_no_eligible_events')
          : 'disabled',
        warning: allowUnverified ? 'Exploratory result on unattested quotes; it does not constitute financial validation.' : null,
      };
      result.compute_cost_ms = Number((performance.now() - started).toFixed(3));
      result.feature_configuration = config.featureConfiguration;
      result.model_configuration = config.modelConfiguration;
      result.hyperparameters = config.hyperparameters;
      result.training_methodology = config.trainingMethodology;
      result.validation_methodology = config.validationMethodology;
      result.requested_by = actor;
      this.#persistCandidateResults(id, result);
      this.#updateExperiment(id, result);
      this.logger?.info?.('quant_research_completed', {
        experiment_id: id,
        ticker: cleanTicker,
        candidates: result.candidates_generated,
        decision: result.decision,
        dataset_version: result.dataset_version,
      });
      return { experiment_id: id, ...result };
    } catch (error) {
      const failed = {
        dataset_version: null,
        data_cutoff: cutoff,
        decision: 'failed',
        compute_cost_ms: Number((performance.now() - started).toFixed(3)),
        feature_configuration: config.featureConfiguration,
        model_configuration: config.modelConfiguration,
        hyperparameters: config.hyperparameters,
        training_methodology: config.trainingMethodology,
        validation_methodology: config.validationMethodology,
        reproducibility: { seed, engine_version: RESEARCH_ENGINE_VERSION },
      };
      this.#updateExperiment(id, failed, { status: 'failed', errorMessage: String(error?.message || error).slice(0, 500) });
      this.logger?.error?.('quant_research_failed', { experiment_id: id, ticker: cleanTicker, error: String(error?.message || error) });
      throw error;
    }
  }

  listExperiments({ limit = 50, offset = 0, ticker = null, status = null } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const clauses = [];
    const params = [];
    if (ticker) { clauses.push('ticker = ?'); params.push(String(ticker).toUpperCase()); }
    if (status) { clauses.push('status = ?'); params.push(String(status)); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM research_experiments ${where}`).get(...params).n;
    const rows = this.db.prepare(`SELECT * FROM research_experiments ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, safeLimit, safeOffset);
    return { experiments: rows.map(experimentFromRow), pagination: { limit: safeLimit, offset: safeOffset, total, has_more: safeOffset + safeLimit < total } };
  }

  getExperiment(id, { candidateLimit = 100, candidateOffset = 0 } = {}) {
    const row = this.db.prepare('SELECT * FROM research_experiments WHERE id = ?').get(String(id));
    if (!row) return null;
    const safeLimit = Math.max(1, Math.min(500, Number(candidateLimit) || 100));
    const safeOffset = Math.max(0, Number(candidateOffset) || 0);
    const total = this.db.prepare('SELECT COUNT(*) AS n FROM research_candidate_results WHERE experiment_id = ?').get(row.id).n;
    const candidates = this.db.prepare(`
      SELECT candidate_id, feature_id, candidate_json, stages_json, development_json,
             out_of_sample_json, statistical_json, decision, created_at, updated_at
      FROM research_candidate_results WHERE experiment_id = ?
      ORDER BY CASE decision WHEN 'candidate_for_human_review' THEN 0 WHEN 'rejected_validation' THEN 1 ELSE 2 END,
               candidate_id ASC LIMIT ? OFFSET ?
    `).all(row.id, safeLimit, safeOffset).map((candidate) => ({
      candidate_id: candidate.candidate_id,
      feature_id: candidate.feature_id,
      definition: parseJson(candidate.candidate_json, {}),
      stages: parseJson(candidate.stages_json, []),
      development: parseJson(candidate.development_json, {}),
      out_of_sample: parseJson(candidate.out_of_sample_json, {}),
      statistical_results: parseJson(candidate.statistical_json, {}),
      decision: candidate.decision,
      created_at: candidate.created_at,
      updated_at: candidate.updated_at,
    }));
    return {
      experiment: experimentFromRow(row),
      candidates,
      candidate_pagination: { limit: safeLimit, offset: safeOffset, total, has_more: safeOffset + safeLimit < total },
    };
  }

  listFeatures({ limit = 100, offset = 0 } = {}) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const total = this.db.prepare('SELECT COUNT(*) AS n FROM research_feature_catalog').get().n;
    const features = this.db.prepare(`
      SELECT f.feature_id, f.definition_json, f.created_at, f.updated_at,
             COUNT(e.experiment_id) AS evaluation_count,
             MAX(e.evaluated_at) AS last_evaluated_at
      FROM research_feature_catalog f
      LEFT JOIN research_feature_evaluations e ON e.feature_id = f.feature_id
      GROUP BY f.feature_id
      ORDER BY last_evaluated_at DESC, f.feature_id ASC
      LIMIT ? OFFSET ?
    `).all(safeLimit, safeOffset).map((row) => ({
      feature_id: row.feature_id,
      definition: parseJson(row.definition_json, {}),
      evaluation_count: row.evaluation_count,
      created_at: row.created_at,
      updated_at: row.updated_at,
      last_evaluated_at: row.last_evaluated_at,
    }));
    return { features, pagination: { limit: safeLimit, offset: safeOffset, total, has_more: safeOffset + safeLimit < total } };
  }
}

const FEATURE_CONFIGURATION_VERSION = 'ohlcv-point-in-time-v1';
