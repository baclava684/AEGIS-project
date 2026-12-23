import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { SecurityManager } from '../src/security/auth.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { createLiveAdapters, parseYahooDividends } from '../src/ingestion/live.js';
import { loadConfig } from '../src/config.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer, shutdownServer, startDeferredBootstrap } from '../src/server.js';
import { downFrom } from './helpers/migrations.js';

const logger = { warn() {}, error() {}, info() {} };
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const closeServer = (server) => new Promise((resolve) => server.close(resolve));
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-'));
const gate = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };

async function context(dir, extra = {}) {
  return createAppContext({ startScheduler: false, skipBootstrapSync: true, silentLogs: true,
    configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backup'), enableLlm: false }, ...extra });
}

test('Un Host malformé ne fait pas tomber le serveur et les erreurs 500 ne révèlent pas de secret', async () => {
  const secret = 'secret-path-token';
  const ctx = { config: {}, security: {}, logger, db: { prepare() { throw new Error(secret); } } };
  const server = createHttpServer(ctx); await listen(server);
  try {
    const raw = (host) => new Promise((resolve, reject) => {
      let text = ''; const socket = net.connect(server.address().port, '127.0.0.1', () => socket.write(`GET /sitemap.xml HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
      socket.on('data', (chunk) => { text += chunk; }); socket.on('end', () => resolve(text)); socket.on('error', reject);
    });
    const malformed = await raw('['); assert.match(malformed, /^HTTP\/1\.1 421 /); assert.doesNotMatch(malformed, /secret-path-token/);
    const failing = await raw('localhost'); assert.match(failing, /500 Internal Server Error/); assert.doesNotMatch(failing, /secret-path-token/);
    const res = await fetch(`http://127.0.0.1:${server.address().port}/app.js`); assert.equal(res.status, 200);
  } finally { await closeServer(server); }
});

test('Les fenêtres longues du rate-limit survivent à l’éviction déclenchée par une fenêtre courte', () => {
  const manager = new SecurityManager({ db: {}, sessionSecret: 'test' }); const original = Date.now; const t = original();
  try {
    Date.now = () => t;
    for (let i = 0; i < 10; i++) manager.checkRateLimit('login', { maxRequests: 10, windowMs: 300_000 });
    for (let i = 0; i < 5; i++) manager.checkRateLimit('access', { maxRequests: 5, windowMs: 600_000 });
    for (let i = 0; i < 513; i++) manager.checkRateLimit(`other${i}`, { windowMs: 600_000 });
    Date.now = () => t + 61_000; manager.checkRateLimit('short', { windowMs: 60_000 });
    assert.equal(manager.checkRateLimit('login', { maxRequests: 10, windowMs: 300_000 }).allowed, false);
    assert.equal(manager.checkRateLimit('access', { maxRequests: 5, windowMs: 600_000 }).allowed, false);
    Date.now = () => t + 601_000; assert.equal(manager.checkRateLimit('access', { maxRequests: 5, windowMs: 600_000 }).allowed, true);
  } finally { Date.now = original; }
});

test('Migration Yahoo et ingestion : plusieurs dividendes du même exercice restent distincts et idempotents', () => {
  const db = openDatabase(':memory:');
  try {
    migrateUp(db); migrateDown(db, downFrom('006').length); seedDatabase(db);
    db.prepare("INSERT INTO dividends (id,ticker,fiscal_year,label,amount,ex_date,currency,status,source,created,updated) VALUES ('old','AIR.PA',2020,'Dividende Yahoo',1,'2020-03-01','EUR','unknown','live:yahoo-dividends','x','x')").run();
    migrateUp(db);
    assert.equal(db.prepare("SELECT label FROM dividends WHERE id='old'").get().label, 'Dividende Yahoo');
    const s = new IngestionService({ db, logger });
    const payload = { chart: { result: [{ meta: { currency: 'EUR' }, events: { dividends: {
      a: { date: Date.parse('2020-03-01T00:00:00Z') / 1000, amount: 1 }, b: { date: Date.parse('2020-09-01T00:00:00Z') / 1000, amount: 2 },
    } } }] } };
    const items = parseYahooDividends(payload, 'AIR.PA'); s.persistDividends(items); s.persistDividends(items);
    const rows = db.prepare("SELECT ex_date,amount FROM dividends WHERE ticker='AIR.PA' AND fiscal_year=2020 ORDER BY ex_date").all();
    assert.deepEqual(rows.map((r) => [r.ex_date, r.amount]), [['2020-03-01', 1], ['2020-09-01', 2]]);
    const feed = { ticker: 'AIR.PA', fiscal_year: 2021, label: 'Acompte', currency: 'EUR', source: 'feed:test' };
    s.persistDividends([{ ...feed, ex_date: '2021-03-01', amount: 1 }, { ...feed, ex_date: '2021-09-01', amount: 2 }]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM dividends WHERE ticker='AIR.PA' AND fiscal_year=2021").get().n, 2);
    assert.throws(() => migrateDown(db, downFrom('006').length), /UNIQUE/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM dividends WHERE ticker='AIR.PA' AND fiscal_year=2020").get().n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE version='006_dividend_event_identity'").get().n, 1);
  } finally { closeDatabase(db); }
});

test('Signaux macro : les lectures répétées et redémarrages comparent à la date précédente persistée', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const mk = (date, value) => new IngestionService({ db, logger, adapters: { macro_frankfurter: async () => ({ base: 'EUR', date, rates: { USD: value } }) } });
    await mk('2026-11-30', 1).fetchMacro(); await mk('2026-12-01', 1.1).fetchMacro();
    await mk('2026-12-01', 1.1).fetchMacro();
    const row = db.prepare("SELECT direction,severity FROM macro_signals WHERE period='2026-12-01'").get();
    assert.equal(row.direction, 0.1); assert.equal(row.severity, 0.05);
  } finally { closeDatabase(db); }
});

test('Signaux macro : une période future ou invalide est rejetée (aucune anticipation)', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const mk = (date, value = 1.1) => new IngestionService({ db, logger, adapters: { macro_frankfurter: async () => ({ base: 'EUR', date, rates: { USD: value } }) } });
    const today = new Date().toISOString().slice(0, 10);
    const future = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
    const rejected = await mk(future).fetchMacro();
    assert.equal(rejected.degraded, true);
    assert.deepEqual(rejected.sourcesDown, ['macro_frankfurter']);
    assert.equal(rejected.items.length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM macro_signals').get().c, 0);
    for (const invalid of ['', '2026-13-01', 'hier', null]) {
      const result = await mk(invalid).fetchMacro();
      assert.equal(result.degraded, true, `période ${invalid}`);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM macro_signals').get().c, 0);
    }
    // La date du jour reste acceptée.
    const accepted = await mk(today, 1.2).fetchMacro();
    assert.equal(accepted.degraded, false);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM macro_signals').get().c, 1);
    // `persistMacro` refuse aussi une période non civile, même en appel direct.
    assert.equal(new IngestionService({ db, logger }).persistMacro([{ id: 'x', indicator: 'Taux EUR/USD', value: 1.1, direction: 0, severity: 0.1, period: '2026-02-30' }]), 0);
  } finally { closeDatabase(db); }
});

test('Yahoo : priorité configurée, repli de serveur et dividendes par ticker avec échec partiel', async () => {
  const db = openDatabase(':memory:'); migrateUp(db); seedDatabase(db);
  try {
    const urls = []; const config = { ...loadConfig(), quotesFallbackUrl: 'https://first.test/{ticker}?range=5d', yahooChartUrls: ['https://second.test/{ticker}?range=5d'] };
    const fetchImpl = async (url) => {
      urls.push(url);
      if (url.includes('first.test') || url.includes('ASML.AS')) throw new Error('indisponible');
      return { ok: true, text: async () => JSON.stringify({ chart: { result: [{ meta: { currency: 'EUR' }, timestamp: [1793577600], indicators: { quote: [{ close: [1] }] }, events: { dividends: { a: { date: 1793577600, amount: 1 } } } }] } }) };
    };
    const adapters = createLiveAdapters({ db, config, fetchImpl });
    assert.equal((await adapters.quotes_fallback('AIR.PA')).close, 1);
    assert.ok(urls[0].includes('first.test') && urls[1].includes('second.test'));
    const rows = await adapters.dividends_yahoo(); assert.equal(rows.length, 7); assert.deepEqual(rows.failed_tickers, ['ASML.AS']);
    assert.ok(urls.filter((url) => url.includes('events=div')).every((url) => url.includes('range=5y')));
    const service = new IngestionService({ db, logger, enableLiveFetch: true, adapters, configuredSources: { dividends_feed: false, dividends_yahoo: true } });
    const result = await service.fetchDividends(); assert.equal(result.degraded, true); assert.deepEqual(result.sourcesIncomplete[0].failed_tickers, ['ASML.AS']);
  } finally { closeDatabase(db); }
});

test('Santé : FMP activé uniquement avec clé et résultat via FMP déclaré actif', async () => {
  for (const key of ['', 'fixture-key']) {
    const dir = temp(); const ctx = await context(dir, { configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backup'), enableLiveFetch: true, enableLlm: false, fmpApiKey: key, earningsFeedUrl: '' } });
    try {
      const sources = ctx.ingestion.getSourcesHealth().sources;
      assert.equal(sources.quotes_fmp.status, key ? 'never_run' : 'disabled');
      assert.equal(sources.earnings_feed.status, key ? 'never_run' : 'disabled');
    } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('Bootstrap : scheduler après récupération, échec et arrêt empêchent son démarrage', async () => {
  const delay = gate(); let started = 0;
  const ctx = { config: { enableScheduler: true }, scheduler: { start() { started++; }, stop() {} }, logger };
  const work = startDeferredBootstrap(ctx, async () => delay.promise);
  await Promise.resolve(); assert.equal(ctx.bootstrapStatus, 'starting'); assert.equal(started, 0);
  delay.release(); await work; assert.equal(ctx.bootstrapStatus, 'ready'); assert.equal(started, 1);
  const failed = { config: { enableScheduler: true }, scheduler: { start() { started++; }, stop() {} }, logger };
  await startDeferredBootstrap(failed, async () => { throw new Error('secret'); });
  assert.equal(failed.bootstrapStatus, 'failed'); assert.equal(started, 1);
  const late = gate(); const stopping = { config: { enableScheduler: true }, scheduler: { start() { started++; }, stop() {} }, logger };
  const pending = startDeferredBootstrap(stopping, async () => late.promise); stopping.shuttingDown = true; late.release(); await pending;
  assert.equal(started, 1);
});

test('Arrêt : une requête et un handler en cours finissent avant fermeture de la base', async () => {
  const dir = temp(); const ctx = await context(dir); const server = createHttpServer(ctx); await listen(server);
  const handler = gate(); let closed = false; const oldClose = ctx.close.bind(ctx); ctx.close = () => { closed = true; oldClose(); };
  const work = ctx.scheduler.runJob('healthcheck', { customHandler: async () => { await handler.promise; return { rows: 1 }; } });
  const received = new Promise((resolve) => { server.once('request', resolve); });
  let request; let response; let shutdown; const responseDone = new Promise((resolve, reject) => {
    request = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/v1/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': '2', Connection: 'close' } }, (res) => { response = res; res.resume(); res.on('end', resolve); });
    request.on('error', reject); request.flushHeaders();
  });
  try {
    // No fixed delay: a busy machine could stop the server before the request reaches it (refused connection).
    await received;
    shutdown = shutdownServer(server, ctx, { timeoutMs: 2000 });
    request.end('{}'); // the body arrives once the shutdown has started
    await responseDone; assert.equal(response.statusCode, 401); assert.equal(closed, false);
    handler.release(); await work; await shutdown; assert.equal(closed, true);
  } finally { handler.release(); await shutdown?.catch(() => {}); if (!closed) { await closeServer(server); ctx.close(); } fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Pendant le bootstrap la santé est dégradée et les écritures sont indisponibles', async () => {
  const dir = temp(); const ctx = await context(dir); ctx.config.enableScheduler = false;
  const delay = gate(); const work = startDeferredBootstrap(ctx, async () => delay.promise);
  const server = createHttpServer(ctx); await listen(server);
  try {
    const root = `http://127.0.0.1:${server.address().port}`;
    const health = await (await fetch(`${root}/health`)).json();
    assert.equal(health.bootstrap, 'starting'); assert.notEqual(health.status, 'ok');
    assert.equal((await fetch(`${root}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 503);
    delay.release(); await work;
    assert.equal((await fetch(`${root}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  } finally { delay.release(); await work; await closeServer(server); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Le drain attend aussi le handler réel après son timeout', async () => {
  const dir = temp(); const specs = [{ name: 'healthcheck', schedule: { everyMs: 1000 }, timeoutMs: 20, window: 'test', retries: 1 }];
  const ctx = await context(dir, { schedulerSpecs: specs }); const server = createHttpServer(ctx); await listen(server);
  const handler = gate(); let closed = false; const close = ctx.close.bind(ctx); ctx.close = () => { closed = true; close(); };
  try {
    const result = await ctx.scheduler.runJob('healthcheck', { customHandler: async () => { await handler.promise; return { rows: 1 }; } });
    assert.equal(result.status, 'failed');
    const shutdown = shutdownServer(server, ctx, { timeoutMs: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 30)); assert.equal(closed, false);
    handler.release(); await shutdown; assert.equal(closed, true);
  } finally { handler.release(); if (!closed) { await closeServer(server); ctx.close(); } fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Une réponse Yahoo invalide n’est pas considérée comme une liste vide réussie', () => {
  assert.throws(() => parseYahooDividends({ chart: { result: null } }, 'AIR.PA'), /[Ii]nvalid/);
});

test('Deux dividendes portant le même libellé produisent deux notes vault distinctes', async () => {
  const dir = temp(); const ctx = await context(dir);
  try {
    const base = { ticker: 'AIR.PA', fiscal_year: 2024, label: 'Acompte', currency: 'EUR', source: 'feed:test' };
    ctx.ingestion.persistDividends([{ ...base, ex_date: '2024-03-01', amount: 1 }, { ...base, ex_date: '2024-09-01', amount: 2 }]);
    await ctx.vault.syncAllFromDb(ctx.db);
    const files = fs.readdirSync(path.join(dir, 'vault', '04_Dividendes')).filter((name) => name.includes('AIR.PA--2024-acompte'));
    assert.equal(files.length, 2);
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
