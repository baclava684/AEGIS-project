/**
 * What some browser checks need in the database of the isolated instance, written before AEGIS starts. The sources are named `fixture:…`: nothing here is real, and every
 * date follows the day of the check, since the pages only show what is near.
 */
import { isTradingDay } from '../../src/engine/exchangeCalendar.js';

const DAY_MS = 86_400_000;
const today = new Date().toISOString().slice(0, 10);
const shift = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The latest closed sessions of Paris, oldest first. */
function closedSessions(count) {
  const days = [];
  for (let day = shift(today, -1); days.length < count; day = shift(day, -1)) if (isTradingDay('PA', day)) days.unshift(day);
  return days;
}
function writeCloses(db, ticker, closes) {
  const write = db.prepare(`INSERT OR REPLACE INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, close_verified_at, close_verification, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1000000, 'fixture:browser-check', ?, 'fixture', 'x', 'x')`);
  db.prepare('DELETE FROM quotes_daily WHERE ticker = ?').run(ticker);
  closedSessions(closes.length).forEach((date, i) => write.run(`q_${ticker}_${date}`, ticker, date, closes[i], closes[i], closes[i], closes[i], `${date}T21:30:00Z`));
}
const writeDividend = (db, { id, ticker, amount, ex, source, currency = 'EUR', status = 'announced' }) => db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, announce_date, ex_date, pay_date, currency, status, source, created, updated)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', 'x')`).run(id, ticker, Number(ex.slice(0, 4)), id, amount, shift(ex, -40), ex, shift(ex, 2), currency, status, source);

/** AIR.PA +6 %, MC.PA −6 %, ASML.AS +1 % on the last session, and two filings of insiders of AIR.PA. */
export function alerts(db) {
  for (const [ticker, last] of [['AIR.PA', 106], ['MC.PA', 94], ['ASML.AS', 101]]) writeCloses(db, ticker, [100, 100, last]);
  const write = db.prepare(`INSERT INTO insider_transactions (transaction_index, instrument_type, cik, ticker, issuer_name, reporting_owner_cik, reporting_owner_name, transaction_date, filing_date,
      transaction_code, shares, price_per_share, accession_number, filing_url, source, created_at)
    VALUES (0, 'non_derivative', '0000000001', 'AIR.PA', 'Fixture', ?, ?, ?, ?, ?, 100, 10, ?, ?, 'fixture:browser-check', 'x')`);
  const [filed] = closedSessions(1);
  write.run('0000000011', 'Fixture Owner A', filed, filed, 'P', '0000000001-26-000001', 'https://www.sec.gov/Archives/fixture-a');
  write.run('0000000012', 'Fixture Owner B', filed, filed, 'S', '0000000001-26-000002', 'https://www.sec.gov/Archives/fixture-b');
}

/** Dividends of this month and of the next days: two sources that agree, two that do not, a high yield, a payment in another currency. */
export function dividends(db) {
  db.exec("DELETE FROM dividends; DELETE FROM earnings WHERE ticker = 'AIR.PA'");
  for (const ticker of ['AIR.PA', 'MC.PA', 'OR.PA', 'SAN.PA']) writeCloses(db, ticker, [100, 100, 100]);
  const month = today.slice(0, 8);
  const pair = (name, ticker, ex, amounts) => amounts.forEach((amount, i) => writeDividend(db, { id: `${name}_${i}`, ticker, amount, ex, source: `fixture:browser-check-${'ab'[i]}` }));
  // Stocks of their own: on some days of the month, these dates are also those of the next days.
  pair('month_same', 'TTE.PA', `${month}10`, [0.7, 0.7]);
  pair('month_apart', 'SU.PA', `${month}12`, [0.8, 0.9]);
  pair('next_same', 'AIR.PA', shift(today, 3), [0.6, 0.6]);
  pair('next_apart', 'AIR.PA', shift(today, 5), [0.8, 0.9]);
  writeDividend(db, { id: 'paid_apart_a', ticker: 'MC.PA', amount: 1, ex: shift(today, -60), source: 'fixture:browser-check-a' });
  writeDividend(db, { id: 'paid_apart_b', ticker: 'MC.PA', amount: 2, ex: shift(today, -60), source: 'fixture:browser-check-b' });
  writeDividend(db, { id: 'paid_high', ticker: 'OR.PA', amount: 12, ex: shift(today, -90), source: 'fixture:browser-check' });
  writeDividend(db, { id: 'paid_dollars', ticker: 'SAN.PA', amount: 3, ex: shift(today, -80), source: 'fixture:browser-check', currency: 'USD' });
  writeDividend(db, { id: 'paid_plain', ticker: 'AIR.PA', amount: 2, ex: shift(today, -100), source: 'fixture:browser-check' });
  const quarter = db.prepare("INSERT INTO earnings (id, ticker, period, date_publication, eps, source, created, updated) VALUES (?, 'AIR.PA', ?, ?, 1.25, 'fixture:browser-check', 'x', 'x')");
  const year = Number(today.slice(0, 4));
  [[year - 1, 4, 300], [year, 1, 220], [year, 2, 130], [year, 3, 40]].forEach(([y, q, age]) => quarter.run(`earn_${y}_${q}`, `${y}-Q${q}`, shift(today, -age)));
}

/** 5,001 observations of filings: one more than a window reads. */
export function secObservations(db) {
  db.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 5001)
    INSERT INTO sec_filing_observations (attempt_id, accession_number, cik, ticker, form_type, filing_date, observed_at, status)
    SELECT printf('00000000-0000-4000-8000-%012d', x), '0000000001-26-000001', '1', 'FIXTURE', '4', '2026-12-10', '2026-12-11T12:00:00.000Z', 'discovered' FROM n`);
}

/** Three filings that a person has to look at, for a stock that is followed: the others offer no action. */
export function secQueue(db) {
  db.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 3)
    INSERT INTO sec_filing_queue (cik, accession_number, ticker, filing_date, form_type, queued_at, attempt_count, failure_count, last_attempt_id, last_attempt_at, last_error_code, state)
    SELECT '0000000001', printf('0000000001-26-%06d', x), 'AIR.PA', '2026-12-11', '4', '2026-12-14T12:00:00.000Z', 3, 3, printf('00000000-0000-4000-8000-%012d', x), '2026-12-14T13:00:00.000Z', 'SEC_PARSE_FAILED', 'needs_review' FROM n`);
}
