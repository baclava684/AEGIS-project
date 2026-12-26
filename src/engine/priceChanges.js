/** What the price of a stock did over a session and over a week. The stored closes are all in the shares of today (ADR-041): a split changes nothing here. Dividends are not counted. */
import { addCalendarDays } from './marketQuotes.js';

/** Two decimals: some closes are stored with the noise of the provider (235.8500061 for 235.85), which made a fall of "-0.00 %". */
const change = (from, to) => Math.round((to.close / from.close - 1) * 10_000) / 100 || 0;
const lastClose = (db) => db.prepare('SELECT date, close FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1');

/** The last close against the one of the session before, in per cent. `null` when no close is known in the seven days before: it would be the change of another period. */
export function changeOfSession(db, ticker, today) {
  const close = lastClose(db); const to = close.get(ticker, today); const from = to && close.get(ticker, addCalendarDays(to.date, -1));
  return from && from.date >= addCalendarDays(to.date, -7) ? change(from, to) : null;
}

/** A week of prices: the last close of each followed company against the one of a week before, the largest rise first. */
export function weekOfPrices(db, companies, { weekStart, today }) {
  const close = lastClose(db); const oldest = addCalendarDays(weekStart, -7);
  const detached = db.prepare("SELECT amount, currency, ex_date FROM dividends WHERE ticker = ? AND ex_date > ? AND ex_date <= ? AND status <> 'cancelled' ORDER BY ex_date DESC LIMIT 1");
  return companies.flatMap(({ ticker, currency }) => {
    const [from, to] = [close.get(ticker, weekStart), close.get(ticker, today)];
    // Nothing new since, or nothing close enough to a week before: no figure, rather than the one of another period.
    return from && to && to.date > from.date && from.date >= oldest ? [{ ticker, currency, from, to, change: change(from, to), dividend: detached.get(ticker, from.date, to.date) ?? null }] : [];
  }).sort((a, b) => b.change - a.change || a.ticker.localeCompare(b.ticker));
}
