/**
 * Protocoles de validation scientifique des stratégies événementielles.
 *
 * Ce module ne cherche pas le plus joli backtest. Il fournit des découpages
 * chronologiques, du walk-forward avec purge/embargo, des sensibilités aux
 * paramètres et aux coûts, des ablations, des régimes causaux et des
 * intervalles par blocs. Les résultats restent des diagnostics expérimentaux :
 * ils ne modifient ni le moteur de production ni un modèle déployé.
 *
 * @module engine/simulation/validation
 */

import { createHash } from 'node:crypto';

import { annualizedSharpe, maxDrawdown, mean, mulberry32, periodicRate, standardDeviation } from '../statistics.js';
import { runEventBacktest } from './engine.js';
import { normalizeMarketBars } from './market.js';
import { summarizeSimulation } from './metrics.js';

const round = (value, digits = 4) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);
const TEST_METRICS = ['total_return_pct', 'cagr_pct', 'sharpe', 'max_drawdown_pct', 'total_fees', 'total_turnover_pct'];

/**
 * Empreinte déterministe des barres : mêmes données → même empreinte.
 * Permet de rattacher un résultat à un jeu de données sans le versionner.
 */
export function marketFingerprint(bars) {
  const { barsByTicker, calendar } = normalizeMarketBars(bars);
  const hash = createHash('sha256');
  let rows = 0;
  for (const ticker of [...barsByTicker.keys()].sort()) {
    hash.update(`T:${ticker}\n`);
    for (const row of barsByTicker.get(ticker)) {
      hash.update(`${row.date}|${row.open}|${row.high}|${row.low}|${row.close}|${row.volume ?? ''}\n`);
      rows += 1;
    }
  }
  return {
    algorithm: 'sha256',
    hash: hash.digest('hex'),
    tickers: [...barsByTicker.keys()].sort(),
    rows,
    sessions: calendar.length,
    first_date: calendar[0] || null,
    last_date: calendar.at(-1) || null,
  };
}

/**
 * Découpage walk-forward chronologique. `embargo` retire des séances entre
 * l'apprentissage et le test pour éviter qu'un horizon de détention ou de
 * prévision ne chevauche les deux périodes.
 *
 * @param {string[]} dates
 * @param {Object} options
 * @param {number} [options.folds=5]
 * @param {number|null} [options.trainSize=null] Taille de la première fenêtre.
 * @param {number|null} [options.testSize=null] Taille de chaque test.
 * @param {number} [options.embargo=0] Séances purgées avant chaque test.
 * @param {boolean} [options.expanding=true] Fenêtre expansive ou glissante.
 * @returns {Object[]} Splits avec dates et listes de séances.
 */
export function chronologicalSplits(dates, {
  folds = 5,
  trainSize = null,
  testSize = null,
  embargo = 0,
  expanding = true,
} = {}) {
  if (!Array.isArray(dates) || dates.some((date) => typeof date !== 'string')) {
    throw new TypeError('dates must be an array of ISO dates.');
  }
  const unique = [...new Set(dates)].sort();
  if (unique.length < 4) throw new RangeError('At least four trading sessions are required.');
  const foldCount = Math.max(1, Math.floor(folds));
  const gap = Math.max(0, Math.floor(embargo));
  const defaultTest = Math.max(1, Math.floor(unique.length / (foldCount + 1)));
  const testLength = testSize === null ? defaultTest : Math.max(1, Math.floor(testSize));
  const initialTrain = trainSize === null
    ? Math.max(testLength, unique.length - testLength * foldCount)
    : Math.max(1, Math.floor(trainSize));
  if (initialTrain + gap + 1 >= unique.length) {
    throw new RangeError('Training/embargo window too long for the data.');
  }
  const splits = [];
  for (let fold = 0; fold < foldCount; fold += 1) {
    const testStartIndex = initialTrain + gap + fold * testLength;
    if (testStartIndex >= unique.length) break;
    const testEndIndex = Math.min(unique.length - 1, testStartIndex + testLength - 1);
    const trainEndIndex = testStartIndex - gap - 1;
    if (trainEndIndex < 0) continue;
    const trainStartIndex = expanding ? 0 : Math.max(0, testStartIndex - gap - initialTrain);
    splits.push({
      fold,
      trainStart: unique[trainStartIndex],
      trainEnd: unique[trainEndIndex],
      testStart: unique[testStartIndex],
      testEnd: unique[testEndIndex],
      trainDates: unique.slice(trainStartIndex, trainEndIndex + 1),
      testDates: unique.slice(testStartIndex, testEndIndex + 1),
      embargoSessions: gap,
    });
  }
  if (!splits.length) throw new RangeError('No feasible walk-forward split.');
  return splits;
}

