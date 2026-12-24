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

/** Every call is noted before it starts: without an answer, it stays without a status. */
const calls = []; const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const call = { url: String(input?.url ?? input), status: null }; calls.push(call);
  try {
    const response = await realFetch(input, init); call.status = response.status;
    return response;
  } catch (err) { call.error = err.cause?.code || err.name; throw err; }
};
const { createAppContext } = await import('../src/app.js');
const { probeSources } = await import('../src/operations/sourceProbe.js');
const { fetchEsefFundamentals } = await import('../src/ingestion/xbrlFundamentals.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sources-'));
const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true, configOverrides: {
  dbPath: path.join(dir, 'sources.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: true, enablePoliticalFetch: true, enableLlm: false, enableScheduler: false, seedDemoData: false } });
const { ingestion } = ctx;
// Two followed stocks and one company report (about 20 MB): enough to see a change, and light for free services.
ctx.db.exec("UPDATE companies SET watchlist = 0 WHERE ticker NOT IN ('MC.PA', 'TTE.PA')");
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
  'long macro histories (ecb, eurostat, oecd)': () => ingestion.fetchMacroSeries(),
  // One stock, one failure: `sourcesDown` would count it a second time.
  'yahoo prices (one stock)': async () => { const { written, failed } = await ingestion.fetchQuoteHistory({ tickers: ['MC.PA'] }); return { written, failed }; },
  'yahoo dividends': () => ingestion.fetchDividends(),
  'company reports (filings.xbrl.org)': async () => ({ items: await fetchEsefFundamentals({ lei: 'IOG4E947OATN0KJYSD45', ticker: 'MC.PA', maxFilings: 1 }) }),
  gdelt: () => ingestion.fetchGdelt(),
  'amf, directors and officers': () => ingestion.fetchAmfBdif(),
  'hatvp (france)': () => ingestion.fetchPolitical(),
  'us house': () => ingestion.fetchHouseClerk(),
}).filter(([name]) => name.includes(only)));

let outcomes;
try { outcomes = await probeSources(collectors, { calls }); } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
const lines = ['| Source | State | Collected | Failed |', '|---|---|---:|---|',
  ...outcomes.map(({ name, state, collected, failed }) => `| ${name} | ${state} | ${collected} | ${failed.join(', ') || '—'} |`)];
const changed = outcomes.filter(({ state }) => state === 'changed');
if (changed.length) lines.push('', `${changed.length} source(s) changed: they answer, and AEGIS cannot use all of the answer. See the addresses below, then the connector.`);
// An outage repeated week after week is a refusal: the answers tell one from the other.
for (const { name, calls: answers } of outcomes.filter(({ state }) => state === 'changed' || state === 'unavailable')) {
  lines.push('', `**${name}**`, '', ...answers.map(({ url, status, error }) => `- ${status ?? `no answer (${error ?? 'too long'})`} ${url}`));
}
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
process.exitCode = changed.length ? 1 : 0;
