import test from 'node:test';
import assert from 'node:assert/strict';
import { inSharesOf, priceInSharesOf, priceInSharesOfForecast, recordSplit, sharesSince, splitsBehind } from '../src/engine/stockSplits.js';
import { provider, sameYearBefore } from '../src/engine/yearBefore.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

/** Cases that no test noticed when the code was changed one operator at a time. */
function stock(t, splits, closes = {}) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA');
  for (const [date, ratio, at = `${date}T17:45:00Z`, source = 'fixture:split'] of splits) recordSplit(db, { ticker: 'A.PA', date, ratio, source, at });
  for (const [date, close] of Object.entries(closes)) addBar(db, 'A.PA', date, { close });
  return db;
}

test('Announced splits: only those after the day of the measure, with a ratio that means something, within one percent', () => {
  const ratios = (factor, announced, on = '2026-06-10') => splitsBehind(factor, announced.map(([date, ratio]) => ({ date, ratio })), on)?.map((split) => split.ratio) ?? null;
  assert.deepEqual(ratios(0.25, [['2026-06-11', 4]]), [4]);
  assert.equal(ratios(0.25, [['2026-06-10', 4]]), null, 'the prices of that day are already divided');
  assert.deepEqual(ratios(0.25, [['2026-06-12', 4], ['2026-06-13', 1], ['2026-06-14', 0], ['2026-06-15', -2]]), [4], 'one for one, or nothing, is no split');
  assert.deepEqual([ratios(0.2524, [['2026-06-11', 4]]), ratios(0.2526, [['2026-06-11', 4]])], [[4], null], '0.96 % and 1.04 % away');
  assert.deepEqual(ratios(1 / 12, [['2026-06-20', 3], ['2026-06-12', 4]]), [4, 3], 'two splits, in their order');
  assert.deepEqual(ratios(10, [['2026-06-11', 0.1]]), [0.1], 'one share for ten');
});

test('A price read in a message is brought back to the shares of that day', (t) => {
  const db = stock(t, [['2026-06-10', 4], ['2026-09-01', 3]]);
  assert.deepEqual(['2026-06-09', '2026-06-10', '2026-08-31T10:00:00Z', '2026-09-01'].map((since) => priceInSharesOf(db, 'A.PA', since, 10)), [120, 30, 30, 10]);
  assert.equal(priceInSharesOf(db, 'A.PA', '2026-06-10', 1 / 3), 1);
});

test('Shares of a forecast: a split to come and another of the same day are told apart, and what cannot be told is in the old shares', (t) => {
  // Made on the 10th: the split of that day is recorded in the evening, that of the 12th two days later. The price stored for the 10th is in the shares of today (30 for 1).
  const db = stock(t, [['2026-06-10', 10], ['2026-06-12', 3]], { '2026-06-10': 5 });
  const made = (reference) => sharesSince(db, { ticker: 'A.PA', issued_at: '2026-06-10T10:00:00Z', reference_price: reference });
  assert.deepEqual([made(15), made(150)], [3, 30], 'live price, already divided by ten; stored price, not yet');
  assert.deepEqual([made(null), made(0), made(-1), made(undefined)], [30, 30, 30, 30], 'no reference price');
  assert.deepEqual([made(0.5)], [3], 'a price below one is a price');
  const half = stock(t, [['2026-06-10', 2]], { '2026-06-10': 5 });
  assert.deepEqual([5, 10].map((reference) => sharesSince(half, { ticker: 'A.PA', issued_at: '2026-06-10T10:00:00Z', reference_price: reference })), [1, 2], 'two for one');
  db.exec('DELETE FROM quotes_daily');
  assert.equal(made(15), 30, 'no stored price to compare with');
  const forecast = { ticker: 'A.PA', issued_at: '2026-06-11T18:05:00Z', reference_price: 15 };
  assert.deepEqual([priceInSharesOfForecast(db, forecast, 5), priceInSharesOfForecast(db, { ...forecast, issued_at: '2026-07-01T18:05:00Z' }, 1 / 3)], [15, 1 / 3], 'nothing to convert: the price is not even rounded');
});

test('Earnings per share: divided by the splits after their publication, up to the day asked for, included', (t) => {
  const db = stock(t, [['2026-06-10', 4], ['2026-09-01', 3], ['2026-10-01', 100, '2026-10-01T17:45:00Z', 'unit:hundredths']]);
  const amount = (from, to) => inSharesOf(db, 'A.PA', { value: 12, from, to });
  assert.deepEqual([amount('2026-06-09', '2026-06-10'), amount('2026-06-10', '2026-08-31'), amount('2026-06-09T08:00:00Z', '2026-09-01T08:00:00Z'), amount('2026-06-09')], [3, 12, 1, 1]);
});

test('Accounts over one year: 300 to 460 days for an American label, and the same provider with or without its currency', () => {
  const row = (period, date, source = 'sec_edgar:companyfacts:USD') => ({ period, date_publication: date, source });
  const latest = row('2026-Q3', '2026-10-28');
  const found = (days, source) => { const date = new Date(Date.parse('2026-10-28') - days * 86_400_000).toISOString().slice(0, 10); return sameYearBefore(latest, [row('2025-Q3', date, source)], 'USD') !== null; };
  assert.deepEqual([299, 300, 460, 461].map((days) => found(days)), [false, true, true, false]);
  assert.equal(found(365, 'sec_edgar:companyfacts'), true, 'stored before the currency was declared');
  assert.deepEqual(['sec_edgar:companyfacts:USD', 'live:esef:EUR:id-1', 'alpha_vantage'].map((source) => provider({ source })), ['sec_edgar:companyfacts', 'live:esef', 'alpha_vantage']);
});
