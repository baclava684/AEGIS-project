/**
 * Prices published in hundredths of a currency: London in pence, Johannesburg in cents, Tel Aviv in agorot. Read as they are, a stock worth 11 pounds
 * would be worth 1,100. Every reader of a provider goes through here.
 */
const SUBUNITS = Object.freeze({
  GBp: { currency: 'GBP', factor: 0.01 },
  GBX: { currency: 'GBP', factor: 0.01 },
  ZAc: { currency: 'ZAR', factor: 0.01 },
  ILA: { currency: 'ILS', factor: 0.01 },
});

/** @param {unknown} rawCurrency as the provider writes it: the case matters, `GBp` is a hundredth of `GBP` */
export function currencyUnit(rawCurrency) {
  const code = String(rawCurrency || '').trim();
  return SUBUNITS[code] ?? { currency: /^[A-Za-z]{3}$/.test(code) ? code.toUpperCase() : null, factor: 1 };
}

/** Exchanges that quote in hundredths, for the sources that give no currency. */
export const quotedInSubunit = (ticker) => /\.(L|JO|TA)$/i.test(String(ticker));

const PRICES = ['open', 'high', 'low', 'close', 'adj_close'];

/**
 * A quote or a bar in the currency itself, whatever the unit of the provider.
 * @template {Record<string, any>} T
 * @param {T} row @param {unknown} rawCurrency
 * @returns {T & { currency: string | null }}
 */
export function inMajorUnit(row, rawCurrency) {
  const { currency, factor } = currencyUnit(rawCurrency);
  if (factor === 1) return { ...row, currency };
  return { ...row, ...Object.fromEntries(PRICES.filter((key) => Number.isFinite(row[key])).map((key) => [key, Number((row[key] * factor).toFixed(6))])), currency };
}

/** Label to compare two providers: a price in pence is never of the same currency as a price in pounds. */
export const currencyLabel = (rawCurrency) => (currencyUnit(rawCurrency).factor === 1 ? String(rawCurrency || '').trim().toUpperCase() || null : String(rawCurrency).trim());

/**
 * What a payment can be, as a share of the price: from 0.1 % to 25.5 % for the 551 payments of 48 stocks of London, Johannesburg and Tel Aviv read on 2026-12-24.
 * An amount in pounds among pence is a hundred times too small, and falls outside.
 */
const PAYMENT_SHARE = Object.freeze({ least: 0.0008, most: 0.5 });

/**
 * A dividend published beside prices in hundredths is in hundredths too. Yahoo does not say so: the payments of BP, HSBC and ICL are those of their shares listed in
 * New York. `null` if the price does not confirm it, or if there is no price.
 * @param {number} amount @param {unknown} rawCurrency @param {number | null} price as published, before the dividend
 * @returns {number | null}
 */
export function dividendInMajorUnit(amount, rawCurrency, price) {
  const { factor } = currencyUnit(rawCurrency);
  if (factor === 1) return amount;
  if (!price || !(amount >= price * PAYMENT_SHARE.least && amount <= price * PAYMENT_SHARE.most)) return null;
  return Number((amount * factor).toFixed(6));
}

/** Last close published before a moment, in the unit of the provider. @param {any} result of a Yahoo chart @param {number} at in seconds */
export function closeBefore(result, at) {
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  let last = null;
  for (const [i, time] of (Array.isArray(result?.timestamp) ? result.timestamp : []).entries()) {
    if (time >= at) break;
    if (closes[i] > 0) last = closes[i];
  }
  return last;
}
