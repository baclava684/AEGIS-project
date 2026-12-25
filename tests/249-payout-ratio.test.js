import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDividendYields, epsOfTwelveMonths, yearlyEps } from '../src/engine/dividends.js';
import { recordSplit } from '../src/engine/stockSplits.js';
import { STORED_TEXTS } from '../src/storedTexts.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const AS_OF = '2026-12-24';
const SEC = 'sec_edgar:companyfacts';
const published = (period, date, eps, source = SEC, guidance = null) => ({ period, date_publication: date, eps, source, guidance });
/** What an American company really files: three quarters, then the year. */
const AMERICAN = [published('2026-Q3', '2026-10-28', 0.9), published('2026-Q2', '2026-07-28', 0.8), published('2026-Q1', '2026-04-28', 0.7), published('2025-FY', '2026-02-20', 3), published('2025-Q3', '2025-10-28', 0.8)];

function company(t, earnings, { currency = 'USD', splits = [] } = {}) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'ACME', { currency });
  addBar(db, 'ACME', '2026-12-23', { close: 100, source: 'live:prices' });
  db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated) VALUES ('d', 'ACME', 2026, 'D', 1.5, '2026-06-10', ?, 'paid', 'live:yahoo-dividends', 'x', 'x')").run(currency);
  for (const [i, row] of earnings.entries()) db.prepare('INSERT INTO earnings (id, ticker, period, date_publication, eps, guidance, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(`e${i}`, 'ACME', row.period, row.date_publication, row.eps, row.guidance, row.source, 'x', 'x');
  for (const [date, ratio, source = 'fixture:split'] of splits) recordSplit(db, { ticker: 'ACME', date, ratio, source, at: `${date}T18:00:00Z` });
  return db;
}
const sustainability = (t, earnings, options) => computeDividendYields(company(t, earnings, options), { asOf: AS_OF }).data[0].sustainability;

test('Payout: the last financial year serves when four quarters in a row are not published', (t) => {
  const american = sustainability(t, AMERICAN);
  assert.deepEqual([american.payout_ratio, american.eps_basis, american.eps_periods], [0.5, 'last_financial_year', ['2025-FY']]);
  assert.match(american.currency_assumption, /quote currency/, 'the SEC accounts declare no currency');
  const european = sustainability(t, [published('FY2025', '2026-03-20', 3, 'live:esef:EUR:a')], { currency: 'EUR' });
  assert.deepEqual([european.payout_ratio, european.currency_assumption], [0.5, null]);
  const quarters = yearlyEps([...AMERICAN, published('2025-Q4', '2026-02-20', 0.6)], AS_OF);
  assert.deepEqual([Number(quarters.value.toFixed(9)), quarters.basis], [3, 'last_4_quarters']);
});

test('Payout: neither an old year, nor a year published later, nor another currency', (t) => {
  assert.equal(yearlyEps([published('FY2024', '2025-03-20', 3)], AS_OF).value, null, '644 days');
  assert.equal(yearlyEps([published('FY2025', '2026-03-20', 3)], '2026-03-19').value, null);
  const dollars = sustainability(t, [published('FY2025', '2026-03-31', 5.84, 'live:esef:USD:a')], { currency: 'EUR' });
  assert.deepEqual([dollars.payout_ratio, dollars.eps_currency, dollars.reason], [null, 'USD', 'Earnings per share published in USD, dividends paid in EUR: not compared.']);
});

test('Payout: four quarters count only when one provider gives them, and when they are recent', () => {
  const quarters = (source, year) => [4, 3, 2, 1].map((n, i) => published(`${year}-Q${n}`, `${year}-${String(11 - i * 3).padStart(2, '0')}-10`, 1, source));
  const annual = published('2025-FY', '2026-02-20', 3);
  assert.deepEqual([yearlyEps(quarters(SEC, 2026), AS_OF).value, yearlyEps([...quarters(SEC, 2026), annual], AS_OF).basis], [4, 'last_4_quarters']);
  const mixed = [...quarters('alpha_vantage:earnings', 2026).slice(0, 2), ...quarters(SEC, 2026).slice(2), annual];
  assert.deepEqual([yearlyEps(mixed, AS_OF).value, yearlyEps(mixed.slice(0, 4), AS_OF).value], [3, null], 'the two do not count the quarters alike');
  assert.equal(yearlyEps([...quarters(SEC, 2022), annual], AS_OF).value, 3, 'quarters of 2022');
  assert.equal(yearlyEps([annual, published('2024-FY', '2026-06-20', 9)], AS_OF).value, 3, 'an old year published again');
});

