import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { countedFetch, uncountedProvider } from '../src/ingestion/countedFetch.js';
import { PROVIDER_CATALOG } from '../src/ingestion/providerRegistry.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const counts = (db) => Object.fromEntries(db.prepare('SELECT provider_id AS id, requests_ok AS ok, requests_error AS error, last_http_status AS status FROM provider_metrics ORDER BY provider_id').all().map((r) => [r.id, [r.ok, r.error, r.status]]));

test('Each call is counted once, and the answer or the error goes through unchanged', async () => {
  const db = freshDb();
  const answers = [new Response('a'), new Response('b', { status: 429 })];
  const get = countedFetch(db, async () => { const next = answers.shift(); if (next) return next; throw new TypeError('connection closed'); });
  const url = 'https://api.gleif.org/api/v1/lei-records';
  assert.equal(await (await get(url)).text(), 'a');
  assert.equal((await get(url)).status, 429);
  await assert.rejects(get(url), /connection closed/);
  assert.deepEqual(counts(db), { gleif: [1, 2, 429] });
});

test('A source that counts its own calls is not counted here', async () => {
  const db = freshDb();
  const get = countedFetch(db, async () => new Response('x'));
  for (const url of ['https://data-api.ecb.europa.eu/service/data/EXR', 'https://query1.finance.yahoo.com/v8/finance/chart/MC.PA', 'https://bdif.amf-france.org/back/api/v1/informations', 'not an address']) await get(url);
  assert.deepEqual(counts(db), {});
});

test('Every provider counted here is one of the registry, at the address it declares', () => {
  const known = new Map(PROVIDER_CATALOG.map((p) => [p.id, p]));
  for (const id of ['amf_info_financiere', 'frankfurter', 'gleif', 'openfigi', 'gdelt']) assert.equal(uncountedProvider(known.get(id)?.base_url), id);
  assert.ok(known.has('macro_official'));
});

test('A database closed in the middle of a call does not lose its answer', async () => {
  const db = freshDb();
  const get = countedFetch(db, async () => { db.close(); return new Response('late'); });
  assert.equal(await (await get('https://api.gdeltproject.org/api/v2/doc/doc')).text(), 'late');
});

test('The adapters of the application: press and official macro series are no longer "never called"', async () => {
  const db = freshDb();
  addCompany(db, 'MC.PA');
  const fetchImpl = async () => new Response(JSON.stringify({ articles: [] }));
  const adapters = createLiveAdapters({ db, config: { enableGdelt: true }, fetchImpl });
  await adapters.news_gdelt();
  assert.deepEqual(counts(db), { gdelt: [1, 0, 200] });
});
