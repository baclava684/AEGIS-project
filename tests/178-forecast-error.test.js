import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastError, MIN_FORECASTS_PER_MONTH } from '../src/engine/forecastError.js';

const row = (p50, outcome, month = '2026-10', reference = 100) => ({ p50, reference_price: reference, outcome_price: outcome, resolved_at: `${month}-15T12:00:00Z` });
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));

test('The mean error is in % of the starting price, next to the one of "the price will not move"', () => {
  // Announced 110 then 95, reached 104 then 102: errors of 6 and 7, against 4 and 2 without moving.
  const e = forecastError([row(110, 104), row(95, 102)]);
  assert.deepEqual([e.n, e.mean_error_pct, e.no_change_error_pct, e.better], [2, 6.5, 3, false]);
  // The same movements on a stock at 1000 give the same percentages.
  const scaled = forecastError([row(1100, 1040, '2026-10', 1000), row(950, 1020, '2026-10', 1000)]);
  assert.deepEqual([scaled.mean_error_pct, scaled.no_change_error_pct], [6.5, 3]);
});

test('A median equal to the starting price is not better than "no change"', () => {
  const e = forecastError(times(MIN_FORECASTS_PER_MONTH, (i) => row(100, 95 + i)));
  assert.equal(e.mean_error_pct, e.no_change_error_pct);
  assert.deepEqual([e.better, e.months_better, e.months_compared], [false, 0, 1]);
});

test('Months are counted only with enough forecasts, and a missing month is not invented', () => {
  const e = forecastError([
    ...times(MIN_FORECASTS_PER_MONTH, () => row(105, 106, '2026-07')), // better
    ...times(MIN_FORECASTS_PER_MONTH, () => row(105, 95, '2026-09')), // worse
    ...times(MIN_FORECASTS_PER_MONTH - 1, () => row(105, 106, '2026-10')), // better, but too few
  ]);
  assert.deepEqual(e.by_month.map((m) => [m.month, m.n, m.better, m.enough]), [['2026-07', 10, true, true], ['2026-09', 10, false, true], ['2026-10', 9, true, false]]);
  assert.deepEqual([e.months_better, e.months_compared], [1, 2]);
});

test('The month is the one of the market, and only the last twelve are shown', () => {
  // 23:30 UTC on 31 July is already 1 August in Paris.
  assert.equal(forecastError([{ ...row(105, 106), resolved_at: '2026-07-31T23:30:00Z' }]).by_month[0].month, '2026-08');
  const e = forecastError(times(15, (i) => row(105, 106, `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`)));
  assert.deepEqual([e.by_month.length, e.by_month[0].month, e.by_month.at(-1).month, e.n], [12, '2025-04', '2026-03', 15]);
});

test('Without a verified forecast, nothing is claimed', () => {
  assert.deepEqual(forecastError([]), { n: 0, mean_error_pct: null, no_change_error_pct: null, better: null, by_month: [], months_compared: 0, months_better: 0 });
});
