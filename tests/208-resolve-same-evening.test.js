import test from 'node:test';
import assert from 'node:assert/strict';
import { attestableFrom } from '../src/engine/marketQuotes.js';
import { attestClose } from '../src/ingestion/quoteHistory.js';
import { nextRunAt } from '../src/scheduler/calendar.js';
import { JobScheduler, JOB_SPECS } from '../src/scheduler/scheduler.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const scheduleOf = (name) => JOB_SPECS.find((job) => job.name === name).schedule;
const logger = { info() {}, warn() {}, error() {} };

/** A forecast due on `target`, judged at the hour of the job on `evening`; the closes of `collected` arrived at 18:45, the day given for each. */
async function judged(t, { ticker, target, evening, collected = {} }) {
  const db = freshDb();
  addCompany(db, ticker);
  const issued = '2026-09-16T17:05:00.000Z';
  const row = { id: 'fc', ticker, issued_at: issued, horizon: '3M', target_date: target, reference_price: 100, p10: 80, p50: 100, p90: 120, expected_return_pct: 0, confidence: 0.5,
    scenarios_json: '{}', drivers_json: '[]', invalidation_json: '[]', epistemic_json: '[]', sources_json: '[]', source: 'engine', created: issued, updated: issued };
  db.prepare(`INSERT INTO forecasts (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row));
  for (const [date, day] of Object.entries(collected)) {
    addBar(db, ticker, date, { close: 104, source: 'quotes_history:yahoo-chart' });
    const at = new Date(nextRunAt(scheduleOf('ingest_quote_history'), new Date(`${day}T06:00:00Z`)).getTime() + 60_000);
    const quote = attestClose({ ticker, date, close: 104, source: 'quotes_history:yahoo-chart' }, { now: at });
    db.prepare('UPDATE quotes_daily SET close_verified_at = ?, close_verification = ? WHERE date = ?').run(quote.close_verified_at, quote.close_verification, date);
  }
  t.mock.timers.enable({ apis: ['Date'], now: nextRunAt(scheduleOf('resolve_forecasts'), new Date(`${evening}T06:00:00Z`)) });
  const result = await new JobScheduler({ db, vault: null, ingestion: {}, pipeline: {}, logger }).handlers.resolve_forecasts();
  t.mock.timers.reset();
  return { rows: result.rows, partial: result.degraded, late: result.details.pending.length, notYet: result.details.not_yet_closed };
}

test('A forecast due today is resolved this evening, after the closes and before the forecasts of the day', async (t) => {
  assert.deepEqual(await judged(t, { ticker: 'MC.PA', target: '2026-12-16', evening: '2026-12-16', collected: { '2026-12-16': '2026-12-16' } }), { rows: 1, partial: false, late: 0, notYet: 0 });
  const [collect, resolve, forecast] = ['ingest_quote_history', 'resolve_forecasts', 'forecast_daily'].map((name) => scheduleOf(name).dailyAt);
  assert.ok(collect < resolve && resolve < forecast, `${collect} ${resolve} ${forecast}`);
});

test('A close that should be there and is not still counts as late', async (t) => {
  assert.deepEqual(await judged(t, { ticker: 'MC.PA', target: '2026-12-16', evening: '2026-12-16' }), { rows: 0, partial: true, late: 1, notYet: 0 });
});

test('A close that cannot be there yet is not an anomaly: New York the same evening, Paris on the evening of a Saturday', async (t) => {
  assert.deepEqual(await judged(t, { ticker: 'AAPL', target: '2026-12-16', evening: '2026-12-16' }), { rows: 0, partial: false, late: 0, notYet: 1 });
  assert.deepEqual(await judged(t, { ticker: 'AAPL', target: '2026-12-16', evening: '2026-12-17', collected: { '2026-12-16': '2026-12-17' } }), { rows: 1, partial: false, late: 0, notYet: 0 });
  assert.deepEqual(await judged(t, { ticker: 'AAPL', target: '2026-12-16', evening: '2026-12-17' }), { rows: 0, partial: true, late: 1, notYet: 0 });
  assert.deepEqual(await judged(t, { ticker: 'MC.PA', target: '2026-12-19', evening: '2026-12-19' }), { rows: 0, partial: false, late: 0, notYet: 1 });
});

test('When a close can be attested: an hour after it, on short days and in summer too', () => {
  assert.deepEqual(['2026-12-16', '2026-07-15', '2026-12-24'].map((day) => attestableFrom('MC.PA', day).toISOString().slice(11, 16)), ['17:30', '16:30', '14:05']);
  assert.equal(attestableFrom('AAPL', '2026-12-16').toISOString(), '2026-12-16T22:00:00.000Z');
  assert.deepEqual([attestableFrom('7203.T', '2026-12-16'), attestableFrom('MC.PA', '2026-02-30')], [null, null]);
});
