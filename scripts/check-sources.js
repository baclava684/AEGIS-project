#!/usr/bin/env node
/**
 * Calls the free official sources of AEGIS for real: `npm run check:sources`. A temporary database, no key, no personal data, about one call per series.
 *
 *   npm run check:sources -- --only eurostat     # collectors whose name contains "eurostat"
 *
 * Fails only when a source answers and AEGIS can no longer use the answer. A source out of service is reported, never a failure.
 * GitHub runs it every week (.github/workflows/sources.yml), apart from CI: a change at Eurostat must not hold back a delivery.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.AEGIS_IGNORE_DOTENV = '1'; // the settings and the keys of this computer have nothing to do here
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';

const { noteCall, probeSources } = await import('../src/operations/sourceProbe.js');
/** Every call is noted before it starts: without an answer, it stays without a status. */
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const call = { url: String(input?.url ?? input), status: null }; noteCall(call);
  try {
    const response = await realFetch(input, init); call.status = response.status;
    return response;
  } catch (err) { call.error = err.cause?.code || err.name; throw err; }
};
const { createAppContext } = await import('../src/app.js');
const { fetchBytesCapped, fetchEsefFundamentals } = await import('../src/ingestion/xbrlFundamentals.js');
const { accountsOfReport, annualReports, frenchReportsUrl, MAX_FILE_BYTES, reportsToRead } = await import('../src/ingestion/frenchReports.js');
const { fetchText } = await import('../src/ingestion/live.js');
const { fetchMacroSeries, MACRO_SERIES } = await import('../src/ingestion/macroSeries.js');
const { staleSeries } = await import('../src/ingestion/staleSeries.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sources-'));
const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true, configOverrides: {
  dbPath: path.join(dir, 'sources.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: true, enablePoliticalFetch: true, enableLlm: false, enableScheduler: false, seedDemoData: false } });
const { ingestion } = ctx;
// Two followed stocks and one company report (about 20 MB): enough to see a change, and light for free services.
ctx.db.exec("UPDATE companies SET watchlist = 0 WHERE ticker NOT IN ('MC.PA', 'TTE.PA')");
/** One source at a time: the OECD gives four series in one answer, and its outage would count for more failures than calls. */
const history = (provider) => async () => {
  const { items, failed } = await fetchMacroSeries({ fetchText, series: MACRO_SERIES.filter((s) => s.provider === provider) });
  return { items, failed: [...failed, ...staleSeries(items).map(({ series, period }) => `${series} (no value since ${period})`)] };
};
/** The last accounts of a few companies, large and small, as AEGIS reads them: their figures are printed, to be compared with the reports. */
const REPORTS = (process.env.AEGIS_CHECK_REPORTS || 'MC.PA IOG4E947OATN0KJYSD45, TFF.PA 969500N6BAT2PU986341').split(',').map((one) => one.trim().split(/\s+/)); const accounts = [];
const frenchReports = async () => {
  const failed = []; const ms = (from) => Math.round(performance.now() - from); const line = (values) => `| ${values.map((value) => value ?? '—').join(' | ')} |`;
  for (const [ticker, lei] of REPORTS) {
    const [latest] = reportsToRead(annualReports(await fetchText(frenchReportsUrl('https://www.info-financiere.gouv.fr/api/explore/v2.1', lei), { timeoutMs: 30_000 }), lei), () => null); if (!latest) { failed.push(`${ticker} (no report)`); continue; }
    let started = performance.now(); let file; try { file = await fetchBytesCapped(latest.document_url, { timeoutMs: 180_000, maxBytes: MAX_FILE_BYTES }); } catch (err) { failed.push(`${ticker} (${err.message}: ${latest.document_url})`); continue; } const received = ms(started); started = performance.now();
    let rows = []; let why = 'no figure'; try { rows = accountsOfReport(file, { ticker, lei, since: latest.published_date, id: latest.id }); } catch (err) { why = err.message; } if (!rows.length) failed.push(`${ticker} (${why}: ${latest.document_url}, ${(file.length / 1e6).toFixed(1)} MB)`);
    for (const row of rows) accounts.push(line([ticker, latest.published_date, `${(file.length / 1e6).toFixed(1)} MB, ${received} + ${ms(started)} ms`, row.period, row.source.split(':')[2], row.revenue, row.eps, row.ebit_margin_pct, row.fcf, row.net_debt]));
  }
  return { items: accounts, failed };
};
const collectors = Object.fromEntries(Object.entries({
  'ecb rates, yields, inflation': () => ingestion.fetchEcbMacro(),
  'exchange rates (ecb, else frankfurter)': () => ingestion.fetchMacro(),
  eurostat: () => ingestion.fetchEurostatMacro(),
  'us treasury': () => ingestion.fetchUsTreasuryMacro(),
  fred: () => ingestion.fetchFredMacro(),
  'world bank, ny fed, imf, bis, oecd, coingecko': () => ingestion.fetchGlobalMacro(),
  'gleif, openfigi': () => ingestion.fetchReferenceIdentifiers(),
  'regulated information (france)': () => ingestion.fetchRegulatory(),
  'news feeds': () => ingestion.fetchNews(),
  'long histories, ecb': history('ecb'),
  'long histories, eurostat': history('eurostat'),
  'long histories, oecd': history('oecd'),
  // One stock, one failure: `sourcesDown` would count it a second time.
  'yahoo prices (one stock)': async () => { const { written, failed } = await ingestion.fetchQuoteHistory({ tickers: ['MC.PA'] }); return { written, failed }; },
  'yahoo dividends': () => ingestion.fetchDividends(),
  'company reports (filings.xbrl.org)': async () => ({ items: await fetchEsefFundamentals({ lei: 'IOG4E947OATN0KJYSD45', ticker: 'MC.PA', maxFilings: 1 }) }),
  'company reports (info-financiere.gouv.fr)': frenchReports,
  gdelt: () => ingestion.fetchGdelt(),
  'amf, directors and officers': () => ingestion.fetchAmfBdif(),
  'hatvp (france)': () => ingestion.fetchPolitical(),
  'us house': () => ingestion.fetchHouseClerk(),
}).filter(([name]) => name.includes(only)));

let outcomes;
try { outcomes = await probeSources(collectors); } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
const lines = ['| Source | State | Collected | Failed |', '|---|---|---:|---|',
  ...outcomes.map(({ name, state, collected, failed }) => `| ${name} | ${state} | ${collected} | ${failed.join(', ') || '—'} |`)];
if (accounts.length) lines.push('', '| Accounts | Published | Read | Year | Currency | Revenue | EPS | Operating margin % | Free cash flow | Net debt |', '|---|---|---|---|---|---:|---:|---:|---:|---:|', ...accounts);
const changed = outcomes.filter(({ state }) => state === 'changed');
if (changed.length) lines.push('', `${changed.length} source(s) changed: they answer, and AEGIS cannot use all of the answer. See the addresses below, then the connector.`);
// An outage repeated week after week is a refusal: the answers tell one from the other.
for (const { name, calls: answers } of outcomes.filter(({ state }) => state === 'changed' || state === 'unavailable')) {
  lines.push('', `**${name}**`, '', ...answers.map(({ url, status, error }) => `- ${status ?? `no answer (${error ?? 'too long'})`} ${url}`));
}
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
process.exitCode = changed.length ? 1 : 0;
