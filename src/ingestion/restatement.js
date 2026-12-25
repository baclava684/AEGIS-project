/**
 * Past prices changed by the provider, as after a split. Writing only the last month would leave a false fall, or a false rise, where the new prices meet the
 * old ones (ADR-041).
 */
import { persistQuoteHistory } from './quoteHistory.js';
import { recordSplit, splitsBehind } from '../engine/stockSplits.js';
import { quotedInSubunit } from './currencyUnits.js';
import { applySplitToPortfolio } from '../paper/splits.js';
import { applySplitToAlerts } from '../engine/alerts.js';

const DAYS_COMPARED = 3;
const PENCE_IN_A_POUND = 100;

/**
 * The oldest days in common decide: they all moved, by the same factor. Different roundings do not reach 1 %.
 * @param {Array<{ date: string, close: number }>} bars
 * @returns {{ factor: number, on: string } | null} `on`: last of the days compared
 */
export function measureRestatement(db, ticker, bars) {
  const stored = db.prepare("SELECT close FROM quotes_daily WHERE ticker = ? AND date = ? AND close > 0 AND source NOT LIKE 'seed:%'");
  const factors = [];
  let on = null;
  for (const bar of [...bars].sort((a, b) => a.date.localeCompare(b.date))) {
    const row = stored.get(ticker, bar.date);
    if (!row) continue;
    factors.push(bar.close / row.close);
    on = bar.date;
    if (factors.length === DAYS_COMPARED) break;
  }
  const moved = factors.length === DAYS_COMPARED && factors.every((f) => Math.abs(f - 1) > 0.01 && Math.abs(f / factors[0] - 1) < 0.005);
  return moved ? { factor: factors[0], on } : null;
}

/**
 * Replaces the prices, records the splits that explain the change, and applies them to the simulated portfolio and to the price alerts: all of it, or nothing.
 * @param {{ bars: Array<{ date: string, close: number }>, refused?: Array<{ date: string }>, splits?: Array<{ date: string, ratio: number }>, provider?: string }} history whole history
 * @param {{ factor: number, on: string }} restatement
 */
export function persistRestatedHistory(db, ticker, history, { factor, on }, { now = new Date() } = {}) {
  const at = now.toISOString();
  const splits = splitsBehind(factor, history.splits, on) || [];
  const applied = [];
  const result = persistQuoteHistory(db, history.bars, { now, alsoWrite: () => {
    // A history that earlier versions stored in pence. The forecasts made on it stay in pence: this line lets them be judged in their own unit (`priceInSharesOf`).
    if (quotedInSubunit(ticker) && Math.abs(factor * PENCE_IN_A_POUND - 1) < 0.005) recordSplit(db, { ticker, date: at.slice(0, 10), ratio: PENCE_IN_A_POUND, source: 'unit:hundredths', at });
    // A session that this history does not give any more would keep a price from before the change.
    for (const { date } of history.refused || []) db.prepare("DELETE FROM quotes_daily WHERE ticker = ? AND date = ? AND source NOT LIKE 'seed:%'").run(ticker, date);
    for (const { date, ratio } of splits) {
      if (!recordSplit(db, { ticker, date, ratio, source: `quotes_history:${history.provider || 'unknown'}`, at })) continue;
      const price = history.bars.find((bar) => bar.date >= date)?.close ?? history.bars.at(-1).close;
      applied.push({ date, ratio, portfolio: applySplitToPortfolio(db, { ticker, exDate: date, ratio, price, at }), alerts: applySplitToAlerts(db, { ticker, exDate: date, ratio, at }) });
    }
  } });
  return { ...result, splits: applied };
}

/**
 * A history loaded for the first time, or loaded again as a whole. The splits that took place before AEGIS wrote its first price of the stock, or on that day, are already in these prices, but
 * not in the accounts published before them: they are recorded for that use alone (`earlier:`), and touch neither the simulated portfolio, nor the alerts, nor a forecast.
 * @param {{ bars: Array<{ date: string, close: number }>, splits?: Array<{ date: string, ratio: number }>, provider?: string }} history
 */
export function persistWholeHistory(db, ticker, history, { now = new Date() } = {}) {
  const at = now.toISOString();
  const since = db.prepare("SELECT MIN(created) AS at FROM quotes_daily WHERE ticker = ? AND source NOT LIKE 'seed:%'").get(ticker)?.at?.slice(0, 10);
  const earlier = (history.splits || []).filter((s) => s.ratio > 0 && s.ratio !== 1 && s.date <= (since ?? at.slice(0, 10)));
  return persistQuoteHistory(db, history.bars, { now, alsoWrite: () => {
    for (const { date, ratio } of earlier) recordSplit(db, { ticker, date, ratio, source: `earlier:${history.provider || 'unknown'}`, at });
  } });
}
