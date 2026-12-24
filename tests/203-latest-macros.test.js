import test from 'node:test';
import assert from 'node:assert/strict';
import { latestMacros } from '../src/engine/latestMacros.js';
import { LAYER_SIGNALS } from '../src/engine/pipeline/layers.js';
import { freshDb } from './helpers/market-fixture.js';

const NOW = '2026-12-24T10:00:00.000Z';
const record = (db, rows) => {
  const insert = db.prepare(`INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
    VALUES (?, 'x', ?, 1, '%', ?, ?, 30, ?, '[]', 'live:test', 1, ?, ?)`);
  for (const [id, indicator, period, direction, severity, created = '2026-12-24T06:00:00.000Z'] of rows) insert.run(id, indicator, period, direction, severity, created, created);
};
const situation = [['rate_23', 'Deposit rate', '2026-12-23', -0.5, 0.9], ['cpi_11', 'Inflation', '2026-11', 0.2, 0.5], ['gdp_26', 'Growth', '2026', 1, 0.4]];

test('The latest period of each indicator, whatever its severity, its order of arrival, and what is recorded later', () => {
  const db = freshDb();
  record(db, [...situation, ['cpi_09', 'Inflation', '2026-09', 1, 1], ['cpi_10', 'Inflation', '2026-10', 1, 0.3, '2026-12-24T09:00:00.000Z'], ['rate_24', 'Deposit rate', '2026-12-24', 1, 1, '2026-12-24T11:00:00.000Z']]);
  assert.deepEqual(latestMacros(db, NOW).map((m) => m.id), ['rate_23', 'cpi_11', 'gdp_26']);
  assert.deepEqual(latestMacros(db, '2026-12-24T12:00:00.000Z').map((m) => m.id), ['cpi_11', 'gdp_26', 'rate_24']);
  assert.deepEqual(latestMacros(freshDb(), NOW), []);
});

test('A year of collection does not change the macro layer when the situation is the same', () => {
  const layer = (db) => {
    const [, signal] = LAYER_SIGNALS.find(([name]) => name === 'macro');
    return signal({ run: { company: { sector: 'Energy' }, today: NOW.slice(0, 10), nowMs: Date.parse(NOW) }, inputs: { allMacros: latestMacros(db, NOW) } });
  };
  const fresh = freshDb();
  record(fresh, situation);
  const used = freshDb();
  record(used, situation);
  record(used, Array.from({ length: 365 }, (_, i) => { const day = new Date(Date.parse(NOW) - (i + 2) * 86_400_000).toISOString(); return [`old_${i}`, 'Deposit rate', day.slice(0, 10), 1, 1, day]; }));
  assert.equal(layer(fresh).ageDays < 1, true);
  assert.deepEqual(layer(used), layer(fresh));
});
