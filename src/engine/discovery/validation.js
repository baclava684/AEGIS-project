/**
 * Protocole de validation chronologique et verrouillage du holdout final.
 *
 * Le moteur de découverte n'a pas le droit de transformer le holdout en
 * ensemble d'entraînement par essais répétés. Le `HoldoutVault` réserve une
 * évaluation unique par jeu de données ; une seconde tentative est refusée
 * même si la première a échoué. Les splits de développement restent purgés
 * des étiquettes qui chevauchent le début du test.
 *
 * @module engine/discovery/validation
 */

import { directionalMetrics, regressionMetrics } from './models.js';
import { deflatedSharpeRatio, neweyWestTest, overlappingMeanTest, probabilisticSharpeRatio, sharpeRatio } from './statistics.js';
import { mean } from '../statistics.js';
import { spearman, standardDeviationDdof } from './canonical.js';
import { extremes } from './ties.js';

/** Sépare les dates de développement du holdout final (dernières dates). */
export function assignFinalHoldout(dataset, { fraction = 0.2, startDate = null, minDates = 20 } = {}) {
  if (!(fraction > 0 && fraction < 1)) throw new RangeError('Invalid holdout fraction.');
  const dates = dataset.dates;
  const holdoutCount = Math.max(minDates, Math.ceil(dates.length * fraction));
  if (holdoutCount >= dates.length - 10) throw new RangeError('Holdout too large: insufficient development data.');
  const start = startDate || dates[dates.length - holdoutCount];
  if (!dates.includes(start)) throw new RangeError(`Unknown holdout date: ${start}`);
  const holdoutDates = dates.filter((date) => date >= start);
  const developmentDates = dates.filter((date) => date < start);
  return {
    ...dataset,
    holdout: {
      start_date: holdoutDates[0],
      end_date: holdoutDates.at(-1),
      dates: holdoutDates,
      fraction: holdoutDates.length / dates.length,
      access_policy: 'single_evaluation_per_dataset',
    },
    developmentDates,
    developmentIndices: dataset.rows.map((row, index) => row.date < start ? index : -1).filter((index) => index >= 0),
    holdoutIndices: dataset.rows.map((row, index) => row.date >= start ? index : -1).filter((index) => index >= 0),
  };
}

/**
 * Réserve une fenêtre de validation strictement postérieure à la recherche.
 *
 * Sans cette séparation, une « validation indépendante » qui rejoue d'autres
 * plis sur les mêmes dates que la recherche reste conditionnée par la
 * sélection : les candidats ont déjà influencé le choix des variables, des
 * modèles et des hyperparamètres sur ces observations. Ici, les dates de
 * validation sont retirées de tous les plis de recherche. Elles ne servent
 * qu'une fois les candidats figés ; le holdout final reste ensuite intouché.
 */
export function assignValidationWindow(dataset, { fraction = 0.2, startDate = null, minDates = 20 } = {}) {
  if (!(fraction > 0 && fraction < 1)) throw new RangeError('Invalid validation fraction.');
  const developmentDates = dataset.developmentDates || dataset.dates;
  const count = Math.max(minDates, Math.ceil(developmentDates.length * fraction));
  if (count >= developmentDates.length - 10) throw new RangeError('Validation window too large: insufficient research data.');
  const start = startDate || developmentDates[developmentDates.length - count];
  if (!developmentDates.includes(start)) throw new RangeError(`Unknown validation date: ${start}`);
  const validationDates = developmentDates.filter((date) => date >= start);
  const searchDates = developmentDates.filter((date) => date < start);
  const validationSet = new Set(validationDates);
  return {
    ...dataset,
    validation: {
      start_date: validationDates[0],
      end_date: validationDates.at(-1),
      dates: validationDates,
      fraction: validationDates.length / developmentDates.length,
      access_policy: 'after_search_only',
    },
    searchDates,
    searchIndices: dataset.rows.map((row, index) => row.date < start && (!dataset.holdout || row.date < dataset.holdout.start_date) ? index : -1).filter((index) => index >= 0),
    validationIndices: dataset.rows.map((row, index) => validationSet.has(row.date) ? index : -1).filter((index) => index >= 0),
  };
}

/** Tells the rows whose return, `horizon` days ahead, ends on the first day of the reserved window or later. End dates are days of the data set. */
function endsAfter(dataset, horizon, cutoff) {
  return (index) => { const end = dataset.rows[index].labels?.[`h${horizon}`]?.end_date; return Boolean(cutoff && end && end >= cutoff); };
}

