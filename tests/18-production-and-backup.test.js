import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { importMarketData } from '../src/db/importMarketData.js';
import { backupDatabase, restoreDatabase } from '../src/db/backup.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer, buildHealthPayload } from '../src/server.js';
import { loadConfig, productionConfigErrors } from '../src/config.js';
import { startFakeObsidianRest } from './helpers/fake-obsidian-rest.js';

function validProduction(tmp) {
  return {
    appEnv: 'production', sessionSecret: crypto.randomBytes(32).toString('hex'),
    defaultAdminApiKey: crypto.randomBytes(32).toString('hex'), cookieSecure: true, requireAuthForWrites: true,
    dbPath: path.join(tmp, 'prod.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'),
    vaultMode: 'filesystem', obsidianRestUrl: '', obsidianRestKey: '', obsidianRestTlsVerify: true,
    enableLiveFetch: false, enableScheduler: true, siteUrl: 'https://aegis.example',
  };
}
const contextOptions = (configOverrides) => ({ configOverrides, startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true });

test('Production : configuration dangereuse refusée ; pas de seed et révocation persistante de la clé initiale', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-prod-'));
  try {
    const cfg = validProduction(tmp);
    assert.deepEqual(productionConfigErrors(loadConfig(cfg)), []);
    const unsafe = productionConfigErrors(loadConfig({ ...cfg, sessionSecret: 'court', defaultAdminApiKey: 'mrd_dev_admin_key_replace_in_prod',
      cookieSecure: false, requireAuthForWrites: false, vaultMode: 'rest', obsidianRestUrl: 'http://insecure.test', obsidianRestKey: 'x', obsidianRestTlsVerify: false }));
    assert.ok(unsafe.some((e) => e.includes('SESSION_SECRET')));
    assert.ok(unsafe.some((e) => e.includes('DEFAULT_ADMIN_API_KEY')));
    assert.ok(unsafe.some((e) => e.includes('COOKIE_SECURE')));
    assert.ok(unsafe.some((e) => e.includes('REQUIRE_AUTH')));
    assert.ok(unsafe.some((e) => e.includes('HTTPS')));
    assert.ok(productionConfigErrors(loadConfig({ ...cfg, vaultBackupDir: path.join(cfg.vaultPath, 'sauvegardes') })).length);
    assert.ok(productionConfigErrors(loadConfig({ ...cfg, enableLiveFetch: true, quotesPrimaryUrl: 'http://insecure.test' })).some((e) => e.includes('QUOTES_PRIMARY_URL')));
    assert.ok(productionConfigErrors(loadConfig({ ...cfg, discordBotToken: 'token-de-test', discordApiBase: 'https://imitation.test/api' })).some((e) => e.includes('discord.com')));
    // URL publique obligatoire et en HTTPS en production (sitemap, canonical, JSON-LD).
    assert.ok(productionConfigErrors(loadConfig({ ...cfg, siteUrl: '' })).some((e) => e.includes('SITE_URL')));
    assert.ok(productionConfigErrors(loadConfig({ ...cfg, siteUrl: 'http://insecure.test' })).some((e) => e.includes('SITE_URL')));
    assert.ok(!productionConfigErrors(loadConfig(cfg)).some((e) => e.includes('SITE_URL')));
    await assert.rejects(createAppContext(contextOptions({ ...cfg, cookieSecure: false })), /Production configuration refused/);
    assert.equal(fs.existsSync(cfg.dbPath), false, 'refus avant ouverture de la base');

    let ctx = await createAppContext(contextOptions(cfg));
    // Liste de suivi déclarée (config/watchlist.json) : identités seulement, aucune valeur de marché ni démo.
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 8);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM companies WHERE source <> 'user:watchlist' OR market_cap IS NOT NULL").get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM quotes_daily').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM layer_weights').get().n, 7);
    assert.ok(ctx.security.verifyApiKey(cfg.defaultAdminApiKey));
    const keyId = ctx.security.verifyApiKey(cfg.defaultAdminApiKey).id;
    assert.equal(ctx.security.revokeApiKey(keyId), true);
    ctx.close();
    ctx = await createAppContext(contextOptions(cfg));
    try {
      assert.equal(ctx.security.verifyApiKey(cfg.defaultAdminApiKey), null, 'une révocation ne doit pas être annulée au redémarrage');
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM api_keys').get().n, 1);
      const health = buildHealthPayload(ctx);
      assert.equal(health.scheduler, 'stopped'); assert.equal(health.status, 'degraded');
    } finally { ctx.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Production : une ancienne base de démonstration est refusée même si les sociétés et cours ont été retirés', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-prod-demo-'));
  try {
    const cfg = validProduction(tmp);
    const db = openDatabase(cfg.dbPath);
    migrateUp(db); seedDatabase(db, { adminApiKey: cfg.defaultAdminApiKey });
    db.prepare('DELETE FROM companies').run(); // laisse notamment paramètres et contributeurs seed
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM layer_weights WHERE source LIKE 'seed:%'").get().n);
    closeDatabase(db);
    await assert.rejects(createAppContext(contextOptions(cfg)), /demo database/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('SQLite WAL : sauvegarde cohérente pendant écriture, permissions, corruption et restauration hors service', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-backup-wal-'));
  let db;
  try {
    const active = path.join(tmp, 'active.sqlite');
    db = openDatabase(active);
    db.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, value TEXT NOT NULL); INSERT INTO item VALUES (1, \'avant sauvegarde\');');
    assert.ok(fs.existsSync(`${active}-wal`), 'le WAL doit être actif pendant le snapshot');
    const first = await backupDatabase(db, path.join(tmp, 'backups'));
    db.exec("INSERT INTO item VALUES (2, 'après sauvegarde');");
    const second = await backupDatabase(db, path.join(tmp, 'backups'));
    assert.notEqual(first.path, second.path);
    if (process.platform !== 'win32') assert.equal(fs.statSync(first.path).mode & 0o777, 0o600); // Windows: the rights of the folder of the person
    const snap = openDatabase(first.path);
    assert.equal(snap.prepare('SELECT COUNT(*) AS n FROM item').get().n, 1);
    assert.equal(snap.prepare('SELECT value FROM item WHERE id=1').get().value, 'avant sauvegarde');
    closeDatabase(snap);

    assert.throws(() => restoreDatabase(first.path, active), /--force/);
    assert.throws(() => restoreDatabase(first.path, active, { overwrite: true }), /WAL\/SHM/);
    closeDatabase(db); db = null;
    const restored = restoreDatabase(first.path, active, { overwrite: true });
    assert.ok(restored.previous && fs.existsSync(restored.previous));
    if (process.platform !== 'win32') assert.equal(fs.statSync(restored.previous).mode & 0o777, 0o600); // Windows: the rights of the folder of the person
    const check = openDatabase(active);
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM item').get().n, 1);
    closeDatabase(check);
    const old = openDatabase(restored.previous);
    assert.equal(old.prepare('SELECT COUNT(*) AS n FROM item').get().n, 2);
    closeDatabase(old);
    const corrupt = path.join(tmp, 'corrupt.sqlite'); fs.writeFileSync(corrupt, 'ceci ne constitue pas une base SQLite');
    assert.throws(() => restoreDatabase(corrupt, path.join(tmp, 'new.sqlite')));
    assert.equal(fs.existsSync(path.join(tmp, 'new.sqlite')), false);
    assert.throws(() => restoreDatabase(first.path, first.path), /must differ/);
  } finally { if (db) closeDatabase(db); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Job de sauvegarde : snapshots SQLite et vault distincts, sans .git ni verrou, et signalement REST dégradé', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-job-backup-'));
  const cfg = { dbPath: path.join(tmp, 'local.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'), vaultGitBackup: 'on' };
  let ctx;
  let fake;
  try {
    ctx = await createAppContext({ ...contextOptions(cfg), backoffMs: [1, 1, 1] });
    await ctx.vault.upsertNote({ id: 'human_backup', type: 'news', filename: 'human.md', autoBody: '# Sauvegarde' });
    const a = await ctx.scheduler.runJob('vault_backup');
    const b = await ctx.scheduler.runJob('vault_backup');
    assert.equal(a.status, 'ok'); assert.equal(b.status, 'ok');
    assert.notEqual(a.details.database.path, b.details.database.path); assert.notEqual(a.details.vault.path, b.details.vault.path);
    assert.ok(fs.existsSync(path.join(a.details.vault.path, '09_Actualites', 'human.md')));
    assert.equal(fs.existsSync(path.join(a.details.vault.path, '.git')), false);
    assert.equal(fs.existsSync(path.join(a.details.vault.path, '.vault.lock')), false);
    const backup = openDatabase(a.details.database.path);
    assert.equal(backup.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 8); closeDatabase(backup);
    ctx.close(); ctx = null;

    fake = await startFakeObsidianRest(path.join(tmp, 'remote'));
    const restCfg = { dbPath: path.join(tmp, 'rest.sqlite'), vaultPath: path.join(tmp, 'unused'), vaultBackupDir: path.join(tmp, 'backups-rest'),
      vaultMode: 'rest', obsidianRestUrl: fake.baseUrl, obsidianRestKey: fake.apiKey };
    ctx = await createAppContext({ ...contextOptions(restCfg), backoffMs: [1, 1, 1] });
    const rest = await ctx.scheduler.runJob('vault_backup');
    assert.equal(rest.status, 'degraded'); assert.equal(rest.details.vault.skipped, 'rest');
    assert.ok(fs.existsSync(rest.details.database.path));
    assert.ok(buildHealthPayload(ctx).jobs_with_issues.includes('vault_backup'));
  } finally {
    if (ctx) ctx.close();
    if (fake) await fake.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Santé : sources non vérifiées, job en échec et URL/jetons masqués dans la réponse publique', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sante-secrets-'));
  const secret = 'secret-test-qui-ne-doit-pas-sortir';
  let ctx; let server;
  try {
    ctx = await createAppContext({ ...contextOptions({ dbPath: path.join(tmp, 'health.sqlite'), vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'), enableLiveFetch: true }),
      adapters: {
        quotes_primary: async () => { throw new Error(`https://exemple.test/?token=${secret}`); },
        quotes_fallback: async (ticker) => ({ ticker, date: new Date().toISOString().slice(0, 10), close: 100, source: 'fixture:cours' }),
      },
      configuredSources: {
        quotes_primary: true, quotes_fallback: true, quotes_fmp: false,
        news_rss_1: false, news_rss_2: false, news_rss_3: false,
        dividends_feed: false, dividends_yahoo: false, earnings_feed: false, macro_frankfurter: false,
      } });
    const initial = ctx.ingestion.getSourcesHealth();
    assert.equal(initial.sources.quotes_primary.status, 'never_run');
    assert.equal(initial.sources.news_rss_1.status, 'disabled');
    assert.equal(initial.sources.macro_frankfurter.status, 'disabled');
    await ctx.ingestion.fetchQuote('AIR.PA', { forceRefresh: true });
    await ctx.scheduler.runJob('healthcheck', { customHandler: async () => { throw new Error(`https://job.test/?token=${secret}`); } });
    server = createHttpServer(ctx);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/health`);
    const text = await response.text();
    const health = JSON.parse(text);
    assert.equal(health.status, 'degraded');
    assert.ok(health.jobs_with_issues.includes('healthcheck'));
    assert.equal(health.jobs.healthcheck.last_status, 'failed');
    assert.ok(health.sources.sourcesDown.includes('quotes_primary'));
    assert.doesNotMatch(text, new RegExp(secret));
    assert.equal(health.vault.path, undefined, 'le chemin interne n’est pas exposé publiquement');
    const ingestLogs = ctx.db.prepare("SELECT context_json FROM errors WHERE job='ingest_quotes'").all();
    assert.ok(ingestLogs.length); assert.ok(ingestLogs.every((row) => !row.context_json.includes(secret)));
    const jobErrors = ctx.db.prepare("SELECT error FROM job_runs WHERE job='healthcheck'").all();
    const jobLogs = ctx.db.prepare("SELECT context_json FROM errors WHERE job='healthcheck'").all();
    assert.ok(jobErrors.length && jobLogs.length);
    assert.ok([...jobErrors.map((row) => row.error), ...jobLogs.map((row) => row.context_json)].every((text) => !text.includes(secret)));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (ctx) ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Configuration : HOST par défaut en boucle locale (127.0.0.1) et SITE_URL vide hors production', () => {
  const savedHost = process.env.HOST;
  const savedSite = process.env.SITE_URL;
  delete process.env.HOST;
  delete process.env.SITE_URL;
  try {
    const cfg = loadConfig();
    assert.equal(cfg.host, '127.0.0.1', 'le serveur ne doit pas écouter sur toutes les interfaces par défaut');
    assert.equal(cfg.siteUrl, '', 'sans SITE_URL, pas d’URL publique prétendue');
  } finally {
    if (savedHost === undefined) delete process.env.HOST; else process.env.HOST = savedHost;
    if (savedSite === undefined) delete process.env.SITE_URL; else process.env.SITE_URL = savedSite;
  }
});

test('Diagnostic opérateur : aucune base créée et aucun secret exposé sans configuration réelle', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ops-check-'));
  try {
    const secret = 'jeton-confidentiel-de-test';
    const dbPath = path.join(tmp, 'absente.sqlite');
    const run = spawnSync(process.execPath, ['scripts/check-readiness.js'], { cwd: process.cwd(), encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'development', DB_PATH: dbPath, OBSIDIAN_VAULT_PATH: path.join(tmp, 'absent-vault'),
        VAULT_BACKUP_DIR: path.join(tmp, 'absent-backup'), OBSIDIAN_REST_URL: `https://example.test/?token=${secret}`, OBSIDIAN_REST_KEY: secret } });
    assert.equal(run.status, 1);
    const report = JSON.parse(run.stdout);
    assert.equal(report.status, 'non_pret');
    assert.ok(report.issues.some((issue) => issue.includes('Network checks not run')));
    assert.ok(!run.stdout.includes(secret) && !run.stderr.includes(secret));
    assert.equal(fs.existsSync(dbPath), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Production : provenance legacy incertaine bloquante même sans données de démonstration', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-prod-legacy-'));
  try {
    const cfg = validProduction(tmp);
    const db = openDatabase(cfg.dbPath);
    migrateUp(db);
    importMarketData(db, { companies: [{ ticker: 'AIR.PA', name: 'Airbus', sector: 'Industrie', country: 'FR', currency: 'EUR', source: 'fixture:réelle' }], quotes: [] });
    db.prepare(`INSERT INTO earnings (id,ticker,period,date_publication,revenue,source,created,updated)
      VALUES ('earn_incertain','AIR.PA','2026-Q4','2026-11-30',123456,'unverified:legacy / Fournisseur autorisé',
      '2026-12-02T10:00:00Z','2026-12-02T10:00:00Z')`).run();
    closeDatabase(db);
    await assert.rejects(createAppContext(contextOptions(cfg)), /historical provenance to verify/);
    const verify = openDatabase(cfg.dbPath);
    assert.equal(verify.prepare("SELECT revenue FROM earnings WHERE id='earn_incertain'").get().revenue, 123456);
    assert.equal(verify.prepare("SELECT source FROM earnings WHERE id='earn_incertain'").get().source, 'unverified:legacy / Fournisseur autorisé');
    closeDatabase(verify);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
