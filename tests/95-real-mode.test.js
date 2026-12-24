import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createAppContext } from '../src/app.js';
import { buildHealthPayload } from '../src/server.js';
import { countDemoRows } from '../src/db/demoData.js';
import { INITIAL_LOAD_JOBS, initializeRealWorkspace, needsInitialLoad, readWatchlist, runInitialLoad } from '../src/db/realWorkspace.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { parseYahooHistory, persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { daysAgo } from './helpers/days.js';

const logger = { info() {}, warn() {}, error() {} };
const YAHOO = fs.readFileSync(new URL('./fixtures/yahoo-chart-mcpa-1mo.json', import.meta.url), 'utf8');
const AFTER_CLOSE = new Date('2026-12-17T19:00:00Z');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-real-')); }

test('Mode réel : base vide → liste de suivi déclarée, clé propriétaire, aucune donnée de démonstration', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const res = initializeRealWorkspace(db, { adminApiKey: ['valeur', 'factice', 'de', 'test'].join('-') });
    assert.equal(res.companies, 8);
    assert.equal(countDemoRows(db), 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies WHERE id IS NULL').get().n, 0, 'identifiant toujours renseigné');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM companies WHERE source = 'user:watchlist' AND market_cap IS NULL AND employees IS NULL").get().n, 8, 'identités seulement');
    for (const table of ['quotes_daily', 'dividends', 'earnings', 'news', 'forecasts', 'macro_signals']) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, `${table} vide : aucune valeur inventée`);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM layer_weights').get().n, 7);
    assert.equal(db.prepare("SELECT role FROM api_keys WHERE id = 'key_default_admin'").get().role, 'owner');
    assert.equal(needsInitialLoad(db), true);
    initializeRealWorkspace(db, { adminApiKey: 'autre' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 8, 'idempotent');
  } finally { closeDatabase(db); }
});

test('Mode réel : liste de suivi invalide refusée (jamais complétée)', () => {
  const dir = tmpDir();
  const write = (doc) => { const f = path.join(dir, `w${Math.random()}.json`); fs.writeFileSync(f, JSON.stringify(doc)); return f; };
  const ok = { ticker: 'MC.PA', name: 'LVMH', isin: 'FR0000121014', sector: 'Luxe', country: 'FR', currency: 'EUR' };
  assert.equal(readWatchlist(write({ companies: [ok] })).length, 1);
  assert.throws(() => readWatchlist(write({ companies: [] })), /empty/);
  assert.throws(() => readWatchlist(write([ok, ok])), /[Dd]uplicate/);
  assert.throws(() => readWatchlist(write([{ ...ok, isin: 'XX' }])), /[Ii]nvalid ISIN/);
  assert.throws(() => readWatchlist(write([{ ...ok, sector: '' }])), /sector missing/);
});

test('Mode réel : application démarrée sans démo ; santé sans données fictives', async () => {
  const dir = tmpDir();
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(dir, 'r.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, seedDemoData: false, enableLlm: false, enableScheduler: false },
  });
  try {
    assert.equal(countDemoRows(ctx.db), 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 8);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM weekly_reports').get().n, 0, 'pas de rapport vide avant toute donnée');
    assert.equal(buildHealthPayload(ctx).demo_data, false);
  } finally { ctx.close(); }
});

test('Première collecte : jobs enchaînés, échec isolé, jobs absents ignorés', async () => {
  const calls = [];
  const scheduler = {
    handlers: Object.fromEntries(INITIAL_LOAD_JOBS.filter((j) => j !== 'ingest_news_gdelt').map((j) => [j, true])),
    async runJob(name) {
      calls.push(name);
      if (name === 'ingest_macro_series') throw new Error('réseau');
      return { status: 'ok', rows: 1 };
    },
  };
  const steps = [];
  const summary = await runInitialLoad(scheduler, { logger, onStep: (s) => steps.push(s.job) });
  assert.ok(!calls.includes('ingest_news_gdelt'));
  assert.equal(calls.at(-1), 'weekly_report');
  assert.equal(summary.find((s) => s.job === 'ingest_macro_series').status, 'failed');
  assert.equal(summary.find((s) => s.job === 'forecast_run').status, 'ok', 'un échec n’arrête pas les suivants');
  assert.deepEqual(steps, calls);
});

