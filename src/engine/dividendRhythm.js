import { addCalendarDays, isUntrustedSource } from './marketQuotes.js';
import { COUNTED_STATUSES, consolidatePayments } from './dividends.js';

/** A year later, on the same day of the week. */
const YEAR = 364;
/** Two payments this close, a year apart, are the same one. */
const SAME_PAYMENT = 45;
/** A payment expected this many days ago and not seen yet is still shown: it may be late. */
const LATE = 30;
const apart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * The ex-dividend days of the past year, moved to the coming one: what a person can go by when no source announces anything, which is the case of the free ones. It says what was paid last
 * year, not what will be: nothing here is stored, nor used by a forecast, a strategy or the simulated portfolio.
 *
 * Measured on 1,071 payments of 290 stocks of Paris, 2022 to 2026 (stocks still listed today): 76 % came within a week of that day the year after and 84 % within two weeks, 10 % did not come
 * back, and the amount was lower one time in six. For the 30 largest: 89 %, 95 % and 1 %.
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {Array<{ ticker: string, name: string, around: string, last_ex_date: string, last_amount: number | null, currency: string | null, years: number }>} `years`: how many years in a row
 *   the stock has paid around that day; `last_amount` is `null` when the sources disagree
 */
export function dividendsAYearLater(db, { asOf }) {
  const rows = db.prepare(`SELECT d.id, d.ticker, c.name, d.label, d.ex_date, d.amount, d.currency, d.source FROM dividends d JOIN companies c ON c.ticker = d.ticker
    WHERE c.watchlist = 1 AND d.ex_date IS NOT NULL AND d.amount > 0 AND d.status IN (${COUNTED_STATUSES.map(() => '?').join(', ')}) ORDER BY d.ticker, d.ex_date`).all(...COUNTED_STATUSES).filter((row) => !isUntrustedSource(row.source));
  const out = [];
  for (const [ticker, list] of Map.groupBy(rows, (row) => row.ticker)) {
    const payments = consolidatePayments(list); const near = (day) => payments.some((p) => apart(p.ex_date, day) <= SAME_PAYMENT);
    for (const { ex_date: last, amount, currency } of payments) {
      const around = addCalendarDays(last, YEAR);
      if (last > asOf || around < addCalendarDays(asOf, -LATE) || near(around)) continue; // not paid yet, too old, or already paid or announced this year
      let years = 1; while (near(addCalendarDays(last, -YEAR * years))) years += 1;
      out.push({ ticker, name: list[0].name, around, last_ex_date: last, last_amount: amount, currency, years });
    }
  }
  return out.sort((a, b) => a.around.localeCompare(b.around) || a.ticker.localeCompare(b.ticker));
}
