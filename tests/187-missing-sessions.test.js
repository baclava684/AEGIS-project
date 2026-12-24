import test from 'node:test';
import assert from 'node:assert/strict';
import { IngestionService } from '../src/ingestion/connectors.js';
import { hasMissingSessions } from '../src/ingestion/quoteHistory.js';
import { isTradingDay } from '../src/engine/exchangeCalendar.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const T = 'A.PA'; const day = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = new Date().toISOString().slice(0, 10);
const DAYS = Array.from({ length: 700 }, (_, i) => day(TODAY, i - 699)).filter((date) => isTradingDay('PA', date));
const price = (date) => 200 + 10 * Math.sin(DAYS.indexOf(date) / 9);

/** A provider that answers like Yahoo: one month, or everything. */
function world() {
  const db = freshDb(); addCompany(db, T); const asked = []; const state = { halted: [], today: TODAY };
  const quotes_history = async (ticker, { range }) => {
    asked.push(range);
    const from = range === '10y' ? DAYS[0] : day(state.today, -30);
    return { provider: 'fake', bars: DAYS.filter((date) => date >= from && date <= state.today && !state.halted.includes(date)).map((date) => { const close = price(date);
      return { ticker, date, open: close, high: close * 1.01, low: close * 0.99, close, volume: 1e6, adj_close: close, source: 'quotes_history:yahoo-chart' }; }) };
  };
  const service = new IngestionService({ db, enableLiveFetch: true, adapters: { quotes_history }, logger: { info() {}, warn() {}, error() {} } });
  const collect = async (today = TODAY) => { state.today = today; asked.length = 0; const result = await service.fetchQuoteHistory({ tickers: [T] }); return { asked: [...asked], reason: result.providers[T]?.reason, failed: result.failed }; };
  const rows = () => db.prepare('SELECT date, close FROM quotes_daily ORDER BY date').all();
  return { db, state, collect, rows };
}

test('AEGIS left off for months: the sessions in between are collected', async () => {
  const w = world(); await w.collect(day(TODAY, -100));
  // The quotes of the last days arrive first: they must not hide the hole.
  const recent = DAYS.at(-1); w.db.prepare("INSERT INTO quotes_daily (id, ticker, date, close, source, schema_version, created, updated) VALUES ('q', ?, ?, ?, 'live:x', 1, 'x', 'x')").run(T, recent, price(recent));
  assert.deepEqual(await w.collect(), { asked: ['10y'], reason: 'missing_sessions', failed: [] });
  assert.deepEqual(w.rows().map((row) => row.date), DAYS); assert.deepEqual((await w.collect()).asked, ['1mo']);
});

test('An ordinary day still asks for one month, and for one request', async () => {
  const w = world(); await w.collect(day(TODAY, -4)); assert.deepEqual(await w.collect(day(TODAY, -1)), { asked: ['1mo'], reason: undefined, failed: [] });
  // A stock suspended for three weeks: asked in full, still one request.
  w.state.halted = DAYS.filter((date) => date > day(TODAY, -60) && date < day(TODAY, -39)); w.db.exec(`DELETE FROM quotes_daily WHERE date > '${day(TODAY, -60)}' AND date < '${day(TODAY, -39)}'`);
  assert.deepEqual((await w.collect()).asked, ['10y']); assert.deepEqual((await w.collect()).asked, ['10y']);
});

test('What counts as a hole: more than ten days without a price, in the last year only', async () => {
  const w = world(); await w.collect();
  assert.equal(hasMissingSessions(w.db, T, TODAY), false); assert.equal(hasMissingSessions(w.db, T, day(TODAY, 5)), false, 'holidays: up to 4 days without a session, at Easter'); assert.equal(hasMissingSessions(w.db, T, day(TODAY, 20)), true);
  w.db.exec(`DELETE FROM quotes_daily WHERE date > '${day(TODAY, -450)}' AND date < '${day(TODAY, -400)}'`); assert.equal(hasMissingSessions(w.db, T, TODAY), false, 'too old: not asked again each day');
  w.db.exec(`DELETE FROM quotes_daily WHERE date > '${day(TODAY, -200)}' AND date < '${day(TODAY, -180)}'`); assert.equal(hasMissingSessions(w.db, T, TODAY), true); assert.equal(hasMissingSessions(w.db, 'B.PA', TODAY), false, 'nothing stored: the first history is asked anyway');
});
