/**
 * Évaluateur walk-forward partagé par toutes les étapes de recherche.
 *
 * Invariants :
 * - les variables, la sélection et le modèle sont ajustés sur le train du pli ;
 * - le test ne contient que des dates postérieures, avec purge des étiquettes
 *   qui chevauchent le début du test et embargo configurable ;
 * - le portefeuille n'utilise que les prévisions hors échantillon ;
 * - un cache mutualise les calculs indépendants du candidat (cibles, tests
 *   univariés, matrices) sans jamais partager d'ajustement entre train et test.
 *
 * @module engine/discovery/evaluator
 */

import { createModel } from './models.js';
import { SymbolicModel } from './symbolic.js';
import { labelVector, selectFromFeatureTests, univariateFeatureTest } from './featureSelection.js';
import { evaluatePredictions } from './validation.js';
import { runBacktest, scoresToTargetWeights, costScenarios } from './backtest.js';
import { mean } from '../statistics.js';
import { stableId, standardDeviationDdof } from './canonical.js';
import { extremes } from './ties.js';

/**
 * Plafonds distincts par cache : les matrices sont volumineuses (n × d) et
 * restent peu nombreuses, tandis que les tests univariés sont petits et
 * nombreux (variables × plis). Un plafond commun provoquait un thrashing du
 * cache de criblage dès 256 entrées.
 */
const CACHE_LIMITS = Object.freeze({
  targets: 32,
  eligible: 512,
  selection: 512,
  univariate: 8192,
  matrix: 16,
});

function finite(value) {
  return Number.isFinite(value) ? value : null;
}

function boundedCacheSet(map, key, value, limit = 256) {
  if (map.size >= limit) map.delete(map.keys().next().value);
  map.set(key, value);
  return value;
}

function uniqueSorted(values) {
  return [...new Set(values)].sort();
}

/**
 * Days of the market: those on which at least half of the stocks alive that day are quoted. The days shared by all the stocks were used before: one stock that had stopped, or arrived late, took
 * them all away (527 stocks of Paris over ten years share none), and every candidate was rejected without a word.
 */
export function marketDays(barsBySymbol) {
  const series = barsBySymbol instanceof Map ? [...barsBySymbol.values()] : Object.values(barsBySymbol || {});
  const [quoted, arrivals, departures] = [new Map(), new Map(), new Map()]; const add = (map, date) => map.set(date, (map.get(date) ?? 0) + 1);
  for (const rows of series) {
    if (!rows.length) continue;
    for (const { date } of rows) add(quoted, date);
    add(arrivals, rows.reduce((first, { date }) => (date < first ? date : first), rows[0].date));
    add(departures, rows.reduce((last, { date }) => (date > last ? date : last), rows[0].date));
  }
  let alive = 0;
  return [...quoted.keys()].sort().filter((date) => {
    alive += arrivals.get(date) ?? 0; const open = quoted.get(date) * 2 >= alive; alive -= departures.get(date) ?? 0;
    return open;
  });
}

function dateMapForBars(barsBySymbol) {
  const entries = barsBySymbol instanceof Map ? [...barsBySymbol.entries()] : Object.entries(barsBySymbol || {});
  return new Map(entries.map(([symbol, rows]) => [symbol, new Map(rows.map((row) => [row.date, row]))]));
}

/** Retire les lignes de développement dont l'étiquette touche le holdout. */
export function purgedDevelopmentIndices(dataset, horizon, holdoutStart, embargo = 0) {
  const dateIndex = new Map(dataset.dates.map((date, index) => [date, index]));
  const startIndex = dateIndex.get(holdoutStart);
  if (!Number.isFinite(startIndex)) throw new RangeError(`Unknown holdout date: ${holdoutStart}`);
  const lastAllowed = startIndex - Math.max(0, embargo) - 1;
  const result = [];
  for (let index = 0; index < dataset.rows.length; index += 1) {
    const row = dataset.rows[index];
    if (row.date >= holdoutStart) continue;
    if (row.date_index > lastAllowed) continue;
    const label = row.labels?.[`h${horizon}`];
    if (!label || !Number.isFinite(dateIndex.get(label.end_date))) continue;
    if (dateIndex.get(label.end_date) >= startIndex) continue;
    result.push(index);
  }
  return result;
}