/** Sous-ensemble de barres par dates effectives, pour l'apprentissage uniquement. */
export function sliceMarketBars(barsByTicker, startDate, endDate) {
  const result = new Map();
  for (const [ticker, rows] of barsByTicker) {
    const selected = rows.filter((row) => row.date >= startDate && row.date <= endDate)
      .map((row) => Object.freeze({ ...row }));
    if (selected.length) result.set(ticker, Object.freeze(selected));
  }
  return result;
}

function metricsForDaily(daily, initialCash, orders = [], fills = [], riskFreeRatePct = null) {
  return summarizeSimulation({
    dates: daily.map((row) => row.date),
    equity: daily.map((row) => row.equity),
    cash: daily.map((row) => row.cash),
    positionsValue: daily.map((row) => row.positions_value),
    turnover: daily.map((row) => (row.turnover_pct ?? 0) / 100),
    fees: daily.map((row) => row.fees),
    taxes: daily.map((row) => row.taxes ?? 0),
    slippage: daily.map((row) => row.slippage),
    orders,
    fills,
    initialCash,
    startingEquity: initialCash,
    riskFreeRatePct,
  });
}

function compactRun(run) {
  return {
    status: run.status,
    halt_reason: run.halt_reason,
    metrics: run.metrics,
    warnings: run.warnings,
    orders: run.orders.length,
    fills: run.fills.length,
  };
}

/**
 * Walk-forward strict : la stratégie est reconstruite à chaque pli à partir
 * des seules barres d'apprentissage, puis exécutée sur le test. La séance
 * précédant le test sert uniquement à émettre l'ordre exécuté à l'ouverture
 * du premier jour de test ; elle n'entre pas dans les métriques hors
 * échantillon.
 *
 * @param {Object} options
 * @param {Object[]|Map<string,Object[]>} options.bars
 * @param {(split:Object)=>{strategy:Function}|Function} options.strategyFactory
 * @param {number} [options.folds=5]
 * @param {number|null} [options.trainSize=null]
 * @param {number|null} [options.testSize=null]
 * @param {number} [options.embargo=0]
 * @param {boolean} [options.expanding=true]
 * @returns {Object} Plis, courbe hors échantillon chaînée et métriques.
 */
