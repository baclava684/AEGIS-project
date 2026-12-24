import test from 'node:test';
import assert from 'node:assert/strict';
import { IngestionService } from '../src/ingestion/connectors.js';
import { currencyLabel, currencyUnit, quotedInSubunit } from '../src/ingestion/currencyUnits.js';
import { parseFmpQuote, parseStooqCsv, parseYahooChart, parseYahooDividends, parseYahooHistory as parseLongHistory } from '../src/ingestion/live.js';
import { parseTwelveDataDividends, parseTwelveDataQuote, parseTwelveDataTimeSeries } from '../src/ingestion/extraAdapters.js';
import { fetchQuoteHistory, parseStooqHistory, parseYahooHistory } from '../src/ingestion/quoteHistory.js';
import { computeQuoteConsensus } from '../src/ingestion/quoteRouter.js';
import { isTradingDay } from '../src/engine/exchangeCalendar.js';
import { priceInSharesOf } from '../src/engine/stockSplits.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const T = 'HSBA.L'; const DAYS = Array.from({ length: 420 }, (_, i) => new Date(Date.now() - (420 - i) * 86_400_000).toISOString().slice(0, 10)).filter((date) => isTradingDay('L', date)); const LAST = DAYS.at(-1);
/** In pence, about 11 pounds. */
const pence = (date) => 1100 + (DAYS.indexOf(date) % 7);
const yahoo = (days, currency = 'GBp', events = undefined) => JSON.stringify({ chart: { result: [{ meta: { currency, exchangeTimezoneName: 'Europe/London' }, events, timestamp: days.map((d) => Date.parse(`${d}T08:00:00Z`) / 1000), indicators: { quote: [{ open: days.map(pence), high: days.map((d) => pence(d) + 10), low: days.map((d) => pence(d) - 10), close: days.map(pence), volume: days.map(() => 1e7) }], adjclose: [{ adjclose: days.map(pence) }] } }] } });
const logger = { info() {}, warn() {}, error() {} };

test('Every source gives the same price for a London stock, in pounds', () => {
  const close = pence(LAST) / 100; const seen = {
    'daily history': parseYahooHistory(yahoo(DAYS), T).bars.at(-1), 'long history': parseLongHistory(yahoo(DAYS), T).at(-1), 'quote of the day': parseYahooChart(yahoo(DAYS.slice(-5)), T),
    FMP: parseFmpQuote(JSON.stringify([{ price: pence(LAST), open: pence(LAST), high: pence(LAST) + 10, low: pence(LAST) - 10, currency: 'GBp', date: LAST }]), T),
    'Twelve Data': parseTwelveDataQuote({ close: String(pence(LAST)), open: String(pence(LAST)), high: String(pence(LAST) + 10), low: String(pence(LAST) - 10), datetime: LAST, currency: 'GBp' }, T),
    'Twelve Data history': parseTwelveDataTimeSeries({ meta: { currency: 'GBp' }, values: [{ datetime: LAST, close: String(pence(LAST)), open: String(pence(LAST)), high: String(pence(LAST) + 10), low: String(pence(LAST) - 10) }] }, T)[0] };
  for (const [name, bar] of Object.entries(seen)) { assert.equal(bar.close, close, name); assert.ok(Math.abs(bar.high - close - 0.1) < 1e-9 && Math.abs(bar.open - close) < 1e-9, name); }
  for (const name of ['long history', 'quote of the day', 'FMP', 'Twelve Data']) assert.equal(seen[name].currency, 'GBP', name);
});

test('What is not in hundredths does not change, to the last decimal', () => {
  for (const currency of ['EUR', 'USD', 'GBP', null]) { const bar = parseYahooHistory(yahoo(DAYS.slice(-3), currency), 'MC.PA').bars.at(-1); assert.deepEqual([bar.close, bar.adj_close, bar.volume], [pence(LAST), pence(LAST), 1e7], String(currency)); }
  assert.deepEqual([currencyUnit('usd'), currencyUnit(' EUR '), currencyUnit('GBp'), currencyUnit('ILA').currency, currencyUnit('x'), currencyUnit(null)], [{ currency: 'USD', factor: 1 }, { currency: 'EUR', factor: 1 }, { currency: 'GBP', factor: 0.01 }, 'ILS', { currency: null, factor: 1 }, { currency: null, factor: 1 }]);
  assert.deepEqual([currencyLabel('GBp'), currencyLabel('gbp'), currencyLabel('')], ['GBp', 'GBP', null]); assert.deepEqual(['HSBA.L', 'NPN.JO', 'MC.PA', 'L', 'AAPL', 'XL'].map(quotedInSubunit), [true, true, false, false, false, false]);
});

