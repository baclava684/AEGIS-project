import test from 'node:test';
import assert from 'node:assert/strict';
import { featureCorrelation, fitPca, mutualInformation, permutationImportance, selectFeatures, stabilitySelection, transformPca } from '../src/engine/discovery/featureSelection.js';
import { seededRandom } from '../src/engine/discovery/canonical.js';

const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≈ ${expected}`);
const all = (n) => Array.from({ length: n }, (_, i) => i);

const SYMBOLS = ['A', 'B', 'C', 'D', 'E', 'F'];
/** Rows of the days [from, to[, six securities a day. */
const days = (from, to) => all((to - from) * SYMBOLS.length).map((i) => from * SYMBOLS.length + i);

/** Six securities: `signal` leads the target, `copy` repeats it, `noise` is unrelated, `flat` never moves, `sparse` is mostly missing. */
function panel(sessions = 60, seed = 7) {
  const random = seededRandom(seed); const rows = []; const targets = [];
  for (let i = 0; i < sessions * SYMBOLS.length; i += 1) {
    const signal = random() - 0.5; const day = Math.floor(i / SYMBOLS.length);
    rows.push({ symbol: SYMBOLS[i % SYMBOLS.length], date: `d${String(day).padStart(4, '0')}`, date_index: day, features: { signal, copy: 2 * signal + 1, noise: random(), flat: 3, sparse: i % 5 ? null : signal } });
    targets.push(signal + 0.2 * (random() - 0.5));
  }
  return { dataset: { rows, featureIds: ['signal', 'copy', 'noise', 'flat', 'sparse'] }, targets };
}

test('Principal components: two features that move in opposite directions share one component', () => {
  const X = all(50).map((i) => [i, 100 - 3 * i]); const model = fitPca(X, all(50), { components: 2 });
  assert.equal(model.n_components, 1); close(model.explained_variance_ratio[0], 1, 1e-6); close(Math.abs(model.components[0][0]), Math.SQRT1_2, 1e-6); close(model.components[0][0], -model.components[0][1], 1e-6);
});

test('Principal components: the largest one comes first, even when the starting point misses it', () => {
  // Two independent pairs: a and b agree (0.6), c and d are opposed (−0.9 or so). The opposed pair explains more.
  const random = seededRandom(3); const X = all(400).map(() => { const u = random() - 0.5; const v = random() - 0.5; return [u, u + 0.7 * (random() - 0.5), v, -v + 0.1 * (random() - 0.5)]; });
  const model = fitPca(X, all(400), { components: 4 });
  assert.equal(model.n_components, 4); assert.deepEqual(model.eigenvalues, [...model.eigenvalues].sort((a, b) => b - a)); close(model.explained_variance_ratio.reduce((a, b) => a + b, 0), 1, 1e-6);
  assert.ok(Math.abs(model.components[0][2]) > 0.6 && Math.abs(model.components[0][3]) > 0.6, 'first component: the opposed pair');
  for (let i = 0; i < 4; i += 1) for (let j = 0; j <= i; j += 1) close(model.components[i].reduce((sum, value, k) => sum + value * model.components[j][k], 0), i === j ? 1 : 0, 1e-6);
  assert.deepEqual(Object.keys(model.eigenvalues), ['0', '1', '2', '3'], 'a plain list, identical once written to JSON'); assert.deepEqual(fitPca(X, all(400), { components: 4 }), model, 'same data, same result');
});

test('Principal components: fitted on the training rows only, a missing value takes their median', () => {
  const X = [...all(30).map((i) => [i, 2 * i + (i % 3)]), [1e9, -1e9]]; const train = all(30);
  const model = fitPca(X, train, { components: 1 }); assert.deepEqual(fitPca(X.slice(0, 30), train, { components: 1 }), model);
  assert.deepEqual(transformPca(model, [[null, 10]]), transformPca(model, [[model.medians[0], 10]])); close(transformPca(model, [model.means])[0][0], 0);
  assert.equal(fitPca([[1, 1], [1, 1]], [0, 1]).n_components, 0, 'nothing varies: no component'); assert.throws(() => fitPca(X, []), /empty sample/);
});

test('Mutual information: complete, absent, or not measurable', () => {
  const x = all(800); const random = seededRandom(5); close(mutualInformation(x, x), Math.log(8), 1e-3);
  close(mutualInformation(x, x.map((v) => (v - 400) ** 2)), Math.log(4), 0.05); // a relation that a correlation cannot see
  assert.ok(mutualInformation(x, x.map(() => random())) < 0.06); assert.equal(mutualInformation(x, x.map(() => 1)), 0);
  assert.equal(mutualInformation(x.slice(0, 19), x.slice(0, 19)), null); assert.equal(mutualInformation(x.map((v) => (v < 15 ? v : NaN)), x), null, 'missing values do not count');
});

test('Selection: a copy, a constant and a mostly missing feature are discarded, with the reason', () => {
  const { dataset, targets } = panel(); const train = days(0, 60); const result = selectFeatures(dataset, targets, train);
  assert.deepEqual(result.diagnostics.map((d) => d.feature_id).sort(), ['copy', 'noise', 'signal']); assert.ok(result.selected.includes('copy') !== result.selected.includes('signal'), 'one of the twins');
  const twin = result.rejected.find((r) => r.reason === 'redundancy'); close(twin.correlation, 1); assert.equal(result.train_observations, 360);
  const single = selectFeatures(dataset, targets, train, { featureIds: ['noise', 'signal'], maxFeatures: 1 }); assert.deepEqual(single.selected, ['signal']); assert.deepEqual(single.rejected, [{ feature_id: 'noise', reason: 'budget' }]);
  assert.deepEqual(selectFeatures(dataset, targets, train, { featureIds: ['noise', 'signal'], requireSignificance: true }).selected, ['signal'], 'the unrelated feature is not significant');
});

test('Selection: the rows outside the training sample never matter', () => {
  const { dataset, targets } = panel(); const train = days(0, 40); const before = selectFeatures(dataset, targets, train);
  for (const i of days(40, 60)) { targets[i] = 1e6; dataset.rows[i].features.noise = 1e6; } assert.deepEqual(selectFeatures(dataset, targets, train), before);
});

test('Correlation between features: only the days where both exist, at least four', () => {
  const rows = [[1, 2], [2, 4], [null, 9], [3, 6], [4, 8]].map(([a, b]) => ({ features: { a, b } }));
  close(featureCorrelation({ rows }, 'a', 'b', all(5)), 1); assert.equal(featureCorrelation({ rows }, 'a', 'b', all(4)), null);
});

test('Stability: a feature kept in every fold is stable, one kept by chance is not', () => {
  const { dataset, targets } = panel(90); const folds = [0, 30, 60].map((from) => ({ train: days(from, from + 30), test: [] }));
  const result = stabilitySelection(dataset, targets, folds, { featureIds: ['signal', 'noise'], selection: { maxFeatures: 1 } });
  assert.deepEqual(result.stable, ['signal']); assert.deepEqual(result.frequencies, [{ feature_id: 'signal', count: 3, frequency: 1 }]); assert.equal(result.fold_results.length, 3);
});

test('Permutation importance: the used input matters, the ignored one is exactly zero, the data stay intact', () => {
  const { dataset, targets } = panel(); const X = dataset.rows.map((r) => [r.features.noise, r.features.signal]); const copy = structuredClone(X);
  const score = (y, p) => -y.reduce((sum, value, i) => sum + (value - p[i]) ** 2, 0) / y.length; const run = () => permutationImportance((rows) => rows.map((r) => r[1]), X, targets, score, { seed: 9 });
  const { baseline, features } = run(); assert.deepEqual(features.map((f) => f.feature_index), [1, 0]); assert.ok(features[0].importance > 0.05); assert.deepEqual([features[1].importance, features[1].std], [0, 0]);
  close(baseline, score(targets, X.map((r) => r[1]))); assert.deepEqual(X, copy); assert.deepEqual(run().features, features, 'same seed, same result');
});
