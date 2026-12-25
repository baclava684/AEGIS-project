// New York calendar (NYSE and Nasdaq): published dates, tickers it applies to, closes, maturities and history.
// The full comparison over 2005-2027 with exchange_calendars is in tests 160.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTED_EXCHANGES, earlyCloseTime, exchangeHolidays, holidayName, isTradingDay } from '../src/engine/exchangeCalendar.js';
import { exchangeOf, expectedClosingDate, findClosingQuote, hasVerifiedClose, hasVerifiedOutcome, isSessionDate, marketSchedule } from '../src/engine/marketQuotes.js';
import { closeDatabase, openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { dropPhantomHolidayBars, persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { dataAgeSessions } from '../src/risk/marketFacts.js';

// https://www.nyse.com/trade/hours-calendars, read on 2026-12-23: "All NYSE markets observe U.S. holidays as listed below".
const PUBLISHED = {
  2026: ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25'],
  2027: ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'],
  2028: ['2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19', '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25'],
};
const PUBLISHED_EARLY_CLOSES = ['2026-11-27', '2026-12-24', '2027-11-26', '2028-07-03', '2028-11-24'];

function openCompanies(...tickers) {
  const db = openDatabase(':memory:');
  migrateUp(db);
  const insert = db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'T', 'US', 'USD', 1, 'fixture:test', 'x', 'x')");
  for (const ticker of tickers) insert.run(`c_${ticker}`, ticker, ticker);
  return db;
}

test('Closed days and shortened sessions are those published by the NYSE for 2026 to 2028', () => {
  for (const [year, dates] of Object.entries(PUBLISHED)) assert.deepEqual(Object.keys(exchangeHolidays('US', Number(year))), dates, year);
  const early = [];
  for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2028, 11, 31); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const close = earlyCloseTime('US', date);
    if (close) { early.push(date); assert.deepEqual(close, { hour: 13, minute: 0 }, date); }
  }
  assert.deepEqual(early, PUBLISHED_EARLY_CLOSES);
});

test('Exceptional closures are known, and a holiday starts only in the year it was adopted', () => {
  for (const date of ['2001-09-11', '2001-09-14', '2004-06-11', '2007-01-02', '2012-10-29', '2012-10-30', '2018-12-05', '2025-01-09']) assert.equal(isTradingDay('US', date), false, date);
  assert.equal(isTradingDay('US', '2001-09-17'), true, 'reopening');
  assert.equal(isTradingDay('US', '2021-06-18'), true, 'Juneteenth is a stock exchange holiday since 2022');
  assert.equal(holidayName('US', '2022-06-20'), 'Juneteenth');
  assert.equal(isTradingDay('US', '2021-12-31'), true, 'New Year’s Day on a Saturday is not moved to the Friday');
  assert.deepEqual(['2026-04-06', '2026-05-01', '2026-12-28'].map((d) => isTradingDay('US', d)), [true, true, true], 'European holidays do not close New York');
});

test('A ticker without a suffix is American; indices, currencies, crypto-assets and other exchanges are not', () => {
  for (const ticker of ['AAPL', 'F', 'GOOGL', 'BRK-B', 'BAC-PL', 'aapl', 'AAPL.US']) assert.equal(exchangeOf(ticker), 'US', ticker);
  for (const ticker of ['BTC-USD', 'ETH-EUR', '^GSPC', 'EURUSD=X', 'NESN.SW', '7203.T', 'BRK.B', 'SP500', 'TOOLONG', '', null, undefined]) {
    assert.equal(exchangeOf(ticker), null, String(ticker));
    assert.equal(marketSchedule(ticker), null, String(ticker));
  }
  assert.equal(exchangeOf('MC.PA'), 'PA');
});

test('Every exchange with a calendar has its opening and closing times', () => {
  for (const market of SUPPORTED_EXCHANGES) assert.ok(marketSchedule(`XX.${market}`)?.timezone && marketSchedule(`XX.${market}`)?.openHour, market);
  assert.deepEqual(marketSchedule('AAPL'), { timezone: 'America/New_York', openHour: 9, openMinute: 30, closeHour: 16, closeMinute: 0 });
});

test('An American close is accepted one hour after 16:00 in New York, 13:00 on a shortened session, never on a holiday', () => {
  const accepted = (date, verifiedAt) => hasVerifiedClose({ ticker: 'AAPL', date, source: 'live:quotes_primary', close_verified_at: verifiedAt, close_verification: 'test reading' }, { now: new Date('2027-01-05T00:00:00Z') });
  assert.deepEqual([accepted('2026-12-23', '2026-12-23T21:59:00Z'), accepted('2026-12-23', '2026-12-23T22:00:00Z')], [false, true], 'winter time');
  // From 8 to 29 March 2026 New York is on summer time and Paris is not.
  assert.deepEqual([accepted('2026-03-16', '2026-03-16T20:59:00Z'), accepted('2026-03-16', '2026-03-16T21:00:00Z')], [false, true], 'summer time');
  assert.deepEqual([accepted('2026-11-27', '2026-11-27T18:59:00Z'), accepted('2026-11-27', '2026-11-27T19:00:00Z')], [false, true], 'day after Thanksgiving');
  assert.equal(accepted('2026-11-26', '2026-11-27T12:00:00Z'), false, 'Thanksgiving');
});

