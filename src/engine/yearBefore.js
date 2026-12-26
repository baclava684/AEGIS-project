import { filingCurrency } from './marketQuotes.js';

/**
 * Accounts compared over one year. Two publications in a row are often a quarter and a full year, and a missing year makes the growth of two or three look like that of one:
 * only the same period a year before is compared, given by the same provider and in the same currency. An American filing can carry a wrong year in its label, so its two
 * publications must also be about a year apart. A European year (`FY2025`) comes from the closing date: its filing may be indexed late, and is compared all the same.
 */
const FORMS = [/^(FY)(\d{4})()$/, /^()(\d{4})(-FY|-Q[1-4])$/];
const DAY_MS = 86_400_000;
const [SHORTEST, LONGEST] = [300, 460];

/** `FY2025` → `FY2024`, `2026-Q3` → `2025-Q3`; `null` for a form that is not known. */
export function periodYearBefore(period) {
  for (const form of FORMS) {
    const found = form.exec(String(period));
    if (found) return `${found[1]}${Number(found[2]) - 1}${found[3]}`;
  }
  return null;
}

/** Two providers do not always count the quarters of a company in the same way. */
export const provider = (/** @type {{ source: string }} */ row) => String(row.source || '').split(':').slice(0, 2).join(':');

/**
 * @template {{ period: string, date_publication: string, source: string }} T
 * @param {T} latest
 * @param {T[]} publications already known on the day of the analysis
 * @param {string | null} [stockCurrency] currency of accounts whose source declares none
 * @returns {T | null}
 */
export function sameYearBefore(latest, publications, stockCurrency = null) {
  const period = periodYearBefore(latest.period);
  const currency = (/** @type {T} */ row) => filingCurrency(row.source) || stockCurrency;
  return publications.find((row) => {
    if (row.period !== period || provider(row) !== provider(latest) || currency(row) !== currency(latest)) return false;
    const days = (Date.parse(latest.date_publication) - Date.parse(row.date_publication)) / DAY_MS;
    return period.startsWith('FY') || (days >= SHORTEST && days <= LONGEST);
  }) || null;
}

/**
 * Order of published accounts, for the end of a query on `earnings`: the latest period first, not the latest publication. A year can be published again, corrected, after the next one.
 * A financial year comes with its fourth quarter, before it; a period written in another way takes the quarter of its publication.
 */
export const LATEST_PERIOD_FIRST = `ORDER BY CASE
  WHEN period GLOB 'FY[0-9][0-9][0-9][0-9]' THEN substr(period, 3) || '-4-1' WHEN period GLOB '[0-9][0-9][0-9][0-9]-FY' THEN substr(period, 1, 4) || '-4-1'
  WHEN period GLOB '[0-9][0-9][0-9][0-9]-Q[1-4]' THEN substr(period, 1, 4) || '-' || substr(period, 7, 1) || '-0'
  ELSE substr(date_publication, 1, 4) || '-' || ((CAST(substr(date_publication, 6, 2) AS INTEGER) + 2) / 3) || '-0' END DESC, date_publication DESC`;
