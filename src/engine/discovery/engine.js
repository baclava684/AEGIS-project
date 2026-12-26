/**
 * Moteur de découverte quantitative à grande échelle.
 *
 * Cycle de vie explicite : généré → lancé → terminé/élagué/échoué → validation
 * indépendante → holdout final unique. Les étapes et échecs sont persistés
 * dans une base de recherche séparée. La sélection multi-objectif produit un
 * front de Pareto ; un score scalaire ne sert qu'à l'élagage de ressources.
 *
 * Ce moteur ne peut ni passer d'ordre, ni modifier ses propres règles de
 * validation, ni réutiliser le holdout après un premier accès.
 *
 * @module engine/discovery/engine
 */

import { EvaluatorPool } from './evaluatorPool.js';
import fs from 'node:fs';
import path from 'node:path';
import { seededRandom, sha256, stableId } from './canonical.js';
import { normalizeBars, coverageReport, panelSummary } from './data.js';
import { createStandardFeatureRegistry, buildFeatureDataset, FeatureCache } from './features.js';
import { assignFinalHoldout, assignValidationWindow, evaluatePredictions, panelWalkForwardSplits, assertSplitIntegrity, HoldoutVault } from './validation.js';
import { SearchSpace, configHash, successiveHalving, nsga2, randomSearch } from './search.js';
import { falseDiscoveryRate, probabilityOfBacktestOverfitting, whiteRealityCheck } from './statistics.js';
import { superiorPredictiveAbility } from './spa.js';
import { ResearchStore } from './store.js';
import { DiscoveryEvaluator, OBJECTIVE_DIRECTIONS, objectiveRecord, compactMetrics, compactObjectives, purgedDevelopmentIndices, dailyLongShortReturns, alignSeries } from './evaluator.js';

/**
 * 1.0.1 (2026-12-25): Ridge and Elastic Net with missing values, constant of the logistic regression (tests/291).
 * 1.1.0 (2026-12-26): days of the market instead of the days shared by all, real short sales, probabilities of returns that overlap, equal scores, holdout prices out of the validation
 * (tests/309). The results of an earlier version are not taken up again.
 */
export const DISCOVERY_VERSION = '1.1.0';

export const DEFAULT_DISCOVERY_CONFIG = Object.freeze({
  version: DISCOVERY_VERSION,
  seed: 20261203,
  datasetName: 'research-panel',
  holdout: { fraction: 0.2, minDates: 20, startDate: null, embargo: 1 },
  target: { horizon: 5, field: 'value' },
  search: {
    method: 'successive_halving',
    budget: 12,
    minResource: 1,
    maxResource: 3,
    reductionFactor: 3,
    folds: 3,
    embargo: 0,
    minTrainDates: 60,
    trainWindowDates: null,
    lowResourceRows: 600,
    mediumResourceRows: 1800,
    populationSize: 16,
    generations: 5,
    modelTypes: null,
    featureSelection: {
      enabled: true,
      maxFeatures: 12,
      minCoverage: 0.7,
      maxCorrelation: 0.85,
      fdrAlpha: 0.1,
      fdrMethod: 'BH',
      requireSignificance: false,
      method: 'spearman',
      minCrossSection: 4,
      hacLag: 3,
    },
    screen: { minPredictions: 100, minRankIc: 0, maxPValue: 0.1, minFoldConsistency: 0.5 },
  },
  validation: {
    folds: 5,
    embargo: 2,
    minTrainDates: 80,
    trainWindowDates: null,
    maxCandidates: 5,
    // Fenêtre temporelle disjointe de la recherche. Mettre 0 pour désactiver
    // explicitement (déconseillé : la validation redevient une relecture des
    // dates ayant servi à sélectionner les candidats).
    windowFraction: 0.3,
    windowMinDates: 20,
    fdrAlpha: 0.1,
    fdrMethod: 'BY',
    // true (défaut depuis le 15/12/2026, décision utilisateur) : un PBO / Reality Check non calculable (trop
    // peu de dates alignées, erreur) bloque la validation. false = comportement historique, à demander
    // explicitement. Mesure appariée : docs/experiments/P4-10-null-fpr.md.
    requireComputableChecks: true,
    minFoldConsistency: 0.6,
    minPsr: 0.9,
    minDsr: 0.8,
    maxPbo: 0.5,
  },
  portfolio: {
    mode: 'top_k',
    topK: 5,
    topFraction: 0.2,
    longOnly: true,
    maxWeight: 0.25,
    grossLeverage: 1,
    positiveScoresOnly: false,
    rebalanceEvery: 1,
    maxTurnoverPerRebalance: null,
  },
  costs: {
    initialCapital: 100000,
    executionLag: 1,
    transactionCostBps: 5,
    slippageBps: 2,
    impactCoefficientBps: 10,
    participationRate: 0.1,
    advWindow: 20,
    riskFreeRatePct: 0,
  },
  artifactsDir: 'data/research-artifacts',
  finalHoldout: false,
  maxCandidatesForValidation: 5,
});

function mergeConfig(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return Array.isArray(base) ? base.slice() : base;
  const output = { ...base };
  for (const [key, value] of Object.entries(override)) {
    // Une option explicitement `undefined` ne doit pas écraser un défaut ni
    // entrer dans l'empreinte canonique de la configuration.
    if (value === undefined) continue;
    if (value && typeof value === 'object' && !Array.isArray(value) && base?.[key] && typeof base[key] === 'object' && !Array.isArray(base[key])) {
      output[key] = mergeConfig(base[key], value);
    } else output[key] = value;
  }
  return output;
}

function safeNumber(value) {
  return Number.isFinite(value) ? value : null;
}

function candidateModelFromPoint(point) {
  const type = point.model_type;
  if (type === 'mean' || type === 'zero') return { type };
  if (type === 'ridge') return { type, alpha: point.model_alpha };
  if (type === 'elastic_net') return { type, alpha: point.elastic_alpha, l1Ratio: point.l1_ratio };
  if (type === 'logistic') return { type, l2: point.model_alpha };
  if (type === 'random_forest') {
    return { type, trees: point.trees, maxDepth: point.max_depth, minLeaf: point.min_leaf, maxFeatures: point.max_feature_fraction };
  }
  if (type === 'gradient_boosting') {
    return { type, trees: point.trees, learningRate: point.learning_rate, maxDepth: point.max_depth, minLeaf: point.min_leaf, maxFeatures: point.max_feature_fraction };
  }
  if (type === 'symbolic') {
    return { type, populationSize: point.symbolic_population, generations: point.symbolic_generations, maxDepth: point.max_depth, parsimonyPenalty: point.parsimony_penalty };
  }
  throw new RangeError(`Unknown model type: ${type}`);
}

