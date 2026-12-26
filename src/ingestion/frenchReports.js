import { addCalendarDays, isValidCivilDate } from '../engine/marketQuotes.js';
import { AMF_DATASET, normalizeAmfRecord } from './amf.js';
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
/** What was published in the last three years and a half: three years of accounts, late ones included. */
const LOOK_BACK_DAYS = 1_280;
const MOST_REPORTS = 10; // of one company
const MAX_DOWNLOADS = 6; // a pass; the others the next days
export const MAX_FILE_BYTES = 150 * 1024 * 1024;
const MAX_PAGE_BYTES = 200 * 1024 * 1024;
const MAX_TEXT_LENGTH = 80_000_000; // without the pictures; the largest report seen has 35 million
/** A document does not change once it is filed: read once, it is not downloaded again. One that held nothing is tried again when AEGIS may have learnt to read it; one that did not come, in three days. */
const READ_DAYS = 3_650; const EMPTY_DAYS = 120; const NOT_RECEIVED_DAYS = 3;
/** A translation follows its original within days. */
const TRANSLATION_DAYS = 45;
const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
const memoryOf = (filing) => `report-2:${filing.id}`;

export function frenchReportsUrl(baseUrl, lei) {
  if (!/^[A-Z0-9]{20}$/.test(lei)) throw new Error('Invalid LEI.');
  const url = new URL(`${String(baseUrl).replace(/\/$/, '')}/catalog/datasets/${AMF_DATASET}/records`);
  url.searchParams.set('where', `identificationsociete_iso_cd_lei = "${lei}" AND informationdeposee_inf_stp_inf LIKE "${ANNUAL_REPORT}"`);
  url.searchParams.set('order_by', 'uin_dat_amf desc');
  url.searchParams.set('limit', '50');
  return url.toString();
}

/** Annual reports of a company that hold tagged figures, the latest first. */
export function annualReports(payload, lei) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!Array.isArray(data?.results)) throw new Error('Unexpected Info-financière response (results missing).');
  return data.results.map((raw) => normalizeAmfRecord(raw)).filter((filing) => filing?.lei === lei && TAGGED.test(filing.document_url ?? '') && [filing.type_code, ...filing.subtype_codes].includes(ANNUAL_REPORT))
    .sort((a, b) => b.published_date.localeCompare(a.published_date) || a.id.localeCompare(b.id));
}

const isFrench = ({ language }) => /^fran/i.test(language ?? '');
/** Reports still to read, the latest first. A translation waits for its original: it is read only when that one holds nothing. `stateOf`: what is remembered of a document. */
export function reportsToRead(reports, stateOf) {
  const originals = reports.filter((report) => isFrench(report) && stateOf(report) !== 'empty');
  return reports.slice(0, MOST_REPORTS).filter((report) => stateOf(report) === null && (isFrench(report) || !originals.some((original) => Math.abs(daysBetween(original.published_date, report.published_date)) <= TRANSLATION_DAYS)));
}

const BASE64 = Array.from({ length: 256 }, (_, code) => /[A-Za-z0-9+/=\s]/.test(String.fromCharCode(code)));

/** Text of a page without its pictures and fonts, which are written inside it and make most of its weight. */
export function pageText(buffer) {
  const kept = []; let from = 0;
  for (let at = buffer.indexOf('base64,'); at !== -1; at = buffer.indexOf('base64,', from)) { kept.push(buffer.subarray(from, at)); from = at + 7; while (BASE64[buffer[from]]) from += 1; }
  kept.push(buffer.subarray(from)); return kept.map((part) => part.toString('utf8')).join('');
}

const isPackage = (file) => file.subarray(0, 2).toString('latin1') === 'PK';