/** Rows of a test, day by day, without those that read beyond. On the last days, only the stocks that stop soon do not: they must not be left alone, and the day goes. */
function rowsBefore(testDays, readsBeyond) {
  const kept = testDays.flatMap((rows) => { const left = rows.filter((index) => !readsBeyond(index)); return left.length * 2 > rows.length ? left : []; });
  return { kept, purged: testDays.reduce((sum, rows) => sum + rows.length, 0) - kept.length };
}

/**
 * Walk-forward de panel : chaque pli teste un bloc de dates postérieur à son
 * entraînement. Les lignes dont l'étiquette finit dans le test sont purgées ;
 * un embargo additionnel peut retirer les dates juste avant le test. The rows of the test whose return
 * ends at `holdoutStart` or later are left out too: they would read the prices of a window said to be untouched.
 *
 * `testStartDate` restreint les blocs test à une fenêtre de validation
 * postérieure : l'entraînement peut utiliser tout le passé, mais aucun pli de
 * recherche ne peut être tiré de cette fenêtre.
 */
export function panelWalkForwardSplits(dataset, {
  folds = 4,
  horizon = 1,
  embargo = 0,
  minTrainDates = 60,
  trainWindowDates = null,
  holdoutStart = null,
  testStartDate = null,
} = {}) {
  const cutoff = holdoutStart || dataset.holdout?.start_date || null;
  const dates = dataset.dates.filter((date) => !cutoff || date < cutoff);
  if (dates.length < folds + 2) throw new RangeError('Not enough dates for walk-forward.');
  const testPool = testStartDate ? dates.filter((date) => date >= testStartDate) : dates;
  if (testStartDate && !testPool.length) throw new RangeError(`Empty validation window from ${testStartDate}.`);
  const block = testStartDate
    ? Math.floor(testPool.length / folds)
    : Math.floor(dates.length / (folds + 1));
  if (block < 2) throw new RangeError('Test blocks too small.');
  const dateToIndex = new Map(dataset.dates.map((date, index) => [date, index]));
  const readsBeyond = endsAfter(dataset, horizon, cutoff);
  const rowsByDate = new Map();
  for (let index = 0; index < dataset.rows.length; index += 1) {
    const row = dataset.rows[index];
    if (cutoff && row.date >= cutoff) continue;
    if (!rowsByDate.has(row.date)) rowsByDate.set(row.date, []);
    rowsByDate.get(row.date).push(index);
  }
  const splits = [];
  for (let fold = 0; fold < folds; fold += 1) {
    const testStartIndex = testStartDate ? fold * block : (fold + 1) * block;
    const testEndIndex = testStartDate
      ? (fold === folds - 1 ? testPool.length : Math.min(testPool.length, (fold + 1) * block))
      : (fold === folds - 1 ? dates.length : Math.min(dates.length, (fold + 2) * block));
    if (testStartIndex >= testEndIndex) continue;
    const testDates = (testStartDate ? testPool : dates).slice(testStartIndex, testEndIndex);
    const { kept: test, purged: testPurged } = rowsBefore(testDates.map((date) => rowsByDate.get(date) || []), readsBeyond);
    const testStartGlobal = dateToIndex.get(testDates[0]);
    const gapStart = Math.max(0, testStartGlobal - Math.max(0, embargo));
    const train = [];
    let purged = 0;
    let embargoed = 0;
    for (const [date, indices] of rowsByDate) {
      if (date >= testDates[0]) continue;
      const globalDateIndex = dateToIndex.get(date);
      if (trainWindowDates && globalDateIndex < gapStart - trainWindowDates) continue;
      for (const index of indices) {
        const label = dataset.rows[index].labels?.[`h${horizon}`];
        if (!label) continue; // le train doit posséder une cible réalisée
        if (globalDateIndex >= gapStart) { embargoed += 1; continue; }
        const endDateIndex = dateToIndex.get(label.end_date);
        if (!Number.isFinite(endDateIndex)) continue;
        if (endDateIndex >= testStartGlobal) { purged += 1; continue; }
        train.push(index);
      }
    }
    const trainDates = [...new Set(train.map((index) => dataset.rows[index].date))].sort();
    if (trainDates.length < minTrainDates || !test.length) continue;
    splits.push({
      fold: splits.length,
      train,
      test,
      train_dates: trainDates,
      test_dates: testDates,
      test_start: testDates[0],
      test_end: testDates.at(-1),
      purged,
      test_purged: testPurged,
      embargoed,
      horizon,
      embargo,
      train_window_dates: trainWindowDates,
    });
  }
  if (!splits.length) throw new RangeError('No usable fold: increase the history or reduce minTrainDates/folds.');
  return splits;
}

