import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_SECTIONS, readVaultSource } from '../src/vault/dbNotes.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const section = (name) => NOTE_SECTIONS.find((notesOf) => notesOf.name === name);

/** 450 forecasts, each with its recommendation: more than what is read at a time. */
function manyForecasts() {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  const forecast = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json,
      invalidation_json, epistemic_json, sources_json, regime, status, source, created, updated)
    VALUES (?, 'AIR.PA', ?, '3M', '2027-03-01', 100, 85, 101, 118, 1, 0.5, '{}', ?, '[]', '{}', '[]', 'neutre', 'open', 'test', 'x', 'x')`);
  const columns = db.prepare('PRAGMA table_info(recommendations)').all();
  const recommendation = db.prepare(`INSERT INTO recommendations (${columns.map((column) => column.name).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
  for (let i = 0; i < 450; i += 1) {
    const at = new Date(Date.UTC(2026, 0, 1) + ((i * 7) % 450) * 3_600_000).toISOString(); // not in the order of the table
    forecast.run(`fc_${i}`, at, JSON.stringify([{ layer: 'macro', direction: 1, weight: 0.1, label: `driver of ${i}` }]));
    const values = { id: `rec_${i}`, ticker: 'AIR.PA', forecast_id: `fc_${i}`, action: 'conserver', arguments_json: JSON.stringify([{ tag: 'FACT', text: `argument of ${i}` }]), created: at, status: 'published' };
    recommendation.run(...columns.map(({ name, type, dflt_value: byDefault, notnull }) => values[name] ?? (byDefault === null && !notnull ? null : /INT|REAL/.test(type) ? 1 : name.endsWith('_json') ? '[]' : 'x')));
  }
  return db;
}

test('Notes: each forecast and each recommendation keeps its own content, latest first, though they are read a few at a time', () => {
  const db = manyForecasts();
  const source = readVaultSource(db, 'Europe/Paris');
  assert.deepEqual(Object.keys(source.forecasts[0]), ['id', 'ticker', 'status', 'issued_at'], 'the heavy columns wait');
  for (const [name, table, date, word] of [['forecastNotes', 'forecasts', 'issued_at', 'driver'], ['recommendationNotes', 'recommendations', 'created', 'argument']]) {
    const notes = [...section(name)(source)];
    assert.deepEqual(notes.map((note) => note.id), db.prepare(`SELECT id FROM ${table} ORDER BY ${date} DESC`).all().map((row) => row.id));
    for (const note of notes) assert.match(note.autoBody, new RegExp(`${word} of ${note.id.split('_')[1]}\\b`));
  }
});

test('Notes: a forecast removed while the notes are written is left out, the others are not', () => {
  const db = manyForecasts();
  const notes = section('forecastNotes')(readVaultSource(db, 'Europe/Paris'));
  const first = notes.next().value.id;
  const last = db.prepare('SELECT id FROM forecasts ORDER BY issued_at ASC LIMIT 1').get().id;
  db.prepare('DELETE FROM recommendations WHERE forecast_id = ?').run(last);
  db.prepare('DELETE FROM forecasts WHERE id = ?').run(last);
  const rest = [...notes].map((note) => note.id);
  assert.equal(rest.length, 448);
  assert.ok(!rest.includes(last) && !rest.includes(first));
});
