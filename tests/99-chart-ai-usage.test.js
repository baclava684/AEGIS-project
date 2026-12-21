import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { invokeMcpTool } from '../src/mcp/tools.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { sma, ema, rsi, macd, bollinger } from '../src/engine/indicators.js';
import { buildChartSeries, CHART_SESSIONS, INDICATOR_WARMUP_SESSIONS } from '../src/engine/chartSeries.js';
import { LLM_USAGE_PERIODS, periodCutoff, recordLlmCall, summarizeLlmUsage } from '../src/engine/aiUsage.js';
import { createLlmRouter, LLM_PROVIDER_CATALOG } from '../src/engine/llm.js';

// ---------------------------------------------------------------------------
// 1. Indicateurs (clean-room) : valeurs connues, amorçage null, validations.
// ---------------------------------------------------------------------------

test('Indicateurs : SMA/EMA sur série connue, warm-up en null (jamais 0)', () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  // EMA amorcée par la SMA des 3 premières (2), k = 0.5 → ensuite 3 puis 4.
  assert.deepEqual(ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(sma([1, 2], 5), [null, null], 'période plus longue que la série');
  assert.deepEqual(ema([], 5), []);
});

test('Indicateurs : RSI borné 0–100, 100 si aucune baisse, null sans assez de points', () => {
  const up = Array.from({ length: 20 }, (_, i) => 100 + i);
  const rsiUp = rsi(up, 14);
  assert.equal(rsiUp.slice(0, 14).every((v) => v === null), true);
  assert.equal(rsiUp[19], 100, 'série monotone haussière sans aucune baisse → 100');
  const down = Array.from({ length: 20 }, (_, i) => 100 - i);
  assert.equal(rsi(down, 14)[19], 0, 'série monotone baissière sans aucune hausse → 0');
  const mixed = rsi([1, 2, 1.5, 2.2, 1.8, 2.5, 2.1, 2.8, 2.4, 3.0, 2.7, 3.3, 3.0, 3.6, 3.2, 3.9], 14);
  assert.equal(mixed.length, 16);
  assert.equal(typeof mixed[15], 'number');
  assert.ok(mixed[15] > 0 && mixed[15] <= 100);
  assert.deepEqual(rsi([1, 2, 3], 14), [null, null, null]);
});

test('Indicateurs : MACD (fast < slow exigé) et Bollinger sur série constante', () => {
  const constant = new Array(40).fill(50);
  const m = macd(constant, { fast: 3, slow: 6, signal: 3 });
  assert.equal(m.length, 40);
  assert.equal(m[4].macd, null, 'EMA lente amorcée seulement à l’index slow−1 = 5');
  assert.equal(m[5].macd, 0, 'EMA rapide = EMA lente sur constante');
  assert.equal(m[6].signal, null, 'signal amorcé après 3 valeurs MACD (index 7)');
  assert.ok(m[7].signal !== null && m[7].histogram !== null);
  assert.ok(Math.abs(m[7].histogram - (m[7].macd - m[7].signal)) < 1e-9, 'histogramme = MACD − signal');
  assert.equal(m[0].macd, null, 'amorçage en null');
  const b = bollinger(constant, { period: 5, mult: 2 });
  assert.equal(b[4].upper, 50);
  assert.equal(b[4].lower, 50, 'écart-type nul sur constante');
  assert.equal(b[3].middle, null);
  assert.throws(() => macd([1, 2, 3], { fast: 5, slow: 3 }), RangeError);
  assert.throws(() => bollinger([1, 2, 3], { mult: 0 }), RangeError);
});

test('Indicateurs : validations d’entrées (type et période)', () => {
  assert.throws(() => sma('nope', 3), TypeError);
  assert.throws(() => sma([1, null, 3], 2), TypeError, 'null interdit dans les valeurs');
  assert.throws(() => sma([1, 2, 3], 0), TypeError);
  assert.throws(() => sma([1, 2, 3], 2.5), TypeError);
  assert.throws(() => ema([1, 2, 3], -1), TypeError);
  assert.throws(() => rsi([1, 2, 3], 1.5), TypeError);
});

