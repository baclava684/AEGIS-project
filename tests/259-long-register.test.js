import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { buildTrackRecord, registryFingerprint, summarizeCounts, wilsonInterval } from '../src/engine/trackRecord.js';
import { assertSplitIntegrity } from '../src/engine/discovery/validation.js';

const NOW = new Date('2026-12-21T00:00:00Z');
/** Forecasts whose maturity was judged on an attested close: `[p50, outcome]` around a price of 100, a band of 90 to 110. */
function register(t, results) {
  const db = openDatabase(':memory:'); t.after(() => db.close());
  migrateUp(db);
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c1', 'AIR.PA', 'Airbus', 'T', 'FR', 'EUR', 1, 'fixture:test', 'x', 'x')").run();
  const insert = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence,
    scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, status, resolved_at, outcome_price,
    outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification, source, created, updated)
    VALUES (?, 'AIR.PA', '2026-11-02T17:45:00.000Z', '1M', '2026-12-02', 100, 90, ?, 110, 0, 0.55, '[]', '[]', '[]', '{}', '[]', 'resolved', '2026-12-02T18:45:00.000Z', ?,
      '2026-12-02', 'live:quotes_primary', '2026-12-02T18:00:00.000Z', 'Checked after the close.', 'pipeline:test', 'x', 'x')`);
  results.forEach(([median, outcome], i) => insert.run(`f${String(i).padStart(2, '0')}`, median, outcome));
  return db;
}

test('Register: every share worked out by hand, the edges of the band belong to it, a price that has not moved has no direction', (t) => {
  const db = register(t, [
    [101, 90], [101, 110], [101, 89.99], [99, 110.01], [99, 95], [100, 120], [101, 100], [101, 105],
    [99, 89], [101, 111], [101, 107], [99, 108], [99, 109], [99, 106], [101, 92],
  ]);
  const { live, directional_call: call } = buildTrackRecord(db, { now: NOW, recentLimit: 6 });
  // 10 of 15 in the band, 2 below, 3 above. 13 have a direction: 6 right; 8 rises and 5 falls; 7 called up. Of the rises 4 were called, of the falls 2.
  assert.deepEqual(live.overall, {
    n: 15,
    band: { nominal: 0.8, coverage: 0.6667, coverage_ci95: null, below_p10: 0.1333, above_p90: 0.2, verdict: 'trop_tot' },
    direction: { n: 13, hit_rate: 0.4615, hit_rate_ci95: null, best_constant_rule: 0.6154, best_constant_rule_label: 'toujours_haussier', balanced_accuracy: 0.45, share_called_up: 0.5385, note: live.overall.direction.note },
  });
  assert.deepEqual(live.by_horizon['1M'], live.overall);
  assert.deepEqual(live.recent.map((r) => [r.id, r.in_band, r.side]), [['f14', 1, 'inside'], ['f13', 1, 'inside'], ['f12', 1, 'inside'], ['f11', 1, 'inside'], ['f10', 1, 'inside'], ['f09', 0, 'above']]);
  assert.deepEqual(buildTrackRecord(db, { now: NOW }).live.recent.slice(-4).map((r) => [r.id, r.in_band, r.side]), [['f03', 0, 'above'], ['f02', 0, 'below'], ['f01', 1, 'inside'], ['f00', 1, 'inside']]);
  assert.match(call.summary, /does not beat chance/);
  assert.match(buildTrackRecord(db, { now: NOW, directionalSignalValidated: true }).directional_call.summary, /declared validated/);
});

test('Interval and verdict: reference values, and the target inside, above or below', () => {
  assert.deepEqual([wilsonInterval(80, 100), wilsonInterval(0, 1), wilsonInterval(1, 1), wilsonInterval(5, 2.5)], [[0.7112, 0.8666], [0, 0.7935], [0.2065, 1], null]);
  for (const successes of [-1, 11, NaN]) assert.throws(() => wilsonInterval(successes, 10), RangeError);
  const counts = (inBand, more) => ({ n: 1_000, inBand, below: 0, above: 1_000 - inBand, directional: 0, hits: 0, up: 0, calledUp: 0, upHits: 0, downHits: 0, ...more });
  assert.deepEqual([700, 800, 900].map((inBand) => summarizeCounts(counts(inBand)).band.verdict), ['trop_etroite', 'conforme', 'trop_large']);
  assert.equal(summarizeCounts(counts(800)).direction, null);
  const direction = (up) => { const { best_constant_rule_label: label, balanced_accuracy: balanced } = summarizeCounts(counts(800, { directional: 10, hits: 5, up, calledUp: 5, upHits: 2, downHits: 3 })).direction; return [label, balanced]; };
  assert.deepEqual([direction(5), direction(4), direction(10)], [['toujours_haussier', 0.5], ['toujours_baissier', 0.5], ['toujours_haussier', null]]);
});

test('Chain: two forecasts of the same instant are put in the order of their identifiers', () => {
  const row = { ticker: 'A.PA', horizon: '1M', issued_at: '2026-11-02', target_date: '2026-12-02', reference_price: 1, p10: 1, p50: 1, p90: 1 };
  const [a, b, earlier] = [{ ...row, id: 'a' }, { ...row, id: 'b' }, { ...row, id: 'z', issued_at: '2026-11-01' }];
  const { head } = registryFingerprint([earlier, a, b]);
  for (const order of [[a, b, earlier], [b, a, earlier], [b, earlier, a]]) assert.equal(registryFingerprint(order).head, head);
  assert.equal(registryFingerprint([]).count, 0);
});

test('A register longer than the arguments a function takes is still read', (t) => {
  const db = register(t, [[101, 105]]);
  const columns = db.prepare("SELECT name FROM pragma_table_info('forecasts')").all().map((column) => column.name);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 130000)
    INSERT INTO forecasts (${columns.join(', ')}) SELECT ${columns.map((name) => (name === 'id' ? "'g' || n.i" : `f.${name}`)).join(', ')} FROM forecasts f, n WHERE f.id = 'f00'`);
  const { live } = buildTrackRecord(db, { now: NOW });
  assert.deepEqual([live.overall.n, live.overall.band.coverage, live.recent.length], [130_001, 1, 200]);
});

test('Folds of a wide universe: checked whole, and a leak is still found', () => {
  const days = 400; const stocks = 700;
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10));
  const rows = Array.from({ length: days * stocks }, (_, i) => { const day = Math.floor(i / stocks); return { date_index: day, labels: day + 5 < days ? { h5: { end_date: dates[day + 5] } } : {} }; });
  const range = (from, to) => Array.from({ length: (to - from) * stocks }, (_, i) => from * stocks + i);
  assert.deepEqual(assertSplitIntegrity({ train: range(0, 195), test: range(200, 400) }, { rows, dates }, 5), { clean: true, shared: [], overlapping_labels: [], future_train: [] });
  const leak = assertSplitIntegrity({ train: range(0, 196), test: range(200, 400) }, { rows, dates }, 5);
  assert.deepEqual([leak.clean, leak.overlapping_labels.length, leak.overlapping_labels[0], leak.future_train.length, leak.shared.length], [false, stocks, 195 * stocks, 0, 0], 'the label of day 195 ends on the first day of the test');
  const mixed = assertSplitIntegrity({ train: [...range(0, 100), 201 * stocks], test: range(200, 400) }, { rows, dates }, 5);
  assert.deepEqual([mixed.clean, mixed.shared, mixed.future_train, mixed.overlapping_labels], [false, [201 * stocks], [201 * stocks], [201 * stocks]]);
});