/** The mode that buys the best and sells the worst short is never long only: its sales were wiped out before, and only half of it was measured. */
const isLongOnly = ({ mode, longOnly }) => (mode === 'long_short' ? false : longOnly ?? true);

export class DiscoveryEvaluator {
  constructor({
    dataset,
    barsBySymbol,
    registry,
    featureIds = null,
    searchConfig = {},
    portfolioConfig = {},
    costConfig = {},
    seed = 1,
  }) {
    this.dataset = dataset;
    this.barsBySymbol = barsBySymbol;
    this.registry = registry;
    this.featureIds = featureIds || dataset.featureIds;
    this.searchConfig = searchConfig;
    this.portfolioConfig = portfolioConfig;
    this.costConfig = costConfig;
    this.seed = seed;
    this.targetsCache = new Map();
    this.eligibleCache = new Map();
    this.matrixCache = new Map();
    this.featureSelectionCache = new Map();
    this.univariateCache = new Map();
    this.marketDays = marketDays(barsBySymbol);
    this.barsByDate = dateMapForBars(barsBySymbol);
    this.stats = { target_cache_hits: 0, target_cache_misses: 0, diagnostics_cache_hits: 0, diagnostics_cache_misses: 0, selection_cache_hits: 0, selection_cache_misses: 0, matrix_cache_hits: 0, matrix_cache_misses: 0 };
  }

  targets(horizon, field = 'value') {
    const key = `${horizon}|${field}`;
    if (this.targetsCache.has(key)) { this.stats.target_cache_hits += 1; return this.targetsCache.get(key); }
    this.stats.target_cache_misses += 1;
    return boundedCacheSet(this.targetsCache, key, labelVector(this.dataset, horizon, field), CACHE_LIMITS.targets);
  }

  resourcePlan(resource) {
    const maxResource = this.searchConfig.maxResource ?? 3;
    const folds = this.searchConfig.folds ?? 3;
    if (resource >= maxResource) return { level: 'full', folds, trainRowCap: null };
    if (resource <= (this.searchConfig.minResource ?? 1)) {
      return { level: 'low', folds: Math.min(1, folds), trainRowCap: this.searchConfig.lowResourceRows ?? 600 };
    }
    return { level: 'medium', folds: Math.max(1, Math.ceil(folds / 2)), trainRowCap: this.searchConfig.mediumResourceRows ?? 1800 };
  }

  /**
   * Tests univariés mémorisés par (pli, variable), et non par liste de
   * variables : deux candidats qui partagent une partie de leur pool ne
   * recalculent pas les mêmes tests. Le coût de criblage devient payé une
   * fois par pli et par variable sur l'ensemble d'une campagne.
   */
  univariateTestFor({ fold, foldIndex, horizon, field, featureId, selection, resource }) {
    const plan = this.resourcePlan(resource);
    const foldKey = stableId('fold', {
      index: foldIndex,
      n: fold.train.length,
      first: fold.train[0] ?? null,
      last: fold.train.at(-1) ?? null,
      testStart: fold.test_start ?? null,
    });
    const key = stableId('univariate', {
      fold: foldKey,
      horizon,
      field,
      featureId,
      method: selection.method || 'spearman',
      minCrossSection: selection.minCrossSection ?? 4,
      hacLag: selection.hacLag ?? 3,
      resource: plan.level,
    });
    const cached = this.univariateCache.get(key);
    if (cached) {
      this.stats.diagnostics_cache_hits += 1;
      return cached;
    }
    this.stats.diagnostics_cache_misses += 1;
    const targets = this.targets(horizon, field);
    let trainIndices = fold.train;
    if (plan.trainRowCap && trainIndices.length > plan.trainRowCap) trainIndices = trainIndices.slice(-plan.trainRowCap);
    const test = univariateFeatureTest(this.dataset, featureId, targets, trainIndices, {
      method: selection.method || 'spearman',
      minCrossSection: selection.minCrossSection ?? 4,
      hacLag: selection.hacLag ?? 3,
    });
    return boundedCacheSet(this.univariateCache, key, test, CACHE_LIMITS.univariate);
  }

