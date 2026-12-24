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