/** Espace de recherche versionné. Les dimensions non pertinentes sont ignorées par modèle. */
export function createDiscoverySearchSpace({ modelTypes = null } = {}) {
  return new SearchSpace({
    model_type: { type: 'categorical', choices: modelTypes || ['mean', 'ridge', 'elastic_net', 'random_forest', 'gradient_boosting', 'symbolic'] },
    feature_family: { type: 'categorical', choices: ['all', 'momentum', 'moving_average', 'volatility', 'trend', 'liquidity', 'distribution', 'normalization', 'risk', 'dependence', 'entropy'] },
    feature_fraction: { type: 'float', min: 0.35, max: 1, round: 3 },
    feature_seed: { type: 'int', min: 1, max: 1000000 },
    horizon: { type: 'int', min: 1, max: 10 },
    max_features: { type: 'int', min: 3, max: 24 },
    fdr_alpha: { type: 'float', min: 0.02, max: 0.2, round: 4 },
    require_significance: { type: 'bool', probability: 0.25 },
    model_alpha: { type: 'float', min: 0.0001, max: 10, log: true },
    elastic_alpha: { type: 'float', min: 0.00001, max: 0.05, log: true },
    l1_ratio: { type: 'float', min: 0.05, max: 0.95 },
    trees: { type: 'int', min: 10, max: 60 },
    max_depth: { type: 'int', min: 2, max: 7 },
    min_leaf: { type: 'int', min: 3, max: 15 },
    max_feature_fraction: { type: 'float', min: 0.4, max: 1 },
    learning_rate: { type: 'float', min: 0.01, max: 0.25, log: true },
    symbolic_population: { type: 'int', min: 30, max: 100 },
    symbolic_generations: { type: 'int', min: 5, max: 20 },
    parsimony_penalty: { type: 'float', min: 0.0001, max: 0.02, log: true },
    portfolio_mode: { type: 'categorical', choices: ['top_k', 'rank', 'proportional', 'long_short'] },
    top_k: { type: 'int', min: 1, max: 10 },
    top_fraction: { type: 'float', min: 0.1, max: 0.4 },
    rebalance_every: { type: 'int', min: 1, max: 10 },
  }, { name: 'aegis-discovery', version: DISCOVERY_VERSION });
}

function featurePoolForPoint(registry, point, seed) {
  const all = registry.list()
    .filter((definition) => point.feature_family === 'all' || definition.family === point.feature_family)
    .map((definition) => definition.id)
    .sort();
  if (!all.length) return [];
  const count = Math.max(1, Math.ceil(all.length * point.feature_fraction));
  const random = seededRandom(`${seed}|${point.feature_seed}|${point.feature_family}`);
  const shuffled = all.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled.slice(0, count).sort();
}

/** Convertit un point de l'espace en configuration candidate reproductible. */
export function candidateFromPoint(point, registry, { seed = 1, searchConfig = {} } = {}) {
  const featureIds = featurePoolForPoint(registry, point, seed);
  return {
    kind: 'model_candidate',
    seed,
    model: candidateModelFromPoint(point),
    featureIds,
    featurePool: { family: point.feature_family, fraction: point.feature_fraction, seed: point.feature_seed },
    featureSelection: {
      ...searchConfig.featureSelection,
      enabled: searchConfig.featureSelection?.enabled ?? true,
      maxFeatures: point.max_features,
      fdrAlpha: point.fdr_alpha,
      requireSignificance: point.require_significance,
    },
    target: { horizon: point.horizon, field: 'value' },
    portfolio: {
      mode: point.portfolio_mode,
      topK: point.top_k,
      topFraction: point.top_fraction,
      rebalanceEvery: point.rebalance_every,
    },
  };
}

export function baselineCandidates(registry, { seed = 1, searchConfig = {} } = {}) {
  const all = registry.list().map((definition) => definition.id).sort();
  return [
    {
      kind: 'baseline', seed, model: { type: 'mean' }, featureIds: [],
      featureSelection: { enabled: false }, target: { horizon: 1, field: 'value' },
      portfolio: { mode: 'top_k', topK: 5, topFraction: 0.2, rebalanceEvery: 1 },
    },
    {
      kind: 'baseline', seed,
      model: { type: 'ridge', alpha: 0.1 },
      featureIds: all,
      featureSelection: { ...searchConfig.featureSelection, enabled: true, maxFeatures: 8 },
      target: { horizon: 1, field: 'value' },
      portfolio: { mode: 'top_k', topK: 5, topFraction: 0.2, rebalanceEvery: 1 },
    },
  ];
}

export function hypothesisForCandidate(candidate) {
  const family = candidate.featurePool?.family || 'baseline';
  const model = candidate.model?.type || 'unknown';
  return {
    statement: `The ${model} model on ${family} (horizon ${candidate.target?.horizon || 1} trading session(s)) produces a usable out-of-sample ranking after costs.`,
    rationale: 'Hypothesis generated by exploration; it must survive independent validation and multiple-testing control.',
    searchSpaceVersion: DISCOVERY_VERSION,
    featureIds: candidate.featureIds || [],
    config: candidate,
  };
}

/**
 * Empreinte du protocole d'évaluation. Deux runs qui changent les coûts, les
 * fenêtres ou les plis ne doivent pas partager silencieusement la même ligne
 * d'expérience : le candidat est identique, mais la mesure ne l'est pas.
 */
function protocolFingerprint(config) {
  return {
    version: DISCOVERY_VERSION,
    costs: config.costs,
    portfolio: config.portfolio,
    holdout: config.holdout,
    target: config.target,
    // Présente dans l'empreinte seulement quand elle vaut true : un run en mode historique (false) garde
    // exactement l'empreinte d'avant l'option, et un run strict (défaut) forme un protocole distinct.
    validation: config.validation?.requireComputableChecks === true
      ? config.validation
      : Object.fromEntries(Object.entries(config.validation || {}).filter(([key]) => key !== 'requireComputableChecks')),
    search_folds: {
      folds: config.search.folds,
      embargo: config.search.embargo,
      minTrainDates: config.search.minTrainDates,
      trainWindowDates: config.search.trainWindowDates,
      maxResource: config.search.maxResource,
    },
  };
}

