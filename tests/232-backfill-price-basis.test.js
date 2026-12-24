import test from 'node:test';
import assert from 'node:assert/strict';
import { runLiveBackfill } from '../src/ingestion/backfill.js';
import { bulkUpsertQuotes } from '../src/ingestion/batchPool.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { parseTiingoPrices } from '../src/ingestion/extraAdapters.js';
import { parseYahooHistory } from '../src/ingestion/live.js';
import { persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { Logger } from '../src/logger.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/** Shape of the answer of Tiingo: prices as they were traded, and the ratio of the split on its day (NVIDIA, 10 for 1 on 10 June 2024). */
const TIINGO = [['2024-06-05', 1224.4, 1], ['2024-06-06', 1209.98, 1], ['2024-06-07', 1208.88, 1], ['2024-06-10', 121.79, 10], ['2024-06-11', 120.91, 1]]
  .map(([day, close, splitFactor]) => ({ date: `${day}T00:00:00.000Z`, open: close, high: close, low: close, close, volume: 1000, adjClose: 1, divCash: 0, splitFactor }));
const RAW = TIINGO.map((bar) => ({ ticker: 'NVDA', date: bar.date.slice(0, 10), open: bar.close, high: bar.close, low: bar.close, close: bar.close, volume: 1000, source: 'raw' }));
const YAHOO = [['2024-06-05', 122.44], ['2024-06-06', 120.998], ['2024-06-07', 120.888], ['2024-06-10', 121.79], ['2024-06-11', 120.91]]
  .map(([date, close]) => ({ ticker: 'NVDA', date, open: close, high: close, low: close, close, volume: 5, source: 'quotes_history:yahoo-chart' }));

function setup(adapters, stored = []) {
  const db = freshDb();
  for (const ticker of ['NVDA', 'AIR.PA']) addCompany(db, ticker, { currency: 'USD' });
  if (stored.length) persistQuoteHistory(db, stored);
  const ingestion = new IngestionService({ db, logger: new Logger({ silent: true }), enableLiveFetch: true, liveAdapters: adapters });
  const run = async (ticker) => (await runLiveBackfill({ db, ingestion, config: { enableLiveFetch: true }, sections: ['quotes'], tickers: [ticker], logger: ingestion.logger })).sources.quotes.tickers[ticker];
  const rows = (ticker) => db.prepare('SELECT date, close, volume, source, close_verified_at FROM quotes_daily WHERE ticker = ? ORDER BY date').all(ticker);
  return { db, run, rows };
}

test('Tiingo: the prices before a split are given in the shares of today, volumes included', () => {
  const rows = parseTiingoPrices(TIINGO, 'NVDA');
  assert.deepEqual(rows.map((row) => row.close), YAHOO.map((row) => row.close));
  assert.deepEqual(rows.map((row) => row.volume), [10_000, 10_000, 10_000, 1000, 1000]);
  assert.deepEqual([rows[0].open, rows[0].high, rows[0].low], [122.44, 122.44, 122.44]);
  const twice = parseTiingoPrices([{ ...TIINGO[0], close: 800 }, { ...TIINGO[1], close: 400, splitFactor: 2 }, { ...TIINGO[3], close: 40 }], 'NVDA');
  assert.deepEqual(twice.map((row) => row.close), [40, 40, 40], 'two splits');
});

test('Backfill: an attested close is never replaced, a missing day is added', async () => {
  const { run, rows } = setup({ history_yahoo: async () => [...YAHOO.map((bar) => ({ ...bar, close: bar.close * 1.004, source: 'other' })), { ...YAHOO[0], date: '2024-06-12', source: 'other' }] }, YAHOO);
  const report = await run('NVDA');
  assert.deepEqual([report.ok, report.written, report.kept], [true, 1, 5]);
  assert.deepEqual(rows('NVDA').map((row) => [row.close, row.source, row.close_verified_at !== null]), [...YAHOO.map((bar) => [bar.close, bar.source, true]), [122.44, 'other', false]]);
});

test('Backfill: a source whose prices are on another basis is left out, and the next one is asked', async () => {
  const later = { ...YAHOO[0], date: '2024-06-04', close: 116.44, source: 'later source' };
  const { run, rows } = setup({ history_tiingo: async () => [{ ...RAW[0], date: '2024-06-04', close: 1164.4 }, ...RAW], history_yahoo: async () => [later, ...YAHOO] }, YAHOO);
  assert.equal((await run('NVDA')).provider, 'history_yahoo');
  assert.deepEqual(rows('NVDA').map((row) => row.close), [116.44, ...YAHOO.map((bar) => bar.close)]);
  const alone = setup({ history_eodhd: async () => RAW }, YAHOO);
  const report = await alone.run('NVDA');
  assert.deepEqual([report.ok, report.written, report.error], [false, 0, 'other_price_basis']);
  assert.deepEqual(alone.rows('NVDA').map((row) => row.close), YAHOO.map((bar) => bar.close));
});

test('Backfill: the copy of the day before that Yahoo gives on a holiday is not a session', async () => {
  const days = ['2026-04-02', '2026-04-03', '2026-04-07'];
  const answer = { chart: { result: [{ meta: { currency: 'EUR', exchangeTimezoneName: 'Europe/Paris' }, timestamp: days.map((day) => Date.parse(`${day}T07:00:00Z`) / 1000),
    indicators: { quote: [{ open: [100, 101, 102], high: [102, 101, 104], low: [99, 101, 101], close: [101, 101, 103], volume: [500, 0, 600] }] } }] } };
  const { run, rows } = setup({ history_yahoo: async (ticker) => parseYahooHistory(answer, ticker) });
  await run('AIR.PA');
  assert.deepEqual(rows('AIR.PA').map((row) => row.date), ['2026-04-02', '2026-04-07']);
});

test('Bulk write: a row that is not attested is still replaced, an empty close is not zero', () => {
  const { db, rows } = setup({});
  const write = (close) => bulkUpsertQuotes(db, [{ ticker: 'NVDA', date: '2024-06-05', close, source: 'bulk' }]);
  write(1);
  assert.deepEqual([write(2).written, write('').usable, write(null).usable], [1, 0, 0]);
  assert.equal(rows('NVDA')[0].close, 2);
});
