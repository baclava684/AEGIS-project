// @ts-check
import { tradingDaysBetween } from './exchangeCalendar.js';

/** @param {import('../db/rows.js').Database} db */
const followed = (db) => /** @type {Array<{ ticker: string }>} */ (db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all()).map((row) => row.ticker);

/** Sessions behind the other stocks. Suspensions of a few days are common; a takeover, a delisting or a change of symbol lasts. */
const SESSIONS_BEHIND = 10;
/** @param {string} last day of the last price of a stock @param {string} newest day of the last price of the others */
export const hasStopped = (last, newest) => tradingDaysBetween('PA', last, newest) > SESSIONS_BEHIND;

/**
 * Stocks that no longer have a price while the others do. Compared with the others and not with the clock: after holidays with AEGIS off, or when the provider is
 * down, every price is old and no stock has stopped.
 * @param {import('../db/rows.js').Database} db
 * @param {string[]} tickers
 * @returns {Array<{ ticker: string, last: string }>} `last`: day of the last price
 */
export function stoppedStocks(db, tickers) {
  const lastPrice = db.prepare('SELECT MAX(date) AS last FROM quotes_daily WHERE ticker = ? AND close > 0');
  const lastOf = (/** @type {string} */ ticker) => /** @type {{ last: string | null }} */ (lastPrice.get(ticker)).last;
  // Stock by stock, through the index: the newest date of the whole table would read every price.
  const newest = [...new Set([...tickers, ...followed(db)])].reduce((max, ticker) => { const last = lastOf(ticker); return last !== null && last > max ? last : max; }, '');
  return tickers.map((ticker) => ({ ticker, last: lastOf(ticker) }))
    .filter(/** @returns {stock is { ticker: string, last: string }} */ (stock) => stock.last !== null && hasStopped(stock.last, newest));
}

/** The followed stocks that have stopped. @param {import('../db/rows.js').Database} db */
export const stoppedFollowed = (db) => stoppedStocks(db, followed(db));
