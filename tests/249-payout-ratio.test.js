import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDividendYields, yearlyEps } from '../src/engine/dividends.js';
import { recordSplit } from '../src/engine/stockSplits.js';
import { STORED_TEXTS } from '../src/storedTexts.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const AS_OF = '2026-12-24';
const SEC = 'sec_edgar:companyfacts';
const published = (period, date, eps, source = SEC) => ({ period, date_publication: date, eps, source });
/** What an American company really files: three quarters, then the year. */
const AMERICAN = [published('2026-Q3', '2026-10-28', 0.9), published('2026-Q2', '2026-07-28', 0.8), published('2026-Q1', '2026-04-28', 0.7), published('2025-FY', '2026-02-20', 3), published('2025-Q3', '2025-10-28', 0.8)];

function sustainability(t, earnings, { currency = 'USD', splits = [] } = {}) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'ACME', { currency });
  addBar(db, 'ACME', '2026-12-23', { close: 100, source: 'live:prices' });
  db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated) VALUES ('d', 'ACME', 2026, 'D', 1.5, '2026-06-10', ?, 'paid', 'live:yahoo-dividends', 'x', 'x')").run(currency);
  for (const [i, row] of earnings.entries()) db.prepare('INSERT INTO earnings (id, ticker, period, date_publication, eps, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(`e${i}`, 'ACME', row.period, row.date_publication, row.eps, row.source, 'x', 'x');
  for (const [date, ratio] of splits) recordSplit(db, { ticker: 'ACME', date, ratio, source: 'fixture:split', at: `${date}T18:00:00Z` });
  return computeDividendYields(db, { asOf: AS_OF }).data[0].sustainability;
}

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

test('Payout: the earnings per share are those of the shares of today', (t) => {
  const split = sustainability(t, AMERICAN, { splits: [['2026-05-04', 2]] });
  assert.deepEqual([split.trailing_eps, split.payout_ratio], [1.5, 1]);
  assert.equal(sustainability(t, AMERICAN, { splits: [['2026-02-10', 2]] }).payout_ratio, 0.5, 'split before the publication: already counted');
});

test('Payout: every reason has its French', (t) => {
  const reasons = [
    sustainability(t, []).reason, sustainability(t, [published('FY2025', '2026-03-20', null)]).reason, sustainability(t, [published('FY2025', '2026-03-20', -1)]).reason,
    sustainability(t, AMERICAN, { currency: 'EUR' }).reason, computeDividendYields(freshDb(), {}).method.definition,
  ].filter(Boolean);
  assert.equal(reasons.length, 4);
  assert.deepEqual(reasons.filter((text) => !Object.hasOwn(STORED_TEXTS, text)), []);
  assert.ok(Object.hasOwn(STORED_TEXTS, 'Earnings per share published in {0}, dividends paid in {1}: not compared.'));
});