/**
 * Décision de validation indépendante (fonction pure, testée directement) : tous les contrôles doivent passer.
 * PBO et Reality Check non calculables (absents, en erreur ou non finis) : neutres par défaut (historique),
 * bloquants si `requireComputableChecks` vaut true.
 */
export function independentValidationChecks({ metrics, objectives, fdr, pbo, realityCheck, validationConfig }) {
  const missingIsPass = validationConfig.requireComputableChecks !== true;
  return {
    fdr_significant: Boolean(fdr?.rejected),
    positive_rank_ic: Number.isFinite(metrics.rank_ic) && metrics.rank_ic > 0,
    fold_consistency: (metrics.fold_sign_consistency ?? 0) >= validationConfig.minFoldConsistency,
    psr: (metrics.psr ?? 0) >= validationConfig.minPsr,
    deflated_sharpe: (metrics.deflated_sharpe ?? 0) >= (validationConfig.minDsr ?? 0),
    pbo_ok: Number.isFinite(pbo?.pbo) ? pbo.pbo <= validationConfig.maxPbo : missingIsPass,
    reality_check: Number.isFinite(realityCheck?.p_value) ? realityCheck.p_value <= validationConfig.fdrAlpha : missingIsPass,
    portfolio_positive_after_costs: (objectives.portfolio_sharpe ?? -Infinity) > 0,
  };
}

function candidateHashFor(datasetId, candidate, config) {
  return configHash({ datasetId, candidate, protocol: protocolFingerprint(config) });
}

function artifactSafe(value) {
  return JSON.parse(JSON.stringify(value, (_key, item) => {
    if (typeof item === 'number' && !Number.isFinite(item)) return null;
    if (typeof item === 'undefined') return null;
    if (typeof item === 'function' || typeof item === 'symbol') return undefined;
    return item;
  }));
}

/**
 * Convertit un résultat d'évaluation en métriques stockables sans les séries
 * volumineuses. Les séries complètes sont écrites en artefact JSON.
 */
function resultForStore(evaluation) {
  if (!evaluation) return { metrics: null, objectives: null };
  return {
    score: safeNumber(evaluation.score),
    metrics: compactMetrics(evaluation.metrics),
    objectives: compactObjectives(evaluation.objectives),
    horizon: evaluation.horizon,
    field: evaluation.field,
    resource: evaluation.resource,
    resource_level: evaluation.resource_level,
    model_complexity: safeNumber(evaluation.model_complexity),
    failures: evaluation.failures,
    fold_results: (evaluation.fold_results || []).map((fold) => ({
      ...fold,
      selected_features: fold.selected_features,
    })),
    selected_features_by_fold: evaluation.selected_features_by_fold,
    portfolio: evaluation.portfolio ? {
      dates: evaluation.portfolio.dates.length,
      metrics: compactMetrics(evaluation.portfolio.result.metrics),
      trade_count: evaluation.portfolio.result.metrics.trade_count,
    } : null,
  };
}

/** Tests on all the candidates together. The SPA test is reported next to the Reality Check, never used to accept or reject (ADR-040). */
function familyTests(completed, seed) {
  const none = { pbo: null, realityCheck: null, spa: null }; if (completed.length < 2) return none;
  // Per day of the horizon: returns of ten days are about ten times larger, and their noise hid the effect of a candidate that looks one day ahead.
  const perDay = ({ evaluation, horizon }) => dailyLongShortReturns(evaluation.predictions).map((row) => ({ ...row, value: row.value / horizon }));
  const { dates, matrix } = alignSeries(completed.map(perDay)); if (dates.length < 8) return none;
  // Blocks at least twice as long as the returns: shorter ones break the link between neighbours that share most of their days.
  const options = { blockLength: Math.max(5, 2 * Math.max(...completed.map((item) => item.horizon))), iterations: 1000, seed };
  const attempt = (test) => { try { return test(); } catch (error) { return { error: String(error.message || error) }; } };
  return {
    pbo: attempt(() => probabilityOfBacktestOverfitting(matrix, { partitions: 4, metric: 'sharpe' })),
    realityCheck: attempt(() => whiteRealityCheck(matrix, options)),
    spa: attempt(() => superiorPredictiveAbility(matrix, options)),
  };
}

/** A result read again keeps its forecasts; what depends on the number of trials is worked out for those of today. */
function judgeAgain(evaluation, options) {
  const { deflated_sharpe: deflated, deflated_sharpe_details: details } = evaluatePredictions(evaluation.predictions, options);
  evaluation.metrics = { ...evaluation.metrics, deflated_sharpe: deflated, deflated_sharpe_details: details };
  evaluation.objectives = { ...evaluation.objectives, deflated_sharpe: safeNumber(deflated) };
}

export class DiscoveryEngine {
  constructor({
    store = null,
    dbPath = 'data/research.db',
    registry = null,
    config = {},
    codeCommit = null,
    clock = null,
  } = {}) {
    this.store = store || new ResearchStore(dbPath, { clock });
    this.ownsStore = !store;
    this.registry = registry || createStandardFeatureRegistry();
    this.config = mergeConfig(DEFAULT_DISCOVERY_CONFIG, config);
    this.codeCommit = codeCommit;
    this.featureCache = new FeatureCache({ maxEntries: this.config.featureCacheEntries || 20000 });
    this.runId = null;
  }

  close() {
    if (this.ownsStore) this.store.close();
  }