/** Vérifie les invariants anti-fuite d'un split de panel. */
export function assertSplitIntegrity(split, dataset, horizon = 1) {
  const trainSet = new Set(split.train);
  const shared = split.test.filter((index) => trainSet.has(index));
  // Not `Math.min(...rows)`: a fold of a wide universe has more rows than a function takes arguments.
  const testStart = split.test.reduce((first, index) => Math.min(first, dataset.rows[index].date_index), Infinity);
  const dayOf = new Map(dataset.dates.map((date, i) => [date, i]));
  const overlap = [];
  for (const index of split.train) {
    const label = dataset.rows[index].labels?.[`h${horizon}`];
    if (!label) continue;
    if (dayOf.get(label.end_date) >= testStart) overlap.push(index);
  }
  const futureTrain = split.train.filter((index) => dataset.rows[index].date_index >= testStart);
  return {
    clean: shared.length === 0 && overlap.length === 0 && futureTrain.length === 0,
    shared,
    overlapping_labels: overlap,
    future_train: futureTrain,
  };
}

/**
 * Métriques de prédictions hors échantillon appariées par date.
 * `predictions` : {date,date_index,symbol,actual,predicted,fold}.
 */
export function evaluatePredictions(predictions, {
  horizon = 1,
  topFraction = 0.2,
  trialSharpes = [],
  trialCount = null,
} = {}) {
  const valid = predictions.filter((row) => Number.isFinite(row.actual) && Number.isFinite(row.predicted));
  if (!valid.length) {
    return { n: 0, status: 'insufficient_predictions', rank_ic: null, icir: null, p_value: null };
  }
  const byDate = new Map();
  for (const row of valid) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  const icSeries = [];
  const icByFold = new Map();
  const longReturns = [];
  const longShortReturns = [];
  const topTurnoverProxies = [];
  let previousTop = new Set();
  for (const [date, rows] of [...byDate].sort(([left], [right]) => left.localeCompare(right))) {
    if (rows.length >= 4) {
      const ic = spearman(rows.map((row) => row.predicted), rows.map((row) => row.actual));
      if (Number.isFinite(ic)) {
        icSeries.push({ date, ic, n: rows.length });
        icByFold.set(rows[0].fold, [...(icByFold.get(rows[0].fold) ?? []), ic]);
      }
    }
    const { best, worst, chosen } = extremes(rows, Math.max(1, Math.floor(rows.length * topFraction)), (row) => row.predicted, (row) => row.actual);
    longReturns.push(best);
    longShortReturns.push(best - worst);
    const topSet = new Set(chosen.map((row) => row.symbol));
    if (previousTop.size) {
      const union = new Set([...previousTop, ...topSet]);
      let changed = 0;
      for (const symbol of union) if (previousTop.has(symbol) !== topSet.has(symbol)) changed += 1;
      topTurnoverProxies.push(changed / Math.max(1, union.size));
    }
    previousTop = topSet;
  }
  const icValues = icSeries.map((item) => item.ic);
  // One figure a day, each looking `horizon` days ahead: neighbours share most of their days.
  const icTest = horizon > 1 ? overlappingMeanTest(icValues, horizon) : neweyWestTest(icValues, { lag: 0 });
  const regression = regressionMetrics(valid.map((row) => row.actual), valid.map((row) => row.predicted));
  const direction = directionalMetrics(valid.map((row) => row.actual), valid.map((row) => row.predicted));
  const actualMean = mean(valid.map((row) => row.actual)) ?? 0;
  const sse = valid.reduce((sum, row) => sum + (row.actual - row.predicted) ** 2, 0);
  const sst = valid.reduce((sum, row) => sum + (row.actual - actualMean) ** 2, 0);
  const sstZero = valid.reduce((sum, row) => sum + row.actual ** 2, 0);
  const byFold = new Map();
  for (const row of valid) {
    if (!byFold.has(row.fold)) byFold.set(row.fold, []);
    byFold.get(row.fold).push(row);
  }
  const folds = [...byFold].map(([fold, rows]) => ({
    fold,
    n: rows.length,
    mean_actual: mean(rows.map((row) => row.actual)),
    mean_predicted: mean(rows.map((row) => row.predicted)),
    // Mean of the days, as for the whole: ranking all the days of a fold together measured mostly which days went up.
    rank_ic: mean(icByFold.get(fold) ?? []) ?? null,
  }));
  const foldIcs = folds.map((fold) => fold.rank_ic).filter(Number.isFinite);
  const psr = probabilisticSharpeRatio(longShortReturns, { overlap: horizon });
  const dsr = deflatedSharpeRatio(longShortReturns, { trialSharpes, trialCount: trialCount ?? trialSharpes.length, overlap: horizon });
  return {
    status: 'ok',
    n: valid.length,
    dates: byDate.size,
    folds: folds.length,
    rank_ic: icTest.mean,
    rank_ic_std: standardDeviationDdof(icValues, { ddof: 1 }),
    icir: icTest.mean !== null && standardDeviationDdof(icValues, { ddof: 1 }) > 1e-12
      ? icTest.mean / standardDeviationDdof(icValues, { ddof: 1 }) : null,
    ic_t_statistic: icTest.t_statistic,
    p_value: icTest.p_value,
    ic_test: icTest.method ?? 'newey_west',
    ic_degrees_of_freedom: icTest.degrees_of_freedom ?? null,
    // Fewer than four independent returns: nothing can be told, and no candidate can pass.
    window_too_short: horizon > 1 && !icTest.degrees_of_freedom,
    positive_ic_rate: icValues.length ? icValues.filter((value) => value > 0).length / icValues.length : null,
    regression,
    directional: direction,
    r2_out_of_sample: sst > 1e-24 ? 1 - sse / sst : null,
    r2_zero_benchmark: sstZero > 1e-24 ? 1 - sse / sstZero : null,
    fold_metrics: folds,
    fold_ic_mean: foldIcs.length ? mean(foldIcs) : null,
    fold_ic_min: foldIcs.length ? Math.min(...foldIcs) : null,
    fold_sign_consistency: foldIcs.length ? foldIcs.filter((value) => value > 0).length / foldIcs.length : null,
    quantile_long_return_mean: mean(longReturns),
    quantile_long_short_return_mean: mean(longShortReturns),
    quantile_long_short_sharpe: sharpeRatio(longShortReturns),
    psr: psr.psr,
    deflated_sharpe: dsr.dsr,
    deflated_sharpe_details: dsr,
    top_turnover_proxy: mean(topTurnoverProxies),
    ic_series: icSeries,
    long_short_returns: longShortReturns,
  };
}