  eligibleTests({ fold, foldIndex, horizon, field, featureIds, selection, resource }) {
    const plan = this.resourcePlan(resource);
    const key = stableId('eligible', {
      fold: foldIndex,
      train: fold.train,
      horizon,
      field,
      featureIds,
      minCoverage: selection.minCoverage ?? 0.7,
      method: selection.method || 'spearman',
      minCrossSection: selection.minCrossSection ?? 4,
      hacLag: selection.hacLag ?? 3,
      resource: plan.level,
    });
    if (this.eligibleCache.has(key)) { this.stats.diagnostics_cache_hits += 1; return this.eligibleCache.get(key); }
    this.stats.diagnostics_cache_misses += 1;
    const eligible = [];
    for (const featureId of featureIds) {
      const test = this.univariateTestFor({ fold, foldIndex, horizon, field, featureId, selection, resource });
      if (test.coverage < (selection.minCoverage ?? 0.7) || test.constant) continue;
      eligible.push(test);
    }
    let trainIndices = fold.train;
    if (plan.trainRowCap && trainIndices.length > plan.trainRowCap) trainIndices = trainIndices.slice(-plan.trainRowCap);
    return boundedCacheSet(this.eligibleCache, key, { eligible, trainIndices }, CACHE_LIMITS.eligible);
  }

  selectedFeatures({ fold, foldIndex, horizon, field, featureIds, selection, resource }) {
    const plan = this.resourcePlan(resource);
    const key = stableId('selection', {
      fold: foldIndex,
      train: fold.train,
      horizon,
      field,
      featureIds,
      selection,
      resource: plan.level,
    });
    if (this.featureSelectionCache.has(key)) { this.stats.selection_cache_hits += 1; return this.featureSelectionCache.get(key); }
    this.stats.selection_cache_misses += 1;
    const { eligible, trainIndices } = this.eligibleTests({ fold, foldIndex, horizon, field, featureIds, selection, resource });
    const targets = this.targets(horizon, field);
    const result = selectFromFeatureTests(this.dataset, targets, trainIndices, eligible, {
      maxFeatures: selection.maxFeatures ?? 12,
      maxCorrelation: selection.maxCorrelation ?? 0.85,
      fdrAlpha: selection.fdrAlpha ?? 0.1,
      fdrMethod: selection.fdrMethod || 'BH',
      requireSignificance: selection.requireSignificance ?? false,
      method: selection.method || 'spearman',
    });
    return boundedCacheSet(this.featureSelectionCache, key, { ...result, trainIndices }, CACHE_LIMITS.selection);
  }

  matrix(featureIds) {
    const key = stableId('matrix', featureIds);
    if (this.matrixCache.has(key)) { this.stats.matrix_cache_hits += 1; return this.matrixCache.get(key); }
    this.stats.matrix_cache_misses += 1;
    const X = this.dataset.rows.map((row) => featureIds.map((id) => Number.isFinite(row.features[id]) ? row.features[id] : null));
    return boundedCacheSet(this.matrixCache, key, X, CACHE_LIMITS.matrix);
  }