  prepareDataset(bars, {
    datasetName = this.config.datasetName,
    source = 'unknown',
    currency = null,
    timeframe = '1d',
    duplicatePolicy = 'last',
    featureIds = null,
    crossSectional = [],
    interactions = [],
  } = {}) {
    const normalized = normalizeBars(bars, { source, currency, timeframe, duplicatePolicy, datasetName });
    if (!normalized.bars.length) throw new RangeError('No valid bar after quality control.');
    const coverage = coverageReport(normalized.bars);
    const maxHorizon = Math.max(10, this.config.target.horizon || 1);
    const dataset = buildFeatureDataset(normalized.bars, {
      registry: this.registry,
      featureIds,
      horizons: Array.from({ length: maxHorizon }, (_, index) => index + 1),
      crossSectional,
      interactions,
      datasetHash: normalized.datasetHash,
      cache: this.featureCache,
      // La cible doit être celle que le portefeuille peut réellement capter :
      // signal à la clôture t, entrée à t + executionLag.
      executionLag: this.config.costs.executionLag ?? 0,
    });
    const withHoldout = assignFinalHoldout(dataset, this.config.holdout);
    const validationConfig = this.config.validation || {};
    const withWindows = validationConfig.windowFraction > 0
      ? assignValidationWindow(withHoldout, {
        fraction: validationConfig.windowFraction,
        minDates: validationConfig.windowMinDates ?? 20,
      })
      : withHoldout;
    this.store.saveDataset({
      id: normalized.datasetId,
      hash: normalized.datasetHash,
      name: datasetName,
      rows: normalized.bars.length,
      symbols: dataset.symbols.length,
      startDate: normalized.quality.start_date,
      endDate: normalized.quality.end_date,
      quality: normalized.quality,
      schema: {
        features: this.registry.manifest(),
        coverage,
        summary: panelSummary(normalized.bars),
        execution_lag: withWindows.executionLag,
        validation_window: withWindows.validation || null,
      },
    });
    this.store.saveFeatures(this.registry.list());
    return {
      dataset: withWindows,
      bars: normalized.bars,
      barsBySymbol: new Map([...Map.groupBy(normalized.bars, (bar) => bar.symbol)].map(([symbol, rows]) => [symbol, rows.slice().sort((a, b) => a.date.localeCompare(b.date))])),
      quality: normalized.quality,
      coverage,
      datasetId: normalized.datasetId,
      datasetHash: normalized.datasetHash,
    };
  }

  createEvaluator(prepared, overrides = {}) {
    const datasetLag = prepared.dataset.executionLag ?? 0;
    const overrideLag = overrides.costConfig?.executionLag;
    if (overrideLag !== undefined && overrideLag !== datasetLag) {
      throw new RangeError(`executionLag=${overrideLag} is incompatible with the dataset targets (executionLag=${datasetLag}). Rebuild the dataset rather than mix two conventions.`);
    }
    return new DiscoveryEvaluator({
      dataset: prepared.dataset,
      barsBySymbol: prepared.barsBySymbol,
      registry: this.registry,
      featureIds: this.registry.list().map((definition) => definition.id),
      searchConfig: { ...this.config.search, ...overrides.searchConfig },
      portfolioConfig: { ...this.config.portfolio, ...overrides.portfolioConfig },
      costConfig: { ...this.config.costs, ...overrides.costConfig, executionLag: datasetLag },
      seed: this.config.seed,
    });
  }

  searchFolds(dataset) {
    return panelWalkForwardSplits(dataset, {
      folds: this.config.search.folds,
      horizon: this.config.target.horizon,
      embargo: this.config.search.embargo,
      minTrainDates: this.config.search.minTrainDates,
      trainWindowDates: this.config.search.trainWindowDates,
      // La recherche s'arrête avant la fenêtre de validation indépendante.
      holdoutStart: dataset.validation?.start_date || dataset.holdout?.start_date,
    });
  }

  independentFolds(dataset, horizon) {
    return panelWalkForwardSplits(dataset, {
      folds: this.config.validation.folds,
      horizon,
      embargo: this.config.validation.embargo,
      minTrainDates: this.config.validation.minTrainDates,
      trainWindowDates: this.config.validation.trainWindowDates,
      holdoutStart: dataset.holdout?.start_date,
      // Les plis de validation ne testent que la fenêtre réservée, jamais les
      // dates ayant servi à générer/sélectionner les candidats.
      testStartDate: dataset.validation?.start_date || null,
    });
  }

  generateCandidates({ registry = this.registry, config = this.config, proposals = [] } = {}) {
    const space = createDiscoverySearchSpace({ modelTypes: config.search.modelTypes });
    const random = seededRandom(config.seed);
    const candidates = baselineCandidates(registry, { seed: config.seed, searchConfig: config.search });
    const seen = new Set(candidates.map((candidate) => configHash(candidate)));
    for (const proposal of proposals) {
      const candidate = proposal.kind === 'model_candidate' ? proposal : candidateFromPoint(space.normalize(proposal), registry, { seed: config.seed, searchConfig: config.search });
      const hash = configHash(candidate);
      if (!seen.has(hash)) { candidates.push(candidate); seen.add(hash); }
    }
    let attempts = 0;
    const target = Math.max(1, config.search.budget);
    while (candidates.length < target && attempts < target * 200) {
      attempts += 1;
      const point = space.sample(random);
      const candidate = candidateFromPoint(point, registry, { seed: config.seed, searchConfig: config.search });
      const hash = configHash(candidate);
      if (seen.has(hash)) continue;
      seen.add(hash);
      candidates.push(candidate);
    }
    return { candidates: candidates.slice(0, target), generatedAttempts: attempts, space };
  }

  topFractionOf(candidate) { return candidate.portfolio?.topFraction ?? this.config.portfolio?.topFraction ?? 0.2; }

  experimentFor(candidate, datasetId, stage, resource) {
    const hash = candidateHashFor(datasetId, candidate, this.config);
    const hypothesis = hypothesisForCandidate(candidate);
    const existing = this.store.findByCandidateHash(datasetId, hash, stage);
    if (existing) return { experiment: existing, hash, resumed: true };
    const createdHypothesis = this.store.createHypothesis({ ...hypothesis, searchSpaceVersion: this.registry.version });
    const created = this.store.createExperiment({
      hypothesisId: createdHypothesis.id,
      datasetId,
      candidateHash: hash,
      config: candidate,
      seed: candidate.seed ?? this.config.seed,
      stage,
      resource,
      codeCommit: this.codeCommit,
    });
    return { experiment: created.experiment, hash, resumed: false };
  }

  artifactPath(experimentId) {
    return path.join(this.config.artifactsDir, `${experimentId}.json`);
  }

