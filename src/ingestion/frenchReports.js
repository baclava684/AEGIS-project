import { addCalendarDays, isValidCivilDate } from '../engine/marketQuotes.js';
import { AMF_DATASET, normalizeAmfRecord } from './amf.js';
import { readIngestionCheckpoint, startingAt, writeIngestionCheckpoint } from './checkpoints.js';
import { FAILURES_IN_A_ROW } from './gdelt.js';
import { readHttpCacheEntry, writeHttpCacheEntry } from './httpCache.js';
import { readInlineReport } from './inlineXbrl.js';
import { ESEF_CONCEPTS, REPORT_CHECKS, extractEsefFundamentals, fetchBytesCapped, fetchTextCapped, parseXbrlJsonPeriod } from './xbrlFundamentals.js';
import { zipEntries } from './zip.js';

/**
 * Annual accounts of the companies whose reports are filed in France, from the official archive of the State (info-financiere.gouv.fr, DILA, Licence Ouverte 2.0).
 *
 * The archive gives the report itself: a package that holds the page read by people, with its figures tagged. It is the same document as on filings.xbrl.org, which answers one
 * day in several, and it is there on the day of its publication.
 */
export const SOURCE = 'fundamentals_dila';
const HEADERS = { 'User-Agent': 'AEGIS/1.0 (personal research; ESEF)' };
const ANNUAL_REPORT = '003000';
/** A report package (ZIP, whose official name is now `.xbri`), or its page alone. A PDF holds no tagged figure. */
const TAGGED = /\.(?:zip|xbri|x?html?)$/i;
const YEARS = 3;
const MAX_DOWNLOADS = 6; // a pass; the others the next days
const MAX_FILE_BYTES = 150 * 1024 * 1024;
const MAX_PAGE_BYTES = 250 * 1024 * 1024;
const UNREADABLE_DAYS = 90;
/** Filings of the same year follow each other: the report, its registration document, its translation, a correction. */
const SAME_YEAR_DAYS = 120;
const readBefore = (filing) => `no-figures-1:${filing.id}`;

export function frenchReportsUrl(baseUrl, lei) {
  if (!/^[A-Z0-9]{20}$/.test(lei)) throw new Error('Invalid LEI.');
  const url = new URL(`${String(baseUrl).replace(/\/$/, '')}/catalog/datasets/${AMF_DATASET}/records`);
  url.searchParams.set('where', `identificationsociete_iso_cd_lei = "${lei}" AND informationdeposee_inf_stp_inf LIKE "${ANNUAL_REPORT}"`);
  url.searchParams.set('order_by', 'uin_dat_amf desc');
  url.searchParams.set('limit', '50');
  return url.toString();
}

/** Annual reports of a company, grouped by year of publication, the latest year first. In each: what to read first (the latest version, French before its translation), and since when the figures are public. */
export function reportsByYear(payload, lei) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!Array.isArray(data?.results)) throw new Error('Unexpected Info-financière response (results missing).');
  const filings = data.results.map((raw) => normalizeAmfRecord(raw)).filter((filing) => filing?.lei === lei && TAGGED.test(filing.document_url ?? '') && [filing.type_code, ...filing.subtype_codes].includes(ANNUAL_REPORT))
    .sort((a, b) => b.published_date.localeCompare(a.published_date));
  const years = [];
  for (const filing of filings) {
    const year = years.at(-1);
    if (year && filing.published_date >= addCalendarDays(year.since, -SAME_YEAR_DAYS)) { year.filings.push(filing); year.since = filing.published_date; } else years.push({ since: filing.published_date, filings: [filing] });
  }
  const translation = ({ language }) => (/^fran/i.test(language ?? '') ? 0 : 1);
  for (const year of years) year.filings.sort((a, b) => translation(a) - translation(b) || b.published_date.localeCompare(a.published_date));
  return years;
}

const BASE64 = Array.from({ length: 256 }, (_, code) => /[A-Za-z0-9+/=\s]/.test(String.fromCharCode(code)));

/** Text of a page without its pictures and fonts, which are written inside it and make most of its weight. */
export function pageText(buffer) {
  const kept = []; let from = 0;
  for (let at = buffer.indexOf('base64,'); at !== -1; at = buffer.indexOf('base64,', from)) { kept.push(buffer.subarray(from, at)); from = at + 7; while (BASE64[buffer[from]]) from += 1; }
  kept.push(buffer.subarray(from)); return kept.map((part) => part.toString('utf8')).join('');
}

/** Pages of a report, packed or alone. */
function pagesOf(file) {
  if (file.subarray(0, 2).toString('latin1') !== 'PK') return [pageText(file)];
  const pages = zipEntries(file, { label: 'Annual report', maxEntries: 5_000 }).filter(({ name }) => /\.x?html?$/i.test(name)); let left = MAX_PAGE_BYTES;
  return pages.map((entry) => { const page = entry.read(left); left -= page.length; return pageText(page); });
}