// ---------------------------------------------------------------------------
// 2. Séries de graphique : repli demo explicite, chemin éligible, validations.
// ---------------------------------------------------------------------------

test('ChartSeries : repli démonstration explicite sur base seed + indicateurs alignés', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-chart-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    const out = buildChartSeries(ctx.db, 'air.pa', { sessions: 60 });
    assert.equal(out.mode, 'demo', 'cours seed = démonstration, jamais présentée comme réelle');
    assert.ok(out.sessions > 0 && out.sessions <= 60, 'plafond sessions respecté');
    assert.ok(out.candles.length >= 2);
    const ascending = out.candles.every((c, i) => i === 0 || c.date >= out.candles[i - 1].date);
    assert.ok(ascending, 'ordre chronologique ascendant');
    assert.equal(out.indicators.sma20.length, out.sessions);
    assert.equal(out.indicators.rsi14.length, out.sessions);
    assert.equal(out.indicators.bollinger_upper.length, out.sessions);
    const warmup = out.meta.indicator_warmup_sessions;
    assert.ok(Number.isInteger(warmup) && warmup >= 0 && warmup <= INDICATOR_WARMUP_SESSIONS);
    if (warmup < 19) assert.equal(out.indicators.sma20[18 - warmup], null, 'amorçage MM20 en null');
    else assert.notEqual(out.indicators.sma20[0], null, 'historique antérieur : MM20 renseignée dès la 1re séance');
    assert.ok(out.meta.warnings.some((w) => /démonstration/i.test(w)));
    assert.equal(out.currency, 'EUR');
  } finally { ctx.close(); }
});

test('ChartSeries : deux cours éligibles suffisent à basculer en mode eligible', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-chart2-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    const now = new Date().toISOString();
    const ins = ctx.db.prepare('INSERT OR REPLACE INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)');
    ins.run('q_elig_1', 'AIR.PA', '2026-12-15', 170, 172, 169, 171.5, 1000000, 171.5, 'stooq', now, now);
    ins.run('q_elig_2', 'AIR.PA', '2026-12-16', 171.5, 174, 170.5, 173.2, 1100000, 173.2, 'stooq', now, now);
    const out = buildChartSeries(ctx.db, 'AIR.PA', { sessions: 30 });
    assert.equal(out.mode, 'eligible');
    assert.equal(out.sessions, 2, 'seuls les cours éligibles sont servis');
    assert.deepEqual(out.candles.map((c) => c.date), ['2026-12-15', '2026-12-16']);
    assert.ok(out.meta.excluded_rows > 0, 'les lignes seed écartées sont comptées');
    assert.ok(out.meta.warnings.some((w) => /non éligibles écartés/.test(w)));
  } finally { ctx.close(); }
});

test('ChartSeries : les indicateurs d’une séance ne dépendent pas de la fenêtre affichée (amorçage, ADR-018)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-chart3-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    // 400 séances éligibles déterministes (jeu de test, jamais une donnée applicative).
    const now = new Date().toISOString();
    const ins = ctx.db.prepare('INSERT OR REPLACE INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)');
    const d = new Date('2025-01-01T00:00:00Z');
    let close = 150;
    for (let i = 0; i < 400; i++) {
      d.setUTCDate(d.getUTCDate() + 1);
      if ([0, 6].includes(d.getUTCDay())) { i -= 1; continue; }
      close *= 1 + Math.sin(i / 7) * 0.012 + (i % 5 - 2) * 0.003;
      const day = d.toISOString().slice(0, 10);
      ins.run(`q_warm_${i}`, 'AIR.PA', day, close, close * 1.01, close * 0.99, close, 1e6, close, 'stooq', now, now);
    }
    const short = buildChartSeries(ctx.db, 'AIR.PA', { sessions: 30 });
    const long = buildChartSeries(ctx.db, 'AIR.PA', { sessions: 200 });
    assert.equal(short.mode, 'eligible');
    assert.equal(short.meta.indicator_warmup_sessions, INDICATOR_WARMUP_SESSIONS);
    assert.equal(short.indicators.macd_signal.length, 30);
    assert.ok(!short.meta.warnings.some((w) => /Amorçage partiel/.test(w)));
    const offset = long.sessions - short.sessions;
    for (const key of ['rsi14', 'ema20', 'macd', 'macd_signal', 'sma50']) {
      assert.notEqual(short.indicators[key][0], null, `${key} renseigné dès la 1re séance affichée`);
      for (let i = 0; i < short.sessions; i++) {
        // Écart < 0,1 % (seuil de stabilité de l'audit récursif) ; MACD rapporté au cours car proche de 0.
        const a = short.indicators[key][i];
        const b = long.indicators[key][i + offset];
        const scale = Math.max(Math.abs(b), 0.01 * long.candles[i + offset].close);
        assert.ok(Math.abs(a - b) <= 1e-3 * scale, `${key}[${i}] stable quelle que soit la fenêtre (${a} vs ${b})`);
      }
    }
    const partial = buildChartSeries(ctx.db, 'AIR.PA', { sessions: 300 });
    assert.equal(partial.meta.indicator_warmup_sessions, 100);
    assert.ok(partial.meta.warnings.some((w) => /Amorçage partiel des indicateurs \(100\/150/.test(w)));
  } finally { ctx.close(); }
});

