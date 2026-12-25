import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyCalibration, buildCalibrationProfile, calibrationDiagnostics, empiricalIntervalCalibration, fitPlattCalibrator, impliedAnnualVolatility } from '../src/engine/calibration.js';
import { normalizeWeightRows, recalibrateLayerWeights } from '../src/engine/recalibration.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/**
 * `calibration-reference.json` was worked out apart, in Python, from the rules written in docs/ALGORITHM.md: the smallest loss found by a search without derivatives, where
 * AEGIS follows Newton's method; weighted quantiles and bounds written again. 360 other samples drawn at random gave the same figures, to the rounding.
 */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/calibration-reference.json', import.meta.url), 'utf8'));
const NOW = '2026-12-07T06:00:00.000Z';
const close = (seen, expected, gap, label) => assert.ok(Math.abs(seen - expected) <= gap, `${label}: ${seen}, expected ${expected}`);

test('Confidence: the correction of the probabilities is the one of the reference', () => {
  for (const { samples, kind, a, b, shrinkage, neff, at } of REFERENCE.platt) {
    const fitted = fitPlattCalibrator(samples.map(([probability, outcome, weight]) => ({ probability, outcome, weight })));
    const label = `${samples.length} samples`;
    assert.deepEqual([fitted.kind, fitted.n], [kind, samples.length], label);
    close(fitted.a, a, 2e-6, `${label}, a`); close(fitted.b, b, 2e-6, `${label}, b`);
    close(fitted.effective_sample_size, neff, 0.0051, `${label}, effective size`);
    if (kind !== 'identity') { assert.equal(fitted.shrinkage, shrinkage, label); [0.4, 0.6, 0.8].forEach((p, i) => close(fitted.predict(p), at[i], 2e-6, `${label}, at ${p}`)); }
  }
});

test('Confidence: what is not a sample is left out, and under twenty of them nothing is corrected', () => {
  const good = Array.from({ length: 20 }, (_, i) => ({ probability: 0.6, outcome: i % 2, weight: 1 }));
  assert.equal(fitPlattCalibrator(good).kind, 'platt_regularized');
  const identity = fitPlattCalibrator([...good.slice(1), { probability: NaN, outcome: 1, weight: 1 }, { probability: 0.6, outcome: 2, weight: 1 }, { probability: 0.6, outcome: null, weight: 1 }, { probability: 0.6, outcome: 1, weight: 0 }, { probability: 0.6, outcome: 1 }, null]);
  assert.deepEqual([identity.kind, identity.n, identity.a, identity.b, identity.predict(0.37), identity.predict(0), identity.predict(1)], ['identity', 19, 1, 0, 0.37, 0.001, 0.999]);
  assert.equal(fitPlattCalibrator(null).n, 0);
  const sure = fitPlattCalibrator(good.map((sample) => ({ ...sample, outcome: 1 })));
  assert.deepEqual([sure.predict(1 - 1e-12), sure.predict(1e-12)], [0.999, 0.001]);
});

test('Confidence: on a bound, the other parameter keeps its own best value', () => {
  // 2,000 forecasts give 2000 / 2025 of the correction. At 60 and 40 %: always right, `a` stops at 4; always wrong, at 0. At 50 %, always right: `b` stops at 3.
  const fit = (pairs) => { const { a, b } = fitPlattCalibrator(Array.from({ length: 2_000 }, (_, i) => ({ probability: pairs[i % 2][0], outcome: pairs[i % 2][1], weight: 1 }))); return [a, Math.abs(b) < 1e-6 ? 0 : b]; };
  assert.deepEqual([fit([[0.6, 1], [0.4, 0]]), fit([[0.6, 0], [0.4, 1]]), fit([[0.5, 1], [0.5, 1]]), fit([[0.5, 0], [0.5, 0]])], [[3.962963, 0], [0.012346, 0], [1, 2.962963], [1, -2.962963]]);
});

test('Confidence: a step too long is shortened, not turned', () => {
  // Cut on `a` and on `b` one by one, the first step pointed to where the loss grows: the search stopped at a = 1, b = 0, as if nothing had been learned.
  const { a, b } = fitPlattCalibrator(Array.from({ length: 1_000 }, (_, i) => { const probability = 0.55 + 0.15 * (i / 999); return { probability, outcome: Number(probability > 0.595), weight: 1 }; }));
  assert.deepEqual([a, b], [3.329341, -0.738221]);
});

const COLUMNS = ['horizon', 'reference_price', 'p10', 'p50', 'p90', 'outcome_price', 'resolved_at'];
const rowsOf = (rows) => rows.map((row) => Object.fromEntries(COLUMNS.map((name, i) => [name, row[i]])));

