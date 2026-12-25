import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase, getDbPerfStats } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import {
  chunkArray,
  createTokenBucket,
  runBoundedPool,
  runParallelByProvider,
  bulkUpsertQuotes,
  bulkUpsertMacroSignals,
} from '../src/ingestion/batchPool.js';
import {
  parseWorldBankJson,
  parseNyFedRatesJson,
  parseImfDataMapperJson,
  parseBisPolicyCsv,
  parseOecdCliCsv,
  parseBlsJson,
  parseInseeBdmSdmxXml,
  parseCoinGeckoSimplePrice,
  fetchGlobalMacroBundle,
} from '../src/ingestion/macroGlobal.js';
import {
  parsePolygonPrevAgg,
  parseEiaSpotJson,
  fetchPolygonQuote,
  fetchEiaEnergyMacro,
} from '../src/ingestion/extraMarketAdapters.js';
import { runLiveBackfill } from '../src/ingestion/backfill.js';
import { buildMacroFeatures } from '../src/engine/macroFeatures.js';
import { buildMacroSnapshot } from '../src/engine/macroSnapshot.js';
import { PROVIDER_CATALOG } from '../src/ingestion/providerRegistry.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hyperscale-'));
  const db = openDatabase(path.join(dir, 'hs.db'));
  migrateUp(db);
  return {
    db,
    close() {
      closeDatabase(db);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('batchPool : chunkArray, tokenBucket, runBoundedPool, runParallelByProvider & bulk SQLite', async () => {
  assert.deepEqual(chunkArray([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);

  const bucket = createTokenBucket({ ratePerSec: 100, burst: 2 });
  assert.ok(bucket.available() >= 1.9);
  await bucket.acquire(1);
  await bucket.acquire(1);
  await bucket.acquire(1); // attend ~10 ms

  // Concurrence bornée + ordre déterministe + isolation d'erreur
  let inFlight = 0;
  let maxSeen = 0;
  const pool = await runBoundedPool([1, 2, 3, 4, 5, 6], async (n) => {
    inFlight += 1;
    maxSeen = Math.max(maxSeen, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight -= 1;
    if (n === 3) throw new Error('boom-3');
    return n * 10;
  }, { concurrency: 3 });
  assert.ok(maxSeen <= 3 && maxSeen >= 2);
  assert.equal(pool.stats.succeeded, 5);
  assert.equal(pool.stats.failed, 1);
  assert.equal(pool.results[0].value, 10);
  assert.equal(pool.results[2].ok, false);
  assert.equal(pool.results[5].value, 60);

  // Ordonnanceur parallèle par fournisseur (plafond par hôte)
  const perProv = { a: 0, b: 0 };
  const peakProv = { a: 0, b: 0 };
  const sched = await runParallelByProvider([
    { id: 'a1', providerId: 'a', run: async () => { perProv.a += 1; peakProv.a = Math.max(peakProv.a, perProv.a); await new Promise((r) => setTimeout(r, 15)); perProv.a -= 1; return 'a1'; } },
    { id: 'a2', providerId: 'a', run: async () => { perProv.a += 1; peakProv.a = Math.max(peakProv.a, perProv.a); await new Promise((r) => setTimeout(r, 15)); perProv.a -= 1; return 'a2'; } },
    { id: 'b1', providerId: 'b', run: async () => { perProv.b += 1; peakProv.b = Math.max(peakProv.b, perProv.b); await new Promise((r) => setTimeout(r, 15)); perProv.b -= 1; return 'b1'; } },
  ], { globalConcurrency: 4, perProviderConcurrency: 1 });
  assert.equal(sched.stats.succeeded, 3);
  assert.equal(peakProv.a, 1);
  assert.equal(peakProv.b, 1);

  // Bulk SQLite upserts + PRAGMA perf stats
  const { db, close } = makeTempDb();
  try {
    db.prepare('INSERT INTO companies (ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
      .run('BULK.PA', 'Bulk SA', 'Tech', 'FR', 'EUR', 'test', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    const qRows = Array.from({ length: 1200 }, (_, i) => {
      const d = new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10);
      return { date: d, open: 100, high: 102, low: 99, close: 101 + (i % 5), volume: 1000, source: 'bulk-test' };
    });
    const bq = bulkUpsertQuotes(db, qRows, { defaultTicker: 'BULK.PA', chunkSize: 500 });
    assert.equal(bq.written, 1200);
    assert.equal(bq.batches, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM quotes_daily WHERE ticker = ?').get('BULK.PA').n, 1200);

    const bm = bulkUpsertMacroSignals(db, [
      { id: 'test_m1', theme: 'Macro', indicator: 'M1', value: 2.5, unit: '%', period: '2026-12', source: 'bulk' },
      { id: 'test_m2', theme: 'Macro', indicator: 'M2', value: null, unit: '%', period: '2026-12', source: 'bulk' },
    ]);
    assert.equal(bm.written, 1); // null ignoré, zéro donnée fabriquée

    const stats = getDbPerfStats(db);
    assert.equal(stats.journal_mode, 'wal');
    assert.ok(stats.cache_size_kb >= 32000);
    assert.ok(stats.approx_bytes > 0);
  } finally {
    close();
  }
});

test('macroGlobal : 8 parseurs zero-key officiels + fetchGlobalMacroBundle parallèle', async () => {
  const wb = parseWorldBankJson([{}, [
    { countryiso3code: 'EMU', date: '2024', value: 0.9, indicator: { id: 'NY.GDP.MKTP.KD.ZG' } },
    { countryiso3code: 'EMU', date: '2025', value: 1.4, indicator: { id: 'NY.GDP.MKTP.KD.ZG' } },
    { countryiso3code: 'USA', date: '2025', value: null, indicator: { id: 'NY.GDP.MKTP.KD.ZG' } },
  ]], { idPrefix: 'wb_gdp', indicatorLabel: 'PIB' });
  assert.equal(wb.length, 1);
  assert.equal(wb[0].value, 1.4);

  const nyf = parseNyFedRatesJson({
    refRates: [
      { effectiveDate: '2026-12-15', type: 'SOFR', percentRate: 4.35 },
      { effectiveDate: '2026-12-14', type: 'SOFR', percentRate: 4.31 },
    ],
  }, { expectedType: 'SOFR' });
  assert.equal(nyf[0].value, 4.35);

  const imf = parseImfDataMapperJson({
    values: { NGDP_RPCH: { USA: { 2024: 2.8, 2025: 2.2 }, EURO: { 2025: 1.1 } } },
  }, { indicatorCode: 'NGDP_RPCH', indicatorLabel: 'PIB FMI' });
  assert.equal(imf.length, 2);

  const bis = parseBisPolicyCsv('REF_AREA,TIME_PERIOD,OBS_VALUE\nUS,2026-11,4.50\nXM,2026-11,2.50');
  assert.equal(bis.length, 2);

  const oecd = parseOecdCliCsv('REF_AREA,TIME_PERIOD,OBS_VALUE\nEA20,2026-11,100.4\nUSA,2026-11,99.8');
  assert.equal(oecd.length, 2);

  const bls = parseBlsJson({
    status: 'REQUEST_SUCCEEDED',
    Results: {
      series: [{ seriesID: 'LNS14000000', data: [{ year: '2026', period: 'M11', value: '4.1' }] }],
    },
  });
  assert.equal(bls[0].value, 4.1);

  const insee = parseInseeBdmSdmxXml('<Series><Obs TIME_PERIOD="2026-10" OBS_VALUE="1.5" /><Obs TIME_PERIOD="2026-11" OBS_VALUE="1.7" /></Series>', { seriesId: 'ipc', label: 'IPC FR' });
  assert.equal(insee[0].value, 1.7);

  const cg = parseCoinGeckoSimplePrice({ bitcoin: { usd: 98500, usd_24h_change: 2.1 }, ethereum: { usd: 3450, usd_24h_change: -0.5 } }, { asOfDate: '2026-12-16' });
  assert.equal(cg.length, 2);
  assert.equal(cg[0].value, 98500);

  // Orchestration parallèle avec mocks réseau
  const { db, close } = makeTempDb();
  try {
    const effectiveDate = new Date().toISOString().slice(0, 10);
    const fakeFetch = async (url) => {
      const u = String(url);
      if (u.includes('worldbank')) return new Response(JSON.stringify([{}, [{ countryiso3code: 'EMU', date: '2025', value: 1.4, indicator: { id: 'NY.GDP.MKTP.KD.ZG' } }, { countryiso3code: 'USA', date: '2025', value: 2.3, indicator: { id: 'NY.GDP.MKTP.KD.ZG' } }]]), { status: 200 });
      if (u.includes('/sofr/')) return new Response(JSON.stringify({ refRates: [{ effectiveDate, type: 'SOFR', percentRate: 4.55 }] }), { status: 200 });
      if (u.includes('/effr/')) return new Response(JSON.stringify({ refRates: [{ effectiveDate, type: 'EFFR', percentRate: 4.30 }] }), { status: 200 });
      if (u.includes('imf.org')) return new Response(JSON.stringify({ values: { NGDP_RPCH: { FRA: { 2025: 1.0 } } } }), { status: 200 });
      if (u.includes('bis.org')) return new Response('REF_AREA,TIME_PERIOD,OBS_VALUE\nUS,2026-11,4.5', { status: 200 });
      if (u.includes('oecd.org')) return new Response('REF_AREA,TIME_PERIOD,OBS_VALUE\nG4E,2026-11,100.6', { status: 200 });
      if (u.includes('coingecko')) return new Response(JSON.stringify({ bitcoin: { usd: 99000, usd_24h_change: 1.2 } }), { status: 200 });
      return new Response('nope', { status: 404 });
    };
    const bundle = await fetchGlobalMacroBundle({ db, fetchImpl: fakeFetch });
    assert.equal(bundle.sourcesDown.length, 0);
    assert.ok(bundle.written >= 8);

    const fp = buildMacroFeatures(db);
    assert.equal(fp.total_features, 28);
    assert.equal(fp.features.sofr_pct.value, 4.55);
    assert.equal(fp.features.effr_pct.value, 4.30);
    assert.equal(fp.features.sofr_effr_spread_bps.value, 25); // stress funding >= 20 bps
    assert.equal(fp.features.gdp_growth_ea_pct.value, 1.4);
    assert.equal(fp.features.gdp_growth_us_pct.value, 2.3);
    assert.equal(fp.features.oecd_cli_g4e.value, 100.6);
    assert.equal(fp.features.btc_usd.value, 99000);
    assert.equal(fp.regime, 'stress');

    const snap = buildMacroSnapshot(db);
    assert.ok(snap.policy_rates.some((r) => r.id.startsWith('nyfed_sofr_')));
    assert.ok(snap.policy_rates.some((r) => r.id.startsWith('bis_cbp_')));
  } finally {
    close();
  }
});

test('extraMarketAdapters : Polygon.io Bearer header & EIA Open Data WTI/Brent sans fuite de clé', async () => {
  const pq = parsePolygonPrevAgg({ results: [{ o: 190, h: 195, l: 189, c: 194, v: 5000000, t: 1765800000000 }] }, 'AAPL');
  assert.equal(pq.close, 194);
  assert.equal(pq.currency, 'USD');

  const es = parseEiaSpotJson({ response: { data: [{ period: '2026-12-15', value: '71.45' }] } }, { seriesKey: 'wti', label: 'WTI', unit: 'USD/bbl' });
  assert.equal(es[0].value, 71.45);

  const { db, close } = makeTempDb();
  try {
    let seenAuth = '';
    const polyTok = `poly-${crypto.randomBytes(6).toString('hex')}`;
    const qOut = await fetchPolygonQuote({
      db,
      apiKey: polyTok,
      ticker: 'AAPL',
      fetchImpl: async (url, init) => {
        assert.ok(!String(url).includes(polyTok));
        seenAuth = init?.headers?.Authorization || '';
        return new Response(JSON.stringify({ results: [{ o: 100, h: 102, l: 99, c: 101, v: 10, t: 1765800000000 }] }), { status: 200 });
      },
    });
    assert.equal(seenAuth, `Bearer ${polyTok}`);
    assert.equal(qOut.close, 101);

    const eiaTok = `eia-${crypto.randomBytes(6).toString('hex')}`;
    const eiaOut = await fetchEiaEnergyMacro({
      db,
      apiKey: eiaTok,
      fetchImpl: async () => new Response(JSON.stringify({
        response: {
          data: [
            { period: '2026-12-15', series: 'RWTC', value: '72.10' },
            { period: '2026-12-15', series: 'RBRTE', value: '75.80' },
          ],
        },
      }), { status: 200 }),
    });
    assert.equal(eiaOut.written, 2);
    // La clé EIA ne doit jamais être stockée dans http_cache.cache_key / body / logs
    const leaked = db.prepare('SELECT COUNT(*) AS n FROM http_cache WHERE cache_key LIKE ?').get(`%${eiaTok}%`).n;
    assert.equal(leaked, 0);
  } finally {
    close();
  }
});

test('Catalogue 31 providers, backfill parallèle & API /capacity + /consensus/batch', async (t) => {
  assert.equal(PROVIDER_CATALOG.length, 31);
  assert.equal(PROVIDER_CATALOG.filter((p) => p.auth_type !== 'api_key').length, 22);
  assert.equal(PROVIDER_CATALOG.filter((p) => p.auth_type === 'api_key').length, 9);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hs-api-'));
  const ctx = await createAppContext({
    startScheduler: false,
    skipBootstrapSync: true,
    silentLogs: true,
    adapters: {
      quotes_primary: async (ticker) => ({ ticker, date: '2026-12-16', open: 100, high: 102, low: 99, close: 101, volume: 1000, currency: 'EUR', source: 'mock1' }),
      quotes_fallback: async (ticker) => ({ ticker, date: '2026-12-16', open: 100, high: 102, low: 99, close: 101.1, volume: 1000, currency: 'EUR', source: 'mock2' }),
    },
    configOverrides: {
      appEnv: 'test',
      dbPath: path.join(tmp, 'app.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backup'),
      enableLiveFetch: false,
      enableLlm: false,
      enablePoliticalFetch: false,
      backfillConcurrency: 4,
    },
  });
  ctx.bootstrapStatus = 'ready';
  const writer = ctx.security.createApiKey({ name: 'hs-writer', scopes: ['read:data', 'write:analyses'] });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // Backfill dry-run expose concurrency & throughput
  const bf = await runLiveBackfill({ db: ctx.db, ingestion: ctx.ingestion, config: ctx.config, dryRun: true, concurrency: 6 });
  assert.equal(bf.status, 'dry_run');
  assert.equal(bf.concurrency, 6);
  assert.ok(bf.throughput);

  // GET /api/v1/data/capacity
  const cap = await (await fetch(`${base}/api/v1/data/capacity`)).json();
  assert.equal(cap.providers.total, 31);
  assert.equal(cap.providers.zero_key, 22);
  assert.equal(cap.providers.free_key, 9);
  assert.ok(cap.breakers.total >= 30);
  assert.equal(cap.database.journal_mode, 'wal');
  assert.equal(cap.processing.bulk_chunk_size, 500);

  // POST /api/v1/data/consensus/batch : 401, 400, 200
  assert.equal((await fetch(`${base}/api/v1/data/consensus/batch`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(`${base}/api/v1/data/consensus/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writer.key}` },
    body: JSON.stringify({ concurrency: 99 }),
  })).status, 400);

  // Injecter deux adaptateurs quotes locaux pour vérifier le pool parallèle
  ctx.db.prepare('INSERT OR IGNORE INTO companies (ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
    .run('AAA.PA', 'AAA SA', 'Tech', 'FR', 'EUR', 'test', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  ctx.db.prepare('INSERT OR IGNORE INTO companies (ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
    .run('BBB.PA', 'BBB SA', 'Tech', 'FR', 'EUR', 'test', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  ctx.ingestion.adapters.quotes_primary = async (ticker) => ({ ticker, date: '2026-12-16', open: 100, high: 102, low: 99, close: 101, volume: 1000, currency: 'EUR', source: 'mock1' });
  ctx.ingestion.adapters.quotes_fallback = async (ticker) => ({ ticker, date: '2026-12-16', open: 100, high: 102, low: 99, close: 101.1, volume: 1000, currency: 'EUR', source: 'mock2' });

  const batchResp = await fetch(`${base}/api/v1/data/consensus/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writer.key}` },
    body: JSON.stringify({ tickers: ['AAA.PA', 'BBB.PA'], concurrency: 2 }),
  });
  assert.equal(batchResp.status, 200);
  const batchJson = await batchResp.json();
  assert.equal(batchJson.throughput.succeeded, 2);
  assert.equal(batchJson.results.length, 2);
});
