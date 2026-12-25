import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { parseUsTreasuryCsv, fetchUsTreasuryYields } from '../src/ingestion/macroUsTreasury.js';
import { parseFredCsv, fetchFredMacroSeries, FRED_CORE_SERIES } from '../src/ingestion/macroFred.js';
import { eodhdSymbol, parseTiingoPrices, parseTiingoQuote, parseEodhdPrices, parseEodhdQuote, createExtraProviderAdapters } from '../src/ingestion/extraAdapters.js';
import { conditionalFetchText, getCacheStats, pruneHttpCache, getRuntimeCacheCounters, parseRetryAfterMs } from '../src/ingestion/httpCache.js';
import { consumeProviderQuota, getProviderQuotaHeadroom, getProviderUsageSummary } from '../src/ingestion/providerQuota.js';
import { recordProviderCall, computeReliabilityScore, buildProviderHealthSummary } from '../src/ingestion/providerMetrics.js';
import { rankQuoteSources, computeQuoteConsensus, persistQuoteConsensusResult, listQuoteConsensus, listQuoteObservations, pruneQuoteObservations, detectScaleRatioHint } from '../src/ingestion/quoteRouter.js';
import { buildDataDiagnostics } from '../src/ingestion/dataDiagnostics.js';
import { CircuitBreaker } from '../src/ingestion/circuitBreaker.js';
import { parseYahooChart, parseFmpQuote } from '../src/ingestion/live.js';
import { parseEurostatJsonStat, buildEurostatUrl, fetchEurostatMacroSeries, EUROSTAT_CORE_SERIES } from '../src/ingestion/macroEurostat.js';
import { fetchEcbMacroSeries, ECB_SERIES } from '../src/ingestion/macroEcb.js';
import { fetchAmfBdifDeclarations } from '../src/ingestion/amfBdif.js';
import { fetchSecCompanyFacts, parseSecCompanyFacts } from '../src/ingestion/secFacts.js';
import { buildMacroFeatures } from '../src/engine/macroFeatures.js';
import { buildMacroSnapshot } from '../src/engine/macroSnapshot.js';
import { PROVIDER_CATALOG, classifyTestResponse } from '../src/ingestion/providerRegistry.js';
import { invokeMcpTool } from '../src/mcp/tools.js';

function makeDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-fabric-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  migrateUp(db);
  return {
    db,
    close() {
      closeDatabase(db);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('US Treasury CSV : parsing par nom d’en-tête (1.5 Month, cellules vides null, jamais 0)', () => {
  const csv = [
    'Date,"1 Mo","1.5 Month","2 Mo","3 Mo","4 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"',
    '12/15/2026,4.05,4.12,4.18,4.25,4.30,4.35,4.42,4.60,4.72,4.80,4.90,5.00,,5.30',
    '12/12/2026,4.00,,4.15,4.20,4.25,4.30,4.40,4.55,4.68,4.75,4.85,4.90,5.20,5.25',
  ].join('\n');
  const rows = parseUsTreasuryCsv(csv, { now: new Date('2026-12-16T12:00:00Z') });
  assert.equal(rows.length, 10); // 2 dates x 5 maturities
  const y10 = rows.find((r) => r.id === 'ust_yield_10y_2026-12-15');
  assert.equal(y10.value, 5.0);
  assert.equal(y10.unit, '%');
  assert.equal(y10.source, 'live:us-treasury-cmt');
  assert.ok(y10.direction > 0);
  assert.throws(() => parseUsTreasuryCsv('<html>error</html>'), /[Ii]nvalid/);
});

test('FRED CSV : observation_date et DATE historique, valeurs "." ignorées', () => {
  const specVix = FRED_CORE_SERIES.find((s) => s.id === 'VIXCLS');
  const csv1 = 'observation_date,VIXCLS\n2026-12-12,15.20\n2026-12-13,.\n2026-12-15,18.40\n';
  const rows = parseFredCsv(csv1, specVix, { now: new Date('2026-12-16T12:00:00Z') });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, 'fred_vix_2026-12-15');
  assert.equal(rows[1].value, 18.4);
  assert.equal(rows[1].source, 'live:fred-csv');

  const specHy = FRED_CORE_SERIES.find((s) => s.id === 'BAMLH0A0HYM2');
  const csv2 = 'DATE,BAMLH0A0HYM2\n2026-12-14,3.45\n2026-12-15,\n';
  const hyRows = parseFredCsv(csv2, specHy, { now: new Date('2026-12-16T12:00:00Z') });
  assert.equal(hyRows.length, 1);
  assert.equal(hyRows[0].value, 3.45);
});

test('Tiingo & EODHD : parseurs, symbole EODHD, sécurité en-tête Authorization Token et tests de registre', async () => {
  assert.equal(eodhdSymbol('AAPL'), 'AAPL.US');
  assert.equal(eodhdSymbol('AIR.PA'), 'AIR.PA');

  const tiingoData = [
    { date: '2026-12-15T00:00:00.000Z', close: 201.5, high: 203, low: 200, open: 201, volume: 1200000, adjClose: 201.5 },
    { date: '2026-12-12T00:00:00.000Z', close: 199.0, high: 200, low: 198, open: 198.5, volume: 900000, adjClose: 199.0 },
  ];
  const tHist = parseTiingoPrices(tiingoData, 'AAPL');
  assert.equal(tHist.length, 2);
  assert.equal(tHist[0].date, '2026-12-12');
  assert.equal(parseTiingoQuote(tiingoData, 'AAPL').close, 201.5);

  const eodhdData = [
    { date: '2026-12-15', open: 150, high: 152, low: 149, close: 151.2, adjusted_close: 151.2, volume: 450000 },
  ];
  assert.equal(parseEodhdPrices(eodhdData, 'AIR.PA').length, 1);
  assert.equal(parseEodhdQuote(eodhdData, 'AIR.PA').close, 151.2);

  assert.equal(classifyTestResponse('tiingo', { status: 200, text: JSON.stringify(tiingoData) }), 'ok');
  assert.equal(classifyTestResponse('tiingo', { status: 200, text: JSON.stringify({ detail: 'You have run over your hourly throttle' }) }), 'quota_exceeded');
  assert.equal(classifyTestResponse('eodhd', { status: 200, text: JSON.stringify(eodhdData) }), 'ok');

  const { db, close } = makeDb();
  try {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url: String(url), auth: init?.headers?.Authorization });
      if (String(url).includes('tiingo.com')) return new Response(JSON.stringify(tiingoData), { status: 200 });
      return new Response(JSON.stringify(eodhdData), { status: 200 });
    };
    const tiingoTok = `tg-${crypto.randomBytes(6).toString('hex')}`;
    const eodhdTok = `eo-${crypto.randomBytes(6).toString('hex')}`;
    const adapters = createExtraProviderAdapters({
      db,
      config: { tiingoApiKey: tiingoTok, eodhdApiKey: eodhdTok, liveFetchTimeoutMs: 5000 },
      fetchImpl,
    });
    const tq = await adapters.quotes_tiingo('AAPL');
    assert.equal(tq.close, 201.5);
    assert.ok(!seen[0].url.includes(tiingoTok), 'Tiingo key must never appear in URL');
    assert.equal(seen[0].auth, `Token ${tiingoTok}`);
    const eq = await adapters.quotes_eodhd('AIR.PA');
    assert.equal(eq.close, 151.2);
    assert.ok(seen[1].url.includes('AIR.PA'));
  } finally {
    close();
  }
});

