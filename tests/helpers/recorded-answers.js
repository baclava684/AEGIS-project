import fs from 'node:fs';
import { config } from '../../src/config.js';
import { fetchAmfPublications } from '../../src/ingestion/amf.js';
import { lookupLeiByIsin, mapIsinsToFigi } from '../../src/ingestion/identifiers.js';
import { createLiveAdapters, fetchText } from '../../src/ingestion/live.js';
import { fetchEcbMacroSeries } from '../../src/ingestion/macroEcb.js';
import { MACRO_SERIES, fetchMacroSeries } from '../../src/ingestion/macroSeries.js';
import { ESEF_CONCEPTS, fetchEsefFundamentals } from '../../src/ingestion/xbrlFundamentals.js';
import { freshDb } from './market-fixture.js';

/**
 * Real answers of the free sources, asked for by our own connectors: `node scripts/record-sources.js` records them, tests/279 replays them without the network.
 * The queries are written once, here: an address that changes by mistake has no recorded answer, and the test fails.
 */
export const RECORDED_AT = new Date('2026-12-25T12:00:00Z');
const now = () => RECORDED_AT;
const text = (fetchImpl) => (url, options = {}) => fetchText(url, { ...options, fetchImpl });
const adapter = (name) => async (fetchImpl) => {
  const db = freshDb();
  try { return await createLiveAdapters({ db, config: { ...config, enableLiveFetch: true, frankfurterBaseUrl: 'https://api.frankfurter.dev/v2', frankfurterBaseCurrency: 'EUR', frankfurterQuoteCurrencies: ['USD', 'GBP', 'JPY', 'CHF', 'CAD'], ecbDataApiUrl: 'https://data-api.ecb.europa.eu/service/data' }, fetchImpl })[name](); } finally { db.close(); }
};
/** Of a report of 21 MB: the figures of the concepts that AEGIS reads, and those beside them that it must leave (another year, a part of the group, a concept of the company itself). */
const READ = new Set([...Object.values(ESEF_CONCEPTS).flat(), 'ifrs-full:LongtermBorrowings']);
const figures = (facts) => Object.fromEntries(Object.entries(facts).filter(([, { dimensions: d }]) => d.unit && (READ.has(d.concept) || /PurchaseOfPropertyPlantAndEquipment/.test(d.concept))));
const ECB = { source: 'European Central Bank, data portal', licence: 'Reuse authorised with attribution, unchanged: “Source : statistiques BCE”' };

export const RECORDINGS = {
  'ecb-rates': { ...ECB, ask: (fetchImpl) => fetchEcbMacroSeries({ fetchText: text(fetchImpl), fetchImpl, now }) },
  'ecb-histories': { ...ECB, ask: (fetchImpl) => fetchMacroSeries({ fetchText: text(fetchImpl), series: MACRO_SERIES.filter((s) => ['ecb_dfr', 'ecb_yc_10y'].includes(s.id)), hasHistory: () => true, now }) },
  'ecb-exchange-rates': { ...ECB, ask: adapter('macro_ecb_fx') },
  frankfurter: { source: 'Frankfurter, reference rates of the ECB', licence: 'Reference data of the ECB: “Source : statistiques BCE”', ask: adapter('macro_frankfurter') },
  gleif: { source: 'GLEIF, LEI records', licence: 'CC0', ask: (fetchImpl) => lookupLeiByIsin({ isin: 'FR0000121014', fetchText: text(fetchImpl), fetchImpl }) },
  openfigi: {
    source: 'OpenFIGI', licence: 'MIT, for the FIGI identifiers and their metadata', shortened: 'two listings at most for each share',
    // The last code is well formed and belongs to no share.
    ask: (fetchImpl) => mapIsinsToFigi({ jobs: [{ isin: 'FR0000121014' }, { isin: 'NL0000235190', exchCode: 'FP' }, { isin: 'FR0000000010' }], fetchImpl }),
    shorten: (body) => body.map((share) => (share.data ? { ...share, data: share.data.slice(0, 2) } : share)),
  },
  // The host often cuts the connection: ask for it alone, `node scripts/record-sources.js company-reports`.
  'company-reports': {
    source: 'TotalEnergies SE, annual report 2025 in the ESEF format, through filings.xbrl.org (XBRL International)', licence: 'Figures of a regulated publication of the company', shortened: 'the figures of the concepts that AEGIS reads or could confuse with them',
    ask: (fetchImpl) => fetchEsefFundamentals({ lei: '529900S21EQ1BO4ESM68', ticker: 'TTE.PA', fetchImpl, maxFilings: 1, wait: async () => {} }),
    shorten: (body) => (body.facts ? { documentInfo: { documentType: body.documentInfo?.documentType }, facts: figures(body.facts) } : { data: body.data }),
  },
  'regulated-information': {
    source: 'AMF / DILA, info-financiere.gouv.fr', licence: 'Licence Ouverte 2.0', shortened: 'four publications, and their number changed to four',
    ask: (fetchImpl) => fetchAmfPublications({ baseUrl: 'https://www.info-financiere.gouv.fr/api/explore/v2.1', isins: ['FR0000121014', 'FR0000120271'], sinceDate: '2026-11-25', fetchText: text(fetchImpl), fetchImpl, tickerByIsin: new Map([['FR0000121014', 'MC.PA'], ['FR0000120271', 'TTE.PA']]), now }),
    shorten: (body) => ({ total_count: 4, results: [...body.results.slice(0, 2), ...body.results.slice(-2)] }),
  },
};

const file = (name) => new URL(`../fixtures/live/${name}.json`, import.meta.url);
const readable = (body, type) => (/json/.test(type) ? JSON.parse(body) : body);

/** Asks the real source and keeps its answers. */
export async function record(name, { fetchImpl = fetch } = {}) {
  const { ask, source, licence, shortened, shorten = (body) => body } = RECORDINGS[name]; const answers = [];
  await ask(async (url, init = {}) => {
    const response = await fetchImpl(url, init); const body = await response.text(); const type = response.headers.get('content-type') || '';
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    answers.push({ method: init.method || 'GET', url: String(url), ...(init.body ? { sent: JSON.parse(init.body) } : {}), type, body: shorten(readable(body, type)) });
    return new Response(body, { status: response.status, headers: { 'content-type': type } });
  });
  fs.writeFileSync(file(name), `${JSON.stringify({ source, licence, recorded: new Date().toISOString().slice(0, 10), ...(shortened ? { shortened } : {}), answers }, null, 1)}\n`);
  return answers.length;
}

/** The same questions, answered by the recording. */
export async function replay(name) {
  const { answers } = JSON.parse(fs.readFileSync(file(name), 'utf8')); const left = [...answers];
  const result = await RECORDINGS[name].ask(async (url, init = {}) => {
    const at = left.findIndex((a) => a.url === String(url) && a.method === (init.method || 'GET') && JSON.stringify(a.sent) === (init.body ?? undefined));
    if (at < 0) throw new Error(`${name}: no recorded answer for ${init.method || 'GET'} ${url} ${init.body ?? ''}`);
    const [{ body, type }] = left.splice(at, 1);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': type } });
  });
  return { result, unused: left.map((a) => a.url) };
}
