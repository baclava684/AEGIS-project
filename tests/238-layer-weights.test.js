import test from 'node:test';
import assert from 'node:assert/strict';
import { recalibrateLayerWeights } from '../src/engine/recalibration.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const MONDAY = '2026-12-07T06:00:00.000Z';
const LAYERS = ['skilled', 'always_up', 'always_down', 'coin_1', 'coin_2', 'coin_3', 'coin_4'];

/** Seven layers at the same weight. */
function layersDb(weight = () => 1 / 7) {
  const db = freshDb();
  addCompany(db, 'AAA.PA');
  db.exec('DELETE FROM layer_weights');
  const write = db.prepare(`INSERT INTO layer_weights (id, layer, regime, weight, default_weight, decay_days, n_observations, updated_at, justification, source, created, updated)
    VALUES (?, ?, 'neutre', ?, ?, 30, 0, '2026-01-01T00:00:00.000Z', 'initial', 'test', 'x', 'x')`);
  for (const layer of LAYERS) write.run(`w_${layer}`, layer, weight(layer), 1 / 7);
  return db;
}

/** `count` resolved forecasts in a market that rises with probability `up`; `skilled` is right 80 % of the time. */
function results(db, { count, up, seed, on, called = () => 1 }) {
  const next = mulberry32(seed);
  const coin = (chance) => (next() < chance ? 1 : -1);
  const write = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json,
      invalidation_json, epistemic_json, sources_json, regime, status, resolved_at, outcome_price, direction_correct, in_band, brier, source, created, updated,
      outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification)
    VALUES (?, 'AAA.PA', '2026-08-24T08:00:00Z', '3M', ?, 100, 85, 101, 118, 1, 0.5, '{}', ?, '{}', '{}', '[]', 'neutre', 'resolved', ?, ?, 1, 1, 0.2, 'test', 'x', 'x', ?, 'test', ?, 'fixture')`);
  for (let i = 0; i < count; i += 1) {
    const actual = coin(up);
    const said = { skilled: actual * coin(0.8), always_up: 1, always_down: -1 };
    const drivers = LAYERS.map((layer) => ({ layer, direction: 0.5 * (said[layer] ?? coin(0.5)) * called(layer), intensity: 1, seriousness: 1, source_confidence: 1 }));
    write.run(`f_${on}_${i}`, on, JSON.stringify(drivers), `${on}T20:00:00.000Z`, actual > 0 ? 108 : 92, on, `${on}T19:00:00.000Z`);
  }
}
const weightsOf = ({ weights }) => Object.fromEntries(weights.map((row) => [row.layer, row.weight]));

test('Recalibration: a layer that always says the same thing gains nothing from the direction of the market', () => {
  const [falls, rises] = [0.3, 0.7].map((up) => {
    const db = layersDb();
    results(db, { count: 300, up, seed: 11, on: '2026-11-30' });
    const result = recalibrateLayerWeights(db, { now: MONDAY });
    assert.equal(result.recalibrated, true);
    for (const row of result.weights.filter(({ layer }) => layer.startsWith('always'))) {
      assert.ok(Math.abs(row.raw_accuracy - row.chance_accuracy) < 1e-3, 'right as often as chance');
      assert.ok(row.delta < 0.002, `${row.layer} in a market up ${up}: ${row.delta}`);
    }
    return weightsOf(result);
  });
  for (const weights of [falls, rises]) for (const layer of LAYERS.slice(1)) assert.ok(weights.skilled > weights[layer] + 0.01, `skilled above ${layer}`);
  assert.ok(Math.abs(falls.always_down - rises.always_up) < 0.004 && Math.abs(falls.always_up - rises.always_down) < 0.004, 'the two directions are treated alike');
});

test('Recalibration: each result counts once, whatever the number of Mondays', () => {
  const db = layersDb();
  results(db, { count: 200, up: 0.5, seed: 4, on: '2026-11-30' });
  const first = recalibrateLayerWeights(db, { now: MONDAY });
  assert.equal(first.new_observations, 200);
  for (let week = 1; week <= 26; week += 1) {
    const again = recalibrateLayerWeights(db, { now: new Date(Date.parse(MONDAY) + week * 604_800_000).toISOString() });
    assert.equal(again.new_observations, 0);
    assert.deepEqual(weightsOf(again), weightsOf(first));
  }
});

test('Recalibration: a few new results move the weights a little', () => {
  const db = layersDb();
  results(db, { count: 200, up: 0.5, seed: 4, on: '2026-11-30' });
  const first = weightsOf(recalibrateLayerWeights(db, { now: MONDAY }));
  results(db, { count: 10, up: 0.5, seed: 5, on: '2026-12-10' });
  const second = recalibrateLayerWeights(db, { now: '2026-12-14T06:00:00.000Z' });
  assert.deepEqual([second.n_observations, second.new_observations], [210, 10]);
  const move = weightsOf(second).skilled - first.skilled;
  assert.ok(move > 0 && move < (first.skilled - 1 / 7) / 5, `${move}`);
});

test('Recalibration: a weight stays within its bounds, and the sum is exactly 1', () => {
  const db = layersDb((layer) => (layer === 'skilled' ? 0.35 : layer === 'always_down' ? 0.05 : 0.12));
  results(db, { count: 300, up: 0.7, seed: 11, on: '2026-11-30' });
  const weights = weightsOf(recalibrateLayerWeights(db, { now: MONDAY }));
  assert.equal(weights.skilled, 0.35);
  assert.ok(Math.min(...Object.values(weights)) >= 0.05);
  assert.equal(Object.values(weights).reduce((sum, weight) => sum + Math.round(weight * 1e4), 0), 1e4);
});

test('Recalibration: weights that the earlier rule moved start again from their default', () => {
  const [db, fresh] = [layersDb((layer) => (layer === 'always_down' ? 0.34 : 0.11)), layersDb()];
  db.exec("UPDATE layer_weights SET n_observations = 200, updated_at = '2026-12-06T06:00:00.000Z', justification = 'Bounded v2 recalibration on n=200'");
  for (const base of [db, fresh]) results(base, { count: 200, up: 0.3, seed: 4, on: '2026-11-30' });
  assert.deepEqual(weightsOf(recalibrateLayerWeights(db, { now: MONDAY })), weightsOf(recalibrateLayerWeights(fresh, { now: MONDAY })));
});