test('Width of the band: the scale, the bias and the coverage are those of the reference', () => {
  for (const { rows, options, expected } of REFERENCE.interval) {
    const seen = empiricalIntervalCalibration(rowsOf(rows), { now: new Date(NOW), ...options });
    for (const [name, value] of Object.entries(expected)) close(seen[name], value, { effective_sample_size: 0.0101, location_bias: 1.1e-6, n: 0 }[name] ?? 1.01e-4, `${JSON.stringify(options)} ${name}`);
  }
});

test('Width of the band: which forecasts count, and the bounds', () => {
  const row = { horizon: '3M', reference_price: 100, p10: 90, p50: 100, p90: 110, outcome_price: 105, resolved_at: '2026-12-01T18:00:00.000Z' };
  const calibrate = (rows, options) => empiricalIntervalCalibration(rows, { now: new Date(NOW), ...options });
  const refused = [{ outcome_price: 0 }, { outcome_price: null }, { p10: null }, { p50: NaN }, { p90: undefined }, { p10: 100 }, { p90: 100 }, { reference_price: 0 }, { reference_price: null }, { resolved_at: '2026-12-08T00:00:00Z' }, { resolved_at: 'x' }];
  for (const change of refused) assert.equal(calibrate([{ ...row, ...change }]).n, 0, JSON.stringify(change));
  assert.equal(calibrate([row, ...refused.map((change) => ({ ...row, ...change }))]).n, 1);
  assert.deepEqual(calibrate(null), { n: 0, effective_sample_size: 0, interval_scale: 1, location_bias: 0, raw_interval_scale: null, coverage: null, median_standardized_error: null });
  const many = (outcome) => Array.from({ length: 400 }, () => ({ ...row, outcome_price: outcome }));
  assert.deepEqual([90, 110, 89.99, 110.01].map((outcome) => calibrate(many(outcome)).coverage), [1, 1, 0, 0], 'the edges belong to the band');
  // 400 equal forecasts: 400 / 420 of the correction. Ten times too narrow: 3 at most. Right to the edge: unchanged. Never missed: 0.9 at least, or 0.7 with much evidence.
  assert.deepEqual([calibrate(many(200)).interval_scale, calibrate(many(110)).interval_scale, calibrate(many(100)).interval_scale, calibrate(many(100), { maximumNarrowing: 0.3, narrowingResistance: 1 }).interval_scale], [3, 1, 0.9, 0.7]);
  assert.deepEqual([calibrate(many(112)).interval_scale, calibrate(many(98)).interval_scale], [1.1905, 0.9], 'wider at once, narrower with restraint');
  assert.deepEqual([102, 98, 120, 80].map((outcome) => calibrate(many(outcome)).location_bias), [0.019048, -0.019048, 0.05, -0.05]);
});

test('Volatility said by a band: (width / 2) / (1.5 × √(days / 252))', () => {
  const band = (horizon, more) => impliedAnnualVolatility({ horizon, reference_price: 100, p10: 85, p90: 115, ...more });
  const expected = { '1M': 30, '3M': 90, '6M': 180, '1A': 365, other: 90 };
  for (const [horizon, days] of Object.entries(expected)) close(band(horizon), 0.1 / Math.sqrt(days / 252), 1e-12, horizon);
  for (const change of [{ reference_price: 0 }, { p10: 'x' }, { p90: 'x' }, { p90: 85 }, { p90: 80 }]) assert.equal(band('3M', change), null, JSON.stringify(change));
  assert.equal(impliedAnnualVolatility(null), null);
});

test('Profile: the right and the wrong ones, the oldest count less, those to come do not', () => {
  const row = (direction, resolved, confidence = 0.6) => ({ direction_correct: direction, confidence, resolved_at: resolved, horizon: '3M', reference_price: 100, p10: 90, p50: 100, p90: 110, outcome_price: 105 });
  // 240 days before, a result counts for half: 1 and 0.5, an effective size of 2.25 / 1.25.
  const profile = buildCalibrationProfile([row(1, NOW), row(0, '2026-04-11T06:00:00.000Z'), row(1, '2027-01-01T00:00:00Z')], { now: new Date(NOW) });
  assert.deepEqual([profile.n, profile.n_directional, profile.effective_sample_size, profile.hit_rate, profile.brier], [3, 2, 1.8, 0.5, Number(((0.16 + 0.5 * 0.36) / 1.5).toFixed(6))]);
  assert.deepEqual([true, false, null, 2].map((direction) => buildCalibrationProfile([row(direction, NOW)], { now: new Date(NOW) }).hit_rate), [1, 0, null, null]);
  const { calibrator, ...diagnostics } = calibrationDiagnostics(profile);
  assert.deepEqual([calibrator, diagnostics.n, diagnostics.brier], [{ kind: 'identity', a: 1, b: 0, shrinkage: 0 }, 3, profile.brier]);
  assert.deepEqual(calibrationDiagnostics(null), { n: 0, status: 'indisponible' });
  assert.deepEqual([applyCalibration(null, 0), applyCalibration(null, 1), applyCalibration({ calibrator: {} }, 0.4), applyCalibration({ calibrator: { predict: (p) => p / 2 } }, 0.4)], [0.001, 0.999, 0.4, 0.2]);
});

