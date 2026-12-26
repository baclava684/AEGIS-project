import { readIngestionCheckpoint, startingAt, writeIngestionCheckpoint } from './checkpoints.js';
import { lastCloses } from './frenchReports.js';
import { FAILURES_IN_A_ROW } from './gdelt.js';
import { readHttpCacheEntry, writeHttpCacheEntry } from './httpCache.js';
import { ESEF_BASE_URL, extractEsefFundamentals, fetchTextCapped, parseEsefIndex, selectEsefFilings } from './xbrlFundamentals.js';

const SOURCE = 'fundamentals_esef';
const HEADERS = { Accept: 'application/vnd.api+json, application/json', 'User-Agent': 'AEGIS/1.0 (personal research; ESEF)' };
/** An xBRL-JSON report weighs about 20 MB: a few a day, the others at the next passes. */
const MAX_DOWNLOADS = 6;
/** A report read without finding any figure is not downloaded again for three months: it would be every day. Change the number when the reading improves. */
const EMPTY_REPORT_DAYS = 90;
const emptyReport = (filing) => `no-figures-1:${filing.fxoId}`;

const indexUrl = (lei) => {
  const filter = JSON.stringify([{ name: 'entity.identifier', op: 'eq', val: lei }]);
  return `${ESEF_BASE_URL}/api/filings?filter=${encodeURIComponent(filter)}&page%5Bsize%5D=20&sort=-period_end`;
};

/**
 * Annual ESEF accounts (filings.xbrl.org) of the followed stocks whose LEI is known. Only the filings that are not stored yet are downloaded. A failure stays with its stock,
 * unless the source answers for nobody: it is asked three times, not once per stock. A pass that ends early says where the next one starts, so that filings that cannot be read at
 * the beginning of the list do not use up the downloads of every day.
 */
export async function fetchFollowedEsef({ db, fetchImpl, timeoutMs, pause = () => new Promise((resolve) => { setTimeout(resolve, 3_000); }) }) {
  // A stock whose last report came from the official French archive (`frenchReports.js`) is not asked for here: they are the same documents. After fifteen months without one, it is.
  const leis = new Map(db.prepare("SELECT ticker, lei FROM companies WHERE watchlist = 1 AND lei IS NOT NULL AND lei <> '' AND ticker NOT IN (SELECT ticker FROM earnings WHERE source LIKE 'live:esef:%:DILA-%' AND julianday('now') - julianday(date_publication) <= 460) ORDER BY ticker").all().map((c) => [c.ticker, c.lei]));
  const closeBefore = lastCloses(db);
  const known = new Set(db.prepare("SELECT source FROM earnings WHERE source LIKE 'live:esef:%'").all().map((r) => r.source.split(':').slice(3).join(':')));
  const archived = new Set(db.prepare("SELECT ticker, period FROM earnings WHERE source LIKE 'live:esef:%:DILA-%' AND source NOT LIKE '%:recalled'").all().map((r) => `${r.ticker} ${r.period}`));
  const tickers = startingAt([...leis.keys()], readIngestionCheckpoint(db, SOURCE)?.nextTicker ?? null);
  const result = { rows: [], failed: [], skipped: 0, downloads: 0, postponed: 0 };
  const download = async (ticker, filing) => {
    const url = new URL(filing.jsonUrl, ESEF_BASE_URL);
    if (url.origin !== new URL(ESEF_BASE_URL).origin) return;
    if (result.downloads > 0) await pause();
    result.downloads += 1;
    try {
      const text = await fetchTextCapped(url.toString(), { fetchImpl, timeoutMs: 120_000, headers: HEADERS });
      const row = extractEsefFundamentals(text, { ticker, periodEnd: filing.periodEnd, publishedDate: filing.publishedDate, lei: leis.get(ticker), filingId: filing.fxoId, closeBefore: closeBefore(ticker, filing.publishedDate) });
      if (row) result.rows.push(row);
      else writeHttpCacheEntry(db, SOURCE, emptyReport(filing), { bodyText: 'read, no figures', ttlMs: EMPTY_REPORT_DAYS * 86_400_000 });
    } catch { result.failed.push(`${ticker}:${filing.periodEnd}`); }
  };
  let answered = 0;
  let inARow = 0;
  let firstOfRow = 0;
  let next = tickers.length;
  for (const [index, ticker] of tickers.entries()) {
    if (inARow >= FAILURES_IN_A_ROW) { next = firstOfRow; break; }
    let filings;
    try {
      filings = selectEsefFilings(parseEsefIndex(await fetchTextCapped(indexUrl(leis.get(ticker)), { fetchImpl, timeoutMs: Math.max(timeoutMs, 30_000), headers: HEADERS })));
      answered += 1;
      inARow = 0;
    } catch {
      result.failed.push(`${ticker}:index`);
      if (!inARow) firstOfRow = index;
      inARow += 1;
      continue;
    }
    const recent = filings.slice(0, 3);
    const missing = recent.filter((filing) => !known.has(filing.fxoId) && !archived.has(`${ticker} FY${filing.periodEnd.slice(0, 4)}`) && !readHttpCacheEntry(db, SOURCE, emptyReport(filing))?.fresh);
    if (result.downloads + missing.length > MAX_DOWNLOADS) { next = index; break; } // all of its accounts, at the next pass
    result.skipped += recent.length - missing.length;
    for (const filing of missing) await download(ticker, filing);
  }
  if (tickers.length && !answered) throw new Error('filings.xbrl.org answered for no company.');
  writeIngestionCheckpoint(db, SOURCE, tickers[next] ?? null);
  return { ...result, postponed: tickers.length - next };
}