test('Santé : dernier contact réel restauré depuis job_runs après redémarrage (sources en échec exclues)', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const now = new Date('2026-12-17T20:00:00Z');
    const ins = db.prepare("INSERT INTO job_runs (id, job, started_at, ended_at, status, attempt, rows, details_json) VALUES (?, ?, ?, ?, ?, 1, 1, ?)");
    ins.run('r1', 'ingest_macro', '2026-12-17T18:00:00Z', '2026-12-17T18:00:05Z', 'ok', JSON.stringify({ sources_down: ['macro_ecb_fx'] }));
    ins.run('r2', 'ingest_regulatory', '2026-12-01T18:00:00Z', '2026-12-01T18:00:05Z', 'ok', '{}'); // trop ancien
    const adapters = { macro_ecb_fx: async () => ({}), macro_frankfurter: async () => ({}), regulatory_amf: async () => ({}) };
    const svc = new IngestionService({ db, logger, adapters, enableLiveFetch: true, configuredSources: {} });
    assert.equal(svc.restoreSourceState({ now }), 1);
    const health = svc.getSourcesHealth();
    assert.equal(health.sources.macro_frankfurter.last_success_at, '2026-12-17T18:00:05Z');
    assert.equal(health.sources.macro_frankfurter.status, 'ok');
    assert.equal(health.sources.macro_ecb_fx.last_success_at, null, 'source en échec lors du run : non restaurée');
    assert.equal(health.sources.regulatory_amf.last_success_at, null, 'au-delà de 7 jours : non restaurée');
  } finally { closeDatabase(db); }
});

test('Fondamentaux : persistance ESEF, échec isolé, dépôts connus non retéléchargés', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    initializeRealWorkspace(db, {});
    const row = { id: 'earn_OR.PA_FY2025', ticker: 'OR.PA', period: 'FY2025', date_publication: '2026-03-18', revenue: 44052000000, revenue_est: null, eps: 11.48, eps_est: null,
      guidance: null, fcf: null, net_debt: null, per: null, ebit_margin_pct: 19.04, source: 'live:esef:EUR:529900JI1GG6F7RKVI53-2025-12-31-ESEF-FR-0' };
    const svc = new IngestionService({ db, logger, adapters: { fundamentals_esef: async () => ({ rows: [row], failed: ['MC.PA:index'], skipped: 1, downloads: 1 }) } });
    const r = await svc.fetchFundamentals();
    assert.equal(r.written, 1);
    assert.equal(r.degraded, true);
    assert.deepEqual(r.failed, ['MC.PA:index']);
    assert.equal(db.prepare("SELECT revenue FROM earnings WHERE ticker = 'OR.PA'").get().revenue, 44052000000);
  } finally { closeDatabase(db); }
});

