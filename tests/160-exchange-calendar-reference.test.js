// Differential test of the session calendar against exchange_calendars (Apache-2.0), an independent implementation.
// The dates are frozen in a fixture produced by scripts/reference/exchange_calendars_reference.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SUPPORTED_EXCHANGES, earlyCloseTime, holidayName, isTradingDay } from '../src/engine/exchangeCalendar.js';
import { hasVerifiedClose } from '../src/engine/marketQuotes.js';

const reference = JSON.parse(fs.readFileSync(new URL('./fixtures/exchange-calendars-reference.json', import.meta.url), 'utf8'));

function weekdays(firstYear, lastYear) {
  const out = [];
  for (let t = Date.UTC(firstYear, 0, 1); t <= Date.UTC(lastYear, 11, 31); t += 86_400_000) {
    const day = new Date(t);
    if (day.getUTCDay() % 6 !== 0) out.push(day.toISOString().slice(0, 10));
  }
  return out;
}

const days = weekdays(reference.first_year, reference.last_year);
const clock = (close) => (close ? `${String(close.hour).padStart(2, '0')}:${String(close.minute).padStart(2, '0')}` : null);

test('The reference covers every followed exchange', () => {
  assert.deepEqual(Object.keys(reference.markets).sort(), [...SUPPORTED_EXCHANGES].sort());
});

for (const [market, expected] of Object.entries(reference.markets)) {
  test(`${market}: same closed weekdays as ${expected.calendar}, ${reference.first_year}-${reference.last_year}`, () => {
    assert.deepEqual(days.filter((date) => !isTradingDay(market, date)), expected.closed_weekdays);
  });

  test(`${market}: same shortened sessions as ${expected.calendar}`, () => {
    const actual = Object.fromEntries(days.map((date) => [date, clock(earlyCloseTime(market, date))]).filter(([, close]) => close));
    assert.deepEqual(actual, expected.early_closes);
  });
}

test('Xetra: Whit Monday and German Unity Day were closed until 2021 only, and never in Milan', () => {
  assert.equal(holidayName('DE', '2019-06-10'), 'Whit Monday');
  assert.equal(holidayName('DE', '2019-10-03'), 'German Unity Day');
  assert.equal(holidayName('DE', '2017-10-31'), 'Reformation Day (500th anniversary)');
  for (const date of ['2014-06-09', '2022-06-06', '2022-10-03', '2026-05-25']) assert.equal(isTradingDay('DE', date), true, date);
  assert.equal(isTradingDay('MI', '2019-06-10'), true);
});

test('A close of the shortened last session of Xetra is accepted one hour after 14:00, not one hour after 17:30', () => {
  const attested = (verifiedAt) => hasVerifiedClose({ ticker: 'SAP.DE', date: '2026-12-30', source: 'live:quotes_primary', close_verified_at: verifiedAt, close_verification: 'test reading' }, { now: new Date('2027-01-05T00:00:00Z') });
  assert.equal(attested('2026-12-30T13:59:00Z'), false, '14:59 in Frankfurt');
  assert.equal(attested('2026-12-30T14:00:00Z'), true, '15:00 in Frankfurt');
});
