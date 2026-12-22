import test from 'node:test';
import assert from 'node:assert/strict';
import {
  neweyWestTest,
  falseDiscoveryRate,
  probabilisticSharpeRatio,
  deflatedSharpeRatio,
  expectedMaxSharpe,
  probabilityOfBacktestOverfitting,
  whiteRealityCheck,
} from '../src/engine/discovery/statistics.js';
import {
  assignFinalHoldout,
  panelWalkForwardSplits,
  assertSplitIntegrity,
  HoldoutVault,
} from '../src/engine/discovery/validation.js';
import { buildFeatureDataset, createStandardFeatureRegistry } from '../src/engine/discovery/features.js';
import { normalizeBars } from '../src/engine/discovery/data.js';
import { ResearchStore } from '../src/engine/discovery/store.js';
import { makeBars, linearRegressionData } from './helpers/discovery-fixtures.js';
import { RidgeModel, MeanModel, RandomForestModel, GradientBoostingModel, regressionMetrics } from '../src/engine/discovery/models.js';

function panel(days = 260) {
  const bars = makeBars({ days, seed: 19 });
  const normalized = normalizeBars(bars, { source: 'test' });
  const dataset = buildFeatureDataset(normalized.bars, {
    registry: createStandardFeatureRegistry({ windows: [5, 10], momentumWindows: [5, 10] }),
    horizons: [1, 3, 5],
  });
  return assignFinalHoldout(dataset, { fraction: 0.2, minDates: 30 });
}

test('Newey-West : moyenne, p-value et autocorrélation', () => {
  const independent = [1, -1, 1, -1, 1, -1, 1, -1];
  const result = neweyWestTest(independent, { lag: 0 });
  assert.equal(result.n, 8);
  assert.equal(result.mean, 0);
  assert.ok(result.p_value > 0.9);
  const trend = neweyWestTest([1, 2, 3, 4, 5, 6, 7, 8], { lag: 2 });
  assert.ok(trend.t_statistic > 0);
  assert.ok(trend.p_value < 0.05);
});

test('FDR Benjamini-Hochberg et Benjamini-Yekutieli', () => {
  const p = [0.001, 0.005, 0.01, 0.02, 0.03, 0.5];
  const bh = falseDiscoveryRate(p, { alpha: 0.05, method: 'BH' });
  assert.equal(bh.tested, 6);
  assert.equal(bh.rejected, 5);
  assert.ok(bh.results[0].q_value <= bh.results[4].q_value);
  const by = falseDiscoveryRate(p, { alpha: 0.05, method: 'BY' });
  assert.ok(by.rejected <= bh.rejected);
  assert.ok(by.harmonic_factor > 1);
  assert.equal(falseDiscoveryRate([null, NaN], {}).tested, 0);
});

test('PSR/DSR : le nombre d’essais déflate le Sharpe', () => {
  const returns = Array.from({ length: 300 }, (_, index) => 0.001 + 0.004 * Math.sin(index * 0.17));
  const psr = probabilisticSharpeRatio(returns);
  assert.ok(psr.psr > 0.5);
  const trials = Array.from({ length: 200 }, (_, index) => Math.sin(index) * 0.1);
  const dsr = deflatedSharpeRatio(returns, { trialSharpes: trials, trialCount: 200 });
  assert.ok(expectedMaxSharpe(trials, { trialCount: 200 }) > 0);
  assert.ok(dsr.dsr <= psr.psr);
  assert.equal(dsr.trial_count, 200);
});

test('PBO : un gagnant persistant donne un faible surapprentissage', () => {
  const matrix = [];
  for (let period = 0; period < 16; period += 1) {
    matrix.push([0.01 + period * 0.0001, -0.005 + (period % 3) * 0.001, 0.002 * Math.sin(period)]);
  }
  const result = probabilityOfBacktestOverfitting(matrix, { partitions: 4, metric: 'mean' });
  assert.ok(result.combinations > 0);
  assert.equal(result.pbo, 0);
  assert.ok(result.mean_rank_correlation > 0.5);
});

test('White Reality Check : signal positif détecté, bruit non significatif', () => {
  const positive = Array.from({ length: 80 }, (_, index) => [0.004 + 0.001 * Math.sin(index), 0.0001 * Math.cos(index)]);
  const signal = whiteRealityCheck(positive, { iterations: 300, blockLength: 5, seed: 3 });
  assert.ok(signal.p_value <= 0.05);
  const noise = Array.from({ length: 80 }, (_, index) => [0.001 * Math.sin(index * 1.7), 0.001 * Math.cos(index * 0.9)]);
  const nullResult = whiteRealityCheck(noise, { iterations: 300, blockLength: 5, seed: 3 });
  assert.ok(nullResult.p_value > 0.05);
});

test('walk-forward : purge, embargo et intégrité sur tous les plis', () => {
  const dataset = panel();
  const splits = panelWalkForwardSplits(dataset, {
    folds: 3,
    horizon: 5,
    embargo: 2,
    minTrainDates: 40,
    holdoutStart: dataset.holdout.start_date,
  });
  assert.equal(splits.length, 3);
  for (const split of splits) {
    const integrity = assertSplitIntegrity(split, dataset, 5);
    assert.equal(integrity.clean, true);
    assert.equal(integrity.shared.length, 0);
    assert.equal(integrity.future_train.length, 0);
    assert.ok(split.train_dates.at(-1) < split.test_start);
    assert.ok(split.purged >= 0);
  }
});

test('holdout final : dates séparées et accès unique même après échec', () => {
  const dataset = panel();
  assert.ok(dataset.developmentDates.at(-1) < dataset.holdout.start_date);
  assert.equal(dataset.holdout.access_policy, 'single_evaluation_per_dataset');
  const store = new ResearchStore(':memory:');
  const vault = new HoldoutVault(store, 'ds-test');
  assert.equal(vault.status().locked, false);
  assert.throws(() => vault.evaluateOnce({ candidateId: 'c1', evaluator: () => { throw new Error('échec'); } }), /échec/);
  assert.equal(vault.status().locked, true);
  assert.throws(() => vault.evaluateOnce({ candidateId: 'c2', evaluator: () => 1 }), /already consumed/);
  store.close();
});

test('modèles : ridge bat la moyenne sur relation linéaire, forêts/boosting reproductibles', () => {
  const { X, y } = linearRegressionData();
  const trainX = X.slice(0, 180);
  const trainY = y.slice(0, 180);
  const testX = X.slice(180);
  const testY = y.slice(180);
  const mean = new MeanModel().fit(trainX, trainY);
  const ridge = new RidgeModel({ alpha: 0.001 }).fit(trainX, trainY);
  const meanMetrics = regressionMetrics(testY, mean.predict(testX));
  const ridgeMetrics = regressionMetrics(testY, ridge.predict(testX));
  assert.ok(ridgeMetrics.r2 > 0.99);
  assert.ok(ridgeMetrics.rmse < meanMetrics.rmse);
  const rfA = new RandomForestModel({ trees: 8, maxDepth: 3, seed: 5 }).fit(trainX, trainY);
  const rfB = new RandomForestModel({ trees: 8, maxDepth: 3, seed: 5 }).fit(trainX, trainY);
  assert.deepEqual(rfA.predict(testX), rfB.predict(testX));
  const gb = new GradientBoostingModel({ trees: 8, maxDepth: 2, seed: 5 }).fit(trainX, trainY);
  assert.equal(gb.predict(testX).length, testY.length);
  assert.ok(Number.isFinite(gb.serialize().complexity));
});
