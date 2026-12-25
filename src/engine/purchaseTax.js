/**
 * Taxes paid by the buyer of shares (France, Italy, United Kingdom): rate that applies to one share on one day.
 *
 * Rates, official French lists and sources are data, in config/purchase-taxes.json; rules and yearly update in
 * docs/PURCHASE-TAXES.md. A pure function, without any model: the risk engine may use it (ADR-020).
 *
 * `status` says how sure the answer is:
 *  - `listed`:  on the official list of the year;
 *  - `exempt`:  French company absent from that list;
 *  - `assumed`: taxed by default, because an exemption cannot be checked here. A cost is never understated in silence;
 *  - `none`:    no such tax for this share.
 */
import fs from 'node:fs';

const DATA = JSON.parse(fs.readFileSync(new URL('../../config/purchase-taxes.json', import.meta.url), 'utf8'));
const COUNTRY_OF_EXCHANGE = Object.freeze({ PA: 'FR', MI: 'IT', L: 'GB' });
const { list_years: YEARS, companies } = DATA.FR;
const LAST_YEAR = Math.max(...YEARS);
/** Before this year, the first list known is used: the companies are those of that year, the rate is that of the day. */
export const FIRST_LIST_YEAR = Math.min(...YEARS);

const FRENCH = new Map();
for (const company of companies) for (const key of [`${company.symbol}.PA`, ...company.isin]) FRENCH.set(key, new Set(company.years));

const rateOf = (country, date) => {
  const { rates } = DATA[country];
  return (rates.findLast((r) => !r.from || r.from <= date) ?? rates[0]).bps;
};

/** Year of the list in force on a date: its own year, or the closest list known. */
const listYear = (date) => {
  const year = Number(date.slice(0, 4));
  return YEARS.filter((y) => y <= year).at(-1) ?? YEARS[0];
};

/** True when the French list of that year is not in the configuration: the last known one is still used. */
export const purchaseTaxListOutdated = (date) => Number(date.slice(0, 4)) > LAST_YEAR;

/**
 * @param {{ ticker:string, isin?:string|null }} share
 * @param {string} date day of the purchase (YYYY-MM-DD)
 * @returns {{ country:string|null, bps:number, status:'listed'|'exempt'|'assumed'|'none' }}
 */
export function purchaseTax({ ticker, isin = null }, date) {
  const symbol = String(ticker || '').toUpperCase();
  const code = String(isin || '').toUpperCase();
  // The country of the company decides, not the place where the share is traded; the place only replaces a missing ISIN.
  const country = code ? code.slice(0, 2) : COUNTRY_OF_EXCHANGE[symbol.match(/\.([A-Z]+)$/)?.[1]] ?? null;
  if (country === null || !Object.hasOwn(DATA, country)) return { country, bps: 0, status: 'none' };
  if (country !== 'FR') return { country, bps: rateOf(country, date), status: 'assumed' };
  const years = FRENCH.get(code) ?? FRENCH.get(symbol);
  if (years?.has(listYear(date))) return { country, bps: rateOf(country, date), status: 'listed' };
  return years || code ? { country, bps: 0, status: 'exempt' } : { country, bps: rateOf(country, date), status: 'assumed' };
}
