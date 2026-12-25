import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDividendYields, consolidatePayments, listDividendEvents, observedFrequency } from '../src/engine/dividends.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const TODAY = '2026-11-30';
const before = (days, from = TODAY) => new Date(Date.parse(`${from}T00:00:00Z`) - days * 864e5).toISOString().slice(0, 10);

test('Frequency: how many payments in 24 months make a rhythm, and from when the history is long enough', () => {
  const label = (count, first = before(730)) => { const { label: seen, payments_24m: payments } = observedFrequency(Array.from({ length: count }, (_, i) => before(i * 20)), TODAY, first); assert.equal(payments, count); return seen; };
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 19, 20, 24, 28, 29].map((count) => label(count)), ['unknown', 'irregular', 'annual', 'irregular', 'semiannual', 'irregular', 'irregular', 'quarterly', 'quarterly', 'quarterly', 'irregular', 'irregular', 'monthly', 'monthly', 'monthly', 'irregular']);
  assert.deepEqual([label(2, before(730)), label(2, before(729)), label(2, null)], ['annual', 'insufficient_history', 'insufficient_history']);
  // A payment of today counts, one of exactly 730 days before does not, two on the same day are one.
  assert.equal(observedFrequency([TODAY, before(729), before(730), before(-1), TODAY], TODAY, before(900)).payments_24m, 2);
});

test('One day, several rows: added within a source, compared between sources', () => {
  const row = (source, amount, currency = 'EUR') => ({ id: `${source}${amount}`, ex_date: '2026-05-04', amount, currency, label: 'x', source });
  const [only] = consolidatePayments([row('a', 1), row('a', 0.5), row('b', 1.5), { ...row('c', 9), ex_date: null }]);
  assert.deepEqual([only.amount, only.currency, only.source_count, only.divergent, only.sources.map((s) => [s.source, s.amount, s.currency, s.rows.length])], [1.5, 'EUR', 2, false, [['a', 1.5, 'EUR', 2], ['b', 1.5, 'EUR', 1]]]);
  const divergent = (...rows) => { const [payment] = consolidatePayments(rows); return [payment.divergent, payment.amount, payment.currency]; };
  assert.deepEqual([divergent(row('a', 1), row('b', 1.000001)), divergent(row('a', 1), row('b', 1.0000001)), divergent(row('a', 1), row('b', 1, 'USD')), divergent(row('a', 1), row('a', 1, 'USD'))], [[true, null, null], [false, 1, 'EUR'], [true, null, null], [true, null, null]]);
  assert.equal(consolidatePayments([row('a', 1), row('a', 1, 'USD')])[0].sources[0].currency, null);
});