test('Cache HTTP conditionnel (ETag / 304) + US Treasury / FRED live avec mocks', async () => {
  const { db, close } = makeDb();
  try {
    let calls = 0;
    const mockFetch = async (_url, init) => {
      calls += 1;
      if (calls === 1) {
        return new Response('Date,"3 Mo","2 Yr","10 Yr"\n12/15/2026,4.2,4.5,4.9\n', {
          status: 200,
          headers: { etag: '"v1-ust"', 'content-type': 'text/csv' },
        });
      }
      assert.equal(init.headers['If-None-Match'], '"v1-ust"');
      return new Response(null, { status: 304 });
    };
    const urlTok = `tok-${crypto.randomBytes(6).toString('hex')}`;
    const url = `https://home.treasury.gov/test.csv?apikey=${urlTok}`;
    const r1 = await conditionalFetchText({ db, providerId: 'us_treasury', url, ttlMs: 60_000, fetchImpl: mockFetch, now: () => new Date('2026-12-16T10:00:00Z') });
    assert.equal(r1.fromCache, false);
    assert.equal(calls, 1);

    const r2 = await conditionalFetchText({ db, providerId: 'us_treasury', url, ttlMs: 60_000, fetchImpl: mockFetch, now: () => new Date('2026-12-16T10:00:30Z') });
    assert.equal(r2.fromCache, true);
    assert.equal(r2.revalidated, false);
    assert.equal(calls, 1, 'fresh cache hit must skip network');

    const r3 = await conditionalFetchText({ db, providerId: 'us_treasury', url, ttlMs: 60_000, fetchImpl: mockFetch, now: () => new Date('2026-12-16T10:05:00Z') });
    assert.equal(r3.fromCache, true);
    assert.equal(r3.revalidated, true);
    assert.equal(r3.status, 304);
    assert.equal(calls, 2);

    const keys = db.prepare('SELECT cache_key FROM http_cache').all();
    assert.ok(!JSON.stringify(keys).includes(urlTok));
    const stats = getCacheStats(db);
    assert.equal(stats.entries, 1);
    assert.equal(stats.total_hits, 2);

    // Test direct helpers fetchUsTreasuryYields + fetchFredMacroSeries
    const ustRows = await fetchUsTreasuryYields({
      db,
      fetchImpl: async () => new Response('Date,"3 Mo","2 Yr","10 Yr"\n12/15/2026,4.2,4.5,4.9\n', { status: 200 }),
    });
    assert.ok(ustRows.length >= 3);
    const fredRows = await fetchFredMacroSeries({
      db,
      series: [FRED_CORE_SERIES[0]],
      fetchImpl: async () => new Response('observation_date,VIXCLS\n2026-12-15,17.5\n', { status: 200 }),
    });
    assert.equal(fredRows.length, 1);
    assert.equal(fredRows[0].value, 17.5);
  } finally {
    close();
  }
});

test('Quotas horaires & réserve de priorité (20 %) + score de fiabilité', () => {
  const { db, close } = makeDb();
  try {
    const t = new Date('2026-12-16T10:00:00Z');
    // EODHD limit = 20/day ; background avec réserve 20% → plafond effectif 16
    for (let i = 0; i < 16; i += 1) {
      consumeProviderQuota(db, 'eodhd', { now: t, priority: 'background', reserveRatio: 0.2 });
    }
    const bg = getProviderQuotaHeadroom(db, 'eodhd', { now: t, priority: 'background', reserveRatio: 0.2 });
    assert.equal(bg.allowed, false);
    assert.equal(bg.reserved_blocked, true);
    const prio = getProviderQuotaHeadroom(db, 'eodhd', { now: t, priority: 'priority', reserveRatio: 0.2 });
    assert.equal(prio.allowed, true);
    assert.equal(prio.headroom_pct, 20);

    // Quota horaire Tiingo
    consumeProviderQuota(db, 'tiingo', { cost: 50, now: t });
    assert.throws(() => consumeProviderQuota(db, 'tiingo', { cost: 1, now: t }), /per hour/);
    const usage = getProviderUsageSummary(db, { now: t });
    assert.equal(usage.tiingo.hour_used, 50);
    assert.equal(usage.tiingo.hour_limit, 50);
    assert.equal(usage.tiingo.headroom_pct, 0);

    // Télémétrie & score
    recordProviderCall(db, 'tiingo', { ok: true, status: 200, latencyMs: 180, now: t });
    recordProviderCall(db, 'stooq', { ok: false, status: 429, latencyMs: 4200, errorCode: 'HTTP_429', now: t });
    const sGood = computeReliabilityScore({ requests_total: 10, requests_ok: 10, requests_304: 3, ewma_latency_ms: 150, last_ok_at: t.toISOString() }, { quotaHeadroomPct: 90, breakerState: 'CLOSED', now: t });
    const sBad = computeReliabilityScore({ requests_total: 10, requests_ok: 2, requests_304: 0, ewma_latency_ms: 4800, last_ok_at: null }, { quotaHeadroomPct: 0, breakerState: 'OPEN', now: t });
    assert.ok(sGood.score >= 85);
    assert.ok(sBad.score <= 30);
    // A source never called has no reliability to show. The neutral score only helps to choose between sources.
    const summary = buildProviderHealthSummary({ db, providers: { list: () => ['tiingo', 'never_called'].map((id) => ({ id, name: id, sources: [], auth_type: 'none' })) }, now: t });
    const [called, never] = ['tiingo', 'never_called'].map((id) => summary.providers.find((x) => x.id === id));
    assert.ok(called.reliability_score > 0 && called.requests_total === 1);
    assert.deepEqual([never.reliability_score, never.cache_304_rate_pct, never.success_rate_pct, never.ewma_latency_ms, never.requests_total], [null, null, null, null, 0]);
    assert.ok(computeReliabilityScore(null).score > 0);
  } finally {
    close();
  }
});