export function runWalkForwardBacktest({
  bars,
  strategyFactory,
  folds = 5,
  trainSize = null,
  testSize = null,
  embargo = 0,
  expanding = true,
  ...engineConfig
}) {
  if (typeof strategyFactory !== 'function') throw new TypeError('strategyFactory must be a function.');
  const normalized = normalizeMarketBars(bars);
  const splits = chronologicalSplits(normalized.calendar, { folds, trainSize, testSize, embargo, expanding });
  const initialCash = engineConfig.initialCash ?? 1_000_000;
  const foldResults = [];
  const oosDaily = [];
  const oosOrders = [];
  const oosFills = [];
  let chainedEquity = initialCash;

  for (const split of splits) {
    const trainBars = sliceMarketBars(normalized.barsByTicker, split.trainStart, split.trainEnd);
    const produced = strategyFactory({
      fold: split.fold,
      trainBars,
      trainDates: split.trainDates,
      trainStart: split.trainStart,
      trainEnd: split.trainEnd,
      testStart: split.testStart,
      testEnd: split.testEnd,
      embargoSessions: split.embargoSessions,
    });
    const strategy = typeof produced === 'function' ? produced : produced?.strategy;
    if (typeof strategy !== 'function') throw new TypeError(`strategyFactory did not produce a strategy on fold ${split.fold}.`);
    const testStartIndex = normalized.calendar.indexOf(split.testStart);
    const warmupDate = testStartIndex > 0 ? normalized.calendar[testStartIndex - 1] : split.testStart;
    const run = runEventBacktest({
      bars,
      strategy,
      ...engineConfig,
      initialCash,
      startDate: warmupDate,
      endDate: split.testEnd,
    });
    const testDaily = run.daily.filter((row) => row.date >= split.testStart && row.date <= split.testEnd);
    if (!testDaily.length) throw new RangeError(`Fold ${split.fold} has no test session.`);
    const foldOrders = run.orders.filter((order) => order.createdAt >= split.testStart
      || order.fills.some((fill) => fill.date >= split.testStart && fill.date <= split.testEnd));
    const foldFills = run.fills.filter((fill) => fill.date >= split.testStart && fill.date <= split.testEnd);
    const foldMetrics = metricsForDaily(testDaily, initialCash, foldOrders, foldFills, engineConfig.riskFreeRatePct ?? null);

    testDaily.forEach((row, index) => {
      const previous = index === 0 ? initialCash : testDaily[index - 1].equity;
      const dailyReturn = previous > 0 ? row.equity / previous - 1 : 0;
      chainedEquity *= 1 + dailyReturn;
      const scale = row.equity > 0 ? chainedEquity / row.equity : 1;
      oosDaily.push({
        ...row,
        equity: chainedEquity,
        cash: row.cash * scale,
        positions_value: row.positions_value * scale,
        fees: row.fees * scale,
        taxes: row.taxes * scale,
        slippage: row.slippage * scale,
        daily_return: dailyReturn,
      });
    });
    oosOrders.push(...foldOrders);
    oosFills.push(...foldFills);
    foldResults.push({
      fold: split.fold,
      train: { start: split.trainStart, end: split.trainEnd, sessions: split.trainDates.length },
      test: { start: split.testStart, end: split.testEnd, sessions: split.testDates.length },
      embargo_sessions: split.embargoSessions,
      metrics: foldMetrics,
      run: compactRun(run),
    });
  }

  const oosMetrics = metricsForDaily(oosDaily, initialCash, oosOrders, oosFills, engineConfig.riskFreeRatePct ?? null);
  return {
    model: 'aegis-walk-forward',
    version: '1.0.0',
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    config: {
      folds: foldResults.length,
      requested_folds: folds,
      train_size: trainSize,
      test_size: testSize,
      embargo,
      expanding,
      initial_cash: initialCash,
    },
    data: marketFingerprint(bars),
    folds: foldResults,
    out_of_sample: {
      dates: oosDaily.map((row) => row.date),
      daily: oosDaily,
      metrics: oosMetrics,
    },
    limitations: [
      'The test windows are chronological and are never used to rebuild the strategy for the fold.',
      'Chaining the returns assumes full reinvestment and identical capital on each fold.',
      'Out-of-sample metrics remain historical and do not constitute a forecast.',
    ],
  };
}

/** Produit cartésien déterministe d'une grille de paramètres. */
export function parameterGrid(grid) {
  const keys = Object.keys(grid || {});
  if (!keys.length) return [{}];
  let combinations = [{}];
  for (const key of keys) {
    const values = grid[key];
    if (!Array.isArray(values) || !values.length) throw new RangeError(`Empty grid for ${key}.`);
    combinations = combinations.flatMap((combination) => values.map((value) => ({ ...combination, [key]: value })));
  }
  return combinations;
}

function metricDistribution(values) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return { n: 0, min: null, median: null, max: null, positive_share_pct: null };
  return {
    n: clean.length,
    min: round(clean[0]),
    median: round(clean[Math.floor((clean.length - 1) / 2)]),
    max: round(clean.at(-1)),
    positive_share_pct: round(clean.filter((value) => value > 0).length / clean.length * 100, 2),
  };
}

/**
 * Sensibilité paramétrique. À exécuter sur une fenêtre d'apprentissage ou de
 * validation, jamais sur le test final. Le résultat est une distribution, pas
 * un classement : le maximum est souvent le point de surapprentissage.
 */
