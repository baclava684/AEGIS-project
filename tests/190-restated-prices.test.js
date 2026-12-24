import test from 'node:test';
import assert from 'node:assert/strict';
import { IngestionService } from '../src/ingestion/connectors.js';
import { measureRestatement } from '../src/ingestion/restatement.js';
import { isTradingDay } from '../src/engine/exchangeCalendar.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const T = 'A.PA'; const day = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = new Date().toISOString().slice(0, 10);
const DAYS = Array.from({ length: 700 }, (_, i) => day(TODAY, i - 699)).filter((date) => isTradingDay('PA', date));
const price = (date) => 200 + 10 * Math.sin(DAYS.indexOf(date) / 9);

/** A provider that answers like Yahoo: after a split, every earlier price is divided. */
function world() {
  const db = freshDb(); addCompany(db, T); const asked = []; const state = { split: null, ratio: 1, fail: false, today: TODAY };
  const quotes_history = async (ticker, { range }) => {
    asked.push(range); if (state.fail && range === '10y') throw new Error('down');
    const from = range === '10y' ? DAYS[0] : day(state.today, -30); const split = state.split && state.today >= state.split;
    return { provider: 'fake', bars: DAYS.filter((date) => date >= from && date <= state.today).map((date) => { const close = price(date) / (split ? state.ratio : 1);
      return { ticker, date, open: close, high: close * 1.01, low: close * 0.99, close, volume: 1e6, adj_close: close, source: 'quotes_history:yahoo-chart' }; }) };
  };
  const service = new IngestionService({ db, enableLiveFetch: true, adapters: { quotes_history }, logger: { info() {}, warn() {}, error() {} } });
  const collect = async (today = TODAY) => { state.today = today; asked.length = 0; const result = await service.fetchQuoteHistory({ tickers: [T] }); return { asked: [...asked], reason: result.providers[T]?.reason, failed: result.failed }; };
  const rows = () => db.prepare('SELECT date, close FROM quotes_daily ORDER BY date').all();
  const biggestMove = () => rows().reduce((max, row, i, all) => (i ? Math.max(max, Math.abs(row.close / all[i - 1].close - 1)) : 0), 0);
  return { db, state, collect, rows, biggestMove };
}

test('A split, or free shares, leaves no false fall in the stored prices', async () => {
  for (const ratio of [4, 2, 1.1, 0.1]) {
    const w = world(); const before = day(TODAY, -3);
    assert.deepEqual(await w.collect(before), { asked: ['10y'], reason: 'first_history', failed: [] }); const usual = w.biggestMove();
    Object.assign(w.state, { split: day(TODAY, -2), ratio });
    assert.deepEqual(await w.collect(), { asked: ['1mo', '10y'], reason: 'restated', failed: [] }, `ratio ${ratio}`);
    assert.ok(w.biggestMove() <= usual + 0.01, `ratio ${ratio}: ${w.biggestMove()}`); assert.ok(Math.abs(w.rows()[0].close - price(DAYS[0]) / ratio) < 1e-9);
    assert.deepEqual(await w.collect(), { asked: ['1mo'], reason: undefined, failed: [] }, 'once only');
  }
});

test('When the whole history cannot be read, nothing is written, and the split is seen again the next day', async () => {
  const w = world(); await w.collect(day(TODAY, -3)); const before = JSON.stringify(w.rows());
  Object.assign(w.state, { split: day(TODAY, -2), ratio: 4, fail: true });
  assert.deepEqual((await w.collect()).failed, [T]); assert.equal(JSON.stringify(w.rows()), before);
  w.state.fail = false; assert.equal((await w.collect()).reason, 'restated'); assert.ok(w.biggestMove() < 0.05);
});

const changed = (...args) => measureRestatement(...args) !== null;

test('What does not count as a change of the past prices', async () => {
  const w = world(); await w.collect(); const bars = (factor) => DAYS.slice(-22).map((date, i) => ({ date, close: price(date) * factor(i) }));
  assert.equal(changed(w.db, T, bars(() => 1)), false);
  assert.equal(changed(w.db, T, bars(() => 1.004)), false, 'roundings');
  assert.equal(changed(w.db, T, bars((i) => (i === 0 ? 4 : 1))), false, 'one wrong price');
  assert.equal(changed(w.db, T, bars((i) => 1.02 + i / 50)), false, 'prices that differ without a common factor');
  assert.equal(changed(w.db, T, bars(() => 0.25).slice(-2)), false, 'too few days in common'); assert.equal(changed(w.db, 'B.PA', bars(() => 0.25)), false, 'nothing stored');
  assert.equal(changed(w.db, T, bars(() => 0.25).reverse()), true, 'in any order');
});