test('Routeur multi-sources & consensus : détection d’anomalie (outlier / split) et cours périmé', () => {
  const { db, close } = makeDb();
  try {
    const t = new Date('2026-12-16T12:00:00Z');
    for (let i = 0; i < 5; i += 1) {
      recordProviderCall(db, 'tiingo', { ok: true, status: 200, latencyMs: 120, now: t });
      recordProviderCall(db, 'stooq', { ok: false, status: 429, latencyMs: 4000, errorCode: 'HTTP_429', now: t });
    }
    const ranked = rankQuoteSources(['quotes_primary', 'quotes_tiingo'], { db, breakers: {}, now: t });
    assert.equal(ranked[0].source, 'quotes_tiingo', 'provider with higher reliability should rank first');

    const consensus = computeQuoteConsensus([
      { provider_id: 'tiingo', source_name: 'quotes_tiingo', date: '2026-12-15', close: 100.0, open: 99, high: 101, low: 98.5, volume: 1000 },
      { provider_id: 'yahoo_chart', source_name: 'quotes_fallback', date: '2026-12-15', close: 100.2, open: 99.1, high: 101.2, low: 98.6, volume: 1050 },
      { provider_id: 'stooq', source_name: 'quotes_primary', date: '2026-12-15', close: 200.0, open: 199, high: 202, low: 198, volume: 900 }, // split non ajusté !
      { provider_id: 'alpha_vantage', source_name: 'quotes_alpha_vantage', date: '2026-12-01', close: 95.0 }, // périmé
    ], { outlierBps: 200, maxStaleDays: 5, today: '2026-12-16' });
    assert.equal(consensus.status, 'consensus');
    assert.equal(consensus.consensus_close, 100.1);
    assert.equal(consensus.valid_count, 2);
    assert.equal(consensus.outliers_count, 1);

    persistQuoteConsensusResult(db, 'AAPL', consensus, { now: t });
    assert.equal(listQuoteConsensus(db, { ticker: 'AAPL' }).length, 1);
    assert.equal(listQuoteObservations(db, { ticker: 'AAPL' }).length, 4);
    assert.equal(listQuoteObservations(db, { providerId: 'stooq' })[0].anomaly_flag, 'outlier');

    const disputed = computeQuoteConsensus([
      { provider_id: 'tiingo', date: '2026-12-15', close: 100 },
      { provider_id: 'stooq', date: '2026-12-15', close: 120 },
    ], { outlierBps: 200, today: '2026-12-16' });
    assert.equal(disputed.status, 'disputed');
  } finally {
    close();
  }
});