const LAYERS = ['a', 'b', 'c', 'd'];
const START = { a: 0.349, b: 0.051, c: 0.3, d: 0.3 };
/** One forecast a week, whose layers say things that the reference works out in the same way from their numbers. */
function layersDb(t, count, since) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'AAA.PA');
  db.exec('DELETE FROM layer_weights');
  const weight = db.prepare(`INSERT INTO layer_weights (id, layer, regime, weight, default_weight, decay_days, n_observations, updated_at, justification, source, created, updated)
    VALUES (?, ?, 'neutre', ?, 0.25, 30, ?, ?, 'initial', 'test', 'x', 'x')`);
  for (const layer of LAYERS) weight.run(layer, layer, START[layer], since ? 5 : 0, since ?? '2026-01-01T00:00:00.000Z');
  const forecast = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json,
      invalidation_json, epistemic_json, sources_json, regime, status, resolved_at, outcome_price, direction_correct, in_band, brier, source, created, updated,
      outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification)
    VALUES (?, 'AAA.PA', '2025-12-01T08:00:00Z', '3M', ?, 100, 85, 101, 118, 1, 0.5, '{}', ?, '{}', '{}', '[]', 'neutre', 'resolved', ?, ?, 1, 1, 0.2, 'test', 'x', 'x', ?, 'test', ?, 'fixture')`);
  for (let i = 0; i < count; i += 1) {
    const day = new Date(Date.UTC(2026, 11, 2) - i * 7 * 864e5).toISOString().slice(0, 10);
    const drivers = LAYERS.map((layer, j) => {
      const k = (i + j) % 6;
      return { layer, direction: ((i * 7 + j * 5) % 11 - 5) / 5, ...(k === 0 ? {} : { intensity: ((i * 3 + j) % 4 + 1) / 4 }), seriousness: ((i + j * 2) % 5) / 5, ...(k === 2 ? {} : { source_confidence: k === 1 ? 1.4 : 0.8 }) };
    });
    forecast.run(`f${i}`, day, JSON.stringify([...drivers, { layer: 'unknown', direction: 1 }]), `${day}T20:00:00.000Z`, 100 + ((i * 5) % 13 - 6), day, `${day}T19:00:00.000Z`);
  }
  return db;
}

test('Weights of the layers: the ones of the reference, from the start, after a first change, and with thirty results', (t) => {
  const [whole, later, thirty] = REFERENCE.weights;
  for (const [count, since, expected] of [[40, null, whole], [40, '2026-09-02T20:00:00.000Z', later], [30, null, thirty]]) {
    const result = recalibrateLayerWeights(layersDb(t, count, since), { now: NOW });
    assert.deepEqual([result.n_observations, result.new_observations, result.effective_observations, result.up_share], [expected.n, expected.new, expected.neff, expected.up]);
    assert.deepEqual(result.weights.map((row) => Object.fromEntries(Object.keys(expected.rows[0]).map((name) => [name, row[name]]))), expected.rows);
    assert.equal(Math.round(result.weights.reduce((sum, row) => sum + row.weight, 0) * 1e4), 10_000);
  }
  const few = recalibrateLayerWeights(layersDb(t, 29, null), { now: NOW });
  assert.deepEqual([few.recalibrated, few.n_observations, few.weights.map((row) => row.weight)], [false, 29, Object.values(START)]);
});

test('Weights: a sum of exactly 1, the largest remainders first', () => {
  const shares = (...weights) => normalizeWeightRows(weights.map((weight) => ({ weight }))).map((row) => row.weight);
  assert.deepEqual([shares(1, 1, 1), shares(1, 2, 4), shares(0.5, -3, 0.5), shares(0, 0, -1, 0), shares()], [[0.3334, 0.3333, 0.3333], [0.1429, 0.2857, 0.5714], [0.5, 0, 0.5], [0.25, 0.25, 0.25, 0.25], []]);
});
