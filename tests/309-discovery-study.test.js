import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBacktest, scoresToTargetWeights } from '../src/engine/discovery/backtest.js';
import { seededRandom } from '../src/engine/discovery/canonical.js';
import { DiscoveryEngine } from '../src/engine/discovery/engine.js';
import { DiscoveryEvaluator, dailyLongShortReturns, marketDays } from '../src/engine/discovery/evaluator.js';
import { SearchSpace } from '../src/engine/discovery/search.js';
import { overlappingMeanTest, overlappingVariance, probabilisticSharpeRatio } from '../src/engine/discovery/statistics.js';
import { extremes, sharedPlaces } from '../src/engine/discovery/ties.js';
import { evaluatePredictions, panelWalkForwardSplits } from '../src/engine/discovery/validation.js';
import { describeExpression } from '../src/engine/research/expressions.js';
import { makeBars } from './helpers/discovery-fixtures.js';

/** Defects of the discovery study (`npm run discover`) found by an audit on 26 December 2026, each shown by a case whose answer is known. */
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`); const day = (i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10); const days = (n) => Array.from({ length: n }, (_, i) => day(i));
const bar = (date, close, volume = 1e9) => ({ date, close, volume }); const NO_COST = { transactionCostBps: 0, slippageBps: 0, impactCoefficientBps: 0 };

test('Equal scores share the places, whatever the names', () => {
  assert.deepEqual(sharedPlaces([3, 2, 1], 2), [1, 1, 0]); assert.deepEqual(sharedPlaces([3, 2, 2, 2], 2), [1, 1 / 3, 1 / 3, 1 / 3]); assert.deepEqual(sharedPlaces([1, 1, 1, 1], 2), [0.5, 0.5, 0.5, 0.5]); assert.deepEqual(sharedPlaces([5], 3), [1]); assert.deepEqual(sharedPlaces([], 3), []);
  const rows = [['a', 1, 10], ['b', 1, 20], ['c', 1, 60]].map(([symbol, predicted, actual]) => ({ symbol, predicted, actual, date: 'd' })); const { best, worst, chosen } = extremes(rows, 1, (r) => r.predicted, (r) => r.actual); near(best, 30); near(worst, 30); assert.equal(chosen.length, 3, 'a constant forecast has neither best nor worst');
  assert.deepEqual(sharedPlaces([4, 3, 2, 1, 0], 3), [1, 1, 1, 0, 0]); assert.deepEqual(sharedPlaces([4, 4, 2, 2, 0], 3), [1, 1, 0.5, 0.5, 0]);
  const list = [[5, 100], [4, 40], [4, 20], [1, 7], [0, 3], [0, 1]].map(([predicted, actual]) => ({ predicted, actual })); const two = extremes(list, 2, (r) => r.predicted, (r) => r.actual); near(two.best, (100 + 30) / 2); near(two.worst, (3 + 1) / 2); assert.deepEqual(two.chosen.map((r) => r.actual), [100, 40, 20]);
  const weights = (scores, options) => Object.fromEntries([...scoresToTargetWeights(new Map(Object.entries(scores).map(([s, v]) => [s, [v]])), ['d'], { maxWeight: 1, ...options })].map(([s, [w]]) => [s, Number(w.toFixed(6))]));
  assert.deepEqual(weights({ a: 0, b: 0, c: 0, d: 0 }, { mode: 'top_k', topK: 2 }), { a: 0.25, b: 0.25, c: 0.25, d: 0.25 }); assert.deepEqual(weights({ a: 2, b: 1, c: 1, d: 0 }, { mode: 'top_k', topK: 2 }), { a: 0.5, b: 0.25, c: 0.25, d: 0 });
  assert.deepEqual(weights({ a: 0, b: 0, c: 0, d: 0 }, { mode: 'long_short', topFraction: 0.5 }), { a: 0, b: 0, c: 0, d: 0 }); assert.deepEqual(weights({ a: 3, b: 1, c: 1, d: 0 }, { mode: 'rank' }), { a: 0.4, b: 0.25, c: 0.25, d: 0.1 }); assert.deepEqual(weights({ a: 2, b: 3, c: 1 }, { mode: 'long_short', topFraction: 0.4 }), { a: 0, b: 0.5, c: -0.5 });
});

test('Days of the market: neither a stock that stops nor a late one takes them away', () => {
  const all = days(10); const on = (list) => list.map((date) => bar(date, 10));
  assert.deepEqual(marketDays({ a: on(all), b: on(all), stop: on(all.slice(0, 4)), late: on(all.slice(6)) }), all); assert.deepEqual(marketDays(new Map([['a', on(all.slice(0, 5))], ['b', on(all.slice(5))]])), all, 'none in common');
  assert.deepEqual(marketDays({ a: on(all), b: on(all.filter((_, i) => i !== 5)), c: on(all.filter((_, i) => i !== 5)) }), all.filter((_, i) => i !== 5), 'one stock alone does not make a day'); assert.deepEqual(marketDays({}), []); assert.deepEqual(marketDays({ a: [], b: on(all) }), all);
});

test('A stock that is not quoted is neither bought nor sold, keeps its last price and its place', () => {
  const dates = days(6); const quote = (closes) => closes.map((close, i) => (close === null ? { ...bar(dates[i], closes.slice(0, i).findLast((c) => c !== null)), stale: true } : bar(dates[i], close)));
  const run = (weights, b) => runBacktest({ barsBySymbol: new Map([['A', quote([10, 10, 10, 10, 10, 10])], ['B', quote(b)]]), targetWeights: new Map(Object.entries(weights)), maxWeight: 1, ...NO_COST });
  const { daily, trades } = run({ A: [0, 1, 1, 1, 1, 1], B: [1, 0, 0, 0, 0, 0] }, [20, 20, null, null, 40, 40]);
  assert.deepEqual(trades.map((t) => [t.date, t.symbol, t.side, Math.round(t.executed_notional)]), [[dates[1], 'B', 'buy', 100_000], [dates[4], 'B', 'sell', 200_000], [dates[4], 'A', 'buy', 200_000]], 'nothing on the two days without a quote, and nothing bought with money that is not there');
  assert.deepEqual(daily.map((d) => Math.round(d.equity)), [100_000, 100_000, 100_000, 100_000, 200_000, 200_000]); assert.ok(daily.every((d) => d.gross_exposure <= 1 + 1e-9));
  const half = run({ A: [0.5, 1, 1, 1, 1, 1], B: [0.5, 0, 0, 0, 0, 0] }, [20, 20, null, null, null, null]); assert.deepEqual(half.trades.map((t) => [t.symbol, t.side]), [['A', 'buy'], ['B', 'buy']]); near(half.daily.at(-1).gross_exposure, 1, 1e-6);
});

test('Buy and hold is bought once: it is not put back to equal amounts every day', () => {
  const dates = days(5); const a = [10, 20, 10, 20, 10]; const { benchmark } = runBacktest({ barsBySymbol: { A: a.map((c, i) => bar(dates[i], c)), B: dates.map((d) => bar(d, 10)) }, targetWeights: { A: a.map(() => 0), B: a.map(() => 0) } });
  assert.deepEqual(benchmark.equity.map(Math.round), [100_000, 150_000, 100_000, 150_000, 100_000]);
});

/** Ten stocks of constant growth, the first one the fastest, and forecasts that know it. */
function perfect() {
  const dates = days(80); const symbols = Array.from({ length: 10 }, (_, i) => `S${i}`); const bars = new Map(symbols.map((s, k) => [s, dates.map((d, i) => bar(d, 100 * (1 + (4.5 - k) / 1000) ** i))]));
  const evaluator = new DiscoveryEvaluator({ dataset: { dates, rows: [], featureIds: [] }, barsBySymbol: bars, registry: null, costConfig: NO_COST }); const predictions = dates.flatMap((date, i) => symbols.map((symbol, k) => ({ date, date_index: i, symbol, predicted: -k, actual: 0 })));
  return { bars, dates, evaluator, predictions };
}

test('The portfolio that sells the worst short really does, in its costs too', () => {
  const { evaluator, predictions } = perfect(); const candidate = { portfolio: { mode: 'long_short', topFraction: 0.2, maxWeight: 0.25 } }; const { metrics } = evaluator.portfolioFromPredictions(predictions, candidate).result;
  near(metrics.average_net_exposure, 0, 0.02); assert.ok(metrics.average_gross_exposure > 0.95); const long = evaluator.portfolioFromPredictions(predictions, { portfolio: { mode: 'top_k', topK: 2, maxWeight: 0.25 } }).result.metrics; assert.ok(long.average_net_exposure > 0.45);
  const [free] = evaluator.costStress(predictions, candidate, [0]); near(free.total_return_pct, metrics.total_return_pct, 1e-6);
});

test('One stopped stock no longer takes the portfolio away', () => {
  const { bars, dates, evaluator, predictions } = perfect(); const alone = evaluator.portfolioFromPredictions(predictions, { portfolio: { mode: 'top_k', topK: 2 } });
  const more = new Map([...bars, ['STOP', dates.slice(0, 5).map((d) => bar(d, 50))]]); const wide = new DiscoveryEvaluator({ dataset: { dates, rows: [], featureIds: [] }, barsBySymbol: more, registry: null, costConfig: NO_COST });
  const seen = wide.portfolioFromPredictions(predictions, { portfolio: { mode: 'top_k', topK: 2 } }); assert.equal(seen.dates.length, 80); near(seen.result.metrics.total_return_pct, alone.result.metrics.total_return_pct, 1e-9);
});

test('A mean of returns that overlap: the exact figure on a known case, and the right rate of errors on noise', () => {
  assert.equal(overlappingVariance(new Array(30).fill(0).map((_, i) => i % 3), 10), null, 'three independent returns say nothing'); assert.equal(overlappingMeanTest([1, 2, 3, 4, 5, 6], 5).p_value, 1); assert.equal(overlappingMeanTest([1, 2], 5).p_value, null);
  // A pure cosine of the first frequency: all its variance is in one of the four projections, n / 2 × amplitude².
  const n = 40; const wave = Array.from({ length: n }, (_, i) => 3 + 2 * Math.cos(Math.PI * (i + 0.5) / n)); const { variance, degrees } = overlappingVariance(wave, 5); assert.equal(degrees, 4); near(variance, 2 / n * (n / 2 * 2) ** 2 / 4, 1e-9);
  const random = seededRandom(11); const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()); let kept = 0; let sure = 0; const TRIES = 400;
  for (let k = 0; k < TRIES; k += 1) { const noise = Array.from({ length: 170 }, normal); const sums = Array.from({ length: 160 }, (_, i) => noise.slice(i, i + 10).reduce((a, b) => a + b, 0)); if (overlappingMeanTest(sums, 10).p_value <= 0.1) kept += 1; if (probabilisticSharpeRatio(sums, { overlap: 10 }).psr >= 0.9) sure += 1; }
  assert.ok(kept / TRIES > 0.05 && kept / TRIES < 0.16, `${kept} of ${TRIES}`); assert.ok(sure / TRIES < 0.16, `${sure} of ${TRIES}`);
  const flat = probabilisticSharpeRatio([0.1, 0.2, -0.1, 0.3, 0.1, 0.2]); assert.equal(flat.effective_observations, 6, 'one day at a time: unchanged');
});

test('Metrics: the sign of a fold is the mean of its days, and a constant forecast earns nothing', () => {
  // Each day the ranking is right, and the days that go up are those where the forecasts are low.
  const rows = [0, 1, 2, 3].flatMap((d) => [0, 1, 2, 3, 4].map((k) => ({ date: day(d), date_index: d, symbol: `S${k}`, fold: 0, predicted: k - 10 * d, actual: k / 100 + d }))); const right = evaluatePredictions(rows); assert.equal(right.fold_metrics[0].rank_ic, 1); assert.equal(right.fold_sign_consistency, 1);
  const constant = rows.map((row) => ({ ...row, predicted: 0 })); assert.ok(evaluatePredictions(constant).long_short_returns.every((v) => Math.abs(v) < 1e-12)); assert.ok(dailyLongShortReturns(constant).every((r) => Math.abs(r.value) < 1e-12));
});

test('No return of a test reads the window kept for later', () => {
  const dates = days(200); const rows = dates.flatMap((date, i) => ['A', 'B'].map((symbol) => ({ date, date_index: i, symbol, labels: { h5: i + 6 < 200 ? { end_date: dates[i + 6], value: 0 } : null } })));
  const splits = panelWalkForwardSplits({ dates, rows }, { folds: 3, horizon: 5, minTrainDates: 10, holdoutStart: dates[160] }); const last = splits.at(-1); assert.equal(last.test_purged, 12); assert.equal(splits[0].test_purged, 0);
  for (const { test: indices } of splits) for (const i of indices) assert.ok(rows[i].labels.h5.end_date < dates[160], rows[i].date);
});

test('A whole number moves both ways when a candidate is changed', () => {
  const space = new SearchSpace({ n: { type: 'int', min: 0, max: 100 } }); const random = seededRandom(3); const moves = Array.from({ length: 400 }, () => space.mutate({ n: 50 }, random, { rate: 1 }).n - 50);
  const up = moves.filter((m) => m > 0).length; assert.ok(up > 160 && up < 240, String(up)); assert.ok(moves.every((m) => m !== 0));
});

test('The same study twice on the same base says the same thing twice', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-again-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const bars = makeBars({ symbols: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'], days: 320, seed: 31, predictive: true });
  const config = { datasetName: 'again', seed: 1031, holdout: { fraction: 0.2, minDates: 40 }, search: { budget: 6, folds: 2, minTrainDates: 60, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['mean', 'ridge'] }, validation: { folds: 2, minTrainDates: 60, maxCandidates: 2 }, artifactsDir: path.join(dir, 'a') };
  const study = async () => { const engine = new DiscoveryEngine({ dbPath: path.join(dir, 'r.db'), config }); const { summary } = await engine.run({ bars }); engine.close?.(); const v = summary.independent_validation; return [v.tested, v.failed, summary.independently_validated, v.evaluations.map((e) => [e.decision, e.q_value ?? null])]; };
  const first = await study(); assert.equal(first[0], 2); assert.ok(first[2] >= 1); assert.deepEqual(await study(), first);
});

test('The days that an expression needs: windows inside one another add up, two sides do not', () => {
  const x = (name) => ({ type: 'feature', name }); const definitions = { a: { lookback_observations: 20 }, b: { lookback_observations: 5 } }; const z = { op: 'rolling_zscore', arg: x('a'), window: 63 }; const l = { op: 'lag', arg: x('b'), window: 10 };
  const needs = (expression) => describeExpression(expression, definitions).lookback_observations; assert.deepEqual([needs(z), needs(l), needs({ op: 'mul', left: z, right: l }), needs({ op: 'lag', arg: z, window: 10 }), needs(x('a')), needs(x('unknown'))], [82, 15, 82, 92, 20, 0]);
});

/** Found by the review of the corrections above: the days shared by all the stocks were hiding these. */
test('Nothing announces that a stock will stop: it is held until its last quote, and its fall is counted', () => {
  const dates = days(120); const dataset = { dates, featureIds: [], rows: [] }; const bars = new Map();
  for (const [symbol, n] of [['A', 120], ['B', 120], ['X', 90]]) { bars.set(symbol, []); let close = 100; for (let i = 0; i < n; i += 1) { if (symbol === 'X' && i >= 84) close *= 0.8; bars.get(symbol).push(bar(dates[i], close)); dataset.rows.push({ date: dates[i], date_index: i, symbol, features: {}, labels: { h10: i + 11 < n ? { end_date: dates[i + 11], value: 0 } : null } }); } }
  const evaluator = new DiscoveryEvaluator({ dataset, barsBySymbol: bars, registry: null, costConfig: NO_COST }); const at = (from, to) => dataset.rows.map((row, i) => (row.date_index >= from && row.date_index < to ? i : -1)).filter((i) => i >= 0);
  const { predictions, test_rows: known } = evaluator.fitPredict({ candidate: { model: { type: 'mean' }, featureSelection: { enabled: false }, seed: 1 }, fold: { fold: 0, train: at(0, 40), test: at(50, 120), train_dates: [], test_dates: [] }, foldIndex: 0, featureIds: [], horizon: 10, field: 'value', resource: 1 });
  assert.equal(predictions.filter((row) => row.symbol === 'X').at(-1).date, dates[89]); assert.ok(known < predictions.length); assert.equal(evaluatePredictions(predictions, { horizon: 10 }).n, known, 'the measures only take the known results');
  const { result } = evaluator.portfolioFromPredictions(predictions, { portfolio: { mode: 'top_k', topK: 3, maxWeight: 1 } }); assert.ok(result.daily.at(-1).positions.X > 0); near(result.metrics.total_return_pct, ((1 - 0.2 / 3) ** 6 - 1) * 100, 1e-6); // a third of it, put back to a third every day
});

test('On the last days kept away from the holdout, the stocks that stop soon are not left alone', () => {
  const dates = days(200); const rows = dates.flatMap((date, i) => ['A', 'B', 'C', 'STOP'].map((symbol) => { const end = symbol === 'STOP' ? 158 : 200; return i < end ? { date, date_index: i, symbol, labels: { h5: i + 6 < end ? { end_date: dates[i + 6], value: 0 } : null } } : null; })).filter(Boolean);
  const last = panelWalkForwardSplits({ dates, rows }, { folds: 3, horizon: 5, minTrainDates: 10, holdoutStart: dates[160] }).at(-1); const byDay = Map.groupBy(last.test, (i) => rows[i].date); assert.ok([...byDay.values()].every((list) => list.length === 4)); assert.equal([...byDay.keys()].at(-1), dates[153]);
});

test('A stock held and not quoted for one day is neither sold nor bought back', () => {
  const dates = days(40); const symbols = ['A', 'B', 'C']; const bars = new Map(symbols.map((s) => [s, dates.map((d) => bar(d, 10)).filter((_, i) => s !== 'C' || i % 10 !== 5)]));
  const evaluator = new DiscoveryEvaluator({ dataset: { dates, rows: [], featureIds: [] }, barsBySymbol: bars, registry: null, costConfig: NO_COST }); const forecasts = [...bars].flatMap(([symbol, list]) => list.map(({ date }) => ({ date, symbol, predicted: symbol === 'A' ? 0 : 1 })));
  const { result } = evaluator.portfolioFromPredictions(forecasts, { portfolio: { mode: 'top_k', topK: 2, maxWeight: 0.5 } }); assert.deepEqual(result.trades.map((t) => [t.symbol, t.side, t.date]), [['B', 'buy', dates[1]], ['C', 'buy', dates[1]]]); near(result.metrics.turnover, 0.5);
});

test('A window too short says so; ratios of the trials are all on the same scale; a lost file is worked out again', async (t) => {
  const rows = (n) => Array.from({ length: n }, (_, d) => [0, 1, 2, 3, 4].map((k) => ({ date: day(d), date_index: d, symbol: `S${k}`, fold: 0, predicted: k, actual: k + ((d * 7 + k * 3) % 5) }))).flat();
  assert.equal(evaluatePredictions(rows(30), { horizon: 10 }).window_too_short, true); assert.equal(evaluatePredictions(rows(41), { horizon: 10 }).window_too_short, false); assert.equal(evaluatePredictions(rows(5), { horizon: 1 }).window_too_short, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-lost-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const bars = makeBars({ symbols: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'], days: 320, seed: 31, predictive: true });
  const config = { datasetName: 'lost', seed: 1031, holdout: { fraction: 0.2, minDates: 40 }, search: { budget: 6, folds: 2, minTrainDates: 60, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['mean', 'ridge'] }, validation: { folds: 2, minTrainDates: 60, maxCandidates: 2 }, artifactsDir: path.join(dir, 'a') };
  const study = async () => { const engine = new DiscoveryEngine({ dbPath: path.join(dir, 'r.db'), config }); const { summary } = await engine.run({ bars }); const { dailyTrialSharpes } = engine.searchTrialStatistics(summary.dataset_id); engine.close?.(); return [summary.independent_validation.evaluations.map((e) => e.decision), dailyTrialSharpes]; };
  const [first, ratios] = await study(); assert.ok(first.includes('validated')); assert.ok(ratios.length && ratios.every((ratio) => Math.abs(ratio) < 2), 'one day at a time, not one year'); fs.rmSync(config.artifactsDir, { recursive: true }); const [again] = await study(); assert.deepEqual(again, first);
});
