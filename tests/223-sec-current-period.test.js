import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSecCompanyFacts } from '../src/ingestion/secFacts.js';

/**
 * Shape of the real files of the SEC (Apple, 10-K of 2025 and 10-Q of 2026; figures rounded): `fy`, `fp` and `filed` describe the filing, and each filing also carries
 * the earlier years it compares with, listed first.
 */
const K = { form: '10-K', fy: 2025, fp: 'FY', filed: '2025-10-31', accn: '1' };
const Q = { form: '10-Q', fy: 2026, fp: 'Q3', filed: '2026-07-31', accn: '2' };
const flow = (filing, start, end, val) => ({ ...filing, start, end, val });
const balance = (filing, end, val) => ({ ...filing, end, val });
const usd = (list) => ({ units: { USD: list } });
const facts = () => ({
  Revenues: usd([]),
  RevenueFromContractWithCustomerExcludingAssessedTax: usd([
    flow(K, '2022-09-25', '2023-09-30', 383e9), flow(K, '2023-10-01', '2024-09-28', 391e9), flow(Q, '2024-09-29', '2025-06-28', 314e9),
    flow(Q, '2025-03-30', '2025-06-28', 94e9), flow(K, '2024-09-29', '2025-09-27', 416e9), flow(Q, '2025-09-28', '2026-06-27', 364e9), flow(Q, '2026-03-29', '2026-06-27', 109e9),
  ]),
  EarningsPerShareDiluted: { units: { 'USD/shares': [
    flow(K, '2022-09-25', '2023-09-30', 6.13), flow(Q, '2025-03-30', '2025-06-28', 1.57), flow(K, '2024-09-29', '2025-09-27', 7.46), flow(Q, '2026-03-29', '2026-06-27', 2.02),
  ] } },
  OperatingIncomeLoss: usd([flow(K, '2022-09-25', '2023-09-30', 114e9), flow(K, '2024-09-29', '2025-09-27', 133e9)]),
  NetCashProvidedByUsedInOperatingActivities: usd([flow(K, '2022-09-25', '2023-09-30', 110e9), flow(K, '2024-09-29', '2025-09-27', 111e9)]),
  PaymentsToAcquirePropertyPlantAndEquipment: usd([flow(K, '2022-09-25', '2023-09-30', 11e9), flow(K, '2024-09-29', '2025-09-27', 12e9)]),
  CashAndCashEquivalentsAtCarryingValue: usd([balance(K, '2024-09-28', 30e9), balance(K, '2025-09-27', 36e9)]),
  LongTermDebtNoncurrent: usd([balance(K, '2024-09-28', 86e9), balance(K, '2025-09-27', 78e9)]),
});
const read = (gaap) => Object.fromEntries(parseSecCompanyFacts({ facts: { 'us-gaap': gaap } }, 'AAPL').map((row) => [row.period, row]));

test('SEC accounts: each filing gives its own period, not the years it compares with', () => {
  const rows = read(facts());
  assert.deepEqual([rows['2025-FY'].revenue, rows['2025-FY'].eps, rows['2025-FY'].fcf, rows['2025-FY'].net_debt], [416e9, 7.46, 99e9, 42e9]);
  assert.equal(rows['2025-FY'].ebit_margin_pct, 31.97);
  assert.deepEqual([rows['2026-Q3'].revenue, rows['2026-Q3'].eps], [109e9, 2.02], 'the quarter alone, neither the nine months nor the quarter of a year ago');
});

test('SEC accounts: what the filing does not give for its period stays unknown', () => {
  const gaap = facts();
  gaap.CashAndCashEquivalentsAtCarryingValue.units.USD.pop();
  gaap.OperatingIncomeLoss.units.USD.pop();
  const row = read(gaap)['2025-FY'];
  assert.equal(row.net_debt, null, 'the debt of this year is not compared with the cash of last year');
  assert.equal(row.ebit_margin_pct, null);
  assert.equal(row.revenue, 416e9);
});

test('SEC accounts: a name that is only used for earlier years does not hide the current one; the total comes before the part', () => {
  const gaap = facts();
  gaap.Revenues = usd([flow(K, '2022-09-25', '2023-09-30', 383e9)]);
  assert.equal(read(gaap)['2025-FY'].revenue, 416e9, 'Revenues was abandoned: only its old years are in the filing');
  gaap.Revenues = usd([flow(K, '2024-09-29', '2025-09-27', 420e9)]);
  assert.equal(read(gaap)['2025-FY'].revenue, 420e9);
});

test('SEC accounts: a corrected filing for the same period replaces the first one, and a bank has its quarterly revenue', () => {
  const gaap = facts();
  gaap.EarningsPerShareDiluted.units['USD/shares'].push(flow({ ...K, filed: '2025-12-01', accn: '3' }, '2024-09-29', '2025-09-27', 7.5));
  assert.equal(read(gaap)['2025-FY'].eps, 7.5);
  const bank = read({ RevenuesNetOfInterestExpense: usd([flow(Q, '2025-07-01', '2025-09-30', 46e9), flow(Q, '2026-07-01', '2026-09-30', 50e9)]) });
  assert.equal(bank['2026-Q3'].revenue, 50e9);
});

test('SEC accounts: the source declares the currency, and a line never holds two', () => {
  const year = '2025-FY';
  assert.equal(read(facts())[year].source, 'sec_edgar:companyfacts:USD');
  const euros = facts();
  euros.EarningsPerShareDiluted = { units: { 'EUR/shares': euros.EarningsPerShareDiluted.units['USD/shares'] } };
  const { revenue, eps, source } = read(euros)[year];
  assert.deepEqual([revenue, eps, source], [416e9, null, 'sec_edgar:companyfacts:USD']);
});
