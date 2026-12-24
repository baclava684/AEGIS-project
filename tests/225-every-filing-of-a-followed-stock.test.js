import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAmfBdifDeclarations, matchStoredFilings, persistRegulatoryFilings } from '../src/ingestion/amfBdif.js';
import { createInsiderAdapter, parseForm4Xml } from '../src/ingestion/insider.js';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { loadConfig } from '../src/config.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const form4 = ({ symbol, date = '2026-12-10', issuer = 1652044, owner = 2 }) => `<ownershipDocument><issuer><issuerCik>${issuer}</issuerCik><issuerName>Alphabet Inc.</issuerName>
  <issuerTradingSymbol>${symbol}</issuerTradingSymbol></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>${owner}</rptOwnerCik><rptOwnerName>Someone</rptOwnerName></reportingOwnerId></reportingOwner>
  <nonDerivativeTable><nonDerivativeTransaction><transactionDate><value>${date}</value></transactionDate><transactionCoding><transactionCode>S</transactionCode></transactionCoding>
  <transactionAmounts><transactionShares><value>10</value></transactionShares></transactionAmounts></nonDerivativeTransaction></nonDerivativeTable></ownershipDocument>`;

async function collect(followed, symbol, document = {}) {
  const db = freshDb();
  for (const ticker of followed) addCompany(db, ticker);
  db.prepare('UPDATE companies SET watchlist = 1').run();
  const files = {
    'company_tickers.json': { 0: { ticker: 'GOOGL', cik_str: 1652044, title: 'Alphabet Inc.' }, 1: { ticker: 'GOOG', cik_str: 1652044, title: 'Alphabet Inc.' } },
    'CIK0001652044.json': { filings: { recent: { form: ['4'], accessionNumber: ['0000000001-26-000001'], filingDate: ['2026-12-11'], primaryDocument: ['form4.xml'] } } },
    'index.json': { directory: { item: [{ name: 'form4.xml' }] } },
  };
  const fetchImpl = async (url) => {
    const name = String(url).split('/').at(-1);
    return new Response(name === 'form4.xml' ? form4({ symbol, ...document }) : JSON.stringify(files[name]));
  };
  const rows = await createInsiderAdapter({ db, config: { secContactEmail: 'test@example.org' }, fetchImpl })();
  return document.issuer ? { rows: rows.length, failed: rows.failed_tickers, status: rows.observations.map((seen) => seen.status) } : rows.map((row) => row.ticker);
}

test('Form 4: the filing goes to the followed stock, even when the document names another symbol of the same company', async () => {
  assert.deepEqual(await collect(['GOOGL'], 'GOOG'), ['GOOGL']);
  assert.deepEqual([...new Set(await collect(['GOOG', 'GOOGL'], 'GOOG'))], ['GOOG'], 'both followed: the one that the document names');
});

test('Form 4: what a company files as a holder of another one is not an error; a document of someone else is', async () => {
  assert.deepEqual(await collect(['GOOGL'], 'OTHER', { issuer: 77, owner: 1652044 }), { rows: 0, failed: [], status: ['no_usable_rows'] });
  await assert.rejects(collect(['GOOGL'], 'OTHER', { issuer: 77, owner: 2 }), { code: 'SEC_UNAVAILABLE' });
});

test('Form 4: a date with a time zone is read, a wrong one is still refused', () => {
  const dates = (date) => parseForm4Xml(form4({ symbol: 'X', date }), { filingDate: '2026-12-11' }).map((row) => row.transaction_date);
  assert.deepEqual([dates('2026-12-10-05:00'), dates('2026-12-10Z'), dates('2026-12-10+01:00'), dates('2026-12-10')], [['2026-12-10'], ['2026-12-10'], ['2026-12-10'], ['2026-12-10']]);
  assert.deepEqual([dates('2026-02-30-05:00'), dates('2026-12-10-5'), dates('yesterday')], [[], [], []]);
});

/** `count` declarations of the AMF, most recent first; the numbers go down. */
const catalogue = (count, issuer = () => 'OTHER COMPANY') => Array.from({ length: count }, (_, i) => ({
  numero: `2026DD${String(count - i).padStart(6, '0')}`, datePublication: '2026-12-10T10:00:00', typesInformation: ['DD'], langue: 'FR',
  documents: [{ accessible: true, path: `2026/${count - i}.pdf`, nomFichier: 'a.pdf' }], societes: [{ role: 'SocieteConcernee', raisonSociale: issuer(i) }],
}));
const amf = (list, requests, { failAt = null } = {}) => async (url) => {
  const { searchParams } = new URL(url);
  const from = Number(searchParams.get('from'));
  requests.push(from);
  if (failAt !== null && from >= failAt) return new Response('error', { status: 404 });
  return new Response(JSON.stringify({ result: list.slice(from, from + Number(searchParams.get('size'))), total: list.length }));
};
const retrievedAll = { ttlMs: 0, companies: [{ ticker: 'AIR.PA', name: 'Airbus', aliases_json: null }] };

test('AMF declarations: read page after page, back to what is already known', async () => {
  const db = freshDb();
  const older = catalogue(150);
  persistRegulatoryFilings(db, (await fetchAmfBdifDeclarations({ ...retrievedAll, db, fetchImpl: amf(older, []) })).items);
  const now = catalogue(400, (i) => (i === 180 ? 'AIRBUS SE' : 'OTHER COMPANY'));
  const requests = [];
  const read = await fetchAmfBdifDeclarations({ ...retrievedAll, db, fetchImpl: amf(now, requests) });
  assert.deepEqual(requests, [0, 100, 200], '250 new ones, then a page with known ones');
  assert.deepEqual([read.items.length, read.complete, read.items.filter((item) => item.ticker === 'AIR.PA').length], [300, true, 1]);
  persistRegulatoryFilings(db, read.items);
  const again = [];
  await fetchAmfBdifDeclarations({ ...retrievedAll, db, fetchImpl: amf(now, again) });
  assert.deepEqual(again, [0], 'nothing new: one page');
});

test('AMF declarations: a limit, and a page that fails, keep what was read and say that it is not complete', async () => {
  const requests = [];
  const long = await fetchAmfBdifDeclarations({ ...retrievedAll, db: freshDb(), fetchImpl: amf(catalogue(900), requests) });
  assert.deepEqual([requests.length, long.items.length, long.complete], [5, 500, false]);
  const cut = await fetchAmfBdifDeclarations({ ...retrievedAll, db: freshDb(), fetchImpl: amf(catalogue(900), [], { failAt: 200 }) });
  assert.deepEqual([cut.items.length, cut.complete], [200, false]);
  await assert.rejects(fetchAmfBdifDeclarations({ ...retrievedAll, db: freshDb(), fetchImpl: amf(catalogue(900), [], { failAt: 0 }) }));
});

test('A stock followed after the start is recognised at once, in the news and in the declarations already stored', async () => {
  const db = freshDb();
  const feed = '<rss><channel><item><title>Airbus delivers more planes</title><link>https://example.org/a</link><pubDate>Thu, 10 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>';
  const config = { ...loadConfig({}), newsRssUrls: ['https://example.org/rss'] };
  const adapters = createLiveAdapters({ db, config, fetchImpl: async (url) => (String(url).includes('bdif')
    ? new Response(JSON.stringify({ result: catalogue(1, () => 'AIRBUS SE'), total: 1 })) : new Response(feed)) });
  persistRegulatoryFilings(db, (await adapters.amf_bdif()).items);
  const tickers = () => db.prepare('SELECT ticker FROM regulatory_filings').all().map((row) => row.ticker);
  assert.deepEqual(tickers(), [null]);
  addCompany(db, 'AIR.PA');
  db.prepare("UPDATE companies SET name = 'Airbus', aliases_json = '[\"Airbus\"]', watchlist = 1").run();
  assert.equal((await adapters.amf_bdif()).items[0].ticker, 'AIR.PA', 'without a restart');
  assert.equal(matchStoredFilings(db, db.prepare('SELECT ticker, name, aliases_json FROM companies').all()), 1);
  assert.deepEqual(tickers(), ['AIR.PA']);
  assert.deepEqual((await adapters.news_rss_1())[0].tickers, ['AIR.PA']);
});