test('MacroFeatures & Snapshot US/EU + régimes (constructive / late_cycle / stress / crisis / unknown)', () => {
  const { db, close } = makeDb();
  try {
    assert.equal(buildMacroFeatures(db).regime, 'unknown');
    const ins = db.prepare('INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated) VALUES (?, ?, ?, ?, ?, ?, 0, 30, 0.2, ?, ?, 1, ?, ?)');
    const now = '2026-12-16T08:00:00Z';
    const add = (id, theme, ind, val, unit, period, src) => ins.run(id, theme, ind, val, unit, period, '[]', src, now, now);

    add('ecb_deposit_rate_2026-12-15', 'BCE', 'ECB deposit facility rate', 2.5, '%', '2026-12-15', 'live:ecb-sdmx');
    add('ecb_yield_2y_2026-12-15', 'BCE', 'Rendement souverain AAA 2 ans', 2.1, '%', '2026-12-15', 'live:ecb-sdmx');
    add('ecb_yield_10y_2026-12-15', 'BCE', 'Rendement souverain AAA 10 ans', 2.8, '%', '2026-12-15', 'live:ecb-sdmx');
    add('ust_yield_3m_2026-12-15', 'US', 'US Treasury 3M yield (CMT)', 4.25, '%', '2026-12-15', 'live:us-treasury-cmt');
    add('ust_yield_2y_2026-12-15', 'US', 'US Treasury 2Y yield (CMT)', 4.5, '%', '2026-12-15', 'live:us-treasury-cmt');
    add('ust_yield_10y_2026-12-15', 'US', 'US Treasury 10Y yield (CMT)', 4.9, '%', '2026-12-15', 'live:us-treasury-cmt');
    add('fred_vix_2026-12-15', 'Stress', 'VIX index (CBOE)', 16.5, 'pts', '2026-12-15', 'live:fred-csv');

    add('eurostat_unrate_ea20_2026-11', 'Emploi', 'Euro area unemployment rate (Eurostat EA20)', 6.3, '%', '2026-11', 'live:eurostat-jsonstat:une_rt_m');
    add('eurostat_hicp_rate_ea_2026-11', 'Inflation', 'Euro area HICP — year on year (Eurostat)', 2.1, '%', '2026-11', 'live:eurostat-jsonstat:prc_hicp_minr');
    add('fred_t10yie_2026-12-15', 'Inflation', 'Anticipations inflation US 10 ans (Breakeven T10YIE)', 2.35, '%', '2026-12-15', 'live:fred-csv');
    add('fred_dfii10_2026-12-15', 'US', 'Taux réel US 10 ans (TIPS DFII10)', 2.1, '%', '2026-12-15', 'live:fred-csv');
    add('fred_dxy_broad_2026-12-15', 'Devises', 'Broad weighted US dollar index (DTWEXBGS)', 124.2, 'pts', '2026-12-15', 'live:fred-csv');

    const snap = buildMacroSnapshot(db);
    assert.ok(snap.stress.length === 1);
    assert.equal(snap.labor.length, 1);
    assert.equal(snap.inflation.length, 2);
    assert.equal(snap.fx_rates.length, 1);
    assert.ok(snap.derived.some((d) => d.id === 'derived_eur_aaa_spread_10y_2y'));
    assert.ok(snap.derived.some((d) => d.id === 'derived_us_treasury_spread_10y_2y'));
    assert.ok(snap.derived.some((d) => d.id === 'derived_us_treasury_spread_10y_3m'));
    assert.ok(snap.derived.some((d) => d.id === 'derived_spread_10y_usd_eur' && d.value_bps === 210));
    assert.ok(snap.derived.some((d) => d.id === 'derived_real_policy_rate_eur' && d.value === 0.4));

    const asOf = '2026-12-16T12:00:00Z';
    const fp = buildMacroFeatures(db, { asOf });
    assert.equal(FRED_CORE_SERIES.length, 12);
    assert.equal(fp.total_features, 28);
    assert.equal(fp.regime, 'constructive');
    assert.equal(fp.features.risk_free_eur_pct.value, 2.5);
    assert.equal(fp.features.risk_free_usd_pct.value, 4.25);
    assert.equal(fp.features.real_yield_10y_usd_pct.value, 2.1);
    assert.equal(fp.features.breakeven_10y_usd_pct.value, 2.35);
    assert.equal(fp.features.dxy_broad_index.value, 124.2);
    assert.equal(fp.features.real_policy_rate_eur_pct.value, 0.4);
    assert.equal(fp.features.real_policy_rate_usd_pct.value, 1.9);
    assert.equal(fp.features.curve_eur_10y_2y_bps.value, 70);
    assert.equal(fp.features.curve_usd_10y_2y_bps.value, 40);
    assert.equal(fp.features.spread_10y_usd_eur_bps.value, 210);
    assert.equal(fp.features.eu_unemployment_pct.value, 6.3);
    assert.equal(fp.features.inflation_eur_pct.value, 2.1); // repli Eurostat prc_hicp_minr

    add('fred_vix_2026-12-16', 'Stress', 'VIX index (CBOE)', 28.0, 'pts', '2026-12-16', 'live:fred-csv');
    assert.equal(buildMacroFeatures(db, { asOf }).regime, 'stress');

    add('fred_hy_oas_2026-12-16', 'Stress', 'US High Yield OAS credit spread', 7.1, '%', '2026-12-16', 'live:fred-csv');
    assert.equal(buildMacroFeatures(db, { asOf }).regime, 'crisis');

    assert.equal(buildMacroFeatures(db, { asOf: '2020-01-01T00:00:00Z' }).observed_count, 0);
  } finally {
    close();
  }
});

test('Eurostat JSON-stat 2.0 : parsing objet/tableau, statuts p/e, rejet vide et cache HTTP 304', async () => {
  const url = buildEurostatUrl(EUROSTAT_CORE_SERIES[0], { sinceTimePeriod: '2025-06' });
  assert.ok(url.includes('/une_rt_m?'));
  assert.ok(url.includes('sinceTimePeriod=2025-06'));
  assert.ok(!url.includes('lastTimePeriod='));

  const payload = {
    id: ['geo', 'time'],
    size: [1, 3],
    dimension: {
      geo: { category: { index: { EA20: 0 } } },
      time: { category: { index: { '2026-09': 0, '2026-10': 1, '2026-11': 2 } } },
    },
    value: { 0: 6.4, 1: null, 2: 6.3 },
    status: { 2: 'p' },
  };
  const rows = parseEurostatJsonStat(payload, EUROSTAT_CORE_SERIES[0], { maxObs: 5, now: new Date('2026-12-16T08:00:00Z') });
  assert.equal(rows.length, 2); // null ignoré, jamais 0
  assert.equal(rows[1].period, '2026-11');
  assert.equal(rows[1].value, 6.3);
  assert.ok(rows[1].source.endsWith(':p'));

  // Forme tableau plat
  const arrRows = parseEurostatJsonStat({ ...payload, value: [2.3, 2.2, 2.1], status: null }, EUROSTAT_CORE_SERIES[1], { maxObs: 5, now: new Date('2026-12-16T08:00:00Z') });
  assert.equal(arrRows.length, 3);
  assert.equal(arrRows[2].value, 2.1);

  // HTTP 200 vide (mauvais code filtre Eurostat) doit échouer explicitement
  assert.throws(() => parseEurostatJsonStat({ id: [], size: [], dimension: {}, value: {} }, EUROSTAT_CORE_SERIES[0]), /missing|Invalid/i);

  const { db, close } = makeDb();
  try {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify(payload), { status: 200, headers: { ETag: '"es-1"' } });
      return new Response(null, { status: 304 });
    };
    const r1 = await fetchEurostatMacroSeries({ series: [EUROSTAT_CORE_SERIES[0]], db, fetchImpl: mockFetch, ttlMs: 60_000 });
    assert.equal(r1.length, 2);
    // Cache frais : aucun nouvel appel réseau
    const r2 = await fetchEurostatMacroSeries({ series: [EUROSTAT_CORE_SERIES[0]], db, fetchImpl: mockFetch, ttlMs: 60_000 });
    assert.equal(r2.length, 2);
    assert.equal(calls, 1);
    // Expiration + 304 Not Modified
    db.prepare('UPDATE http_cache SET expires_at = ?').run('2020-01-01T00:00:00.000Z');
    const r3 = await fetchEurostatMacroSeries({ series: [EUROSTAT_CORE_SERIES[0]], db, fetchImpl: mockFetch, ttlMs: 60_000 });
    assert.equal(r3.length, 2);
    assert.equal(calls, 2);
    const m = db.prepare('SELECT requests_304 FROM provider_metrics WHERE provider_id = ?').get('eurostat');
    assert.equal(m.requests_304, 1);
  } finally {
    close();
  }
});