  fitPredict({ candidate, fold, foldIndex, featureIds, horizon, field, resource }) {
    const selection = candidate.featureSelection || {};
    const selected = selection.enabled === false
      ? { selected: featureIds, trainIndices: fold.train, diagnostics: [], rejected: [], fdr: null }
      : this.selectedFeatures({ fold, foldIndex, horizon, field, featureIds, selection, resource });
    const modelType = candidate.model?.type || 'ridge';
    if (!selected.selected.length && !['mean', 'zero'].includes(modelType)) {
      throw new RangeError(`No usable feature for ${modelType} on fold ${foldIndex}.`);
    }
    const X = this.matrix(selected.selected);
    const targets = this.targets(horizon, field);
    let trainIndices = selected.trainIndices;
    const plan = this.resourcePlan(resource);
    if (plan.trainRowCap && trainIndices.length > plan.trainRowCap) trainIndices = trainIndices.slice(-plan.trainRowCap);
    const fitIndices = trainIndices.filter((index) => Number.isFinite(targets[index]));
    // A forecast for every row, also when its result will never be known: without one, the portfolio sold a stock some days before its last quote, as if it knew that it would stop.
    const testIndices = fold.test; const known = testIndices.filter((index) => Number.isFinite(targets[index])).length;
    if (fitIndices.length < 10 || !known) throw new RangeError(`Insufficient fold ${foldIndex} (train=${fitIndices.length}, test=${known}).`);
    const XTrain = fitIndices.map((index) => X[index]);
    const yTrain = fitIndices.map((index) => targets[index]);
    const XTest = testIndices.map((index) => X[index]);
    const model = modelType === 'symbolic'
      ? new SymbolicModel({
        seed: candidate.seed,
        populationSize: candidate.model.populationSize || 60,
        generations: candidate.model.generations || 10,
        maxDepth: candidate.model.maxDepth || 4,
        parsimonyPenalty: candidate.model.parsimonyPenalty ?? 0.002,
        featureNames: Object.fromEntries(selected.selected.map((id, index) => [index, this.registry.get(id).name])),
      })
      : createModel({ ...candidate.model, seed: candidate.seed });
    model.fit(XTrain, yTrain, { horizon });
    const predicted = model.predict(XTest);
    const predictions = testIndices.map((index, position) => ({
      date: this.dataset.rows[index].date,
      date_index: this.dataset.rows[index].date_index,
      symbol: this.dataset.rows[index].symbol,
      actual: targets[index] ?? null,
      predicted: predicted[position],
      fold: fold.fold,
    }));
    const serialized = model.serialize();
    return {
      predictions,
      model: serialized,
      model_complexity: serialized.complexity ?? selected.selected.length,
      selected_features: selected.selected,
      selected_diagnostics: selected.diagnostics,
      rejected_features: selected.rejected,
      fdr: selected.fdr,
      train_rows: fitIndices.length,
      test_rows: known,
      train_dates: fold.train_dates,
      test_dates: fold.test_dates,
      purged: fold.purged,
      embargoed: fold.embargoed,
    };
  }

  /**
   * One bar for each day and each stock. On a day without a quote, the last known one is repeated and marked `stale`; before the first quote, the first one is, which nothing ever uses.
   * @returns {Map<string, any[]>}
   */
  barsOn(symbols, dates) {
    return new Map(symbols.map((symbol) => {
      const quoted = this.barsByDate.get(symbol); const known = [...quoted.keys()].sort(); let next = 0;
      return [symbol, dates.map((date) => {
        while (next < known.length && known[next] <= date) next += 1;
        const day = known[Math.max(0, next - 1)]; const bar = quoted.get(day);
        return day === date ? bar : { ...bar, date, stale: true };
      })];
    }));
  }