/**
 * Last day of the year that an annual report tells about: the latest period of its accounts, when it lasts a year. Null for a half-year report, even when it recalls the past year,
 * or for an accounting year longer or shorter than the others: no figure of it can be compared.
 */
export function reportYearEnd({ facts }) {
  const periods = Object.values(facts).map(({ dimensions }) => parseXbrlJsonPeriod(dimensions.period)).filter((period) => period?.type === 'duration');
  const end = periods.map((period) => period.end).sort().at(-1); const last = periods.filter((period) => period.end === end);
  return last.length && last.every(({ days }) => days >= 350 && days <= 380) ? end : null;
}

/** The accounts of a report, or null when it holds none that can be read. */
export function accountsOfReport(file, { ticker, lei, since, id, closeBefore = null }) {
  const report = readInlineReport(pagesOf(file), [...Object.values(ESEF_CONCEPTS), ...Object.values(REPORT_CHECKS)].flat()); const periodEnd = reportYearEnd(report);
  if (!periodEnd || !isValidCivilDate(periodEnd)) return null;
  return extractEsefFundamentals(report, { ticker, periodEnd, publishedDate: since, lei, filingId: `DILA-${id}`, closeBefore });
}

const lastClose = (db) => { const read = db.prepare("SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 AND source NOT LIKE 'seed:%' ORDER BY date DESC LIMIT 1"); return (ticker, date) => read.get(ticker, date)?.close ?? null; };

/**
 * Annual accounts of the followed stocks, three years each. Same rules as the other source (`esefFollowed.js`): only what is not stored yet, a few downloads a day, a failure stays
 * with its stock unless the archive answers for nobody, and a pass that ends early says where the next one starts.
 */
export async function fetchFollowedFrenchReports({ db, baseUrl, fetchImpl, timeoutMs, pause = () => new Promise((resolve) => { setTimeout(resolve, 3_000); }) }) {
  const leis = new Map(db.prepare("SELECT ticker, lei FROM companies WHERE watchlist = 1 AND length(lei) = 20 ORDER BY ticker").all().map((c) => [c.ticker, c.lei]));
  const stored = db.prepare("SELECT date_publication FROM earnings WHERE ticker = ? AND source LIKE 'live:esef:%'"); const closeBefore = lastClose(db);
  const tickers = startingAt([...leis.keys()], readIngestionCheckpoint(db, SOURCE)?.nextTicker ?? null); const result = { rows: [], failed: [], skipped: 0, downloads: 0, postponed: 0 };
  /** The first version of a year that holds figures; `false` when the downloads of the pass ran out before. */
  const readYear = async (ticker, { since, filings }) => {
    for (const filing of filings.slice(0, 3)) {
      if (readHttpCacheEntry(db, SOURCE, readBefore(filing))?.fresh) continue;
      if (result.downloads >= MAX_DOWNLOADS) return false;
      if (result.downloads > 0) await pause(); result.downloads += 1;
      try {
        const file = await fetchBytesCapped(filing.document_url, { fetchImpl, timeoutMs: 180_000, headers: HEADERS, maxBytes: MAX_FILE_BYTES });
        const row = accountsOfReport(file, { ticker, lei: leis.get(ticker), since, id: filing.id, closeBefore: closeBefore(ticker, since) });
        if (row) { result.rows.push(row); return true; }
        writeHttpCacheEntry(db, SOURCE, readBefore(filing), { bodyText: 'read, no figures', ttlMs: UNREADABLE_DAYS * 86_400_000 });
      } catch { result.failed.push(`${ticker}:${filing.published_date}`); return true; } // tried again at the next pass
    }
    return true;
  };
  let answered = 0; let inARow = 0; let firstOfRow = 0; let next = tickers.length;
  for (const [index, ticker] of tickers.entries()) {
    if (inARow >= FAILURES_IN_A_ROW) { next = firstOfRow; break; }
    let years;
    try { years = reportsByYear(await fetchTextCapped(frenchReportsUrl(baseUrl, leis.get(ticker)), { fetchImpl, timeoutMs, headers: { ...HEADERS, Accept: 'application/json' } }), leis.get(ticker)); answered += 1; inARow = 0; } catch { result.failed.push(`${ticker}:index`); if (!inARow) firstOfRow = index; inARow += 1; continue; }
    const known = stored.all(ticker).map((row) => row.date_publication); const near = (since) => known.some((date) => date >= addCalendarDays(since, -SAME_YEAR_DAYS) && date <= addCalendarDays(since, SAME_YEAR_DAYS));
    const recent = years.slice(0, YEARS); const missing = recent.filter(({ since }) => !near(since)); result.skipped += recent.length - missing.length; let complete = true;
    for (const year of missing) { complete = await readYear(ticker, year); if (!complete) break; }
    if (!complete) { next = index; break; }
  }
  if (tickers.length && !answered) throw new Error('info-financiere.gouv.fr answered for no company.');
  writeIngestionCheckpoint(db, SOURCE, tickers[next] ?? null);
  return { ...result, postponed: tickers.length - next };
}