test('Pipeline réel : rendement 12 mois calculé, croissance déclarée sans consensus, référence attestée', async () => {
  const dir = tmpDir();
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(dir, 'p.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, seedDemoData: false, enableLlm: false, enableScheduler: false },
  });
  try {
    const { bars } = parseYahooHistory(YAHOO, 'MC.PA', { now: AFTER_CLOSE });
    persistQuoteHistory(ctx.db, bars, { now: AFTER_CLOSE });
    const now = new Date().toISOString();
    const div = ctx.db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, pay_date, currency, status, source, schema_version, created, updated)
      VALUES (?, 'MC.PA', ?, 'Dividende', ?, NULL, NULL, ?, NULL, 'EUR', 'paid', 'live:yahoo-dividends', 1, ?, ?)`);
    div.run('d1', 2026, 7.5, daysAgo(240), now, now);
    div.run('d2', 2026, 5.5, daysAgo(23), now, now);
    const earn = ctx.db.prepare(`INSERT INTO earnings (id, ticker, period, date_publication, revenue, eps, ebit_margin_pct, source, schema_version, created, updated)
      VALUES (?, 'MC.PA', ?, ?, ?, ?, NULL, 'live:esef:EUR:test', 1, ?, ?)`);
    earn.run('e1', 'FY2023', '2024-04-02', 86153000000, 30.34, now, now);
    earn.run('e2', 'FY2024', '2025-03-25', 84683000000, 25.13, now, now);
    const res = await ctx.pipeline.runForCompany('MC.PA');
    const drivers = res.forecast.drivers;
    const dividend = drivers.find((d) => d.layer === 'dividendes');
    assert.ok(dividend, 'couche dividendes présente');
    assert.match(dividend.label, /computed on trailing 12 months \(2 ex-dividend date/);
    const fundamentals = drivers.find((d) => d.layer === 'fondamentaux');
    assert.match(fundamentals.label, /reported growth: revenue -1\.7%, EPS -17\.2%/);
    assert.match(fundamentals.label, /Md EUR|N\/A/);
    assert.ok(fundamentals.direction < 0, 'baisse déclarée → direction négative');
    assert.ok(!res.forecast.missing_layers.includes('cours_reference_non_atteste'), 'référence attestée');
    assert.ok(res.forecast.missing_layers.includes('secteur'), 'secteur listé (ADR-013)');
  } finally { ctx.close(); }
});

test('Coffre : indicateurs macro d’un même thème et actualités homonymes sans collision ni écrasement', async () => {
  const dir = tmpDir();
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(dir, 'v.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, seedDemoData: false, enableLlm: false, enableScheduler: false },
  });
  try {
    const now = new Date().toISOString();
    const macro = ctx.db.prepare(`INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
      VALUES (?, 'Change et liquidité', ?, ?, 'rate', ?, 0, 5, 0, '[]', 'live:ecb-exr', 1, ?, ?)`);
    macro.run('m1', 'Taux EUR/USD', 1.07, '2026-12-14', now, now);
    macro.run('m2', 'Taux EUR/USD', 1.0733, '2026-12-15', now, now);
    macro.run('m3', 'Taux EUR/CHF', 0.9321, '2026-12-15', now, now);
    const title = 'Décision relative à des modifications des règles de fonctionnement du marché réglementé Euronext Paris, version longue';
    const news = ctx.db.prepare(`INSERT INTO news (id, date, title, source, url, summary, sentiment, tickers_json, sectors_json, impact, regulation, schema_version, created, updated)
      VALUES (?, '2026-07-24', ?, 'AMF — actualités', NULL, ?, 0, '[]', '[]', 'faible', 1, 1, ?, ?)`);
    news.run('news_aaaa1111', `${title} A`, title, now, now);
    news.run('news_bbbb2222', `${title} B`, title, now, now);
    await ctx.vault.syncAllFromDb(ctx.db);
    const macroDir = fs.readdirSync(path.join(dir, 'vault')).find((d) => d.startsWith('08_'));
    const macroNotes = fs.readdirSync(path.join(dir, 'vault', macroDir)).filter((f) => f.startsWith('MACRO--'));
    assert.deepEqual(macroNotes.sort(), ['MACRO--taux-eur-chf.md', 'MACRO--taux-eur-usd.md']);
    assert.match(fs.readFileSync(path.join(dir, 'vault', macroDir, 'MACRO--taux-eur-usd.md'), 'utf8'), /1\.0733/, 'dernière période');
    const newsDir = fs.readdirSync(path.join(dir, 'vault')).find((d) => d.startsWith('09_'));
    const newsNotes = fs.readdirSync(path.join(dir, 'vault', newsDir)).filter((f) => f.startsWith('NEWS--2026-07-24'));
    assert.equal(newsNotes.length, 2, 'deux notes distinctes');
    await ctx.vault.syncAllFromDb(ctx.db);
    assert.equal(fs.readdirSync(path.join(dir, 'vault', newsDir)).filter((f) => f.startsWith('NEWS--2026-07-24')).length, 2, 'idempotent');
  } finally { ctx.close(); }
});
