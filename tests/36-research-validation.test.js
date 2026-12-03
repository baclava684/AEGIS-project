import test from 'node:test';
import assert from 'node:assert/strict';

import { runEventBacktest } from '../src/engine/simulation/engine.js';
import {
  baselineStrategies,
  buyAndHoldStrategy,
  equalWeightStrategy,
} from '../src/engine/simulation/strategies.js';
import {
  blockBootstrapStrategy,
  buildRunCard,
  chronologicalSplits,
  marketFingerprint,
  parameterGrid,
  regimePerformance,
  runAblationStudy,
  runCostSensitivity,
  runParameterSensitivity,
  runWalkForwardBacktest,
} from '../src/engine/simulation/validation.js';
import { compareModels, runForecastEvaluation } from '../src/engine/validation/harness.js';

const dateAt = (index) => new Date(Date.UTC(2023, 0, 1 + index)).toISOString().slice(0, 10);

function makeBars(tickers, days, generator) {
  const bars = [];
  for (const ticker of tickers) {
    for (let index = 0; index < days; index += 1) {
      const close = generator(ticker, index);
      const open = index === 0 ? close : generator(ticker, index - 1);
      bars.push({
        ticker,
        date: dateAt(index),
        open,
        high: Math.max(open, close) * 1.01,
        low: Math.min(open, close) * 0.99,
        close,
        volume: 100000 + index * 10,
      });
    }
  }
  return bars;
}

const bars = makeBars(['AAA', 'BBB'], 180, (ticker, index) => {
  if (ticker === 'AAA') return 100 + index * 0.5 + Math.sin(index / 7) * 3;
  return 200 - index * 0.2 + Math.cos(index / 9) * 2;
});

test('marketFingerprint : déterministe, sensible aux données, sans mutation', () => {
  const first = marketFingerprint(bars);
  const second = marketFingerprint(bars);
  assert.equal(first.hash, second.hash);
  assert.equal(first.rows, bars.length);
  assert.equal(first.sessions, 180);
  assert.deepEqual(first.tickers, ['AAA', 'BBB']);
  const changed = bars.map((row) => ({ ...row }));
  changed[10].close += 1;
  assert.notEqual(marketFingerprint(changed).hash, first.hash);
});

test('chronologicalSplits : ordre, embargo et fenêtres glissantes', () => {
  const dates = Array.from({ length: 100 }, (_, index) => dateAt(index));
  const splits = chronologicalSplits(dates, {
    folds: 3,
    trainSize: 40,
    testSize: 10,
    embargo: 2,
    expanding: false,
  });
  assert.equal(splits.length, 3);
  for (const split of splits) {
    assert.equal(split.trainDates.length, 40);
    assert.equal(split.testDates.length, 10);
    assert.ok(split.trainEnd < split.testStart);
    const gap = dates.indexOf(split.testStart) - dates.indexOf(split.trainEnd) - 1;
    assert.equal(gap, 2, 'deux séances purgées entre train et test');
    assert.ok(split.trainDates.every((date) => date <= split.trainEnd));
    assert.ok(split.testDates.every((date) => date >= split.testStart));
  }
  assert.ok(splits[0].testEnd < splits[1].testStart);
  assert.throws(() => chronologicalSplits(dates.slice(0, 3)), RangeError);
});

