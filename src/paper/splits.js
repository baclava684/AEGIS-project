// @ts-check
/**
 * Stock splits in the simulated portfolio (ADR-041).
 *
 * A fill keeps the quantity and the price of its day. What it is worth in shares of today follows from the splits applied to the portfolio, so that the
 * reconciliation can still prove every position from the fills alone.
 */
import { OPEN_STATES, transition } from './orders.js';

/**
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {import('../db/rows.js').FillRow} FillRow
 * @typedef {import('../db/rows.js').OrderRow} OrderRow
 * @typedef {{ ex_date: string, ratio: number, applied_at: string }} AppliedSplit
 */

/** @param {number} v */
const cents = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

/**
 * Splits already applied to a position, oldest first.
 * @param {Database} db @param {string} portfolioId @param {string} ticker
 */
export const appliedSplits = (db, portfolioId, ticker) => /** @type {AppliedSplit[]} */ (db.prepare('SELECT ex_date, ratio, applied_at FROM paper_splits WHERE portfolio_id = ? AND ticker = ? ORDER BY ex_date').all(portfolioId, ticker));

/**
 * The fill was priced before the split. A session processed late, once the past prices had already been divided, was not.
 * @param {Pick<FillRow, 'session_date' | 'created'>} fill @param {AppliedSplit} split
 */
const isBefore = (fill, split) => fill.session_date < split.ex_date && fill.created < split.applied_at;

/**
 * Price of a fill in the shares of today. @param {number} price @param {Pick<FillRow, 'session_date' | 'created'>} fill @param {AppliedSplit[]} splits
 */
export const priceToday = (price, fill, splits) => splits.filter((split) => isBefore(fill, split)).reduce((value, split) => value / split.ratio, price);

/**
 * Shares held according to the fills and the splits. Fractions of a share are paid in cash, at each split.
 * @param {Array<Pick<FillRow, 'side' | 'quantity' | 'session_date' | 'created'>>} fills @param {AppliedSplit[]} splits
 */
export function sharesFrom(fills, splits) {
  let rest = fills;
  let shares = 0;
  const signed = (/** @type {typeof fills} */ list) => list.reduce((sum, fill) => sum + (fill.side === 'buy' ? fill.quantity : -fill.quantity), 0);
  for (const split of splits) {
    shares = Math.floor((shares + signed(rest.filter((fill) => isBefore(fill, split)))) * split.ratio + 1e-9);
    rest = rest.filter((fill) => !isBefore(fill, split));
  }
  return shares + signed(rest);
}

/**
 * Applies a split to the open portfolio, inside the transaction that replaces the prices: a position is never valued with one without the other. Like the
 * exchange, it cancels the waiting orders: their quantity and their price no longer mean anything. That holds for every order still waiting, whatever its day: until this
 * moment, the position and the prices on screen were in the old shares.
 * @param {Database} db
 * @param {{ ticker: string, exDate: string, ratio: number, price: number, at: string }} split `price`: first close after the split, for the fraction of a share
 */
export function applySplitToPortfolio(db, { ticker, exDate, ratio, price, at }) {
  const pf = /** @type {{ id: string, cash: number } | undefined} */ (db.prepare('SELECT id, cash FROM paper_portfolios WHERE archived_at IS NULL').get());
  if (!pf) return null;
  const orders = /** @type {OrderRow[]} */ (db.prepare(`SELECT * FROM paper_orders WHERE portfolio_id = ? AND ticker = ? AND status IN (${OPEN_STATES.map(() => '?').join(', ')})`).all(pf.id, ticker, ...OPEN_STATES));
  for (const order of orders) transition(db, order, 'cancelled', { detail: 'stock_split', at });
  const position = /** @type {{ quantity: number, cost_basis: number } | undefined} */ (db.prepare('SELECT quantity, cost_basis FROM paper_positions WHERE portfolio_id = ? AND ticker = ?').get(pf.id, ticker));
  if (!position) return { cancelled: orders.length };
  const fills = /** @type {FillRow[]} */ (db.prepare('SELECT * FROM paper_fills WHERE portfolio_id = ? AND ticker = ? ORDER BY session_date, rowid').all(pf.id, ticker));
  const split = { ex_date: exDate, ratio, applied_at: at };
  const earlier = appliedSplits(db, pf.id, ticker);
  const before = sharesFrom(fills.filter((fill) => isBefore(fill, split)), earlier);
  if (!(before > 0)) return { cancelled: orders.length }; // bought after the split: already in the new shares
  const after = sharesFrom(fills, [...earlier, split]);
  const fraction = before * ratio - Math.floor(before * ratio + 1e-9);
  const cash = cents(Math.max(0, fraction) * price);
  db.prepare('INSERT INTO paper_splits (portfolio_id, ticker, ex_date, ratio, quantity_before, quantity_after, cash, applied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(pf.id, ticker, exDate, ratio, position.quantity, after, cash, at);
  if (after > 0) db.prepare('UPDATE paper_positions SET quantity = ?, cost_basis = ?, updated = ? WHERE portfolio_id = ? AND ticker = ?').run(after, cents(position.cost_basis * after / (after + Math.max(0, fraction))), at, pf.id, ticker);
  else db.prepare('DELETE FROM paper_positions WHERE portfolio_id = ? AND ticker = ?').run(pf.id, ticker);
  db.prepare('UPDATE paper_portfolios SET cash = ?, updated = ? WHERE id = ?').run(cents(pf.cash + cash), at, pf.id);
  return { cancelled: orders.length, quantity_before: position.quantity, quantity_after: after, cash };
}