export function runParameterSensitivity({
  bars,
  strategyFactory,
  grid,
  startDate = null,
  endDate = null,
  ...engineConfig
}) {
  if (typeof strategyFactory !== 'function') throw new TypeError('strategyFactory must be a function.');
  const combinations = parameterGrid(grid);
  const trials = combinations.map((parameters) => {
    const strategy = strategyFactory(parameters);
    if (typeof strategy !== 'function') throw new TypeError('strategyFactory must return a strategy.');
    const run = runEventBacktest({ bars, strategy, ...engineConfig, startDate, endDate });
    return { parameters, status: run.status, metrics: Object.fromEntries(TEST_METRICS.map((key) => [key, run.metrics[key]])) };
  });
  const summary = Object.fromEntries(TEST_METRICS.map((key) => [
    key,
    metricDistribution(trials.map((trial) => trial.metrics[key])),
  ]));
  return {
    model: 'aegis-parameter-sensitivity',
    version: '1.0.0',
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    trials,
    summary,
    warning: 'Do not take the best grid point as expected performance: it often maximizes overfitting. Prefer stable regions and confirm out of sample.',
  };
}

/** Sensibilité aux frais, au slippage et à la liquidité sur les mêmes barres. */
export function runCostSensitivity({ bars, strategyFactory, scenarios, ...engineConfig }) {
  if (typeof strategyFactory !== 'function') throw new TypeError('strategyFactory must be a function.');
  if (!Array.isArray(scenarios) || !scenarios.length) throw new RangeError('At least one cost scenario is required.');
  const results = scenarios.map((scenario) => {
    const { name = 'scenario', ...costConfig } = scenario;
    const strategy = strategyFactory(scenario);
    const run = runEventBacktest({ bars, strategy, ...engineConfig, ...costConfig });
    return {
      name,
      costs: costConfig,
      status: run.status,
      metrics: Object.fromEntries(TEST_METRICS.map((key) => [key, run.metrics[key]])),
    };
  });
  return {
    model: 'aegis-cost-sensitivity',
    version: '1.0.0',
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    scenarios: results,
  };
}

/**
 * Ablation : chaque variante retire un composant de la stratégie. Les deltas
 * sont calculés contre la variante de référence sur les mêmes barres/coûts.
 */
export function runAblationStudy({ bars, variants, baseline = null, ...engineConfig }) {
  if (!variants || !Object.keys(variants).length) throw new RangeError('At least one variant is required.');
  const names = Object.keys(variants);
  const reference = baseline || names[0];
  if (!variants[reference]) throw new RangeError(`Unknown reference variant: ${reference}.`);
  const runs = {};
  for (const [name, factory] of Object.entries(variants)) {
    if (typeof factory !== 'function') throw new TypeError(`Invalid variant ${name}.`);
    const strategy = factory();
    const run = runEventBacktest({ bars, strategy, ...engineConfig });
    runs[name] = {
      status: run.status,
      metrics: Object.fromEntries(TEST_METRICS.map((key) => [key, run.metrics[key]])),
    };
  }
  const base = runs[reference].metrics;
  const deltas = Object.fromEntries(Object.entries(runs).map(([name, result]) => [
    name,
    Object.fromEntries(TEST_METRICS.map((key) => [
      key,
      Number.isFinite(result.metrics[key]) && Number.isFinite(base[key])
        ? round(result.metrics[key] - base[key])
        : null,
    ])),
  ]));
  return {
    model: 'aegis-ablation',
    version: '1.0.0',
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    baseline: reference,
    runs,
    delta_vs_baseline: deltas,
  };
}

/** Performance par régime causal (date → étiquette), calculée sur les rendements. */
export function regimePerformance(daily, regimes, { riskFreeRatePct = 0 } = {}) {
  const groups = new Map();
  for (const row of daily) {
    const key = regimes.get(row.date);
    if (key === null || key === undefined || !Number.isFinite(row.daily_return)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row.daily_return);
  }
  const result = {};
  for (const [key, returns] of [...groups.entries()].sort(([left], [right]) => String(left).localeCompare(String(right)))) {
    const equity = [1];
    for (const value of returns) equity.push(equity.at(-1) * (1 + value));
    const volatility = standardDeviation(returns, { sample: true });
    const drawdown = maxDrawdown(equity);
    result[key] = {
      observations: returns.length,
      total_return_pct: round((equity.at(-1) - 1) * 100),
      mean_daily_return_pct: round(mean(returns) * 100),
      volatility_annualized_pct: returns.length >= 20 && volatility !== null ? round(volatility * Math.sqrt(252) * 100) : null,
      sharpe: round(annualizedSharpe(returns, { rfPerPeriod: periodicRate(riskFreeRatePct) })),
      max_drawdown_pct: drawdown ? round(drawdown.max_drawdown * 100) : null,
      positive_days_pct: round(returns.filter((value) => value > 0).length / returns.length * 100, 2),
    };
  }
  return result;
}