test('Payout: the currency that an American filing declares, and a history that moved from pence to pounds', (t) => {
  assert.equal(sustainability(t, [published('2025-FY', '2026-02-20', 3, 'sec_edgar:companyfacts:DKK')]).reason, 'Earnings per share published in DKK, dividends paid in USD: not compared.');
  const dollars = sustainability(t, [published('2025-FY', '2026-02-20', 3, 'sec_edgar:companyfacts:USD')]);
  assert.deepEqual([dollars.payout_ratio, dollars.currency_assumption], [0.5, null]);
  assert.equal(sustainability(t, AMERICAN, { splits: [['2026-12-01', 100, 'unit:hundredths']] }).payout_ratio, 0.5, 'the accounts were never in pence');
});

test('Payout: the earnings per share are those of the shares of today', (t) => {
  const split = sustainability(t, AMERICAN, { splits: [['2026-05-04', 2]] });
  assert.deepEqual([split.trailing_eps, split.payout_ratio], [1.5, 1]);
  assert.equal(sustainability(t, AMERICAN, { splits: [['2026-02-10', 2]] }).payout_ratio, 0.5, 'split before the publication: already counted');
});

test('Earnings of twelve months: those of the last quarter alone never serve, for a strategy either', (t) => {
  const { value, declared } = epsOfTwelveMonths(company(t, AMERICAN.map((row) => ({ ...row, source: `${SEC}:USD` }))), 'ACME', AS_OF);
  assert.deepEqual([value, declared], [3, ['USD']], 'the last publication is a quarter of 0.9');
  assert.deepEqual(epsOfTwelveMonths(company(t, AMERICAN), 'ACME', AS_OF).declared, [null]);
});

test('Payout: a foreign company listed in New York publishes for one ordinary share, not for the certificate that is quoted', (t) => {
  const foreign = sustainability(t, [published('2025-FY', '2026-03-10', 0.5, `${SEC}:USD`, 'XBRL 20-F (USD)')]);
  assert.deepEqual([foreign.payout_ratio, foreign.reason], [null, 'Earnings published for one ordinary share, price of an American certificate: not compared.']);
  assert.equal(sustainability(t, [published('2025-FY', '2026-02-20', 3, `${SEC}:USD`, 'XBRL 10-K (USD)')]).payout_ratio, 0.5);
});

test('Earnings of twelve months: one provider can be asked for alone', (t) => {
  const both = company(t, [...[4, 3, 2, 1].map((n, i) => published(`2026-Q${n}`, `2026-${String(11 - i * 3).padStart(2, '0')}-10`, 1, 'alpha_vantage:earnings')), published('FY2025', '2026-03-20', 3, 'live:esef:EUR:a')], { currency: 'EUR' });
  assert.deepEqual([epsOfTwelveMonths(both, 'ACME', AS_OF).value, epsOfTwelveMonths(both, 'ACME', AS_OF, { only: 'live:esef' }).value], [4, 3]);
});

test('Payout: every reason has its French', (t) => {
  const reasons = [
    sustainability(t, []).reason, sustainability(t, [published('FY2025', '2026-03-20', null)]).reason, sustainability(t, [published('FY2025', '2026-03-20', -1)]).reason,
    sustainability(t, [published('2025-FY', '2026-03-10', 1, SEC, 'XBRL 20-F (USD)')]).reason, sustainability(t, AMERICAN, { currency: 'EUR' }).reason, computeDividendYields(freshDb(), {}).method.definition,
  ].filter(Boolean);
  assert.equal(reasons.length, 5);
  assert.deepEqual(reasons.filter((text) => !Object.hasOwn(STORED_TEXTS, text)), []);
  assert.ok(Object.hasOwn(STORED_TEXTS, 'Earnings per share published in {0}, dividends paid in {1}: not compared.'));
});
