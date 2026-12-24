import test from 'node:test';
import assert from 'node:assert/strict';
import { hasVerifiedClose } from '../src/engine/marketQuotes.js';
import { parseYahooChart, parseYahooHistory as parseLongHistory } from '../src/ingestion/live.js';
import { attestClose, parseYahooHistory } from '../src/ingestion/quoteHistory.js';
import { withLastClose } from '../src/ingestion/yahooLastClose.js';

const at = (iso) => Date.parse(iso) / 1000;
/** Airbus as Yahoo gave it on 24 December 2026 at 07:34 UTC, before the opening: the bar of the 23rd is complete, but for its close. */
const airbus = ({ meta = {}, bar = {} } = {}) => ({ chart: { result: [{
  meta: { currency: 'EUR', exchangeTimezoneName: 'Europe/Paris', regularMarketPrice: 210.35, regularMarketTime: at('2026-12-23T16:35:45Z'), currentTradingPeriod: { regular: { start: at('2026-12-24T08:00:00Z'), end: at('2026-12-24T16:30:00Z') } }, ...meta },
  timestamp: [at('2026-12-21T08:00:00Z'), at('2026-12-22T08:00:00Z'), at('2026-12-23T08:00:00Z')],
  indicators: {
    quote: [{ open: [201.4, 208.55, 208.5], high: [207.3, 210.1, bar.high ?? 211.1999969482422], low: [200.6, 205.4, 207.89999389648438], close: [207.25, 207.4, bar.close ?? null], volume: [869568, 783265, 692502] }],
    adjclose: [{ adjclose: [207.25, 207.4, null] }],
  },
}] } });
const NOW = new Date('2026-12-24T07:34:00Z');
const lastOf = (payload) => [parseYahooHistory(payload, 'AIR.PA', { now: NOW }).bars.at(-1), parseLongHistory(payload, 'AIR.PA').at(-1), parseYahooChart(payload, 'AIR.PA')].map((row) => [row.date, row.close]);
const three = (row) => [row, row, row];

test('In the morning, the last session is there for the three readers of Yahoo, and its close is attested', () => {
  assert.deepEqual(lastOf(airbus()), three(['2026-12-23', 210.35]));
  const bar = parseYahooHistory(airbus(), 'AIR.PA', { now: NOW }).bars.at(-1);
  assert.deepEqual([bar.open, bar.volume, bar.adj_close], [208.5, 692502, 210.35]);
  assert.ok(hasVerifiedClose(attestClose(bar, { now: NOW }), { now: NOW }));
});

test('Just after the opening, the bar has lost all its prices and an empty one follows: the session is still found', () => {
  // Airbus at 08:12 UTC, the same day.
  const payload = airbus({ meta: { regularMarketDayHigh: 211.2, regularMarketDayLow: 207.9, regularMarketVolume: 692502 } });
  const [{ timestamp, indicators: { quote: [quote], adjclose: [adjusted] } }] = payload.chart.result;
  timestamp.push(at('2026-12-24T08:00:00Z'));
  for (const values of [...Object.values(quote), adjusted.adjclose]) { values[2] = null; values.push(null); }
  assert.deepEqual(lastOf(payload), three(['2026-12-23', 210.35]));
  const bar = parseYahooHistory(payload, 'AIR.PA', { now: new Date('2026-12-24T08:12:00Z') }).bars.at(-1);
  assert.deepEqual([bar.open, bar.high, bar.low, bar.volume, bar.adj_close], [null, 211.2, 207.9, 692502, 210.35], 'the opening price is given nowhere: unknown');
});

test('A close given by Yahoo is never replaced', () => {
  assert.deepEqual(lastOf(airbus({ bar: { close: 209 } })), three(['2026-12-23', 209]));
});

test('A close that nothing confirms stays unknown: the session before is the last one', () => {
  const before = three(['2026-12-22', 207.4]);
  const today = { start: at('2026-12-23T08:00:00Z'), end: at('2026-12-23T16:30:00Z') };
  const cases = {
    'price of another day': { meta: { regularMarketTime: at('2026-12-22T16:35:00Z') } },
    'session not over': { meta: { regularMarketTime: at('2026-12-23T14:00:00Z'), currentTradingPeriod: { regular: today } } },
    'above the highest price of the day': { bar: { high: 210.2 } },
    'no trading hours': { meta: { currentTradingPeriod: undefined } },
    'no price': { meta: { regularMarketPrice: null } },
  };
  for (const [name, change] of Object.entries(cases)) assert.deepEqual(lastOf(airbus(change)), before, name);
  assert.deepEqual(lastOf(airbus({ meta: { currentTradingPeriod: { regular: today } } })), three(['2026-12-23', 210.35]), 'the same evening, after the closing auction');
});

test('An answer without bars goes through unchanged, and the one that is completed is a copy', () => {
  for (const result of [undefined, {}, { meta: {}, timestamp: [] }]) assert.equal(withLastClose(result), result);
  const [result] = airbus().chart.result;
  assert.equal(withLastClose(result).indicators.quote[0].close.at(-1), 210.35);
  assert.equal(result.indicators.quote[0].close.at(-1), null);
});

test('Sydney opens at 23:00 UTC the day before: the quote is dated in its own time', () => {
  const bhp = { chart: { result: [{ meta: { currency: 'AUD', exchangeTimezoneName: 'Australia/Sydney' }, timestamp: [at('2026-12-21T23:00:00Z')], indicators: { quote: [{ close: [57.55] }] } }] } };
  assert.equal(parseYahooChart(bhp, 'BHP.AX').date, '2026-12-22');
});