test('walk-forward : la fabrique ne voit que le train, le test est hors échantillon', () => {
  const seen = [];
  const result = runWalkForwardBacktest({
    bars,
    folds: 3,
    trainSize: 60,
    testSize: 20,
    embargo: 2,
    expanding: false,
    initialCash: 100000,
    feeBps: 2,
    strategyFactory: ({ fold, trainBars, trainDates, trainEnd }) => {
      seen.push({ fold, trainEnd, max: trainDates.at(-1), count: trainDates.length });
      for (const rows of trainBars.values()) {
        assert.ok(rows.every((row) => row.date <= trainEnd));
      }
      return equalWeightStrategy(['AAA', 'BBB']);
    },
  });
  assert.equal(result.folds.length, 3);
  assert.deepEqual(seen.map((item) => item.count), [60, 60, 60]);
  assert.ok(seen.every((item) => item.max <= result.folds[item.fold].train.end));
  assert.equal(result.real_orders_enabled, false);
  assert.equal(result.out_of_sample.dates.length, 60);
  assert.equal(new Set(result.out_of_sample.dates).size, 60);
  assert.ok(result.out_of_sample.dates.every((date, index, all) => index === 0 || date > all[index - 1]));
  assert.equal(result.out_of_sample.metrics.observations, 60);
  assert.equal(result.data.hash, marketFingerprint(bars).hash);
  for (const fold of result.folds) {
    assert.equal(fold.test.sessions, 20);
    assert.ok(fold.train.end < fold.test.start);
    assert.equal(fold.embargo_sessions, 2);
  }
});

test('walk-forward : capital chaîné et métriques cohérentes', () => {
  const result = runWalkForwardBacktest({
    bars,
    folds: 2,
    trainSize: 80,
    testSize: 20,
    initialCash: 50000,
    strategyFactory: () => buyAndHoldStrategy({ AAA: 0.6, BBB: 0.4 }),
  });
  const daily = result.out_of_sample.daily;
  assert.equal(daily.length, 40);
  assert.equal(Number(daily[0].equity.toFixed(2)), Number((50000 * (1 + daily[0].daily_return)).toFixed(2)));
  for (let index = 1; index < daily.length; index += 1) {
    const expected = daily[index - 1].equity * (1 + daily[index].daily_return);
    assert.ok(Math.abs(daily[index].equity - expected) < 1e-6);
  }
});

test('parameterGrid et sensibilité : distribution, pas classement trompeur', () => {
  const grid = parameterGrid({ a: [1, 2], b: ['x', 'y'] });
  assert.deepEqual(grid, [
    { a: 1, b: 'x' }, { a: 1, b: 'y' }, { a: 2, b: 'x' }, { a: 2, b: 'y' },
  ]);
  const result = runParameterSensitivity({
    bars,
    grid: { weight: [0.25, 0.75] },
    initialCash: 100000,
    strategyFactory: ({ weight }) => buyAndHoldStrategy({ AAA: weight, BBB: 1 - weight }),
  });
  assert.equal(result.trials.length, 2);
  assert.equal(result.summary.total_return_pct.n, 2);
  assert.match(result.warning, /surapprentissage/);
});

test('sensibilité aux coûts : les frais dégradent le résultat à stratégie identique', () => {
  const result = runCostSensitivity({
    bars,
    initialCash: 100000,
    strategyFactory: () => buyAndHoldStrategy({ AAA: 0.5, BBB: 0.5 }),
    scenarios: [
      { name: 'zero', feeBps: 0, slippageBps: 0 },
      { name: 'couteux', feeBps: 50, slippageBps: 50, fixedFee: 10 },
    ],
  });
  const [free, costly] = result.scenarios;
  assert.ok(costly.metrics.total_return_pct < free.metrics.total_return_pct);
  assert.ok(costly.metrics.total_fees > free.metrics.total_fees);
  assert.equal(result.real_orders_enabled, false);
});

test('ablation : deltas contre la référence sur les mêmes barres', () => {
  const result = runAblationStudy({
    bars,
    initialCash: 100000,
    baseline: 'full',
    variants: {
      full: () => buyAndHoldStrategy({ AAA: 0.5, BBB: 0.5 }),
      cash: () => () => ({ targets: {} }),
      concentrated: () => buyAndHoldStrategy({ AAA: 1 }),
    },
  });
  assert.equal(result.baseline, 'full');
  assert.equal(result.delta_vs_baseline.full.total_return_pct, 0);
  assert.equal(result.runs.cash.metrics.total_return_pct, 0);
  assert.equal(result.delta_vs_baseline.cash.total_return_pct, -result.runs.full.metrics.total_return_pct);
});