/**
 * Coffre de holdout : une seule évaluation, enregistrée avant l'exécution.
 * `store` doit exposer reserveHoldoutAccess/getHoldoutAccess/completeHoldoutAccess.
 */
export class HoldoutVault {
  constructor(store, datasetId, { maxEvaluations = 1 } = {}) {
    if (maxEvaluations !== 1) throw new RangeError('The final holdout requires maxEvaluations = 1.');
    this.store = store;
    this.datasetId = datasetId;
    this.maxEvaluations = maxEvaluations;
  }

  status() {
    const access = this.store.getHoldoutAccess(this.datasetId);
    return {
      dataset_id: this.datasetId,
      locked: Boolean(access),
      access,
      policy: 'single_evaluation_per_dataset',
    };
  }

  evaluateOnce({ candidateId, evaluator }) {
    const existing = this.store.getHoldoutAccess(this.datasetId);
    if (existing) {
      throw new Error(`Holdout already consumed by ${existing.candidate_id} on ${existing.accessed_at}. Any new evaluation would be selection leakage.`);
    }
    if (typeof evaluator !== 'function') throw new TypeError('evaluator must be a function.');
    this.store.reserveHoldoutAccess(this.datasetId, candidateId);
    try {
      const result = evaluator();
      this.store.completeHoldoutAccess(this.datasetId, { status: 'completed', result });
      return result;
    } catch (error) {
      this.store.completeHoldoutAccess(this.datasetId, { status: 'failed', error: String(error?.message || error) });
      throw error;
    }
  }
}