test('ChartSeries : erreurs 400/404 explicites (ticker, sessions, société inconnue)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-chart3-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    assert.throws(() => buildChartSeries(ctx.db, 'bad!ticker', {}), (e) => e.statusCode === 400);
    assert.throws(() => buildChartSeries(ctx.db, '', {}), (e) => e.statusCode === 400);
    assert.throws(() => buildChartSeries(ctx.db, 'AIR.PA', { sessions: CHART_SESSIONS.min - 1 }), (e) => e.statusCode === 400);
    assert.throws(() => buildChartSeries(ctx.db, 'AIR.PA', { sessions: CHART_SESSIONS.max + 1 }), (e) => e.statusCode === 400);
    assert.throws(() => buildChartSeries(ctx.db, 'ZZZ.NOTREAL', {}), (e) => e.statusCode === 404);
  } finally { ctx.close(); }
});

// ---------------------------------------------------------------------------
// 3. Journal d'usage LLM : enregistrement, synthèse, périodes, table absente.
// ---------------------------------------------------------------------------

test('aiUsage : enregistrement puis synthèse today/7d/30d sans secret', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-aiusage-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    assert.equal(recordLlmCall(ctx.db, { provider: 'llm_ovh', model: 'llama-70b', purpose: 'fondamentaux', status: 'ok', latency_ms: 1234, tokens_prompt: 210, tokens_completion: 80, cost_eur: 0 }), true);
    assert.equal(recordLlmCall(ctx.db, { provider: 'llm_kilo', model: 'kilo-auto/free', status: 'weird-status' }), true, 'statut inconnu normalisé en error');
    const today = summarizeLlmUsage(ctx.db, { period: 'today' });
    assert.equal(today.count, 2);
    assert.equal(today.total, 2);
    assert.equal(today.by_status.ok, 1);
    assert.equal(today.by_status.error, 1);
    assert.equal(today.tokens.prompt, 210);
    assert.equal(today.avg_latency_ms, 1234);
    assert.equal(today.cost_eur_total, 0, 'aucun tarif inventé');
    assert.equal(today.by_model[0].count >= 1, true);
    assert.equal(today.by_provider.some((p) => p.provider === 'llm_ovh'), true);
    const week = summarizeLlmUsage(ctx.db, { period: '7d' });
    assert.equal(week.count, 2);
    const thirty = summarizeLlmUsage(ctx.db, { period: '30d' });
    assert.equal(thirty.count, 2);
    // Aucun prompt/message stocké : la table ne contient que des métadonnées.
    const cols = ctx.db.prepare('PRAGMA table_info(llm_calls)').all().map((c) => c.name);
    assert.equal(cols.includes('prompt'), false);
    assert.equal(cols.includes('messages'), false);
    assert.throws(() => periodCutoff('1y'), /Période invalide/);
    const since7 = periodCutoff('7d', new Date('2026-12-17T12:00:00Z'));
    assert.equal(since7, '2026-12-10T12:00:00.000Z');
    const sinceToday = periodCutoff('today', new Date('2026-12-17T12:00:00Z'));
    assert.equal(sinceToday, '2026-12-17T00:00:00.000Z');
    assert.deepEqual([...LLM_USAGE_PERIODS], ['today', '7d', '30d']);
  } finally { ctx.close(); }
});

