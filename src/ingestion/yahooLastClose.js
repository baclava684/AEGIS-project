import { yahooSessionDate } from './historyQuality.js';

const known = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));

/**
 * From the night until the next opening, Yahoo leaves the close of the last daily bar of European stocks empty. The same answer gives it as the "market price", next to the
 * bar's own highest, lowest and volume: seen on 37 European stocks out of 38 on 2026-12-24. Without it, AEGIS opened in the morning was a whole session late.
 *
 * It is read there on three conditions: the price is of the session of this bar; that session is over, according to the hours given by Yahoo itself, which know about
 * short days; and the price lies between the lowest and the highest of the bar. Otherwise the close stays unknown.
 * @param {any} result of a Yahoo chart, in daily bars
 * @returns {any} the same one, or a copy whose last close is known
 */
export function withLastClose(result) {
  const quote = result?.indicators?.quote?.[0];
  const last = (Array.isArray(result?.timestamp) ? result.timestamp.length : 0) - 1;
  if (!quote || last < 0 || known(quote.close?.[last])) return result;
  const { regularMarketPrice: price, regularMarketTime: at, currentTradingPeriod, exchangeTimezoneName: timezone } = result.meta ?? {};
  const { start, end } = currentTradingPeriod?.regular ?? {};
  if (![price, at, start, end, quote.low?.[last], quote.high?.[last]].every(known)) return result;
  const over = at < start || at >= end; // the period given is the one of the day, then the next one
  const sameSession = yahooSessionDate(at, timezone) === yahooSessionDate(result.timestamp[last], timezone);
  // Prices of the bars are in single precision: 211.2 is written 211.1999969482422.
  const rounding = Math.abs(price) * 1e-6;
  if (!over || !sameSession || price < quote.low[last] - rounding || price > quote.high[last] + rounding) return result;
  const filled = (values) => Array.from({ length: last + 1 }, (_, i) => (i === last && !known(values?.[i]) ? price : values?.[i] ?? null));
  const adjusted = result.indicators.adjclose?.[0]?.adjclose;
  return {
    ...result,
    indicators: { ...result.indicators, quote: [{ ...quote, close: filled(quote.close) }], ...(adjusted ? { adjclose: [{ adjclose: filled(adjusted) }] } : {}) },
  };
}
