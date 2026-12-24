import { yahooSessionDate } from './historyQuality.js';

const known = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));

/**
 * From the night until some time after the next opening, Yahoo leaves the close of the last session of European stocks empty: seen on 37 of 38 on 2026-12-24. At 07:34 UTC only
 * the close was missing from the bar. At 08:12, just after the opening, its other prices were gone too, and the empty bar of the new day followed it. The same answer still
 * gives this session as the "market price", with its highest, its lowest and its volume. Without it, AEGIS opened in the morning was a whole session late.
 *
 * It is read there on three conditions: the bar is the one of the session of this price; that session is over, according to the hours given by Yahoo itself, which know about
 * short days; and the price lies between the lowest and the highest of the day. Otherwise the close stays unknown.
 * @param {any} result of a Yahoo chart, in daily bars
 * @returns {any} the same one, or a copy whose last close is known
 */
export function withLastClose(result) {
  const quote = result?.indicators?.quote?.[0];
  const { regularMarketPrice: price, regularMarketTime: at, currentTradingPeriod, exchangeTimezoneName: timezone, regularMarketDayHigh, regularMarketDayLow, regularMarketVolume } = result?.meta ?? {};
  const { start, end } = currentTradingPeriod?.regular ?? {};
  if (!quote || !Array.isArray(result.timestamp) || ![price, at, start, end].every(known)) return result;
  const over = at < start || at >= end; // the period given is the one of the day, then the next one
  const session = yahooSessionDate(at, timezone);
  const bar = result.timestamp.findIndex((time) => yahooSessionDate(time, timezone) === session);
  if (!over || bar < 0 || known(quote.close?.[bar])) return result;
  const high = quote.high?.[bar] ?? regularMarketDayHigh;
  const low = quote.low?.[bar] ?? regularMarketDayLow;
  // Prices of the bars are in single precision: 211.2 is written 211.1999969482422.
  const rounding = Math.abs(price) * 1e-6;
  if (!known(high) || !known(low) || price < low - rounding || price > high + rounding) return result;
  const filled = (values, value) => Array.from(result.timestamp, (_, i) => values?.[i] ?? (i === bar && known(value) ? value : null));
  const adjusted = result.indicators.adjclose?.[0]?.adjclose;
  return {
    ...result,
    indicators: {
      ...result.indicators,
      quote: [{ ...quote, high: filled(quote.high, high), low: filled(quote.low, low), close: filled(quote.close, price), volume: filled(quote.volume, regularMarketVolume) }],
      ...(adjusted ? { adjclose: [{ adjclose: filled(adjusted, price) }] } : {}),
    },
  };
}