test('aiUsage : best-effort sur base sans table (aucune exception)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-aiusage-notable-'));
  const dbPath = path.join(tmp, 'fresh.db');
  const db = openDatabase(dbPath);
  try {
    assert.equal(recordLlmCall(db, { provider: 'x', model: 'y', status: 'ok' }), false);
    const summary = summarizeLlmUsage(db, { period: 'today' });
    assert.equal(summary.count, 0);
    assert.equal(summary.table_present, false);
    assert.equal(summary.avg_latency_ms, null);
  } finally { closeDatabase(db); }
});

// ---------------------------------------------------------------------------
// 4. Routeur LLM : le journal reçoit ok / error / degraded, jamais bloquant.
// ---------------------------------------------------------------------------

const okPayload = (narrative = 'ok', tilt = 0.05) => ({
  choices: [{ message: { content: JSON.stringify({ narrative, tilt }) } }],
  usage: { prompt_tokens: 100, completion_tokens: 40 },
});

test('LLM usageRecorder : appel réussi journalisé avec jetons et latence', async () => {
  const entries = [];
  const router = createLlmRouter({
    providers: [LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_ovh')],
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => okPayload() }),
    usageRecorder: (e) => entries.push(e),
  });
  const res = await router.analyzeLayer('fondamentaux', { ticker: 'AIR.PA', label: 'x', direction: 0.1, evidence: [] });
  assert.equal(res.degraded, false);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].status, 'ok');
  assert.equal(entries[0].provider, 'llm_ovh');
  assert.equal(entries[0].purpose, 'fondamentaux');
  assert.equal(entries[0].tokens_prompt, 100);
  assert.equal(entries[0].tokens_completion, 40);
  assert.ok(entries[0].latency_ms >= 0);
  // Cache hit : aucun nouvel enregistrement (pas d'appel fournisseur réel).
  await router.analyzeLayer('fondamentaux', { ticker: 'AIR.PA', label: 'x', direction: 0.1, evidence: [] });
  assert.equal(entries.length, 1, 'le cache ne consomme pas d’appel');
});

test('LLM usageRecorder : échecs journalisés (error par tentative + degraded final)', async () => {
  const entries = [];
  const router = createLlmRouter({
    providers: [
      LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_ovh'),
      LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_kilo'),
    ],
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    usageRecorder: (e) => entries.push(e),
  });
  const res = await router.analyzeLayer('macro', { ticker: 'MC.PA', label: 'x', direction: 0, evidence: [] });
  assert.equal(res.degraded, true);
  // Une entrée par tentative réelle : un 503 est rejoué une fois sur le même fournisseur
  // (politique de reprise du routeur, docs/LLM-ROUTER.md), soit 2 tentatives × 2 fournisseurs.
  assert.deepEqual(entries.map((e) => e.status), ['error', 'error', 'error', 'error', 'degraded']);
  assert.deepEqual(entries.slice(0, 4).map((e) => e.provider), ['llm_ovh', 'llm_ovh', 'llm_kilo', 'llm_kilo']);
  assert.equal(entries[4].provider, 'none');
});

test('LLM usageRecorder : un enregistreur qui lève ne casse jamais l’analyse', async () => {
  const router = createLlmRouter({
    providers: [LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_kilo')],
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => okPayload() }),
    usageRecorder: () => { throw new Error('journal indisponible'); },
  });
  const res = await router.analyzeLayer('secteur', { ticker: 'AIR.PA', label: 'x', direction: 0, evidence: [] });
  assert.equal(res.degraded, false);
  // Sans enregistreur : aucun crash non plus.
  const bare = createLlmRouter({
    providers: [LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_kilo')],
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => okPayload() }),
  });
  assert.equal((await bare.analyzeLayer('news', { ticker: 'AIR.PA', label: 'x', direction: 0, evidence: [] })).degraded, false);
});