test('Cache HTTP conditionnel ETag/304 sur BCE SDMX, AMF BDIF et SEC CompanyFacts', async () => {
  const { db, close } = makeDb();
  try {
    // 1. BCE SDMX
    let ecbCalls = 0;
    const ecbCsv = 'KEY,TIME_PERIOD,OBS_VALUE\nFM.D,2026-12-15,2.50\n';
    const ecbFetch = async (url, init) => {
      ecbCalls += 1;
      if (ecbCalls === 1) return new Response(ecbCsv, { status: 200, headers: { ETag: '"ecb-1"' } });
      assert.equal(init.headers['If-None-Match'], '"ecb-1"');
      return new Response(null, { status: 304 });
    };
    const e1 = await fetchEcbMacroSeries({ series: [ECB_SERIES[0]], db, fetchImpl: ecbFetch, ttlMs: 60_000 });
    assert.equal(e1[0].value, 2.5);
    db.prepare("UPDATE http_cache SET expires_at = '2020-01-01T00:00:00.000Z' WHERE provider_id = 'ecb_data_portal'").run();
    const e2 = await fetchEcbMacroSeries({ series: [ECB_SERIES[0]], db, fetchImpl: ecbFetch, ttlMs: 60_000 });
    assert.equal(e2[0].value, 2.5);
    assert.equal(ecbCalls, 2);
    assert.equal(db.prepare("SELECT requests_304 FROM provider_metrics WHERE provider_id = 'ecb_data_portal'").get().requests_304, 1);

    // 2. AMF BDIF
    let amfCalls = 0;
    const amfPayload = JSON.stringify({ result: [{ numero: '2026DD0001', datePublication: '2026-12-10', typesInformation: ['DD'], documents: [{ accessible: true, path: '2026/a.pdf', nomFichier: 'a.pdf' }], societes: [{ raisonSociale: 'Airbus SE', role: 'SocieteConcernee' }] }], total: 1 });
    const amfFetch = async () => {
      amfCalls += 1;
      return amfCalls === 1
        ? new Response(amfPayload, { status: 200, headers: { 'Last-Modified': 'Tue, 15 Dec 2026 08:00:00 GMT' } })
        : new Response(null, { status: 304 });
    };
    const a1 = await fetchAmfBdifDeclarations({ db, fetchImpl: amfFetch, ttlMs: 60_000 });
    assert.equal(a1.items.length, 1);
    db.prepare("UPDATE http_cache SET expires_at = '2020-01-01T00:00:00.000Z' WHERE provider_id = 'amf_info_financiere'").run();
    const a2 = await fetchAmfBdifDeclarations({ db, fetchImpl: amfFetch, ttlMs: 60_000 });
    assert.equal(a2.items.length, 1);
    assert.equal(amfCalls, 2);
    assert.equal(db.prepare("SELECT requests_304 FROM provider_metrics WHERE provider_id = 'amf_info_financiere'").get().requests_304, 1);

    // 3. SEC CompanyFacts (via createSecClient.fetchWithMeta + quota SEC)
    let factsCalls = 0;
    const tickersJson = JSON.stringify({ 0: { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' } });
    const factsJson = JSON.stringify({
      facts: {
        'us-gaap': {
          Revenues: { units: { USD: [{ fy: 2026, fp: 'Q3', form: '10-Q', start: '2026-04-01', end: '2026-06-30', filed: '2026-08-01', val: 85000 }] } },
        },
      },
    });
    const secFetch = async (url, init) => {
      if (url.includes('company_tickers.json')) {
        return new Response(tickersJson, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      factsCalls += 1;
      if (factsCalls === 1) return new Response(factsJson, { status: 200, headers: { ETag: '"sec-1"', 'content-type': 'application/json' } });
      assert.equal(init.headers['If-None-Match'], '"sec-1"');
      return new Response(null, { status: 304 });
    };
    const secCfg = { secContactEmail: 'research@aegis.local', liveFetchTimeoutMs: 5000 };
    const s1 = await fetchSecCompanyFacts('AAPL', { config: secCfg, db, fetchImpl: secFetch, ttlMs: 60_000 });
    assert.equal(s1.length, 1);
    // Hit frais (ne rappelle pas companyfacts)
    const s2 = await fetchSecCompanyFacts('AAPL', { config: secCfg, db, fetchImpl: secFetch, ttlMs: 60_000 });
    assert.equal(s2.length, 1);
    assert.equal(factsCalls, 1);
    // Expiré + 304
    db.prepare("UPDATE http_cache SET expires_at = '2020-01-01T00:00:00.000Z' WHERE provider_id = 'sec_edgar'").run();
    const s3 = await fetchSecCompanyFacts('AAPL', { config: secCfg, db, fetchImpl: secFetch, ttlMs: 60_000 });
    assert.equal(s3.length, 1);
    assert.equal(factsCalls, 2);
    assert.equal(db.prepare("SELECT requests_304 FROM provider_metrics WHERE provider_id = 'sec_edgar'").get().requests_304, 1);

    const stats = getCacheStats(db);
    assert.ok(stats.total_bytes > 0);
    assert.equal(stats.expired_entries, 0);
  } finally {
    close();
  }
});

test('Consensus devise (GBX vs GBP) & purge cache / observations', () => {
  // Majorité GBP (2) contre GBX (1) : GBX isolé comme currency_mismatch
  const maj = computeQuoteConsensus([
    { provider_id: 'yahoo_chart', date: '2026-12-15', close: 10.50, currency: 'GBP' },
    { provider_id: 'tiingo', date: '2026-12-15', close: 10.52, currency: 'GBP' },
    { provider_id: 'stooq', date: '2026-12-15', close: 1050.0, currency: 'GBX' },
  ], { today: '2026-12-16' });
  assert.equal(maj.status, 'consensus');
  assert.equal(maj.currency, 'GBP');
  assert.equal(maj.currency_mismatch, true);
  assert.equal(maj.consensus_close, 10.51);
  assert.equal(maj.observations.find((o) => o.provider_id === 'stooq').anomaly_flag, 'currency_mismatch');

  // Égalité 1-vs-1 (USD vs EUR) : statut disputed obligatoire
  const tie = computeQuoteConsensus([
    { provider_id: 'yahoo_chart', date: '2026-12-15', close: 100.0, currency: 'USD' },
    { provider_id: 'stooq', date: '2026-12-15', close: 92.0, currency: 'EUR' },
  ], { today: '2026-12-16' });
  assert.equal(tie.status, 'disputed');
  assert.equal(tie.currency_mismatch, true);

  // Purge cache HTTP & observations anciennes
  const { db, close } = makeDb();
  try {
    for (let i = 0; i < 15; i += 1) {
      db.prepare('INSERT INTO http_cache (cache_key, provider_id, status_code, body_text, cached_at, expires_at, hit_count) VALUES (?, ?, 200, ?, ?, ?, 0)')
        .run(`k_${i}`, 'fred', 'x'.repeat(20), '2026-01-01T00:00:00Z', i < 3 ? '2020-01-01T00:00:00Z' : '2026-12-20T00:00:00Z');
    }
    const pruned = pruneHttpCache(db, { maxAgeDays: 30, maxEntries: 10, now: new Date('2026-12-16T00:00:00Z') });
    assert.equal(pruned.deleted_expired, 3);
    assert.equal(pruned.deleted_overflow, 2);
    assert.equal(pruned.remaining, 10);

    persistQuoteConsensusResult(db, 'AIR.PA', maj, { now: new Date('2020-01-01T00:00:00Z') });
    const obsDel = pruneQuoteObservations(db, { maxAgeDays: 90, now: new Date('2026-12-16T00:00:00Z') });
    assert.equal(obsDel, 3);
    assert.equal(listQuoteConsensus(db, { ticker: 'AIR.PA' }).length, 1); // consensus conservé
  } finally {
    close();
  }
});

test('API + MCP + consensus + purge cache + pipeline épistémique + catalogue 31 fournisseurs (27 Data Fabric + 4 référentiel/macro/GDELT)', async (t) => {
  assert.equal(PROVIDER_CATALOG.length, 31);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-fabric-api-'));
  const ctx = await createAppContext({
    startScheduler: false, skipBootstrapSync: true, silentLogs: true,
    adapters: {
      quotes_primary: async (ticker) => ({ ticker, date: '2026-12-15', close: 180.0, open: 179, high: 181, low: 178, volume: 10000, source: 'quotes_primary:test' }),
      quotes_fallback: async (ticker) => ({ ticker, date: '2026-12-15', close: 180.2, open: 179.2, high: 181.2, low: 178.1, volume: 10200, source: 'quotes_fallback:test' }),
    },
    configOverrides: {
      dbPath: path.join(tmp, 'db.sqlite'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backup'),
      enableLiveFetch: false,
      enableLlm: false,
      enablePoliticalFetch: false,
    },
  });
  ctx.bootstrapStatus = 'ready';
  const writer = ctx.security.createApiKey({ name: 'fabric-test', scopes: ['read:data', 'write:analyses'] });
  const admin = ctx.security.createApiKey({ name: 'fabric-admin', scopes: ['read:data', 'write:analyses', 'admin:jobs'] });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const healthRes = await (await fetch(`${base}/api/v1/data/providers/health`)).json();
  assert.equal(healthRes.total_providers, 31);
  assert.equal(healthRes.zero_key_count, 22);
  assert.equal(healthRes.free_key_count, 9);
  assert.ok(Number.isFinite(healthRes.cache.total_bytes));
  assert.ok(Number.isFinite(healthRes.cache.expired_entries));
  assert.ok(Number.isFinite(healthRes.cache.coalesced_hits));
  assert.ok(Number.isFinite(healthRes.cache.retries_executed));
  assert.ok(Number.isFinite(healthRes.cache.stale_fallbacks));

  const featRes = await (await fetch(`${base}/api/v1/macro/features`)).json();
  assert.equal(featRes.total_features, 28);

  // Auth requise pour déclencher un consensus
  assert.equal((await fetch(`${base}/api/v1/data/consensus/run`, { method: 'POST', body: '{}' })).status, 401);
  const runRes = await (await fetch(`${base}/api/v1/data/consensus/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writer.key}` },
    body: JSON.stringify({ ticker: 'AIR.PA' }),
  })).json();
  assert.equal(runRes.results[0].ok, true);
  assert.equal(runRes.results[0].status, 'consensus');
  assert.equal(runRes.results[0].close, 180.1);

  const cList = await (await fetch(`${base}/api/v1/data/consensus?ticker=AIR.PA`)).json();
  assert.equal(cList.consensus.length, 1);
  const oList = await (await fetch(`${base}/api/v1/data/observations?ticker=AIR.PA`)).json();
  assert.equal(oList.observations.length, 2);

  // GET /api/v1/data/diagnostics
  assert.equal((await fetch(`${base}/api/v1/data/diagnostics?ticker=bad!`)).status, 400);
  const diagRes = await (await fetch(`${base}/api/v1/data/diagnostics?ticker=AIR.PA`)).json();
  assert.equal(diagRes.summary.watchlist_total, 1);
  assert.equal(diagRes.tickers[0].ticker, 'AIR.PA');

  // POST /api/v1/data/cache/prune : 401 sans clé, 403 sans admin:jobs, 400 invalide, 200 admin
  assert.equal((await fetch(`${base}/api/v1/data/cache/prune`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(`${base}/api/v1/data/cache/prune`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writer.key}` },
    body: '{}',
  })).status, 403);
  assert.equal((await fetch(`${base}/api/v1/data/cache/prune`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.key}` },
    body: JSON.stringify({ max_entries: 1 }),
  })).status, 400);
  const pruneResp = await fetch(`${base}/api/v1/data/cache/prune`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.key}` },
    body: JSON.stringify({ max_age_days: 30, max_entries: 500, obs_max_age_days: 90 }),
  });
  assert.equal(pruneResp.status, 200);
  const pruneRes = await pruneResp.json();
  assert.equal(pruneRes.cache.remaining, 0);
  assert.equal(pruneRes.observations_deleted, 0);

  // POST /api/v1/data/breakers/reset : 401, 403, 400, 404, 200 single & all
  assert.equal((await fetch(`${base}/api/v1/data/breakers/reset`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(`${base}/api/v1/data/breakers/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writer.key}` },
    body: '{}',
  })).status, 403);
  assert.equal((await fetch(`${base}/api/v1/data/breakers/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.key}` },
    body: JSON.stringify({ name: 'INVALID!' }),
  })).status, 400);
  assert.equal((await fetch(`${base}/api/v1/data/breakers/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.key}` },
    body: JSON.stringify({ name: 'nonexistent_breaker' }),
  })).status, 404);
  const resetOne = await (await fetch(`${base}/api/v1/data/breakers/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.key}` },
    body: JSON.stringify({ name: 'dividends_yahoo' }),
  })).json();
  assert.deepEqual(resetOne.reset, ['dividends_yahoo']);
  const resetAll = await (await fetch(`${base}/api/v1/data/breakers/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.key}` },
    body: '{}',
  })).json();
  assert.ok(resetAll.reset.length >= 25);

  // Pipeline épistémique expose régime macro & consensus cours
  ctx.db.prepare('INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated) VALUES (?, ?, ?, ?, ?, ?, 0, 10, 0.2, ?, ?, 1, ?, ?)')
    .run('fred_vix_today', 'Stress', 'VIX index (CBOE)', 15.2, 'pts', new Date().toISOString().slice(0, 10), '[]', 'live:fred-csv', '2026-12-15T10:00:00Z', '2026-12-15T10:00:00Z');
  const analysis = await ctx.pipeline.runForCompany('AIR.PA', { horizon: '1M' });
  assert.ok(analysis.forecast.epistemic.faits.some((f) => f.includes('Multi-source price consensus')));
  assert.ok(analysis.forecast.epistemic.faits.some((f) => f.includes('Observed macro regime')));

  // 3 nouveaux outils MCP read:data
  const mcpHealth = await invokeMcpTool({ toolName: 'get_provider_health', args: {}, principal: writer, ctx });
  assert.equal(mcpHealth.total_providers, 31);
  const mcpFeat = await invokeMcpTool({ toolName: 'get_macro_features', args: {}, principal: writer, ctx });
  assert.equal(mcpFeat.regime, 'constructive');
  const mcpCons = await invokeMcpTool({ toolName: 'get_quote_consensus', args: { ticker: 'AIR.PA' }, principal: writer, ctx });
  assert.equal(mcpCons.consensus.length, 1);

  // Utilitaire direct buildProviderHealthSummary
  assert.equal(buildProviderHealthSummary({ db: ctx.db, providers: ctx.providers, ingestion: ctx.ingestion }).total_providers, 31);
});

test('httpCache : single-flight coalescing, retry avec Retry-After, stale-if-error', async () => {
  const { db, close } = makeDb();
  try {
    assert.equal(parseRetryAfterMs('2'), 2000);
    assert.equal(parseRetryAfterMs(''), null);
    assert.equal(parseRetryAfterMs('not-a-date'), null);

    // 1. Single-flight coalescing : 2 appels concurrents -> 1 seul fetch réseau
    let calls = 0;
    const beforeCoalesced = getRuntimeCacheCounters().coalesced_hits;
    const slowFetch = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return new Response('hello-coalesce', { status: 200, headers: { 'content-type': 'text/plain' } });
    };
    const [a, b] = await Promise.all([
      conditionalFetchText({ db, url: 'https://example.test/sf', fetchImpl: slowFetch, ttlMs: 60_000, providerId: 'fred' }),
      conditionalFetchText({ db, url: 'https://example.test/sf', fetchImpl: slowFetch, ttlMs: 60_000, providerId: 'fred' }),
    ]);
    assert.equal(calls, 1);
    assert.equal(a.text, 'hello-coalesce');
    assert.equal(b.text, 'hello-coalesce');
    assert.ok(getRuntimeCacheCounters().coalesced_hits >= beforeCoalesced + 1);

    // 2. Retry borné sur 429 avec Retry-After puis succès 200
    let attempt = 0;
    const beforeRetries = getRuntimeCacheCounters().retries_executed;
    const retryFetch = async () => {
      attempt += 1;
      if (attempt === 1) return new Response('rate limit', { status: 429, headers: { 'retry-after': '0' } });
      return new Response('after-retry', { status: 200 });
    };
    const rRetry = await conditionalFetchText({
      db, url: 'https://example.test/retry', fetchImpl: retryFetch, ttlMs: 0, maxRetries: 1, retryBaseMs: 5, providerId: 'fred',
    });
    assert.equal(attempt, 2);
    assert.equal(rRetry.text, 'after-retry');
    assert.ok(getRuntimeCacheCounters().retries_executed >= beforeRetries + 1);

    // 3. Stale-if-error : cache expiré + erreur 503 -> renvoie le cache périmé mais journalise l'échec
    const staleUrl = 'https://example.test/stale';
    await conditionalFetchText({
      db,
      url: staleUrl,
      fetchImpl: async () => new Response('stale-body', { status: 200 }),
      ttlMs: 60_000,
      providerId: 'eurostat',
    });
    db.prepare('UPDATE http_cache SET expires_at = ? WHERE provider_id = ?').run('2020-01-01T00:00:00.000Z', 'eurostat');
    const beforeStale = getRuntimeCacheCounters().stale_fallbacks;
    const rStale = await conditionalFetchText({
      db,
      url: staleUrl,
      fetchImpl: async () => new Response('down', { status: 503 }),
      ttlMs: 60_000,
      bypassFresh: true,
      maxRetries: 0,
      allowStaleOnError: true,
      providerId: 'eurostat',
    });
    assert.equal(rStale.text, 'stale-body');
    assert.equal(rStale.staleFallback, true);
    assert.ok(getRuntimeCacheCounters().stale_fallbacks >= beforeStale + 1);
  } finally {
    close();
  }
});

test('CircuitBreaker : cooldown Retry-After borné et reset()', () => {
  const b = new CircuitBreaker('test', { failureThreshold: 2, openDurationMs: 1000, maxCooldownMs: 5000 });
  b.recordFailure(new Error('boom'));
  assert.equal(b.canRequest(), true);
  const err429 = Object.assign(new Error('rate limit'), { retryAfterMs: 60_000 });
  b.recordFailure(err429);
  assert.equal(b.canRequest(), false);
  assert.equal(b.status().cooldown_ms, 5000);
  b.reset();
  assert.equal(b.status().state, 'CLOSED');
  assert.equal(b.canRequest(), true);
});

test('quoteRouter : médiane pondérée par fiabilité et détection ratio split / échelle', () => {
  assert.equal(detectScaleRatioHint(100, 50), '2x');
  assert.equal(detectScaleRatioHint(10000, 100), '100x');
  assert.equal(detectScaleRatioHint(105, 100), null);

  const w = computeQuoteConsensus([
    { provider_id: 'alpha', close: 100.0, date: '2026-12-16', currency: 'EUR' },
    { provider_id: 'beta', close: 100.2, date: '2026-12-16', currency: 'EUR' },
    { provider_id: 'gamma', close: 200.0, date: '2026-12-16', currency: 'EUR' },
  ], { outlierBps: 150, sourceWeights: { alpha: 1.0, beta: 0.9, gamma: 0.2 }, today: '2026-12-16' });
  assert.equal(w.weighted, true);
  assert.equal(w.status, 'consensus');
  assert.equal(w.consensus_close, 100);
  assert.ok(w.scale_hints.some((h) => h.provider_id === 'gamma' && h.hint === '2x'));
});

test('live parsers : normalisation sous-unité GBp/GBP Yahoo & devise FMP + SEC ebit_margin_pct', () => {
  const yahooPayload = JSON.stringify({
    chart: {
      result: [{
        meta: { currency: 'GBp', regularMarketPrice: 12345, regularMarketTime: 1765800000 },
        timestamp: [1765800000],
        indicators: { quote: [{ open: [12200], high: [12400], low: [12100], close: [12345], volume: [1000] }] },
      }],
    },
  });
  const yq = parseYahooChart(yahooPayload, 'HSBA.L');
  assert.equal(yq.currency, 'GBP');
  assert.equal(yq.close, 123.45);
  assert.equal(yq.open, 122);

  const fq = parseFmpQuote(JSON.stringify([{ symbol: 'AAPL', price: 195.5, open: 194, dayHigh: 196, dayLow: 193, currency: 'usd', date: '2026-12-16' }]), 'AAPL');
  assert.equal(fq.currency, 'USD');
  assert.equal(fq.close, 195.5);

  const secPayload = {
    facts: {
      'us-gaap': {
        Revenues: { units: { USD: [{ form: '10-K', fy: 2025, fp: 'FY', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-01', val: 1000 }] } },
        OperatingIncomeLoss: { units: { USD: [{ form: '10-K', fy: 2025, fp: 'FY', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-01', val: 250 }] } },
      },
    },
  };
  const secRows = parseSecCompanyFacts(secPayload, 'AAPL');
  assert.equal(secRows.length, 1);
  assert.equal(secRows[0].ebit_margin_pct, 25);
});

test('dataDiagnostics : OHLC, split suspect 2x, staleness et score de préparation', () => {
  const { db, close } = makeDb();
  try {
    db.prepare('INSERT INTO companies (ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
      .run('TEST.PA', 'Test SA', 'Industrie', 'FR', 'EUR', 'test', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    const ins = db.prepare('INSERT INTO quotes_daily (ticker, date, open, high, low, close, volume, source, schema_version, created, updated) VALUES (?, ?, ?, ?, ?, ?, 1000, ?, 1, ?, ?)');
    ins.run('TEST.PA', '2026-12-10', 100, 102, 99, 100, 'test', '2026-12-10T18:00:00Z', '2026-12-10T18:00:00Z');
    ins.run('TEST.PA', '2026-12-11', 50, 49, 51, 50, 'test', '2026-12-11T18:00:00Z', '2026-12-11T18:00:00Z'); // OHLC inversé + drop 50% (ratio 2x)
    const diag = buildDataDiagnostics(db, { now: new Date('2026-12-16T12:00:00Z') });
    assert.equal(diag.summary.watchlist_total, 1);
    assert.equal(diag.summary.tickers_with_ohlc_errors, 1);
    assert.equal(diag.summary.tickers_with_splits, 1);
    assert.equal(diag.tickers[0].ohlc_violations, 1);
    assert.equal(diag.tickers[0].suspected_splits[0].scale_hint, '1/2');
    assert.equal(diag.tickers[0].algo_ready, false);
    assert.ok(diag.tickers[0].readiness_score < 100);
  } finally {
    close();
  }
});
