import { holidayName, isTradingDay, nextTradingDay } from './exchangeCalendar.js';
import { addCalendarDays, exchangeOf, marketDate, marketSchedule, sessionClosing, sessionOpening } from './marketQuotes.js';

/**
 * Whether the exchanges of the followed stocks are open, why not, and when they open again. Without it, nothing says on 25 December why the latest price is the one of the 24th. An exchange whose
 * calendar is not known is left out.
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {Array<{ exchange: string, stocks: number, open: boolean, closed_for: 'hours' | 'weekend' | 'holiday' | null, holiday: string | null, changes_at: string }>} the one with the most
 *   followed stocks first; `changes_at`: closing time when it is open, otherwise the next opening
 */
export function marketHours(db, now = new Date()) {
  const byExchange = Map.groupBy(db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((row) => row.ticker), exchangeOf);
  return [...byExchange].filter(([exchange]) => exchange).sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b)).map(([exchange, tickers]) => {
    const [ticker] = tickers; const today = marketDate(now, marketSchedule(ticker).timezone); const trading = isTradingDay(exchange, today);
    const [opening, closing] = [sessionOpening(ticker, today), sessionClosing(ticker, today)]; const open = trading && now >= opening && now < closing;
    const next = trading && now < opening ? opening : sessionOpening(ticker, nextTradingDay(exchange, addCalendarDays(today, 1)));
    const holiday = trading ? null : holidayName(exchange, today);
    return { exchange, stocks: tickers.length, open, closed_for: open ? null : trading ? 'hours' : holiday ? 'holiday' : 'weekend', holiday, changes_at: (open ? closing : next).toISOString() };
  });
}
