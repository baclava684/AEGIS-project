import test from 'node:test';
import assert from 'node:assert/strict';
import { exchangeHolidays, SUPPORTED_EXCHANGES } from '../src/engine/exchangeCalendar.js';
import { marketHours } from '../src/engine/marketHours.js';
import { I18N_CATALOG } from '../src/web/i18n.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/** The home page says whether the exchanges of the followed stocks are open: on 25 December, nothing explained why the latest price was the one of the 24th. */
function at(t, tickers = ['AIR.PA']) { const db = freshDb(); t.after(() => db.close()); for (const ticker of tickers) addCompany(db, ticker); return (when) => marketHours(db, new Date(when)); }
const short = ([e]) => [e.open, e.closed_for, e.holiday, e.changes_at.slice(0, 16)];

test('Paris: before, during and after the session, week-end, holidays, short day, summer time', (t) => {
  const paris = at(t); const cases = [
    ['2026-12-23T07:59:00Z', [false, 'hours', null, '2026-12-23T08:00']], ['2026-12-23T08:00:00Z', [true, null, null, '2026-12-23T16:30']], ['2026-12-23T16:29:59Z', [true, null, null, '2026-12-23T16:30']],
    ['2026-12-23T16:30:00Z', [false, 'hours', null, '2026-12-24T08:00']], ['2026-12-24T12:00:00Z', [true, null, null, '2026-12-24T13:05']], ['2026-12-24T14:00:00Z', [false, 'hours', null, '2026-12-28T08:00']],
    ['2026-12-25T16:41:00Z', [false, 'holiday', 'Noël', '2026-12-28T08:00']], ['2026-12-26T10:00:00Z', [false, 'weekend', null, '2026-12-28T08:00']], ['2026-07-01T07:00:00Z', [true, null, null, '2026-07-01T15:30']],
    ['2026-03-27T17:00:00Z', [false, 'hours', null, '2026-03-30T07:00']], // the clocks change that week-end
    ['2026-12-31T23:30:00Z', [false, 'holiday', 'New Year’s Day', '2027-01-04T08:00']]]; // already the 1st of January in Paris
  for (const [when, expected] of cases) assert.deepEqual(short(paris(when)), expected, when);
});

test('Each exchange has its own days and hours, and the one with the most followed stocks comes first', (t) => {
  const hours = at(t, ['VOD.L', 'AAPL', 'AIR.PA', 'MC.PA', 'SAP.DE', 'ENI.MI', '7203.T', 'NESN.SW']); const state = (when) => Object.fromEntries(hours(when).map((e) => [e.exchange, e.open ? 'open' : e.closed_for]));
  assert.deepEqual(hours('2026-12-28T10:00:00Z').map((e) => [e.exchange, e.stocks]), [['PA', 2], ['DE', 1], ['L', 1], ['MI', 1], ['US', 1]], 'Tokyo and Zurich, whose calendar is not known, are left out');
  assert.deepEqual(state('2026-12-28T10:00:00Z'), { PA: 'open', DE: 'open', L: 'holiday', MI: 'open', US: 'hours' }); // Boxing Day is moved to the Monday in London
  assert.deepEqual(state('2026-12-24T10:00:00Z'), { PA: 'open', DE: 'holiday', L: 'open', MI: 'holiday', US: 'hours' }); assert.deepEqual(state('2026-11-26T15:00:00Z'), { PA: 'open', DE: 'open', L: 'open', MI: 'open', US: 'holiday' });
  assert.equal(hours('2026-11-27T15:00:00Z').find((e) => e.exchange === 'US').changes_at, '2026-11-27T18:00:00.000Z', 'New York closes at one o’clock the day after Thanksgiving');
});

test('Nobody followed, or only stocks whose exchange is not known', (t) => {
  assert.deepEqual(at(t, [])('2026-12-23T10:00:00Z'), []); assert.deepEqual(at(t, ['7203.T'])('2026-12-23T10:00:00Z'), []);
});

test('Every holiday to come has its name in both languages', () => {
  const names = new Set(SUPPORTED_EXCHANGES.flatMap((e) => Array.from({ length: 15 }, (_, i) => Object.values(exchangeHolidays(e, 2026 + i))).flat())); assert.ok(names.size > 15);
  for (const locale of ['fr-FR', 'en']) assert.deepEqual([...names].filter((name) => !I18N_CATALOG[locale][`value.${name}`]), [], locale);
  for (const locale of ['fr-FR', 'en']) assert.deepEqual(SUPPORTED_EXCHANGES.filter((e) => !I18N_CATALOG[locale][`exchange.${e}`]), [], locale);
});
