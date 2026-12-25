import test from 'node:test';
import assert from 'node:assert/strict';
import { dividendsAYearLater } from '../src/engine/dividendRhythm.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/** No free source announces dividends: the page of the calendar was always empty for the coming ones, although 84 % of the ex-dividend days fall within two weeks of the one of last year. */
const T = 'AIR.PA'; const YAHOO = 'live:yahoo-dividends';
function setup(t, rows, { watchlist = 1 } = {}) {
  const db = freshDb(); t.after(() => db.close()); addCompany(db, T, { watchlist });
  const add = db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, ?, 2026, ?, ?, 'EUR', ?, ?, ?, 'x', 'x')");
  rows.forEach(([exDate, amount, { source = YAHOO, status = 'unknown' } = {}], i) => add.run(`d${i}`, T, `l${i}`, amount, exDate, status, source));
  return (asOf) => dividendsAYearLater(db, { asOf }).map((d) => [d.around, d.last_ex_date, d.last_amount, d.years]);
}
const HISTORY = [['2023-04-25', 1.8], ['2024-04-16', 2.8], ['2025-04-22', 3], ['2026-04-21', 3.2]];

test('Airbus, December 2026: around 20 April 2027, 3.20 last year, four years in a row', (t) => {
  assert.deepEqual(setup(t, HISTORY)('2026-12-25'), [['2027-04-20', '2026-04-21', 3.2, 4]]);
});

test('Once announced or paid this year, it leaves the list; late, it stays a month', (t) => {
  assert.deepEqual(setup(t, [...HISTORY, ['2027-04-29', 3.4]])('2027-04-01'), [], 'announced for another day of the same weeks'); assert.equal(setup(t, HISTORY)('2027-05-15').length, 1); assert.equal(setup(t, HISTORY)('2027-05-21').length, 0);
  assert.deepEqual(setup(t, [...HISTORY, ['2027-04-29', 3.4]])('2027-06-01'), [['2028-04-27', '2027-04-29', 3.4, 5]]);
});

test('Several payments a year are followed one by one, and a payment made once says so', (t) => {
  assert.deepEqual(setup(t, [['2025-12-31', 0.85], ['2026-03-31', 0.85], ['2026-06-23', 1.56], ['2026-09-30', 0.9], ['2025-10-01', 0.85], ['2025-04-01', 0.79]])('2026-12-25'),
    [['2026-12-30', '2025-12-31', 0.85, 1], ['2027-03-30', '2026-03-31', 0.85, 2], ['2027-06-22', '2026-06-23', 1.56, 1], ['2027-09-29', '2026-09-30', 0.9, 2]]);
});

test('Cancelled, estimated, demo, or not followed: nothing; two sources that disagree: no amount', (t) => {
  for (const more of [{ status: 'cancelled' }, { status: 'estimated' }, { source: 'seed:demo' }]) assert.deepEqual(setup(t, [['2026-04-21', 3.2, more]])('2026-12-25'), [], JSON.stringify(more));
  assert.deepEqual(setup(t, HISTORY, { watchlist: 0 })('2026-12-25'), []); assert.deepEqual(setup(t, [['2026-04-21', 3.2], ['2026-04-21', 3, { source: 'eodhd:dividends' }]])('2026-12-25'), [['2027-04-20', '2026-04-21', null, 1]]);
});

test('The exact limits: 45 days for the same payment, 30 days late, a payment of the day, and the order of the list', (t) => {
  // The day of a year later is 2027-04-20.
  assert.equal(setup(t, [...HISTORY, ['2027-06-04', 3.4]])('2027-04-01').length, 0, '45 days after: the same payment, announced late'); assert.equal(setup(t, [...HISTORY, ['2027-06-05', 3.4]])('2027-04-01').length, 1, '46 days: another one');
  assert.equal(setup(t, HISTORY)('2027-05-20').length, 1, '30 days late'); assert.equal(setup(t, HISTORY)('2027-05-21').length, 0);
  const one = [['2026-04-21', 3.2]]; assert.equal(setup(t, one)('2026-04-20').length, 0, 'not paid yet'); assert.equal(setup(t, one)('2026-04-21').length, 1, 'paid today');
  const db = freshDb(); t.after(() => db.close()); const add = db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, ?, 2026, 'x', 1, 'EUR', ?, 'unknown', ?, 'x', 'x')");
  for (const [ticker, day] of [['B.PA', '2026-05-05'], ['A.PA', '2026-05-05'], ['C.PA', '2026-02-03']]) { addCompany(db, ticker); add.run(ticker, ticker, day, YAHOO); }
  const list = dividendsAYearLater(db, { asOf: '2026-12-25' }); assert.deepEqual(list.map((d) => d.ticker), ['C.PA', 'A.PA', 'B.PA']); assert.equal(list[0].name, db.prepare("SELECT name FROM companies WHERE ticker = 'C.PA'").get().name);
});