  portfolioFromPredictions(predictions, candidate) {
    if (!predictions.length) return null;
    const byDate = new Map();
    for (const row of predictions) {
      if (!byDate.has(row.date)) byDate.set(row.date, new Map());
      byDate.get(row.date).set(row.symbol, row.predicted);
    }
    const predictionDates = [...byDate.keys()].sort();
    const first = predictionDates[0];
    const last = predictionDates.at(-1);
    const dates = this.marketDays.filter((date) => date >= first && date <= last);
    if (dates.length < 3) return null;
    const symbols = [...this.barsBySymbol.keys()].sort();
    const scores = new Map();
    for (const symbol of symbols) {
      scores.set(symbol, dates.map((date) => byDate.get(date)?.get(symbol) ?? null));
    }
    const portfolio = { ...this.portfolioConfig, ...candidate.portfolio };
    const longOnly = isLongOnly(portfolio);
    const bars = this.barsOn(symbols, dates);
    const targetWeights = scoresToTargetWeights(scores, dates, {
      isAbsent: (symbol, index) => bars.get(symbol)[index].stale === true,
      mode: portfolio.mode || 'top_k',
      topK: portfolio.topK || 5,
      topFraction: portfolio.topFraction || 0.2,
      longOnly,
      maxWeight: portfolio.maxWeight ?? 0.25,
      grossLeverage: portfolio.grossLeverage ?? 1,
      positiveScoresOnly: portfolio.positiveScoresOnly ?? false,
      rebalanceEvery: portfolio.rebalanceEvery || 1,
    });
    const costs = { ...this.costConfig };
    const result = runBacktest({
      barsBySymbol: bars,
      targetWeights,
      initialCapital: costs.initialCapital ?? 100000,
      executionLag: costs.executionLag ?? 1,
      transactionCostBps: costs.transactionCostBps ?? 5,
      slippageBps: costs.slippageBps ?? 2,
      impactCoefficientBps: costs.impactCoefficientBps ?? 10,
      participationRate: costs.participationRate ?? 0.1,
      advWindow: costs.advWindow ?? 20,
      maxWeight: portfolio.maxWeight ?? 0.25,
      grossLeverage: portfolio.grossLeverage ?? 1,
      longOnly,
      maxTurnoverPerRebalance: portfolio.maxTurnoverPerRebalance ?? null,
      riskFreeRatePct: costs.riskFreeRatePct ?? 0,
      rebalanceEvery: portfolio.rebalanceEvery || 1,
    });
    return { result, dates, targetWeights };
  }