  writeArtifact(experimentId, payload) {
    const filePath = this.artifactPath(experimentId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const text = `${JSON.stringify(artifactSafe(payload), null, 2)}\n`;
    fs.writeFileSync(filePath, text);
    const digest = sha256(text);
    this.store.saveArtifact({
      experimentId,
      kind: 'evaluation',
      path: filePath,
      sha256: digest,
      bytes: Buffer.byteLength(text),
    });
    return { path: filePath, sha256: digest, bytes: Buffer.byteLength(text) };
  }

  async evaluateAndRecord({ candidate, datasetId, stage, resource, evaluator, folds, horizon, field, runPortfolio = true, trialSharpes = null, trialCount = null }) {
    const { experiment, resumed } = this.experimentFor(candidate, datasetId, stage, resource);
    if (resumed && ['completed', 'validated', 'rejected', 'pruned'].includes(experiment.status)) {
      const artifactFile = this.artifactPath(experiment.id);
      let artifact = null;
      if (fs.existsSync(artifactFile)) {
        try { artifact = JSON.parse(fs.readFileSync(artifactFile, 'utf8')); } catch { artifact = null; }
      }
      const stored = experiment.metrics || {};
      // The validation needs the forecasts, which are in the file: without it, the candidate is evaluated again.
      if (artifact || stage !== 'independent') return {
        candidate,
        experimentId: experiment.id,
        status: experiment.status,
        resumed: true,
        score: experiment.metrics?.score ?? -1e9,
        metrics: stored,
        objectives: experiment.objectives,
        validation: experiment.validation,
        evaluation: artifact ? {
          status: 'ok',
          score: artifact.score ?? stored.score ?? -1e9,
          metrics: artifact.metrics,
          objectives: artifact.objectives,
          predictions: artifact.predictions || [],
          fold_results: artifact.fold_results || [],
          failures: artifact.failures || [],
          model_complexity: stored.model_complexity ?? null,
          horizon: stored.horizon,
          field: stored.field,
          resource: experiment.resource,
        } : null,
      };
    }
    this.store.markLaunched(experiment.id, { resource, codeCommit: this.codeCommit });
    try {
      const options = { folds, resource, horizon, field, runPortfolio, trialSharpes, trialCount };
      // P4-9 : calcul pur réparti sur le pool pour l'étape de recherche ; écritures toujours ici.
      const evaluation = this.evaluatorPool && stage.startsWith('search:')
        ? await this.evaluatorPool.evaluate(candidate, options)
        : evaluator.evaluate(candidate, options);
      const stored = resultForStore(evaluation);
      this.store.markCompleted(experiment.id, {
        metrics: stored,
        objectives: stored.objectives || {},
        validation: { stage, resource_level: evaluation.resource_level },
        resource,
      });
      const artifact = this.writeArtifact(experiment.id, {
        experiment_id: experiment.id,
        dataset_id: datasetId,
        stage,
        candidate,
        metrics: compactMetrics(evaluation.metrics),
        objectives: compactObjectives(evaluation.objectives),
        fold_results: evaluation.fold_results,
        predictions: evaluation.predictions,
        portfolio_metrics: evaluation.portfolio ? compactMetrics(evaluation.portfolio.result.metrics) : null,
        methodology: evaluation.portfolio?.result.methodology || null,
        score: evaluation.score,
      });
      return {
        candidate,
        experimentId: experiment.id,
        status: 'completed',
        resumed: false,
        evaluation,
        score: evaluation.score,
        metrics: stored,
        objectives: stored.objectives,
        artifact,
      };
    } catch (error) {
      this.store.markFailed(experiment.id, error);
      return {
        candidate,
        experimentId: experiment.id,
        status: 'failed',
        resumed: false,
        error: String(error?.message || error),
        score: -1e9,
        metrics: null,
        objectives: null,
      };
    }
  }

  async runSearch({ prepared, evaluator, folds = null, generated = null, candidates = null, runId = null, proposals = [] }) {
    const datasetId = prepared.datasetId;
    const candidateSet = generated || (candidates ? { candidates, generatedAttempts: 0, space: createDiscoverySearchSpace() } : this.generateCandidates({ proposals }));
    const candidateList = candidateSet.candidates;
    const stageFor = (resource) => `search:r${resource}`;
    const foldCache = new Map();
    const foldsFor = (horizon) => {
      if (!foldCache.has(horizon)) {
        foldCache.set(horizon, folds && horizon === this.config.target.horizon
          ? folds
          : panelWalkForwardSplits(prepared.dataset, {
            folds: this.config.search.folds,
            horizon,
            embargo: this.config.search.embargo,
            minTrainDates: this.config.search.minTrainDates,
            trainWindowDates: this.config.search.trainWindowDates,
            holdoutStart: prepared.dataset.validation?.start_date || prepared.dataset.holdout?.start_date,
          }));
      }
      return foldCache.get(horizon);
    };
    const results = [];
    const record = async (candidate, resource) => {
      const horizon = candidate.target?.horizon || this.config.target.horizon;
      const result = await this.evaluateAndRecord({
        candidate,
        datasetId,
        stage: stageFor(resource),
        resource,
        evaluator,
        folds: foldsFor(horizon),
        horizon,
        field: candidate.target?.field || this.config.target.field,
      });
      results.push(result);
      if (runId) {
        this.store.saveCheckpoint(runId, `candidate:${configHash(candidate)}`, {
          stage: stageFor(resource), resource, status: result.status, experimentId: result.experimentId, score: result.score,
        });
      }
      return result;
    };

    let searchResult;
    if (this.config.search.method === 'nsga2') {
      searchResult = await nsga2({
        space: candidateSet.space,
        directions: OBJECTIVE_DIRECTIONS,
        populationSize: this.config.search.populationSize,
        generations: this.config.search.generations,
        seed: this.config.seed,
        initialConfigs: candidateList.slice(0, this.config.search.populationSize).map((candidate) => {
          const point = candidateSet.space.sample(seededRandom(`${this.config.seed}|${configHash(candidate)}`));
          return point;
        }),
        evaluate: async (config) => {
          const candidate = candidateFromPoint(config, this.registry, { seed: this.config.seed, searchConfig: this.config.search });
          const result = await record(candidate, this.config.search.maxResource);
          if (result.status === 'failed' || !result.objectives) return { objectives: {}, score: -1e9, metrics: null };
          return { objectives: result.objectives, score: result.score, metrics: result.metrics };
        },
      });
    } else if (this.config.search.method === 'random') {
      searchResult = await randomSearch({
        space: candidateSet.space,
        budget: candidateList.length,
        seed: this.config.seed,
        evaluate: async (config) => {
          const candidate = candidateFromPoint(config, this.registry, { seed: this.config.seed, searchConfig: this.config.search });
          const result = await record(candidate, this.config.search.maxResource);
          return { score: result.score, objectives: result.objectives, status: result.status };
        },
      });
    } else {
      searchResult = await successiveHalving({
        candidates: candidateList,
        minResource: this.config.search.minResource,
        maxResource: this.config.search.maxResource,
        reductionFactor: this.config.search.reductionFactor,
        direction: 'maximize',
        scoreKey: 'score',
        evaluate: async (candidate, resource) => record(candidate, resource),
        concurrency: this.evaluatorPool ? this.config.search.workers : 1,
        onRung: async ({ resource, pruned }) => {
          for (const item of pruned) {
            const experimentId = item.result?.experimentId;
            if (experimentId) this.store.markPruned(experimentId, { resource, reason: 'successive_halving' });
          }
        },
      });
    }
    if (runId) this.store.saveCheckpoint(runId, 'search', { status: 'completed', generated: candidateList.length, evaluations: results.length });
    return { generated: candidateSet, searchResult, results };
  }

  collectSearchRecords(datasetId) {
    const experiments = this.store.listExperiments({ stage: `search:r${this.config.search.maxResource}`, limit: 100000 });
    const records = [];
    for (const experiment of experiments) {
      if (!['completed', 'validated', 'rejected'].includes(experiment.status)) continue;
      if (experiment.dataset_id !== datasetId) continue;
      const metrics = experiment.metrics || {};
      const evaluation = { score: metrics.score ?? -1e9, objectives: experiment.objectives || metrics.objectives || {}, metrics: metrics.metrics || metrics };
      records.push(objectiveRecord(experiment.config, evaluation, {
        experimentId: experiment.id,
        candidateHash: experiment.candidate_hash,
        experiment,
      }));
    }
    return records;
  }

  /**
   * Distribution des essais de recherche pour le DSR. Les candidats élagués
   * comptent aussi : les retirer du nombre d'essais ou de la dispersion
   * sous-estimerait le maximum attendu sous l'hypothèse nulle.
   */
  searchTrialStatistics(datasetId) {
    const experiments = this.store.listExperiments({ limit: 100000 })
      .filter((experiment) => experiment.dataset_id === datasetId && String(experiment.stage).startsWith('search:'));
    const trialSharpes = [];
    for (const experiment of experiments) {
      const candidates = [
        // Not the Sharpe of the portfolio, which was read when this one was missing: it is annualised, some sixteen times larger.
        experiment.objectives?.long_short_sharpe,
        experiment.metrics?.objectives?.long_short_sharpe,
        experiment.metrics?.metrics?.quantile_long_short_sharpe,
      ];
      const value = candidates.find((item) => Number.isFinite(item));
      // Returns of ten days have a ratio about three times larger than those of one: brought back to one day, to be compared.
      if (Number.isFinite(value)) trialSharpes.push(value / Math.sqrt(experiment.metrics?.horizon || 1));
    }
    return { trialCount: this.store.countSearchTrials(datasetId), dailyTrialSharpes: trialSharpes };
  }

  async runIndependentValidation({ prepared, evaluator, candidateRecords, runId = null }) {
    const datasetId = prepared.datasetId;
    const validationConfig = this.config.validation;
    const { trialCount, dailyTrialSharpes } = this.searchTrialStatistics(datasetId);
    const selected = candidateRecords.slice(0, validationConfig.maxCandidates);
    const evaluations = [];
    for (const record of selected) {
      const candidate = record.candidate;
      const horizon = candidate.target?.horizon || this.config.target.horizon;
      const trialSharpes = dailyTrialSharpes.map((value) => value * Math.sqrt(horizon));
      const folds = this.independentFolds(prepared.dataset, horizon);
      for (const fold of folds) {
        const integrity = assertSplitIntegrity(fold, prepared.dataset, horizon);
        if (!integrity.clean) throw new Error(`Leakage detected in validation fold ${fold.fold}: stopping.`);
      }
      const result = await this.evaluateAndRecord({
        candidate,
        datasetId,
        stage: 'independent',
        resource: this.config.search.maxResource,
        evaluator,
        folds,
        horizon,
        field: candidate.target?.field || this.config.target.field,
        runPortfolio: true,
        trialSharpes,
        trialCount,
      });
      if (result.resumed && result.evaluation) judgeAgain(result.evaluation, { horizon, topFraction: this.topFractionOf(candidate), trialSharpes, trialCount });
      evaluations.push({ ...result, horizon, parent: record });
    }
    // Those already done by an earlier run on the same base count as the others: left out, they were called failures, and the correction for multiple tests covered fewer of them.
    const completed = evaluations.filter((item) => ['completed', 'validated', 'rejected'].includes(item.status) && item.evaluation);
    const pValues = completed.map((item) => item.evaluation.metrics.p_value);
    const fdr = falseDiscoveryRate(pValues, { alpha: validationConfig.fdrAlpha, method: validationConfig.fdrMethod });
    completed.forEach((item, index) => {
      item.fdr = fdr.results[index];
    });
    const { pbo, realityCheck, spa } = familyTests(completed, this.config.seed);
    const validated = [];
    for (const item of completed) {
      const metrics = item.evaluation.metrics;
      const objectives = item.evaluation.objectives;
      const qValue = item.fdr?.q_value ?? null;
      const checks = independentValidationChecks({ metrics, objectives, fdr: item.fdr, pbo, realityCheck, validationConfig });
      const passed = Object.values(checks).every(Boolean);
      const validation = {
        protocol: 'independent_walk_forward',
        folds: validationConfig.folds,
        embargo: validationConfig.embargo,
        trial_count: trialCount,
        q_value: qValue,
        fdr_method: validationConfig.fdrMethod,
        checks,
        window_too_short: metrics.window_too_short === true,
        pbo: pbo ? { pbo: pbo.pbo, combinations: pbo.combinations, interpretation: pbo.interpretation } : null,
        reality_check: realityCheck ? { p_value: realityCheck.p_value, significant_at_95: realityCheck.significant_at_95 } : null,
        superior_predictive_ability: spa ? { p_value: spa.p_value ?? null, informative_only: true } : null,
        checks_computable: { pbo: Number.isFinite(pbo?.pbo), reality_check: Number.isFinite(realityCheck?.p_value), required: validationConfig.requireComputableChecks === true },
        decision: passed ? 'validated' : 'rejected',
      };
      const experiment = this.store.getExperiment(item.experimentId);
      this.store.markCompleted(item.experimentId, {
        metrics: experiment.metrics || {},
        objectives: experiment.objectives || {},
        validation,
        resource: this.config.search.maxResource,
      });
      this.store.setStatus(item.experimentId, passed ? 'validated' : 'rejected', { checks, q_value: qValue });
      if (passed) validated.push({ ...item, validation });
      const position = evaluations.findIndex((entry) => entry.experimentId === item.experimentId);
      if (position >= 0) evaluations[position] = { ...item, validation };
    }
    if (runId) this.store.saveCheckpoint(runId, 'independent_validation', { status: 'completed', tested: completed.length, validated: validated.length });
    return { tested: completed.length, failed: evaluations.length - completed.length, validated, evaluations, fdr, pbo, realityCheck, spa, trialCount };
  }

  async evaluateFinalHoldout({ prepared, evaluator, candidate, candidateId = null }) {
    const datasetId = prepared.datasetId;
    const hash = candidateHashFor(datasetId, candidate, this.config);
    const independent = this.store.findByCandidateHash(datasetId, hash, 'independent');
    if (!independent || independent.status !== 'validated') {
      throw new Error('The final holdout is reserved for a candidate that passed independent validation.');
    }
    const vault = new HoldoutVault(this.store, datasetId, { maxEvaluations: 1 });
    const holdout = prepared.dataset.holdout;
    const horizon = candidate.target?.horizon || this.config.target.horizon;
    const field = candidate.target?.field || this.config.target.field;
    const { trialCount, dailyTrialSharpes } = this.searchTrialStatistics(datasetId);
    const trialSharpes = dailyTrialSharpes.map((value) => value * Math.sqrt(horizon));
    const fold = {
      fold: 0,
      train: purgedDevelopmentIndices(prepared.dataset, horizon, holdout.start_date, this.config.holdout.embargo ?? 0),
      test: prepared.dataset.holdoutIndices,
      train_dates: [],
      test_dates: holdout.dates,
      purged: 0,
      embargoed: 0,
    };
    fold.train_dates = [...new Set(fold.train.map((index) => prepared.dataset.rows[index].date))].sort();
    const result = vault.evaluateOnce({
      candidateId: candidateId || independent.id,
      evaluator: () => {
        const evaluation = evaluator.evaluate(candidate, {
          folds: [fold],
          resource: this.config.search.maxResource,
          horizon,
          field,
          runPortfolio: true,
          trialSharpes,
          trialCount,
        });
        const stored = resultForStore(evaluation);
        const experiment = this.store.createExperiment({
          hypothesisId: independent.hypothesis_id,
          datasetId,
          candidateHash: hash,
          config: candidate,
          seed: candidate.seed ?? this.config.seed,
          stage: 'holdout',
          resource: this.config.search.maxResource,
          parentId: independent.id,
          codeCommit: this.codeCommit,
        });
        this.store.markLaunched(experiment.id, { resource: this.config.search.maxResource, codeCommit: this.codeCommit });
        this.store.markCompleted(experiment.id, {
          metrics: stored,
          objectives: stored.objectives || {},
          validation: { protocol: 'untouched_final_holdout', parent: independent.id, start_date: holdout.start_date, end_date: holdout.end_date },
          resource: this.config.search.maxResource,
        });
        this.store.setStatus(experiment.id, evaluation.metrics.rank_ic > 0 ? 'validated' : 'rejected', { holdout: true });
        const artifact = this.writeArtifact(experiment.id, {
          experiment_id: experiment.id,
          dataset_id: datasetId,
          stage: 'holdout',
          candidate,
          metrics: compactMetrics(evaluation.metrics),
          objectives: compactObjectives(evaluation.objectives),
          fold_results: evaluation.fold_results,
          predictions: evaluation.predictions,
          portfolio_metrics: evaluation.portfolio ? compactMetrics(evaluation.portfolio.result.metrics) : null,
        });
        return { evaluation, experimentId: experiment.id, artifact };
      },
    });
    return result;
  }

  summary(datasetId, runId = null) {
    const counts = this.store.countByStatus(datasetId);
    const events = this.store.countEvents();
    const candidates = this.store.listCandidates(datasetId);
    const experiments = this.store.listExperiments({ limit: 100000 }).filter((item) => item.dataset_id === datasetId);
    const validated = experiments.filter((item) => item.stage === 'independent' && item.status === 'validated');
    const holdout = this.store.getHoldoutAccess(datasetId);
    return {
      run_id: runId,
      dataset_id: datasetId,
      generated_candidates: candidates.length,
      experiments_total: experiments.length,
      status_counts: counts,
      event_counts: events,
      completed: (counts.completed || 0),
      pruned: counts.pruned || 0,
      failed: counts.failed || 0,
      initial_screen_passes: this.countScreenPasses(experiments),
      independently_validated: validated.length,
      holdout_locked: Boolean(holdout),
      holdout_access: holdout,
      run: runId ? this.store.getRun(runId) : (this.store.listRuns(datasetId).at(-1) || null),
    };
  }

  countScreenPasses(experiments) {
    const screen = this.config.search.screen;
    return experiments.filter((experiment) => {
      if (experiment.stage !== `search:r${this.config.search.maxResource}`) return false;
      if (!['completed', 'validated', 'rejected'].includes(experiment.status)) return false;
      const metrics = experiment.metrics?.metrics || experiment.metrics || {};
      return (metrics.n ?? 0) >= screen.minPredictions
        && (metrics.rank_ic ?? -Infinity) > screen.minRankIc
        && (metrics.p_value ?? Infinity) <= screen.maxPValue
        && (metrics.fold_sign_consistency ?? 0) >= screen.minFoldConsistency;
    }).length;
  }

  async run(args = {}) {
    // P4-9 : pool optionnel (search.workers > 1), toujours arrêté en fin de run, même en cas d'erreur.
    const workers = Number(this.config.search.workers || 1);
    if (Number.isInteger(workers) && workers > 1 && Array.isArray(args.bars)) {
      this.evaluatorPool = new EvaluatorPool({ size: workers, config: this.config, bars: args.bars, dataset: args.dataset || {} });
    }
    try {
      return await this.#runInner(args);
    } finally {
      if (this.evaluatorPool) {
        await this.evaluatorPool.close();
        this.evaluatorPool = null;
      }
    }
  }

  async #runInner({ bars, dataset = {}, runId = null, proposals = [], finalHoldout = null } = {}) {
    const started = Date.now();
    const prepared = this.prepareDataset(bars, dataset);
    const id = runId || stableId('run', {
      dataset: prepared.datasetId,
      seed: this.config.seed,
      config: this.config,
      codeCommit: this.codeCommit,
    });
    this.runId = id;
    this.store.createRun({
      id,
      datasetId: prepared.datasetId,
      config: this.config,
      codeCommit: this.codeCommit,
      status: 'running',
    });
    this.store.saveCheckpoint(id, 'dataset', {
      id: prepared.datasetId,
      hash: prepared.datasetHash,
      rows: prepared.bars.length,
      symbols: prepared.dataset.symbols.length,
      holdout: prepared.dataset.holdout,
      quality_status: prepared.quality.status,
    });
    const evaluator = this.createEvaluator(prepared);
    const generated = this.generateCandidates({ proposals });
    const horizons = [...new Set([this.config.target.horizon, ...generated.candidates.map((candidate) => candidate.target?.horizon || 1)])];
    const splitChecks = [];
    for (const horizon of horizons) {
      const folds = panelWalkForwardSplits(prepared.dataset, {
        folds: this.config.search.folds,
        horizon,
        embargo: this.config.search.embargo,
        minTrainDates: this.config.search.minTrainDates,
        trainWindowDates: this.config.search.trainWindowDates,
        holdoutStart: prepared.dataset.validation?.start_date || prepared.dataset.holdout?.start_date,
      });
      for (const fold of folds) splitChecks.push({ horizon, fold: fold.fold, ...assertSplitIntegrity(fold, prepared.dataset, horizon) });
    }
    if (splitChecks.some((check) => !check.clean)) throw new Error('Leakage detected in the research splits: stopping before experimentation.');
    const search = await this.runSearch({ prepared, evaluator, generated, runId: id });
    const records = this.collectSearchRecords(prepared.datasetId);
    const pareto = records.length ? records.filter((record, index) => !records.some((other, otherIndex) => otherIndex !== index
      && Object.entries(OBJECTIVE_DIRECTIONS).every(([name, direction]) => direction === 'min'
        ? other.objectives[name] <= record.objectives[name]
        : other.objectives[name] >= record.objectives[name])
      && Object.entries(OBJECTIVE_DIRECTIONS).some(([name, direction]) => direction === 'min'
        ? other.objectives[name] < record.objectives[name]
        : other.objectives[name] > record.objectives[name]))) : [];
    const ranked = (pareto.length ? pareto : records).slice().sort((left, right) => right.score - left.score);
    let validation = null;
    if (ranked.length) {
      validation = await this.runIndependentValidation({ prepared, evaluator, candidateRecords: ranked, runId: id });
    }
    let holdoutResult = null;
    const allowHoldout = finalHoldout ?? this.config.finalHoldout;
    if (allowHoldout && validation?.validated.length) {
      const best = validation.validated[0];
      holdoutResult = await this.evaluateFinalHoldout({ prepared, evaluator, candidate: best.candidate, candidateId: best.experimentId });
    }
    const summary = {
      ...this.summary(prepared.datasetId, id),
      duration_ms: Date.now() - started,
      execution_lag: prepared.dataset.executionLag ?? 0,
      search_window: prepared.dataset.searchDates?.length ? {
        start_date: prepared.dataset.searchDates[0],
        end_date: prepared.dataset.searchDates.at(-1),
        dates: prepared.dataset.searchDates.length,
      } : null,
      validation_window: prepared.dataset.validation || null,
      search: {
        method: this.config.search.method,
        generated_candidates: search.generated.candidates.length,
        generation_attempts: search.generated.generatedAttempts,
        evaluations: search.results.length,
        fold_checks: splitChecks,
        pareto_size: pareto.length,
        pareto: ranked.slice(0, 20).map((record) => ({
          candidate: record.candidate,
          objectives: record.objectives,
          score: record.score,
        })),
      },
      independent_validation: validation ? {
        tested: validation.tested,
        failed: validation.failed,
        validated: validation.validated.length,
        trial_count: validation.trialCount,
        fdr: { method: validation.fdr.method, tested: validation.fdr.tested, rejected: validation.fdr.rejected },
        pbo: validation.pbo ? { pbo: validation.pbo.pbo, combinations: validation.pbo.combinations, interpretation: validation.pbo.interpretation } : null,
        reality_check: validation.realityCheck ? { p_value: validation.realityCheck.p_value, significant_at_95: validation.realityCheck.significant_at_95 } : null,
        superior_predictive_ability: validation.spa ? { p_value: validation.spa.p_value ?? null, informative_only: true } : null,
        evaluations: validation.evaluations.map((item) => ({
          experiment_id: item.experimentId,
          candidate: item.candidate,
          status: item.status,
          decision: item.validation?.decision || null,
          q_value: item.fdr?.q_value ?? null,
          checks: item.validation?.checks || null,
          window_too_short: item.validation?.window_too_short ?? false,
          rank_ic: item.evaluation?.metrics.rank_ic ?? null,
          p_value: item.evaluation?.metrics.p_value ?? null,
          portfolio_sharpe: item.evaluation?.objectives.portfolio_sharpe ?? null,
          deflated_sharpe: item.evaluation?.metrics.deflated_sharpe ?? null,
        })),
      } : null,
      final_holdout: holdoutResult ? {
        experiment_id: holdoutResult.experimentId,
        rank_ic: holdoutResult.evaluation.metrics.rank_ic,
        p_value: holdoutResult.evaluation.metrics.p_value,
        portfolio_sharpe: holdoutResult.evaluation.objectives.portfolio_sharpe,
        total_return_pct: holdoutResult.evaluation.objectives.total_return_pct,
        artifact: holdoutResult.artifact,
      } : null,
    };
    this.store.updateRun(id, { status: 'completed', summary });
    this.store.saveCheckpoint(id, 'summary', summary);
    return { runId: id, prepared, evaluator, search, pareto, validation, holdout: holdoutResult, summary };
  }
}

export { mergeConfig };
