import test from 'node:test';
import assert from 'node:assert/strict';
import { IngestionService } from '../src/ingestion/connectors.js';
import { parseFmpQuote } from '../src/ingestion/live.js';
import { persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { Logger } from '../src/logger.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const DAY = '2026-12-16';
const bar = (close, more = {}) => ({ ticker: 'AIR.PA', date: DAY, open: close - 1, high: close + 2, low: close - 2, close, volume: 1000, currency: 'EUR', ...more });

/** Consensus of two sources; `stored`: bar of the evening already in the database. */
async function ask(first, second, stored = null) {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  if (stored) persistQuoteHistory(db, [{ ...bar(stored), source: 'quotes_history:yahoo-chart' }]);
  const ingestion = new IngestionService({ db, logger: new Logger({ silent: true }), enableLiveFetch: true,
    liveAdapters: { quotes_primary: async () => ({ ...first, source: 'first' }), quotes_fallback: async () => ({ ...second, source: 'second' }) } });
  const answer = await ingestion.fetchQuote('AIR.PA', { forceRefresh: true, mode: 'consensus', maxSources: 2 });
  const row = db.prepare('SELECT open, high, low, close, source, close_verified_at IS NOT NULL AS verified FROM quotes_daily').get();
  return { status: answer.consensus.status, degraded: answer.degraded, close: answer.data.close, row: { ...row }, recorded: db.prepare('SELECT status FROM quote_consensus').get()?.status };
}

test('Two sources that disagree do not replace the price of the evening', async () => {
  const seen = await ask(bar(101), bar(202), 202);
  assert.deepEqual([seen.status, seen.degraded, seen.recorded, seen.close], ['disputed', true, 'disputed', 202]);
  assert.deepEqual(seen.row, { open: 201, high: 204, low: 200, close: 202, source: 'quotes_history:yahoo-chart', verified: 1 });
});

test('Without a stored price, one that was really quoted is kept, with its own bar, and it is not verified', async () => {
  const { row, close } = await ask(bar(101), bar(202));
  assert.ok([101, 202].includes(close), `${close}`);
  assert.deepEqual([row.close, row.open, row.high, row.low, row.verified], [close, close - 1, close + 2, close - 2, 0]);
});

test('When the sources give two currencies, the one of the stock is preferred', async () => {
  assert.equal((await ask(bar(120, { currency: 'USD' }), bar(101))).close, 101);
  assert.equal((await ask(bar(101), bar(120, { currency: 'USD' }))).close, 101);
});

test('Two sources that agree still give a verified consensus', async () => {
  const { status, row } = await ask(bar(101), bar(101.05), 101);
  assert.deepEqual([status, row.verified, /^consensus:/.test(row.source)], ['consensus', 1, true]);
});

test('FMP: the answer of the /stable API gives its date in seconds, in the time of the exchange, and the high and low of the day', () => {
  const answer = (timestamp) => [{ symbol: 'AAPL', price: 232.8, volume: 44_489_128, dayLow: 226.65, dayHigh: 233.13, open: 227.2, previousClose: 228.01, timestamp }];
  const quote = parseFmpQuote(answer(1_738_702_801), 'AAPL'); // 21:00 in London, 16:00 in New York
  assert.deepEqual([quote.date, quote.open, quote.high, quote.low, quote.close], ['2025-02-04', 227.2, 233.13, 226.65, 232.8]);
  assert.equal(parseFmpQuote(answer(Date.parse('2025-02-05T01:30:00Z') / 1000), 'AAPL').date, '2025-02-04', 'still the evening before in New York');
  assert.throws(() => parseFmpQuote(answer(undefined), 'AAPL'), /date/);
});