  evaluate(candidate, {
    folds,
    resource = 1,
    horizon = candidate.target?.horizon || 1,
    field = candidate.target?.field || 'value',
    featureIds = null,
    runPortfolio = true,
    trialSharpes = null,
    trialCount = null,
  }) {
    const pool = featureIds || candidate.featureIds || this.featureIds;
    const plan = this.resourcePlan(resource);
    const activeFolds = folds.slice(0, plan.folds);
    const foldResults = [];
    const failures = [];
    const predictions = [];
    for (const fold of activeFolds) {
      try {
        const fitted = this.fitPredict({ candidate, fold, foldIndex: fold.fold, featureIds: pool, horizon, field, resource });
        foldResults.push({
          fold: fold.fold,
          train_rows: fitted.train_rows,
          test_rows: fitted.test_rows,
          train_dates: fitted.train_dates,
          test_dates: fitted.test_dates,
          selected_features: fitted.selected_features,
          fdr: fitted.fdr,
          model_complexity: fitted.model_complexity,
          purged: fitted.purged,
          embargoed: fitted.embargoed,
        });
        fitted.predictions.forEach((prediction) => predictions.push(prediction));
      } catch (error) {
        failures.push({ fold: fold.fold, error: String(error?.message || error) });
      }
    }
    if (!predictions.length) {
      const error = new Error(`No forecast produced: ${failures.map((item) => `fold ${item.fold}: ${item.error}`).join(' | ')}`);
      error.failures = failures;
      throw error;
    }
    predictions.sort((left, right) => left.date_index - right.date_index || left.symbol.localeCompare(right.symbol));
    const metrics = evaluatePredictions(predictions, {
      horizon,
      topFraction: candidate.portfolio?.topFraction ?? this.portfolioConfig.topFraction ?? 0.2,
      // Le DSR doit voir tous les essais de la campagne, pas seulement le
      // finaliste. Les Sharpes des autres candidats fournissent la dispersion
      // du maximum attendu sous l'hypothèse nulle.
      trialSharpes: trialSharpes ?? candidate.trialSharpes ?? [],
      trialCount: trialCount ?? candidate.trialCount ?? null,
    });
    let portfolio = null;
    if (runPortfolio && metrics.dates >= 3) {
      try { portfolio = this.portfolioFromPredictions(predictions, candidate); }
      catch (error) { failures.push({ fold: null, error: `portfolio: ${error?.message || error}` }); }
    }
    const backtestMetrics = portfolio?.result.metrics || null;
    const modelComplexity = foldResults.length
      ? mean(foldResults.map((fold) => fold.model_complexity)) ?? 0
      : 0;
    const objectives = {
      rank_ic: finite(metrics.rank_ic),
      icir: finite(metrics.icir),
      p_value: finite(metrics.p_value),
      long_short_sharpe: finite(metrics.quantile_long_short_sharpe),
      portfolio_sharpe: finite(backtestMetrics?.sharpe),
      total_return_pct: finite(backtestMetrics?.total_return_pct),
      max_drawdown_pct: finite(backtestMetrics?.max_drawdown_pct),
      turnover: finite(backtestMetrics?.turnover),
      costs: finite(backtestMetrics?.costs),
      model_complexity: finite(modelComplexity),
      fold_sign_consistency: finite(metrics.fold_sign_consistency),
      fold_ic_min: finite(metrics.fold_ic_min),
      deflated_sharpe: finite(metrics.deflated_sharpe),
    };
    const score = this.screenScore(metrics, objectives);
    return {
      status: 'ok',
      resource,
      resource_level: plan.level,
      horizon,
      field,
      score,
      objectives,
      metrics,
      predictions,
      portfolio,
      fold_results: foldResults,
      failures,
      cache: { ...this.stats },
      model_complexity: modelComplexity,
      selected_features_by_fold: Object.fromEntries(foldResults.map((fold) => [fold.fold, fold.selected_features])),
    };
  }

  screenScore(metrics, objectives) {
    const ic = Number.isFinite(objectives.rank_ic) ? objectives.rank_ic : -1;
    const icir = Number.isFinite(objectives.icir) ? Math.max(-3, Math.min(3, objectives.icir)) : 0;
    const sharpe = Number.isFinite(objectives.portfolio_sharpe) ? Math.max(-3, Math.min(3, objectives.portfolio_sharpe)) : -1;
    const turnoverPenalty = 0.002 * Math.log1p(Math.max(0, objectives.turnover ?? 0));
    const complexityPenalty = 0.00001 * Math.log1p(Math.max(0, objectives.model_complexity ?? 0));
    return ic + 0.02 * icir + 0.02 * sharpe - turnoverPenalty - complexityPenalty;
  }

  costStress(predictions, candidate, multipliers = [0, 1, 2, 5]) {
    if (!predictions.length) return [];
    const portfolio = this.portfolioFromPredictions(predictions, candidate);
    if (!portfolio) return [];
    const input = { barsBySymbol: this.barsOn([...this.barsBySymbol.keys()], portfolio.dates), targetWeights: portfolio.targetWeights };
    return costScenarios(input, {
      multipliers,
      executionLag: this.costConfig.executionLag ?? 1,
      transactionCostBps: this.costConfig.transactionCostBps ?? 5,
      slippageBps: this.costConfig.slippageBps ?? 2,
      impactCoefficientBps: this.costConfig.impactCoefficientBps ?? 10,
      maxWeight: candidate.portfolio?.maxWeight ?? this.portfolioConfig.maxWeight ?? 0.25,
      grossLeverage: candidate.portfolio?.grossLeverage ?? this.portfolioConfig.grossLeverage ?? 1,
      longOnly: isLongOnly({ ...this.portfolioConfig, ...candidate.portfolio }),
      rebalanceEvery: candidate.portfolio?.rebalanceEvery ?? this.portfolioConfig.rebalanceEvery ?? 1,
    });
  }
}

