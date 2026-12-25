import test from 'node:test';
import assert from 'node:assert/strict';
import { informationCoefficientSeries, selectFeatures, univariateFeatureTest } from '../src/engine/discovery/featureSelection.js';
import { mulberry32 } from '../src/engine/statistics.js';

/**
 * ADR-052. With fewer than four securities there is no comparison between them on one day. Every feature lost its measure, and the laboratory kept the first names of the alphabet.
 * Here `zz_useful` follows the target, `mm_weak` a little, and the ones that begin with `aa` are noise.
 */
function study(symbols, days = 200) {
  const next = mulberry32(52); const noise = () => next() - 0.5; const rows = []; const targets = [];
  for (let day = 0; day < days; day += 1) for (const symbol of symbols) {
    const target = noise(); targets.push(target);
    rows.push({ symbol, date: `d${String(day).padStart(4, '0')}`, date_index: day, features: { aa_noise: noise(), ab_noise: noise(), mm_weak: target * 0.4 + noise(), zz_useful: -target + noise() * 0.2 } });
  }
  return { dataset: { rows, featureIds: ['aa_noise', 'ab_noise', 'mm_weak', 'zz_useful'] }, targets, indices: rows.map((_, i) => i) };
}
const choose = (symbols, options) => { const { dataset, targets, indices } = study(symbols); return selectFeatures(dataset, targets, indices, { maxFeatures: 2, ...options }); };

test('One, two or three securities: the features are ranked by what was measured, not by their name', () => {
  for (const symbols of [['A'], ['A', 'B'], ['A', 'B', 'C']]) {
    const { selected, diagnostics, fdr } = choose(symbols);
    assert.deepEqual(selected, ['zz_useful', 'mm_weak'], symbols.join());
    const useful = diagnostics.find((d) => d.feature_id === 'zz_useful');
    assert.ok(useful.ic_mean < -0.9, `${useful.ic_mean}`);
    assert.deepEqual([useful.dates, useful.t_statistic, useful.p_value, fdr.rejected], [symbols.length, null, null, 0], 'one measure for each security, and no significance claimed');
  }
});

test('From four securities on, nothing changes: one comparison a day, and a test', () => {
  const { selected, diagnostics } = choose(['A', 'B', 'C', 'D']);
  assert.deepEqual(selected, ['zz_useful', 'mm_weak']);
  const useful = diagnostics.find((d) => d.feature_id === 'zz_useful'); assert.equal(useful.dates, 200); assert.ok(useful.p_value < 1e-6);
});

test('A small universe is measured security by security: their levels are not mixed', () => {
  // Inside each security the feature goes against the target; between them, both are higher for B. Mixed together, the correlation would be positive.
  const rows = []; const targets = [];
  for (let day = 0; day < 30; day += 1) for (const [symbol, level] of [['A', 0], ['B', 1000]]) { rows.push({ symbol, date: `d${day}`, date_index: day, features: { x: level + day } }); targets.push(level - day); }
  const indices = rows.map((_, i) => i); const series = informationCoefficientSeries({ rows }, 'x', targets, indices);
  assert.deepEqual(series.map((s) => [s.n, Number(s.ic.toFixed(9))]), [[30, -1], [30, -1]]);
  assert.equal(univariateFeatureTest({ rows, featureIds: ['x'] }, 'x', targets, indices).ic_mean, -1);
});

test('Too little to measure: a security with fewer than four days gives nothing, and the name decides only between equals', () => {
  const { dataset, targets } = study(['A'], 3); assert.deepEqual(informationCoefficientSeries(dataset, 'zz_useful', targets, [0, 1, 2]), []);
  assert.deepEqual(selectFeatures(dataset, targets, [0, 1, 2], { maxFeatures: 1, minCoverage: 0 }).selected, ['aa_noise']);
});