/** Pages of a report: alone, in a package, or in a package inside the file that was sent. */
function pagesOf(file, inner = false) {
  if (!isPackage(file)) return [pageText(file)];
  const entries = zipEntries(file, { label: 'Annual report', maxEntries: 5_000 }); let left = MAX_PAGE_BYTES;
  const read = (entry) => { const content = entry.read(left); left -= content.length; return content; };
  const pages = entries.filter(({ name }) => /\.x?html?$/i.test(name)); if (pages.length) return pages.map((entry) => pageText(read(entry)));
  return inner ? [] : entries.filter(({ name }) => /\.(?:zip|xbri)$/i.test(name)).slice(0, 3).flatMap((entry) => pagesOf(read(entry), true));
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

/** End of the year before, as the report recalls it: 52 or 53 weeks move it by a few days. */
function yearEndBefore({ facts }, periodEnd) {
  const [from, to] = [-375, -355].map((days) => addCalendarDays(periodEnd, days));
  return Object.values(facts).map(({ dimensions }) => parseXbrlJsonPeriod(dimensions.period)).find((period) => period?.type === 'duration' && period.days >= 350 && period.days <= 380 && period.end >= from && period.end <= to)?.end ?? null;
}

/**
 * The accounts of a report: its year, then the year before as the report recalls it (`:recalled` at the end of its source). None when it holds no figure that can be read. Both are
 * dated by this report: the figures of a recalled year may have been restated, and were not known before.
 */
export function accountsOfReport(file, { ticker, lei, since, id, closeBefore = null }) {
  const pages = pagesOf(file); if (pages.reduce((sum, page) => sum + page.length, 0) > MAX_TEXT_LENGTH) throw new Error('Annual report too long to be read.');
  const report = readInlineReport(pages, [...Object.values(ESEF_CONCEPTS), ...Object.values(REPORT_CHECKS)].flat()); const periodEnd = reportYearEnd(report);
  if (!periodEnd || !isValidCivilDate(periodEnd)) return [];
  const accounts = (end, filingId) => extractEsefFundamentals(report, { ticker, periodEnd: end, publishedDate: since, lei, filingId, closeBefore });
  const [year, before] = [accounts(periodEnd, `DILA-${id}`), yearEndBefore(report, periodEnd)]; if (!year) return [];
  return [year, before && accounts(before, `DILA-${id}:recalled`)].filter(Boolean);
}

/** Last price of a stock known on a day, demo prices apart: what its earnings per share are compared with. */
export function lastCloses(db) {
  const read = db.prepare("SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 AND source NOT LIKE 'seed:%' ORDER BY date DESC LIMIT 1");
  return (ticker, date) => read.get(ticker, date)?.close ?? null;
}

/**
 * Does this version of a year take the place of the one that is there? The later report does, with its own date; an earlier one never, or the two would take each other's place every
 * day. A year recalled by the report of the next one fills a gap, and leaves its place to the report of its own. The same report on filings.xbrl.org was often added there later: the
 * archive, which has the day of its publication, takes its place.
 */
export function takesThePlace(there, version) {
  const recalled = ({ source }) => source.endsWith(':recalled'); if (!there) return true;
  if (recalled(version) !== recalled(there)) return recalled(there);
  if (!there.source.includes(':DILA-')) return true;
  return version.date_publication >= there.date_publication;
}

/**
 * Annual accounts of the followed stocks. The latest report of each stock first, then the earlier ones, a few a day: after one pass, six stocks have their last two years. Each
 * document is read once. A failure stays with its stock, unless the archive answers for nobody.
 */
export async function fetchFollowedFrenchReports({ db, baseUrl, fetchImpl, timeoutMs, today = new Date().toISOString().slice(0, 10), pause = () => new Promise((resolve) => { setTimeout(resolve, 3_000); }) }) {
  const followed = db.prepare("SELECT ticker, lei FROM companies WHERE watchlist = 1 AND length(lei) = 20 ORDER BY ticker").all(); const closeBefore = lastCloses(db); const result = { rows: [], failed: [], skipped: 0, downloads: 0, postponed: 0 };
  const stateOf = (filing) => { const known = readHttpCacheEntry(db, SOURCE, memoryOf(filing)); return known?.fresh ? known.body_text : null; };
  const remember = (filing, state, days = READ_DAYS) => writeHttpCacheEntry(db, SOURCE, memoryOf(filing), { bodyText: state, ttlMs: days * 86_400_000 });
  const stored = db.prepare('SELECT source, date_publication FROM earnings WHERE ticker = ? AND period = ?');
  const keep = (row) => { const known = result.rows.findIndex((other) => other.id === row.id); const there = known >= 0 ? result.rows[known] : stored.get(row.ticker, row.period); if (!takesThePlace(there, row)) return; if (known >= 0) result.rows.splice(known, 1); result.rows.push(row); };

  const waiting = []; const read = []; let answered = 0; let inARow = 0;
  for (const { ticker, lei } of followed) {
    if (inARow >= FAILURES_IN_A_ROW) { result.failed.push(`${ticker}:index`); continue; }
    try {
      const reports = annualReports(await fetchTextCapped(frenchReportsUrl(baseUrl, lei), { fetchImpl, timeoutMs, headers: { ...HEADERS, Accept: 'application/json' } }), lei).filter((report) => daysBetween(report.published_date, today) <= LOOK_BACK_DAYS); answered += 1; inARow = 0;
      const unread = reportsToRead(reports, stateOf); result.skipped += reports.length - unread.length; unread.forEach((filing, rank) => waiting.push({ ticker, lei, filing, rank }));
    } catch { result.failed.push(`${ticker}:index`); inARow += 1; }
  }
  if (followed.length && !answered) throw new Error('info-financiere.gouv.fr answered for no company.');

  waiting.sort((a, b) => a.rank - b.rank || b.filing.published_date.localeCompare(a.filing.published_date) || a.ticker.localeCompare(b.ticker));
  for (const { ticker, lei, filing } of waiting.slice(0, MAX_DOWNLOADS)) {
    if (result.downloads > 0) await pause(); result.downloads += 1; let file;
    try { file = await fetchBytesCapped(filing.document_url, { fetchImpl, timeoutMs: 180_000, headers: HEADERS, maxBytes: MAX_FILE_BYTES });
      if (/\.(?:zip|xbri)$/i.test(filing.document_url) && !isPackage(file)) throw new Error('Not the file: a page of the site, most likely.');
    } catch (err) {
      if (/too large/.test(err.message)) { remember(filing, 'empty', EMPTY_DAYS); continue; } // nothing to gain by asking again
      result.failed.push(`${ticker}:${filing.published_date}`); remember(filing, 'not received', NOT_RECEIVED_DAYS); continue;
    }
    let rows = []; try { rows = accountsOfReport(file, { ticker, lei, since: filing.published_date, id: filing.id, closeBefore: closeBefore(ticker, filing.published_date) }); } catch { /* cut, or not a report: another version may be good */ }
    rows.forEach(keep); if (rows.length) read.push(filing); else remember(filing, 'empty', EMPTY_DAYS);
  }
  // Said once the rows are written: a stop in between would otherwise lose them for good.
  return { ...result, postponed: Math.max(0, waiting.length - MAX_DOWNLOADS), afterStored: () => read.forEach((filing) => remember(filing, 'read')) };
}
