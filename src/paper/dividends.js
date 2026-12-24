// @ts-check
/**
 * Dividends of the simulated portfolio (ADR-045): one payment counts once, whatever the number of sources that report it, with the rules of the Dividends page.
 */
import { COUNTED_STATUSES, consolidatePayments } from '../engine/dividends.js';
import { isUntrustedSource } from '../engine/marketQuotes.js';
import { appliedSplits, sharesFrom } from './splits.js';

/**
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {import('../db/rows.js').PortfolioRow} PortfolioRow
 * @typedef {import('../db/rows.js').FillRow} FillRow
 * @typedef {Pick<import('../db/rows.js').DividendRow, 'id' | 'ticker' | 'amount' | 'currency' | 'source' | 'updated'> & { ex_date: string }} Payment
 * @typedef {'sources_disagree' | 'other_currency'} HeldReason
 * @typedef {{ ticker: string, ex_date: string, quantity: number, payments: Payment[], reason: HeldReason | null, sources: Array<{ source: string, amount: number, currency: string | null }> }} DueDividend
 */

/** Yahoo divides the past dividends by the ratio of each split, as it does for the prices (NVIDIA, March 2024: 0.04 paid, 0.004 shown since the split of June). */
const RESTATED_SOURCE = /^live:yahoo/;

/**
 * Amount for one share of the ex-dividend day. @param {Database} db @param {Payment} row
 */
function amountOfTheDay(db, row) {
  if (!RESTATED_SOURCE.test(row.source)) return row.amount;
  const splits = /** @type {Array<{ ratio: number }>} */ (db.prepare('SELECT ratio FROM stock_splits WHERE ticker = ? AND ex_date > ? AND ex_date <= ?').all(row.ticker, row.ex_date, String(row.updated).slice(0, 10)));
  return splits.reduce((amount, split) => amount * split.ratio, row.amount);
}

/**
 * What is still to be credited for one ex-dividend day. Once a source has been credited, the others say the same thing again; only a further payment of that source
 * (an exceptional dividend, for example) is added.
 * @param {Payment[]} rows @param {Array<{ dividend_id: string, source: string | null }>} credited @param {string} currency
 * @returns {{ payments: Payment[], reason: HeldReason | null, sources: DueDividend['sources'] }}
 */
function due(rows, credited, currency) {
  if (credited.length) {
    const done = new Set(credited.map((row) => row.dividend_id));
    const sources = new Set(credited.map((row) => row.source));
    return { payments: rows.filter((row) => !done.has(row.id) && sources.has(row.source) && row.currency === currency), reason: null, sources: [] };
  }
  const [payment] = consolidatePayments(rows);
  const sources = payment.sources.map(({ source, amount, currency: paidIn }) => ({ source, amount, currency: paidIn }));
  if (payment.divergent) return { payments: [], reason: 'sources_disagree', sources };
  if (payment.currency !== currency) return { payments: [], reason: 'other_currency', sources };
  return { payments: rows.filter((row) => row.source === payment.sources[0].source), reason: null, sources };
}

/**
 * Dividends whose ex-dividend day has come, on the shares held before that day, and not credited yet. `reason` says why one cannot be.
 * @param {Database} db @param {PortfolioRow} pf @param {string} session
 * @returns {DueDividend[]}
 */
export function dueDividends(db, pf, session) {
  const rows = /** @type {Payment[]} */ (db.prepare(`SELECT id, ticker, ex_date, amount, currency, source, updated FROM dividends
    WHERE ex_date > ? AND ex_date <= ? AND amount > 0 AND status IN (${COUNTED_STATUSES.map(() => '?').join(', ')})
      AND ticker IN (SELECT DISTINCT ticker FROM paper_fills WHERE portfolio_id = ?) ORDER BY ex_date, ticker, id`).all(pf.start_date, session, ...COUNTED_STATUSES, pf.id));
  const creditedRows = /** @type {Array<{ dividend_id: string, ticker: string, ex_date: string, source: string | null }>} */ (db.prepare(`SELECT x.dividend_id, x.ticker, x.ex_date, d.source
    FROM paper_dividends x LEFT JOIN dividends d ON d.id = x.dividend_id WHERE x.portfolio_id = ?`).all(pf.id));
  /** @type {Map<string, Payment[]>} */
  const days = new Map();
  for (const row of rows) {
    if (isUntrustedSource(row.source)) continue;
    const key = `${row.ex_date} ${row.ticker}`;
    days.set(key, [...(days.get(key) || []), { ...row, amount: amountOfTheDay(db, row) }]);
  }
  const fills = db.prepare('SELECT * FROM paper_fills WHERE portfolio_id = ? AND ticker = ? AND session_date < ? ORDER BY session_date, rowid');
  /** @type {DueDividend[]} */
  const list = [];
  for (const group of days.values()) {
    const { ticker, ex_date: exDate } = group[0];
    const answer = due(group, creditedRows.filter((row) => row.ticker === ticker && row.ex_date === exDate), pf.currency);
    if (!answer.payments.length && !answer.reason) continue;
    const held = /** @type {FillRow[]} */ (fills.all(pf.id, ticker, exDate));
    const quantity = sharesFrom(held, appliedSplits(db, pf.id, ticker).filter((split) => split.ex_date <= exDate));
    if (quantity > 0) list.push({ ticker, ex_date: exDate, quantity, ...answer });
  }
  return list;
}