/** Companies at 100 euros, with their payments `[days before today, amount, more]`. */
function market(t, stocks) {
  const db = freshDb(); t.after(() => db.close());
  for (const [ticker, payments, { age = 0, price = 100, ...company } = {}] of stocks) {
    addCompany(db, ticker, company);
    if (price) addBar(db, ticker, before(age), { close: price });
    payments.forEach(([days, amount, { status = 'paid', source = 'live:x', currency = 'EUR' } = {}], i) => db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated)
      VALUES (?, ?, 2026, ?, ?, ?, ?, ?, ?, '2026-01-02T03:04:05Z', 'x')`).run(`${ticker}${i}`, ticker, `D${i}`, amount, before(days), currency, status, source));
  }
  return db;
}

test('Yield of twelve months: what counts, to the day, and what makes it unavailable', (t) => {
  const db = market(t, [
    ['A.PA', [[0, 2], [364, 3], [365, 50], [-1, 50]]], ['B.PA', [[10, 7.99]], { age: 10 }], ['C.PA', [[10, 8]], { age: 11 }], ['D.PA', [[10, 8]]], ['E.PA', [[366, 5]]], ['F.PA', [[10, 5, { currency: 'USD' }]]],
    ['G.PA', [[10, 5], [10, 6, { source: 'live:y' }]]], ['H.PA', [[10, 5]], { price: 0 }], ['I.PA', [[10, 5, { status: 'cancelled' }], [40, 1]]], ['J.PA', [[10, 5, { source: 'seed:demo' }]]], ['K.PA', []],
  ]);
  const result = computeDividendYields(db, { asOf: TODAY });
  assert.deepEqual(result.data.map((row) => [row.ticker, row.yield_pct === null ? row.unavailable_reason : Number(row.yield_pct.toFixed(6))]), [['D.PA', 8], ['B.PA', 7.99], ['A.PA', 5], ['I.PA', 1],
    ['C.PA', 'stale_price'], ['E.PA', 'no_payment_in_trailing_window'], ['F.PA', 'currency_mismatch'], ['G.PA', 'divergent_sources'], ['H.PA', 'no_eligible_price']]);
  const flags = Object.fromEntries(result.data.map((row) => [row.ticker, row.flags]));
  assert.deepEqual([flags['A.PA'], flags['B.PA'], flags['D.PA'], flags['I.PA']], [['window_may_double_count_check_dates', 'reference_price_not_attested'], ['single_payment_in_window', 'reference_price_not_attested'],
    ['single_payment_in_window', 'high_yield_check_price_and_special_dividends', 'reference_price_not_attested'], ['single_payment_in_window', 'cancelled_or_estimated_excluded', 'reference_price_not_attested']]);
  assert.deepEqual([flags['H.PA'], result.coverage.excluded_ineligible_sources_in_window], [['single_payment_in_window'], 1]);
  const page = (limit, offset) => { const { data, pagination } = computeDividendYields(db, { asOf: TODAY, limit, offset }); return [data.length, pagination.total, pagination.has_more]; };
  assert.deepEqual([page(8, 0), page(9, 0), page(4, 4), page(4, 5), page(1, 20)], [[8, 9, true], [9, 9, false], [4, 9, true], [4, 9, false], [0, 9, false]]);
});

test('Two payments of an annual dividend in one window: said from 330 days apart, or beyond the usual rhythm', (t) => {
  const history = [[380, 1], [720, 1], [800, 1]];
  const db = market(t, [['A.PA', [[5, 1], [334, 1], ...history]], ['B.PA', [[5, 1], [335, 1], ...history]], ['C.PA', [[5, 1], [100, 1], [200, 1], [300, 1], [400, 1], [500, 1], [600, 1], [700, 1], [800, 1]]], ['D.PA', [[5, 1], [80, 1], [160, 1], [240, 1], [320, 1], [500, 1], [600, 1], [700, 1], [800, 1]]]]);
  const said = Object.fromEntries(computeDividendYields(db, { asOf: TODAY }).data.map((row) => [row.ticker, [row.observed_frequency.label, row.flags.includes('window_may_double_count_check_dates')]]));
  assert.deepEqual(said, { 'A.PA': ['semiannual', false], 'B.PA': ['semiannual', true], 'C.PA': ['quarterly', false], 'D.PA': ['quarterly', true] });
});

test('Calendar: today is past, tomorrow is to come, and the limits of a request', (t) => {
  const db = market(t, [['A.PA', [[0, 1], [-1, 2, { currency: 'USD', status: 'estimated' }], [3, 3]]]]);
  const read = (options) => listDividendEvents(db, { asOf: TODAY, ...options });
  assert.deepEqual(read().data.map((row) => [row.ex_date, row.amount, row.timing, row.status, row.currency_differs_from_listing, row.known_at]).sort(), [[before(3), 3, 'past', 'paid', false, '2026-01-02'], [TODAY, 1, 'past', 'paid', false, '2026-01-02'], [before(-1), 2, 'upcoming', 'estimated', true, '2026-01-02']]);
  assert.deepEqual([read({ limit: 2 }).pagination.has_more, read({ limit: 3 }).pagination.has_more, read({ limit: 2, offset: 1 }).pagination.has_more], [true, false, false]);
  assert.deepEqual([1, 500].map((limit) => read({ limit }).pagination.limit), [1, 500]);
  for (const options of [{ limit: 0 }, { limit: 501 }, { limit: 1.5 }, { offset: -1 }, { offset: 100_001 }, { from: before(1), to: before(2) }]) assert.throws(() => read(options), { statusCode: 400 }, JSON.stringify(options));
  assert.equal(read({ from: TODAY, to: TODAY, offset: 0 }).data.length, 1);
});