test('regimePerformance : statistiques conditionnelles sans mélange de dates', () => {
  const daily = [];
  let equity = 100;
  for (let index = 0; index < 40; index += 1) {
    const value = index % 2 === 0 ? 0.01 : -0.005;
    equity *= 1 + value;
    daily.push({ date: dateAt(index), daily_return: value, equity });
  }
  const regimes = new Map(daily.map((row, index) => [row.date, index % 2 === 0 ? 'pair' : 'impair']));
  const result = regimePerformance(daily, regimes);
  assert.equal(result.pair.observations, 20);
  assert.equal(result.impair.observations, 20);
  assert.equal(result.pair.positive_days_pct, 100);
  assert.equal(result.impair.positive_days_pct, 0);
  assert.ok(result.pair.total_return_pct > 0);
  assert.ok(result.impair.total_return_pct < 0);
});

test('blockBootstrapStrategy : reproductible et borné', () => {
  const daily = [];
  let equity = 100;
  for (let index = 0; index < 120; index += 1) {
    const value = Math.sin(index / 8) * 0.01;
    equity *= 1 + value;
    daily.push({ date: dateAt(index), daily_return: value, equity });
  }
  const first = blockBootstrapStrategy(daily, { blockLength: 10, iterations: 200, seed: 7 });
  const second = blockBootstrapStrategy(daily, { blockLength: 10, iterations: 200, seed: 7 });
  assert.deepEqual(first, second);
  assert.equal(first.observations, 120);
  assert.ok(first.intervals.total_return_pct.ci_low <= first.intervals.total_return_pct.ci_high);
  assert.ok(first.intervals.max_drawdown_pct.ci_high <= 0);
  assert.ok(first.probability_positive_total_return_pct >= 0);
});

test('run card : identité reproductible, limites et absence d’ordre réel', () => {
  const run = runEventBacktest({
    bars,
    strategy: buyAndHoldStrategy({ AAA: 0.5, BBB: 0.5 }),
    initialCash: 100000,
  });
  const data = marketFingerprint(bars);
  const card = buildRunCard({
    run,
    strategyName: 'buy_hold_test',
    parameters: { AAA: 0.5, BBB: 0.5 },
    data,
    now: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(card.run_id, buildRunCard({
    run,
    strategyName: 'buy_hold_test',
    parameters: { AAA: 0.5, BBB: 0.5 },
    data,
    now: '2026-12-03T00:00:00.000Z',
  }).run_id);
  assert.equal(card.real_orders_enabled, false);
  assert.equal(card.data.hash, data.hash);
  assert.ok(card.limitations.length >= 3);
});

test('baselines : cash, achat-conservation et équipondération disponibles', () => {
  const strategies = baselineStrategies(['AAA', 'BBB']);
  assert.deepEqual(Object.keys(strategies).sort(), ['buy_and_hold_equal', 'cash', 'equal_weight']);
  const cash = runEventBacktest({ bars, strategy: strategies.cash, initialCash: 10000 });
  assert.equal(cash.metrics.total_return_pct, 0);
  assert.equal(cash.fills.length, 0);
});

test('harness : une série non chronologique est rejetée au lieu d’être lue par position', () => {
  const dates = Array.from({ length: 20 }, (_, index) => dateAt(index));
  const rows = dates.map((date, index) => ({ ticker: 'AAA', date, close: 100 + index }));
  [rows[5], rows[6]] = [rows[6], rows[5]];
  assert.throws(() => runForecastEvaluation({
    market: { tickers: ['AAA'], rowsByTicker: new Map([['AAA', rows]]) },
    models: { constant: (features) => ({ p10: features.last_close, p50: features.last_close, p90: features.last_close }) },
    horizonDays: 2,
    stepDays: 1,
    warmup: 2,
  }), /non chronologique/);
});

test('compareModels : direction null = absence d’appel, paire exclue', () => {
  const make = (direction) => [{
    date: '2024-01-01', dateIndex: 0, ticker: 'AAA', interval: 1, pinball: 1,
    absError: 1, covered: 1, width: 1, direction,
  }];
  const result = compareModels(make(null), make(1), { blockLength: 1 });
  assert.equal(result.direction.n_pairs, 0);
  assert.equal(result.direction.mean_diff, null);
});