test('A price whose unit is not known is refused, not guessed', async () => {
  const csv = `Date,Open,High,Low,Close,Volume\n${LAST},1100,1110,1090,1100,1000`; assert.throws(() => parseStooqHistory(csv, T), /hundredths/); assert.throws(() => parseStooqCsv(csv, T), /hundredths/); assert.equal(parseStooqHistory(csv, 'MC.PA').bars[0].close, 1100);
  await assert.rejects(fetchQuoteHistory({ ticker: T, fetchText: async (url) => { if (/yahoo/.test(url)) throw new Error('down'); return csv; } }), /History unavailable/);
  assert.deepEqual(parseTwelveDataDividends({ meta: { currency: 'GBp' }, dividends: [{ ex_date: LAST, amount: 10 }] }, T), []); assert.equal(parseTwelveDataDividends({ meta: { currency: 'USD' }, dividends: [{ ex_date: LAST, amount: 1 }] }, 'AAPL').length, 1);
  const db = freshDb(); addCompany(db, T, { currency: 'GBP' }); addCompany(db, 'MC.PA'); const quote = (ticker, extra) => ({ ticker, date: LAST, open: 1100, high: 1110, low: 1090, close: 1100, volume: 1, source: 'x', ...extra });
  const ask = async (ticker, extra) => { const service = new IngestionService({ db, enableLiveFetch: true, adapters: { quotes_primary: async () => quote(ticker, extra) }, logger }); await service.fetchQuote(ticker).catch(() => null); return db.prepare('SELECT close FROM quotes_daily WHERE ticker = ?').get(ticker)?.close ?? null; };
  assert.equal(await ask(T, {}), null); assert.equal(await ask('MC.PA', {}), 1100); assert.equal(await ask(T, { currency: 'GBP', open: 11, high: 11.1, low: 10.9, close: 11 }), 11);
});

test('Pence and pounds are never averaged', () => {
  const at = (close, currency, source_name) => ({ close, currency, date: LAST, source_name }); const out = computeQuoteConsensus([at(11, 'GBP', 'a'), at(11.02, 'GBP', 'b'), at(1101, 'GBp', 'c')], { today: LAST }); assert.deepEqual([out.consensus_close, out.currency, out.currency_mismatch], [11.01, 'GBP', true]);
});

test('A history already stored in pence is repaired by itself the next evening', async () => {
  const db = freshDb(); addCompany(db, T, { currency: 'GBP' }); for (const date of DAYS.slice(0, -1)) addBar(db, T, date, { close: pence(date), source: 'quotes_history:yahoo-chart' }); addBar(db, T, LAST, { close: pence(LAST) / 100, source: 'quotes_fallback:chart-json' }); const asked = [];
  const quotes_history = async (ticker, { range }) => { asked.push(range); return parseYahooHistory(yahoo(range === '10y' ? DAYS : DAYS.slice(-22)), ticker); }; const service = new IngestionService({ db, enableLiveFetch: true, adapters: { quotes_history }, logger });
  const first = await service.fetchQuoteHistory({ tickers: [T] }); const rows = db.prepare('SELECT date, close FROM quotes_daily ORDER BY date').all(); assert.ok(rows.every((row) => Math.abs(row.close - pence(row.date) / 100) < 1e-9)); assert.equal(rows.length, DAYS.length); assert.equal(asked.at(-1), '10y');
  assert.deepEqual(first.failed, []); assert.deepEqual(db.prepare('SELECT ratio, source FROM stock_splits').all().map((row) => ({ ...row })), [{ ratio: 100, source: 'unit:hundredths' }]);
  // A forecast published on the prices in pence is judged in pence, and one made since then in pounds.
  assert.equal(priceInSharesOf(db, T, DAYS.at(-9), 11.05), 1105); assert.equal(priceInSharesOf(db, T, new Date().toISOString(), 11.05), 11.05);
  await service.fetchQuoteHistory({ tickers: [T] }); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_splits').get().n, 1, 'once');
});

test('A London dividend is in pence like its price, and read in pounds; an amount that its price does not confirm is not read', () => {
  const paid = (amount, currency = 'GBp', days = DAYS.slice(-5)) => yahoo(days, currency, { dividends: { 1: { date: Date.parse(`${LAST}T08:00:00Z`) / 1000, amount } } });
  const both = (payload, ticker = T) => [parseYahooDividends(payload, ticker).map((d) => [d.ex_date, d.amount, d.currency]), parseYahooHistory(payload, ticker).dividends.map((d) => [d.date, d.amount])];
  // HSBC, 5 November 2026: 7.69 pence, 10 US cents on its New York listing.
  assert.deepEqual(both(paid(7.6926003)), [[[LAST, 0.076926, 'GBP']], [[LAST, 0.076926]]]);
  // The largest one seen, Aviva in 2022: a quarter of the price.
  assert.deepEqual(both(paid(280))[0], [[LAST, 2.8, 'GBP']]);
  for (const wrong of [0.076926, 769.26]) assert.deepEqual(both(paid(wrong)), [[], []], `${wrong}: another unit`);
  assert.deepEqual(both(paid(7.69, 'GBp', [LAST])), [[], []], 'no price before it');
  assert.deepEqual(parseYahooDividends(paid(81.4, 'ILA'), 'LUMI.TA').map((d) => [d.amount, d.currency]), [[0.814, 'ILS']]);
  // Where prices are not in hundredths nothing changes, with or without a price.
  assert.deepEqual(both(paid(0.0001, 'EUR', [LAST]), 'MC.PA'), [[[LAST, 0.0001, 'EUR']], [[LAST, 0.0001]]]);
});