export const OBJECTIVE_DIRECTIONS = Object.freeze({
  rank_ic: 'max',
  icir: 'max',
  long_short_sharpe: 'max',
  portfolio_sharpe: 'max',
  total_return_pct: 'max',
  max_drawdown_pct: 'max',
  turnover: 'min',
  model_complexity: 'min',
  fold_sign_consistency: 'max',
});

/** Transforme un résultat en ligne d'objectifs finie pour Pareto/NSGA-II. */
export function objectiveRecord(candidate, evaluation, extra = {}) {
  const objectives = {};
  for (const [name, direction] of Object.entries(OBJECTIVE_DIRECTIONS)) {
    const value = evaluation.objectives?.[name];
    objectives[name] = Number.isFinite(value) ? value : (direction === 'min' ? 1e9 : -1e9);
  }
  return { candidate, ...extra, objectives, score: evaluation.score, metrics: evaluation.metrics };
}

/** Résumé compact et canoniquement sérialisable (jamais NaN/Infinity). */
export function compactMetrics(metrics) {
  if (!metrics) return null;
  const {
    ic_series: _icSeries,
    long_short_returns: _longShort,
    deflated_sharpe_details: _details,
    ...rest
  } = metrics;
  const clean = (value) => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
    return null;
  };
  return clean(rest);
}

export function compactObjectives(objectives) {
  return Object.fromEntries(Object.entries(objectives || {}).map(([key, value]) => [key, Number.isFinite(value) ? value : null]));
}

/** Décrit une partition de régimes de volatilité sur des rendements datés. */
export function volatilityRegimeSplit(series, { window = 20 } = {}) {
  const values = series.filter((item) => Number.isFinite(item.value));
  if (values.length < Math.max(12, window)) return [];
  const volatility = [];
  for (let index = 0; index < values.length; index += 1) {
    if (index + 1 < window) continue;
    const slice = values.slice(index + 1 - window, index + 1).map((item) => item.value);
    const sd = standardDeviationDdof(slice, { ddof: 1 });
    if (Number.isFinite(sd)) volatility.push({ date: values[index].date, value: sd });
  }
  if (volatility.length < 6) return [];
  const sorted = volatility.map((item) => item.value).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const regimes = new Map(volatility.map((item) => [item.date, item.value <= median ? 'calme' : 'stress']));
  return ['calme', 'stress'].map((regime) => ({
    regime,
    dates: volatility.filter((item) => regimes.get(item.date) === regime).map((item) => item.date),
    observations: volatility.filter((item) => regimes.get(item.date) === regime).length,
    median_threshold: median,
  }));
}

/** Moyenne de rendements long/short par date, pour PBO et Reality Check. */
export function dailyLongShortReturns(predictions) {
  const byDate = new Map();
  for (const row of predictions) {
    if (!Number.isFinite(row.actual) || !Number.isFinite(row.predicted)) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  const output = [];
  for (const [date, rows] of [...byDate].sort(([left], [right]) => left.localeCompare(right))) {
    if (rows.length < 4) continue;
    const { best, worst } = extremes(rows, Math.max(1, Math.floor(rows.length * 0.2)), (row) => row.predicted, (row) => row.actual);
    output.push({
      date,
      value: best - worst,
      long_value: best,
      n: rows.length,
    });
  }
  return output;
}

/** Aligne une liste de séries datées sur l'union de leurs dates. */
export function alignSeries(seriesByDate) {
  const dates = uniqueSorted(seriesByDate.flatMap((series) => series.map((item) => item.date)));
  return { dates, matrix: dates.map((date) => seriesByDate.map((series) => series.find((item) => item.date === date)?.value ?? 0)) };
}