test('A maturity on an American holiday is resolved with the next session, and not before its close', () => {
  assert.equal(expectedClosingDate('2026-11-26', { ticker: 'AAPL' }), '2026-11-27');
  assert.equal(expectedClosingDate('2026-07-03', { ticker: 'AAPL' }), '2026-07-06');
  assert.equal(expectedClosingDate('2026-04-06', { ticker: 'AAPL' }), '2026-04-06', 'Easter Monday');
  assert.equal(isSessionDate('AAPL', '2026-11-26'), false);
  const db = openCompanies('AAPL');
  try {
    const bar = { ticker: 'AAPL', date: '2026-11-27', open: 270, high: 272, low: 269, close: 271, volume: 1000, source: 'quotes_history:yahoo-chart' };
    const during = new Date('2026-11-27T17:45:00Z');
    persistQuoteHistory(db, [{ ...bar, close: 270.5 }], { now: during });
    assert.equal(findClosingQuote(db, 'AAPL', '2026-11-26', { now: during }), null, 'session in progress');
    const after = new Date('2026-11-28T17:45:00Z');
    persistQuoteHistory(db, [bar], { now: after });
    const quote = findClosingQuote(db, 'AAPL', '2026-11-26', { now: after });
    assert.deepEqual([quote.date, quote.close], ['2026-11-27', 271]);
    const forecast = { ticker: 'AAPL', target_date: '2026-11-26', issued_at: '2026-11-20T10:00:00Z', resolved_at: after.toISOString(), source: 'pipeline', outcome_price: quote.close,
      outcome_quote_date: quote.date, outcome_quote_source: quote.source, outcome_quote_verified_at: quote.close_verified_at, outcome_quote_verification: quote.close_verification };
    assert.equal(hasVerifiedOutcome(forecast, { now: after }), true, 'counts for the calibration');
  } finally { closeDatabase(db); }
});

test('Bars copied onto an American holiday are discarded, and the age of a price counts American sessions', () => {
  const flat = (date) => ({ ticker: 'AAPL', date, open: 10, high: 10, low: 10, close: 10, volume: 0 });
  assert.deepEqual(dropPhantomHolidayBars([flat('2026-11-25'), flat('2026-11-26')], 'AAPL').dropped, ['2026-11-26']);
  assert.equal(dataAgeSessions('AAPL', '2026-11-25', '2026-11-28'), 1, 'only 27 November is missing');
  assert.equal(dataAgeSessions('MC.PA', '2026-11-25', '2026-11-28'), 2);
});

test('The history of a followed American share is read again over ten years once, so that all its closes are attested', async () => {
  const db = openCompanies('AAPL', 'NESN.SW');
  try {
    // Ten months of prices collected before the calendar existed: real, but never attested.
    const dates = [];
    for (let t = Date.UTC(2025, 0, 2); dates.length < 230; t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (isTradingDay('US', date)) dates.push(date);
    }
    const insert = db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES (?, ?, ?, 10, 11, 9, 10, 5, 'quotes_history:yahoo-chart', 'x', 'x')");
    for (const ticker of ['AAPL', 'NESN.SW']) for (const date of dates) insert.run(`${ticker}_${date}`, ticker, date);
    const asked = [];
    const quotesHistory = async (ticker, { range }) => {
      asked.push([ticker, range]);
      return { provider: 'fixture', bars: dates.map((date) => ({ ticker, date, open: 10, high: 11, low: 9, close: 10, volume: 5, source: 'quotes_history:yahoo-chart' })) };
    };
    const ingestion = new IngestionService({ db, adapters: { quotes_history: quotesHistory }, logger: { info() {}, warn() {}, error() {} } });
    await ingestion.fetchQuoteHistory({ tickers: ['AAPL'] });
    await ingestion.fetchQuoteHistory({ tickers: ['AAPL', 'NESN.SW'] });
    assert.deepEqual(asked, [['AAPL', '10y'], ['AAPL', '1mo'], ['NESN.SW', '1mo']], 'an exchange without a calendar can never be attested: it is not read again');
    assert.equal(db.prepare("SELECT COUNT(close_verified_at) AS n FROM quotes_daily WHERE ticker = 'AAPL'").get().n, 230);
  } finally { closeDatabase(db); }
});