/**
 * Bootstrap par blocs mobiles des rendements journaliers. Les blocs conservent
 * l'autocorrélation locale ; l'intervalle mesure l'incertitude d'échantillonnage,
 * pas le risque de changement de régime.
 */
export function blockBootstrapStrategy(daily, {
  blockLength = 20,
  iterations = 1000,
  confidence = 0.95,
  seed = 20261203,
  riskFreeRatePct = 0,
} = {}) {
  const rfPerPeriod = periodicRate(riskFreeRatePct);
  const returns = daily.map((row) => row.daily_return).filter(Number.isFinite);
  if (returns.length < 4) {
    return { observations: returns.length, block_length: blockLength, iterations: 0, intervals: null };
  }
  const length = Math.max(1, Math.min(Math.floor(blockLength) || 1, returns.length));
  const random = mulberry32(seed);
  const samples = { total_return_pct: [], sharpe: [], max_drawdown_pct: [] };
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sampled = [];
    while (sampled.length < returns.length) {
      const start = Math.floor(random() * returns.length);
      for (let offset = 0; offset < length && sampled.length < returns.length; offset += 1) {
        sampled.push(returns[(start + offset) % returns.length]);
      }
    }
    const equity = [1];
    for (const value of sampled) equity.push(equity.at(-1) * (1 + value));
    const drawdown = maxDrawdown(equity);
    samples.total_return_pct.push((equity.at(-1) - 1) * 100);
    samples.sharpe.push(annualizedSharpe(sampled, { rfPerPeriod, minObservations: 4 }));
    samples.max_drawdown_pct.push(drawdown ? drawdown.max_drawdown * 100 : null);
  }
  const alpha = (1 - confidence) / 2;
  const intervals = {};
  for (const [key, values] of Object.entries(samples)) {
    const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
    intervals[key] = clean.length ? {
      median: round(clean[Math.floor((clean.length - 1) / 2)]),
      ci_low: round(clean[Math.max(0, Math.floor(alpha * clean.length))]),
      ci_high: round(clean[Math.min(clean.length - 1, Math.floor((1 - alpha) * clean.length))]),
    } : { median: null, ci_low: null, ci_high: null };
  }
  return {
    observations: returns.length,
    block_length: length,
    iterations,
    confidence,
    intervals,
    probability_positive_total_return_pct: round(samples.total_return_pct.filter((value) => value > 0).length / samples.total_return_pct.length * 100, 2),
  };
}

/**
 * Carte d'exécution reproductible : données, paramètres, coûts, résultats et
 * limites. Aucun secret ni donnée externe n'y est inclus.
 */
export function buildRunCard({
  run,
  strategyName,
  parameters = {},
  data = null,
  notes = [],
  now = new Date().toISOString(),
}) {
  if (!run || !run.metrics) throw new TypeError('run is required.');
  const identity = createHash('sha256').update(JSON.stringify({
    strategyName,
    parameters,
    dataHash: data?.hash || null,
    config: run.config,
  })).digest('hex').slice(0, 16);
  return {
    schema: 'aegis-run-card/v1',
    run_id: `run_${identity}`,
    created_at: now,
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    strategy: { name: strategyName, parameters },
    data: data || null,
    config: run.config,
    status: run.status,
    halt_reason: run.halt_reason,
    metrics: run.metrics,
    warnings: run.warnings,
    notes,
    limitations: [
      'Historical simulation, with no real execution and no guarantee of future liquidity.',
      'Prices must be adjusted for corporate actions upstream.',
      'Performance figures are not forecasts; any reuse requires out-of-sample validation.',
    ],
  };
}

/** Sélection compacte de métriques pour les rapports comparatifs. */
export function selectMetrics(metrics, keys = TEST_METRICS) {
  return Object.fromEntries(keys.map((key) => [key, metrics[key] ?? null]));
}