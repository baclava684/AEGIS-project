import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { LATEST_DECISIONS } from '../src/engine/intelligence/service.js';
import { computeCalibrationScorecard, resolveForecast } from '../src/engine/learning.js';
import { marketDate } from '../src/engine/marketQuotes.js';
import { attestedForecasts, resolvedForecasts } from '../src/engine/resolvedForecasts.js';
import { addCompany } from './helpers/market-fixture.js';

const AT = '2026-03-16T19:00:00.000Z'; // a Monday, after the close
function insert(db, table, row) {
  const full = Object.fromEntries(db.prepare(`PRAGMA table_info(${table})`).all().filter((c) => c.name in row || (c.notnull && c.dflt_value === null)).map((c) => [c.name, row[c.name] ?? '{}']));
  db.prepare(`INSERT INTO ${table} (${Object.keys(full).join(', ')}) VALUES (${Object.keys(full).map(() => '?').join(', ')})`).run(...Object.values(full));
}
const forecast = (id, extra = {}) => ({ id, ticker: 'AIR.PA', issued_at: '2025-12-15T18:00:00.000Z', horizon: '3M', target_date: '2026-03-16', status: 'open', reference_price: 100, p10: 90, p50: 104, p90: 118, confidence: 0.6, regime: 'neutre',
  drivers_json: '[{"layer":"macro","direction":0.5,"weight":0.2},{"layer":"dividendes","direction":-0.4},{"layer":"actualites","direction":0.01}]', invalidation_json: '[]', sources_json: '[]', source: 'model:test', created: 'x', updated: 'x', ...extra });
const outcome = { resolvedAt: AT, quoteDate: '2026-03-16', quoteSource: 'live:test', quoteVerifiedAt: AT, quoteVerification: 'provider_attested' };
function base(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-resolved-'));
  const file = path.join(dir, 'a.db');
  const db = openDatabase(file);
  migrateUp(db);
  addCompany(db, 'AIR.PA');
  for (const id of ['a', 'b', 'c']) insert(db, 'forecasts', forecast(id));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { db, file };
}
const ids = (rows) => rows.map((row) => row.id).join();

test('Resolved forecasts: kept as long as none changes, read again as soon as one does', async (t) => {
  const { db, file } = base(t);
  assert.deepEqual(resolvedForecasts(db), []);
  await resolveForecast(db, null, 'a', 110, outcome);
  const first = resolvedForecasts(db);
  assert.equal(ids(first), 'a');
  db.prepare("UPDATE companies SET name = 'Other'").run();
  assert.equal(resolvedForecasts(db), first, 'something else was written: not read again');
  await resolveForecast(db, null, 'b', 95, outcome);
  assert.equal(ids(resolvedForecasts(db)), 'a,b');
  assert.equal((await computeCalibrationScorecard(db, null, {})).n_verified, 2);

  const other = openDatabase(file); // a script, or the MCP server
  other.prepare("UPDATE forecasts SET outcome_price = 120 WHERE id = 'a'").run();
  assert.equal(resolvedForecasts(db).find((row) => row.id === 'a').outcome_price, 120);
  other.prepare("UPDATE forecasts SET outcome_quote_source = 'seed:demo' WHERE id = 'b'").run();
  other.close();
  assert.equal(ids(attestedForecasts(db)), 'a', 'an outcome that is no longer attested stops counting');
  for (const [column, value] of [['brier', null], ['confidence', 0.61], ['p90', 118.5], ['direction_correct', 0], ['in_band', 0]]) {
    db.prepare(`UPDATE forecasts SET ${column} = ? WHERE id = 'a'`).run(value);
    assert.equal(resolvedForecasts(db).find((row) => row.id === 'a')[column], value, `${column}, without any change of the date`);
  }
  db.prepare("DELETE FROM forecasts WHERE id = 'a'").run();
  assert.equal(ids(resolvedForecasts(db)), 'b');
});

test('Resolved forecasts: what each layer had said, what was known at a date, and nobody changes the shared rows', async (t) => {
  const { db } = base(t);
  await resolveForecast(db, null, 'a', 110, outcome);
  await resolveForecast(db, null, 'c', 108, { resolvedAt: '2026-03-17T09:00:00.000Z' });
  const [a, c] = resolvedForecasts(db);
  assert.deepEqual(a.signals, [{ layer: 'macro', strength: 0.5, agrees: true }, { layer: 'dividendes', strength: 0.4, agrees: false }], 'a layer that said almost nothing is left out');
  assert.deepEqual([a.attested, c.attested], [true, false], 'a price given by hand is not attested');
  assert.equal(ids(attestedForecasts(db, { now: new Date('2026-03-16T18:59:59Z') })), '');
  assert.equal(ids(attestedForecasts(db, { now: new Date(AT) })), 'a');
  assert.throws(() => { a.outcome_price = 1; }, TypeError);
});

test('The day of an exchange is the same with and without memory, around midnight and the changes of hour', () => {
  for (const zone of ['Europe/Paris', 'America/New_York', 'Asia/Kathmandu', 'UTC']) {
    const plain = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    for (const start of ['2026-03-28T17:00:00Z', '2026-10-24T17:00:00Z', '2026-12-31T17:00:00Z']) for (let minute = 0; minute < 36 * 60; minute += 7) {
      const instant = new Date(Date.parse(start) + minute * 60_000 + 59_999);
      assert.equal(marketDate(instant, zone), plain.format(instant), `${zone} ${instant.toISOString()}`);
      assert.equal(marketDate(instant, zone), plain.format(instant));
    }
  }
});

test('Latest decision of each stock: by date, then by hour, then the last one written', (t) => {
  const { db } = base(t);
  db.exec('PRAGMA foreign_keys = OFF');
  const add = (id, ticker, asOf, created) => insert(db, 'decision_records', { id, ticker, as_of: asOf, created, state: 'elevated_uncertainty', input_hash: id, record_json: '{}' });
  // Only what is followed or held has a decision of the day: the last one of the others stayed on the page.
  for (const [ticker, followed] of [['A', 1], ['B', 1], ['C', 0], ['HELD', 0]]) insert(db, 'companies', { id: ticker, ticker, name: ticker, sector: 'x', country: 'FR', currency: 'EUR', watchlist: followed, source: 'x', created: 'x', updated: 'x' });
  insert(db, 'paper_portfolios', { id: 'p', name: 'x', initial_cash: 1, cash: 1, peak_equity: 1, start_date: '2026-01-01', created: 'x', updated: 'x' }); insert(db, 'paper_positions', { portfolio_id: 'p', ticker: 'HELD', quantity: 1, cost_basis: 1, updated: 'x' }); add('6', 'C', '2026-03-03', '08'); add('7', 'HELD', '2026-03-03', '08');
  add('1', 'A', '2026-03-02', '08'); add('2', 'A', '2026-03-03', '08'); add('3', 'A', '2026-03-03', '09'); add('4', 'A', '2026-03-01', '10'); add('5', 'B', '2026-01-01', '08');
  assert.deepEqual(db.prepare(`SELECT d.id FROM ${LATEST_DECISIONS} ORDER BY d.id`).all().map((row) => row.id), ['3', '5', '7']);
  db.exec("UPDATE paper_portfolios SET archived_at = 'x'"); assert.deepEqual(db.prepare(`SELECT d.id FROM ${LATEST_DECISIONS} ORDER BY d.id`).all().map((row) => row.id), ['3', '5']);
});
