import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isYetToCome, withoutImpossible } from '../src/engine/marketQuotes.js';
import { bulkUpsertQuotes } from '../src/ingestion/batchPool.js';
import { parseFinnhubCompanyNews } from '../src/ingestion/extraAdapters.js';
import { parseYahooDividends } from '../src/ingestion/live.js';
import { parseYahooHistory, persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-25T12:00:00Z'); const T = 'MC.PA';
const ODD = { open: 0, high: 11, low: -5, close: 10.5, adj_close: -2535, volume: 1e308 };
const stored = (db) => db.prepare('SELECT date, open, high, low, close, adj_close, volume FROM quotes_daily ORDER BY date').all().map((row) => ({ ...row }));

test('A price of zero or less is unknown, whichever way it comes in; a day that has not begun is not stored', (t) => {
  assert.deepEqual(withoutImpossible({ ...ODD, open: '9.5', volume: 0 }), { open: 9.5, high: 11, low: null, close: 10.5, adj_close: null, volume: 0 });
  assert.equal(isYetToCome('2026-12-26', new Date('2026-12-25T09:00:00Z')), true); assert.equal(isYetToCome('2026-12-26', new Date('2026-12-25T10:30:00Z')), false, 'it is already the 26th in the Pacific'); assert.equal(isYetToCome('2026-12-25', NOW), false);
  const expected = { date: '2026-12-23', open: null, high: 11, low: null, close: 10.5, adj_close: null, volume: null };
  for (const write of [persistQuoteHistory, bulkUpsertQuotes]) {
    const db = freshDb(); t.after(() => db.close()); addCompany(db, T);
    write(db, [{ ticker: T, date: '2026-12-23', ...ODD, source: 'quotes_history:yahoo-chart' }, { ticker: T, date: '2099-01-01', ...ODD, source: 'quotes_history:yahoo-chart' }], { now: NOW });
    assert.deepEqual(stored(db), [expected], write.name);
  }
});

/** A real month of LVMH, with one damaged value. */
const month = (damage) => { const chart = JSON.parse(fs.readFileSync(new URL('./fixtures/yahoo-chart-mcpa-1mo.json', import.meta.url), 'utf8')); damage(chart.chart.result[0]); return chart; };

test('One absurd moment loses its own row, not the whole history, and null is not 1970', () => {
  const whole = parseYahooHistory(month(() => {}), T, { now: NOW }).bars; assert.ok(whole.length > 15);
  for (const moment of [null, '', 1e20, -5, 'N/A']) { const { bars } = parseYahooHistory(month((r) => { r.timestamp[3] = moment; }), T, { now: NOW }); assert.equal(bars.length, whole.length - 1, String(moment)); assert.equal(bars[0].date, whole[0].date); }
  const paid = (dividends) => parseYahooDividends(month((r) => { r.events = { dividends }; }), T); const good = { amount: 5.5, date: 1797525595 };
  assert.equal(paid({ a: good }).length, 1); assert.equal(paid({ a: null, b: { amount: 1, date: 1e20 }, c: good }).length, 1); assert.doesNotThrow(() => parseYahooDividends(month((r) => { r.events = { dividends: { a: good } }; r.timestamp = {}; }), T));
  const news = [{ datetime: 1e20, headline: 'Lost', id: 1 }, { datetime: 1798113600, headline: 'Kept', id: 2, url: 'https://example.com/a' }]; assert.deepEqual(parseFinnhubCompanyNews(news, 'AAPL', { now: NOW }).map((n) => n.title), ['Kept']);
});