// ---------------------------------------------------------------------------
// 5. Routes HTTP + outils MCP.
// ---------------------------------------------------------------------------

test('API : GET /api/v1/charts/{ticker} et /api/v1/ai/usage (200/400/404) + outils MCP', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-chartapi-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const chart = await (await fetch(`${base}/api/v1/charts/AIR.PA?sessions=45`)).json();
    assert.equal(chart.ticker, 'AIR.PA');
    assert.equal(chart.sessions, 45);
    assert.equal(chart.candles.length, 45);
    assert.equal(chart.indicators.sma50.length, 45);
    assert.equal(chart.indicators.macd_signal.length, 45);

    for (const url of [
      '/api/v1/charts/ZZZ.NOTREAL',
      '/api/v1/charts/bad!ticker',
      '/api/v1/charts/AIR.PA?sessions=5',
      '/api/v1/charts/AIR.PA?sessions=999',
      '/api/v1/charts/AIR.PA?sessions=abc',
      '/api/v1/ai/usage?period=1y',
      '/api/v1/ai/usage?bogus=1',
    ]) {
      const res = await fetch(base + url);
      assert.ok(res.status === 400 || res.status === 404, `${url} → ${res.status}`);
    }
    assert.equal((await fetch(`${base}/api/v1/charts/ZZZ.NOTREAL`)).status, 404);

    recordLlmCall(ctx.db, { provider: 'llm_ovh', model: 'llama-70b', status: 'ok', latency_ms: 10, tokens_prompt: 5, tokens_completion: 2 });
    const usage = await (await fetch(`${base}/api/v1/ai/usage`)).json();
    assert.equal(usage.count, 1);
    assert.equal(usage.period, 'today');
    assert.equal(usage.cost_eur_total, 0);
    assert.equal((await fetch(`${base}/api/v1/ai/usage?period=7d`)).status, 200);

    // Outils MCP : lecture autorisée, scope insuffisant refusé, arguments validés.
    const principal = { actor: 'test:reader', scopes: ['read:data'] };
    await assert.rejects(invokeMcpTool({ toolName: 'get_chart_series', args: { ticker: 'AIR.PA' }, principal: null, ctx }), /Scope insuffisant/);
    await assert.rejects(invokeMcpTool({ toolName: 'get_ai_usage', args: {}, principal: null, ctx }), /Scope insuffisant/);
    const series = await invokeMcpTool({ toolName: 'get_chart_series', args: { ticker: 'air.pa', sessions: 30 }, principal, ctx });
    assert.equal(series.ticker, 'AIR.PA');
    assert.equal(series.sessions, 30);
    const aiUsage = await invokeMcpTool({ toolName: 'get_ai_usage', args: { period: '7d' }, principal, ctx });
    assert.equal(aiUsage.count, 1);
    assert.equal(aiUsage.period, '7d');
    await assert.rejects(
      invokeMcpTool({ toolName: 'get_chart_series', args: { ticker: 'AIR.PA', sessions: 5 }, principal, ctx }),
      (e) => e.statusCode === 400,
    );
    await assert.rejects(
      invokeMcpTool({ toolName: 'get_chart_series', args: { ticker: 'AIR.PA', sessions: 'lots' }, principal, ctx }),
      (e) => e.statusCode === 400,
      'sessions non numérique refusé par le schéma',
    );
    await assert.rejects(
      invokeMcpTool({ toolName: 'get_chart_series', args: { ticker: 'NOPE.PA' }, principal, ctx }),
      (e) => e.statusCode === 404,
    );
    // Définitions exposées avec scope read:data.
    const { MCP_TOOL_DEFINITIONS } = await import('../src/mcp/tools.js');
    for (const name of ['get_chart_series', 'get_ai_usage']) {
      const def = MCP_TOOL_DEFINITIONS.find((d) => d.name === name);
      assert.ok(def, `${name} déclaré`);
      assert.equal(def.requiredScope, 'read:data');
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  }
});
