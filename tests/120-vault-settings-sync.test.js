import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { ROOT_DIR, loadConfig, productionConfigErrors } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createHttpServer } from '../src/server.js';
import {
  parseVaultSettingsInput, persistVaultSettings, previewVaultSettings, resolveVaultSettings, validateVaultPath,
} from '../src/vault/settings.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { VaultWatcher, watchedRelPath } from '../src/vault/watcher.js';
import { startFakeObsidianRest } from './helpers/fake-obsidian-rest.js';

const MASTER = crypto.randomBytes(32).toString('base64');

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function baseConfig(tmp, extra = {}) {
  return {
    appEnv: 'development',
    vaultMode: 'auto',
    vaultPath: path.join(tmp, 'vault'),
    vaultBackupDir: path.join(tmp, 'backups'),
    dbPath: path.join(tmp, 'db.sqlite'),
    obsidianRestUrl: '',
    obsidianRestKey: '',
    obsidianRestTlsVerify: true,
    obsidianRestTimeoutMs: 2000,
    vaultSyncIntervalMinutes: 5,
    vaultAutoSync: true,
    vaultWatch: true,
    providerSecretsKey: MASTER,
    ...extra,
  };
}

const notesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter((name) => name.endsWith('.md')).sort() : []);

async function startApp(tmp, { configOverrides = {}, ...options } = {}) {
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    backoffMs: [5, 5, 5],
    vaultWatchDebounceMs: 60,
    configOverrides: {
      dbPath: path.join(tmp, 'db.sqlite'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
      providerSecretsKey: MASTER,
      ...configOverrides,
    },
    ...options,
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = { Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` };
  const call = async (route, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, text, json, headers: res.headers };
  };
  const close = async () => {
    await ctx.vaultSync.close();
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  };
  return { ctx, call, admin, close };
}

/** Waits as long as a busy computer needs. */
async function waitFor(predicate, { timeoutMs = 20_000, stepMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return false;
}

test('Réglages vault : priorité réglage enregistré > configuration serveur, retour par null', () => {
  const tmp = tmpDir('aegis-vset-');
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    const config = baseConfig(tmp, { vaultSyncIntervalMinutes: 7, vaultWatch: false });
    let eff = resolveVaultSettings({ db, config });
    assert.equal(eff.vault_path, config.vaultPath);
    assert.equal(eff.sync_interval_minutes, 7);
    assert.equal(eff.watch_changes, false);
    assert.equal(eff.sources.vault_path, 'server');

    const target = path.join(tmp, 'autre-vault');
    const preview = previewVaultSettings({ db, config, input: { vault_path: target, sync_interval_minutes: 30, watch_changes: true, auto_sync: false } });
    assert.deepEqual(preview.errors, []);
    assert.equal(preview.checks.will_create, true);
    persistVaultSettings({ db, config, preview, actor: 'test' });
    eff = resolveVaultSettings({ db, config });
    assert.equal(eff.vault_path, target);
    assert.equal(eff.sync_interval_minutes, 30);
    assert.equal(eff.auto_sync, false);
    assert.equal(eff.watch_changes, true);
    assert.equal(eff.sources.vault_path, 'app');
    assert.equal(eff.updated_by, 'test');

    // null = retour à la configuration serveur, les autres champs enregistrés restent.
    const back = previewVaultSettings({ db, config, input: { sync_interval_minutes: null } });
    persistVaultSettings({ db, config, preview: back, actor: 'test' });
    eff = resolveVaultSettings({ db, config });
    assert.equal(eff.sync_interval_minutes, 7);
    assert.equal(eff.sources.sync_interval_minutes, 'server');
    assert.equal(eff.vault_path, target);

    assert.throws(() => parseVaultSettingsInput({ sync_interval_minutes: 0 }), /integer between 1 and 1440/);
    assert.throws(() => parseVaultSettingsInput({ sync_interval_minutes: 1441 }), /integer between 1 and 1440/);
    assert.throws(() => parseVaultSettingsInput({ vault_mode: 'ftp' }), /Invalid mode/);
    assert.throws(() => parseVaultSettingsInput({ inconnu: 1 }), /Unknown fields/);
    assert.throws(() => parseVaultSettingsInput({ rest_key: 'a b' }), /without spaces/);
  } finally {
    closeDatabase(db);
  }
});

const SYSTEM_FOLDERS = process.platform === 'win32' ? ['C:\\Windows\\aegis', 'C:\\Program Files', 'c:\\program files (x86)\\Notes'] : ['/etc/aegis', '/usr'];

test('Réglages vault : chemins dangereux refusés (relatif, système, dépôt, sauvegardes, fichier, lien)', () => {
  const tmp = tmpDir('aegis-vpath-');
  const config = baseConfig(tmp);
  const errorsFor = (p) => validateVaultPath(p, { config }).errors;
  assert.match(errorsFor('relatif/vault').join(' '), /absolute/);
  assert.match(errorsFor('/').join(' '), /too broad/);
  for (const folder of SYSTEM_FOLDERS) assert.match(errorsFor(folder).join(' '), /[Ss]ystem/, folder);
  assert.match(errorsFor(ROOT_DIR).join(' '), /repository/);
  assert.match(errorsFor(path.dirname(ROOT_DIR)).join(' '), /repository|too broad/);
  assert.match(errorsFor(path.join(ROOT_DIR, 'src', 'vault')).join(' '), /reserved/);
  assert.match(errorsFor(config.vaultBackupDir).join(' '), /backup/);
  assert.match(errorsFor(path.join(config.vaultBackupDir, 'sous')).join(' '), /backup/);
  assert.match(errorsFor(tmp).join(' '), /backup|SQLite/, 'parent des sauvegardes et de la base refusé');
  const file = path.join(tmp, 'fichier.md');
  fs.writeFileSync(file, 'x');
  assert.match(errorsFor(file).join(' '), /not a folder/);
  const real = path.join(tmp, 'reel');
  fs.mkdirSync(real);
  fs.symlinkSync(real, path.join(tmp, 'lien'), 'junction');
  assert.match(errorsFor(path.join(tmp, 'lien')).join(' '), /symbolic link/);
  const ok = validateVaultPath(path.join(tmp, 'nouveau', 'vault'), { config });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.checks.will_create, true);
  assert.equal(fs.existsSync(path.join(tmp, 'nouveau')), false, 'la validation ne crée rien');
  const home = validateVaultPath('~/aegis-vault-test-inexistant', { config });
  assert.equal(home.path, path.join(os.homedir(), 'aegis-vault-test-inexistant'));
});

test('Watcher : chemins ignorés et anti-rebond (une rafale = un rafraîchissement), fermeture propre', async () => {
  assert.equal(watchedRelPath('.obsidian/workspace.json'), null);
  assert.equal(watchedRelPath('.git/index'), null);
  assert.equal(watchedRelPath('vault_index.json'), null);
  assert.equal(watchedRelPath('.vault.lock'), null);
  assert.equal(watchedRelPath('01_Entreprises/AIR.md.tmp-0a1b2c3d'), null);
  assert.equal(watchedRelPath('14_Attachments/image.png'), null);
  assert.equal(watchedRelPath('01_Entreprises/AIR.md'), '01_Entreprises/AIR.md');
  assert.equal(watchedRelPath(null), '');

  const handle = new EventEmitter();
  let listener = null;
  handle.closed = false;
  handle.close = () => { handle.closed = true; };
  const calls = [];
  const watcher = new VaultWatcher({
    rootPath: os.tmpdir(),
    debounceMs: 40,
    platform: 'linux', // the second look of macOS, one second after the start, has its own test (306)
    watchImpl: (_root, opts, cb) => { assert.equal(opts.recursive, true); assert.equal(opts.persistent, false); listener = cb; return handle; },
    onChange: async (paths) => { calls.push(paths.sort()); return { external: paths.length, rebuilt: true }; },
  });
  watcher.start();
  assert.equal(watcher.status().state, 'watching');
  listener('change', '01_Entreprises/AIR.md');
  listener('change', '01_Entreprises/AIR.md');
  listener('rename', '05_Previsions/F.md');
  listener('change', '.obsidian/app.json');
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(calls, [['01_Entreprises/AIR.md', '05_Previsions/F.md']]);
  assert.equal(watcher.status().refreshes, 1);
  handle.emit('error', Object.assign(new Error('boom'), { code: 'EMFILE' }));
  assert.equal(watcher.status().state, 'error');
  assert.ok(handle.closed);
  await watcher.close();
  assert.equal(watcher.status().state, 'stopped');
});

test('API vault : authentification admin, anti-CSRF par session, clé REST jamais renvoyée', async () => {
  const tmp = tmpDir('aegis-vapi-');
  const app = await startApp(tmp);
  try {
    const { ctx, call, admin } = app;
    assert.equal((await call('/api/v1/admin/vault/settings')).status, 401);
    assert.equal((await call('/api/v1/admin/vault/status')).status, 401);
    assert.equal((await call('/api/v1/admin/vault/sync', { method: 'POST' })).status, 401);
    assert.equal((await call('/api/v1/admin/vault/settings', { method: 'PUT', body: { sync_interval_minutes: 10 } })).status, 401);
    const viewer = ctx.security.createApiKey({ name: 'Lecteur', role: 'viewer' });
    const asViewer = { Authorization: `Bearer ${viewer.key}` };
    assert.equal((await call('/api/v1/admin/vault/settings', { headers: asViewer })).status, 403);
    assert.equal((await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: asViewer, body: { sync_interval_minutes: 10 } })).status, 403);

    // Session : écriture refusée sans l'en-tête anti-CSRF, acceptée avec.
    const login = await call('/api/v1/auth/login', { method: 'POST', body: { api_key: ctx.config.defaultAdminApiKey } });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const noCsrf = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: { Cookie: cookie }, body: { sync_interval_minutes: 10 } });
    assert.equal(noCsrf.status, 403);
    assert.equal(resolveVaultSettings({ db: ctx.db, config: ctx.vaultSync.baseConfig }).sources.sync_interval_minutes, 'server', 'rien enregistré sans CSRF');
    const withCsrf = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: { Cookie: cookie, 'X-Requested-With': 'aegis-spa' }, body: { sync_interval_minutes: 10 } });
    assert.equal(withCsrf.status, 200, withCsrf.text);
    assert.equal(withCsrf.json.settings.sync_interval_minutes, 10);

    // Clé REST : chiffrée en base, jamais renvoyée par l'API.
    const secret = `obsidian-${crypto.randomBytes(12).toString('hex')}`;
    const fake = await startFakeObsidianRest(path.join(tmp, 'remote'), { apiKey: secret });
    try {
      const put = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { vault_mode: 'filesystem', rest_url: fake.baseUrl, rest_key: secret } });
      assert.equal(put.status, 200, put.text);
      assert.equal(put.json.settings.has_rest_key, true);
      assert.ok(!put.text.includes(secret), 'clé absente de la réponse PUT');
      const get = await call('/api/v1/admin/vault/settings', { headers: admin });
      assert.equal(get.json.settings.has_rest_key, true);
      assert.equal(get.json.settings.rest_key_origin, 'app');
      assert.ok(!get.text.includes(secret), 'clé absente de la réponse GET');
      assert.equal(get.json.settings.rest_key, undefined);
      const row = ctx.db.prepare('SELECT * FROM vault_settings WHERE id = 1').get();
      assert.ok(row.rest_key_ciphertext && !JSON.stringify(row).includes(secret), 'jamais en clair en base');
      const audit = ctx.db.prepare("SELECT details_json FROM audit_log WHERE action LIKE 'vault_settings%'").all();
      assert.ok(audit.length >= 2 && !JSON.stringify(audit).includes(secret), 'jamais dans le journal d’audit');

      // Test de connexion REST : succès avec la clé enregistrée, échec avec une mauvaise clé ; rien ne change.
      const before = ctx.db.prepare('SELECT updated_at FROM vault_settings WHERE id = 1').get().updated_at;
      const okTest = await call('/api/v1/admin/vault/settings/test', { method: 'POST', headers: admin, body: { vault_mode: 'rest' } });
      assert.equal(okTest.status, 200, okTest.text);
      assert.equal(okTest.json.ok, true, okTest.text);
      assert.equal(okTest.json.rest.authenticated, true);
      const badTest = await call('/api/v1/admin/vault/settings/test', { method: 'POST', headers: admin, body: { vault_mode: 'rest', rest_key: 'mauvaise-cle-123' } });
      assert.equal(badTest.json.ok, false);
      assert.match(badTest.json.errors.join(' '), /refused/);
      assert.equal(ctx.vault.mode, 'filesystem', 'le test ne reconfigure rien');
      assert.equal(ctx.db.prepare('SELECT updated_at FROM vault_settings WHERE id = 1').get().updated_at, before);

      // Mauvaise clé à l'enregistrement : refusé, configuration inchangée.
      const badPut = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { vault_mode: 'rest', rest_key: 'mauvaise-cle-123' } });
      assert.equal(badPut.status, 400);
      assert.equal(ctx.vault.mode, 'filesystem');

      // Bascule REST à chaud : même instance, écritures dans le vault distant.
      const rest = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { vault_mode: 'rest' } });
      assert.equal(rest.status, 200, rest.text);
      assert.equal(ctx.vault.mode, 'rest');
      assert.equal(rest.json.status.rest_origin, new URL(fake.baseUrl).origin);
      assert.equal(rest.json.status.watcher.state, 'not_applicable');
      assert.ok(fs.existsSync(path.join(tmp, 'remote', 'vault_index.json')));
      assert.equal(ctx.config.obsidianRestKey, secret, 'configuration effective transmise aux scripts lancés depuis l’application');

      // Retour à la configuration serveur.
      const reset = await call('/api/v1/admin/vault/settings', { method: 'DELETE', headers: admin });
      assert.equal(reset.status, 200, reset.text);
      assert.equal(ctx.vault.mode, 'filesystem');
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM vault_settings').get().c, 0);
      assert.equal(reset.json.settings.has_rest_key, false);
    } finally {
      await fake.stop();
    }
  } finally {
    await app.close();
  }
});

test('API vault : chemin invalide refusé, reconfiguration à chaud + synchronisation dans le nouveau vault, intervalle appliqué', async () => {
  const tmp = tmpDir('aegis-vreconf-');
  const app = await startApp(tmp);
  try {
    const { ctx, call, admin } = app;
    const vaultBefore = ctx.vault;
    for (const bad of ['relatif', SYSTEM_FOLDERS[0], ROOT_DIR, path.join(tmp, 'backups')]) {
      const res = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { vault_path: bad } });
      assert.equal(res.status, 400, `${bad} doit être refusé`);
      assert.ok(Array.isArray(res.json.errors) && res.json.errors.length);
    }
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM vault_settings').get().c, 0, 'aucun réglage enregistré après refus');

    const dry = await call('/api/v1/admin/vault/settings/test', { method: 'POST', headers: admin, body: { vault_path: path.join(tmp, 'nouveau-vault') } });
    assert.equal(dry.json.ok, true, dry.text);
    assert.equal(dry.json.checks.will_create, true);
    assert.equal(fs.existsSync(path.join(tmp, 'nouveau-vault')), false, 'test sans écriture');

    const target = path.join(tmp, 'nouveau-vault');
    const res = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { vault_path: target, sync_interval_minutes: 15, auto_sync: true } });
    assert.equal(res.status, 200, res.text);
    assert.equal(ctx.vault, vaultBefore, 'même instance partagée');
    assert.equal(ctx.pipeline.vault, ctx.vault);
    assert.equal(ctx.scheduler.vault, ctx.vault);
    assert.equal(ctx.vault.vaultPath, target);
    assert.equal(res.json.status.path, target);
    assert.equal(res.json.sync.status === 'ok' || res.json.sync.status === 'degraded', true, res.text);
    assert.ok(res.json.sync.rows > 0, 'synchronisation complète immédiate');
    assert.ok(fs.existsSync(path.join(target, 'vault_index.json')));
    assert.ok(fs.readdirSync(path.join(target, '01_Entreprises')).some((f) => f.endsWith('.md')));
    const spec = ctx.scheduler.specs.find((s) => s.name === 'vault_sync');
    assert.equal(spec.schedule.everyMs, 15 * 60_000);
    assert.equal(spec.paused, false);

    const paused = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { auto_sync: false } });
    assert.equal(paused.status, 200, paused.text);
    assert.equal(ctx.scheduler.specs.find((s) => s.name === 'vault_sync').paused, true);
    assert.equal(paused.json.status.auto_sync.enabled, false);

    // Synchroniser maintenant : même travail que npm run vault:sync, journalisé et audité.
    const sync = await call('/api/v1/admin/vault/sync', { method: 'POST', headers: admin });
    assert.equal(sync.status, 200, sync.text);
    assert.ok(['ok', 'degraded'].includes(sync.json.sync.status));
    assert.ok(sync.json.status.last_full_sync);
    assert.equal(sync.json.status.last_full_sync.trigger, 'manual');
    assert.ok(ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'vault_sync_now'").get().c >= 1);
    assert.ok(ctx.db.prepare("SELECT COUNT(*) AS c FROM job_runs WHERE job = 'vault_sync'").get().c >= 2);
    const status = await call('/api/v1/admin/vault/status', { headers: admin });
    assert.equal(status.status, 200);
    assert.equal(status.json.mode, 'filesystem');
    assert.equal(status.json.pending_writes, 0);
    assert.ok(status.json.last_sync);
  } finally {
    await app.close();
  }
});

test('Surveillance : une note créée dans Obsidian entre dans l’index et le contexte, sans toucher aux blocs HUMAN', async () => {
  const tmp = tmpDir('aegis-vwatch-');
  const app = await startApp(tmp);
  try {
    const { ctx } = app;
    await ctx.vault.syncAllFromDb(ctx.db);
    ctx.vaultSync.start();
    assert.equal(ctx.vaultSync.status().watcher.state, 'watching');
    const ticker = ctx.db.prepare('SELECT ticker FROM companies ORDER BY ticker LIMIT 1').get().ticker;
    const human = 'Note humaine écrite dans Obsidian — ne jamais réécrire.';
    const rel = path.join('00_Inbox', 'note-humaine.md');
    fs.writeFileSync(path.join(ctx.vault.vaultPath, rel), `---\nid: humain_test_note\ntype: lesson\nticker: ${ticker}\n---\n## Notes\n<!-- HUMAN:START -->\n${human}\n<!-- HUMAN:END -->\n`);
    const indexed = await waitFor(async () => {
      const idx = JSON.parse(fs.readFileSync(path.join(ctx.vault.vaultPath, 'vault_index.json'), 'utf8'));
      return Boolean(idx.entries.humain_test_note);
    });
    assert.ok(indexed, 'index reconstruit après la modification externe');
    const context = await ctx.vault.getCompanyContext(ticker);
    assert.ok(context.lessons.some((n) => n.human_notes === human), 'contexte : la note humaine est visible');
    assert.match(fs.readFileSync(path.join(ctx.vault.vaultPath, rel), 'utf8'), new RegExp(human));
    const watcher = ctx.vaultSync.status().watcher;
    assert.ok(watcher.refreshes >= 1);
    // La reconstruction invalide l'intégrité : un contrôle en lecture seule suit (sinon /health resterait dégradé).
    assert.ok(await waitFor(() => ctx.vault.getStatus().integrity !== 'unchecked'), 'intégrité recontrôlée après la modification externe');
    await ctx.vaultSync.close();
    assert.equal(ctx.vaultSync.status().watcher.state, 'stopped');
  } finally {
    await app.close();
  }
});

test('Réglages vault au démarrage : réglage enregistré prioritaire sur .env, repli si inutilisable', async () => {
  const tmp = tmpDir('aegis-vboot-');
  const target = path.join(tmp, 'vault-enregistre');
  const db = openDatabase(path.join(tmp, 'db.sqlite'));
  try {
    migrateUp(db);
    const config = baseConfig(tmp);
    persistVaultSettings({ db, config, preview: previewVaultSettings({ db, config, input: { vault_path: target, sync_interval_minutes: 42 } }), actor: 'test' });
  } finally { closeDatabase(db); }
  const app = await startApp(tmp);
  try {
    assert.equal(app.ctx.vault.vaultPath, target);
    assert.equal(app.ctx.config.vaultPath, target);
    assert.equal(app.ctx.scheduler.specs.find((s) => s.name === 'vault_sync').schedule.everyMs, 42 * 60_000);
  } finally {
    await app.close();
  }
  // Clé REST enregistrée mais clé maîtresse changée : repli sur la configuration serveur, erreur visible.
  const db2 = openDatabase(path.join(tmp, 'db.sqlite'));
  try {
    const config = baseConfig(tmp);
    persistVaultSettings({ db: db2, config, preview: previewVaultSettings({ db: db2, config, input: { vault_mode: 'rest', rest_url: 'https://127.0.0.1:27124', rest_key: 'cle-rest-test-123', vault_path: null } }), actor: 'test' });
  } finally { closeDatabase(db2); }
  const app2 = await startApp(tmp, { configOverrides: { providerSecretsKey: crypto.randomBytes(32).toString('base64') } });
  try {
    assert.equal(app2.ctx.vault.mode, 'filesystem');
    assert.match(app2.ctx.vaultSync.status().last_error, /[Uu]nreadable|[Uu]nusable/);
  } finally {
    await app2.close();
  }
  // Clé lisible mais Obsidian fermé au démarrage : l'application démarre sans les notes et garde ses réglages, sans rien écrire
  // ailleurs ; quand Obsidian s'ouvre, la synchronisation suivante les écrit au bon endroit.
  const gone = await startFakeObsidianRest(path.join(tmp, 'gone'), { apiKey: 'cle-rest-test-123' });
  const goneUrl = gone.baseUrl;
  await gone.stop();
  const db3 = openDatabase(path.join(tmp, 'db.sqlite'));
  try {
    const config = baseConfig(tmp);
    persistVaultSettings({ db: db3, config, preview: previewVaultSettings({ db: db3, config, input: { rest_url: goneUrl, rest_key: 'cle-rest-test-123' } }), actor: 'test' });
  } finally { closeDatabase(db3); }
  const app3 = await startApp(tmp);
  try {
    assert.equal(app3.ctx.vault.mode, 'rest');
    const status = app3.ctx.vaultSync.status();
    assert.equal(status.fallback_to_server_config, false);
    assert.match(status.last_error, /^Obsidian does not answer: open it/);
    assert.equal(status.auto_sync.interval_minutes, 42);
    const elsewhere = notesIn(path.join(tmp, 'vault'));
    assert.equal((await app3.ctx.scheduler.runJob('vault_sync')).status, 'failed');
    const opened = await startFakeObsidianRest(path.join(tmp, 'gone'), { apiKey: 'cle-rest-test-123', port: Number(new URL(goneUrl).port) });
    try {
      assert.equal((await app3.ctx.scheduler.runJob('vault_sync')).status, 'ok');
      assert.ok(notesIn(path.join(tmp, 'gone')).some((name) => name.includes('01_Entreprises')), 'the notes are in Obsidian');
      assert.deepEqual(notesIn(path.join(tmp, 'vault')), elsewhere, 'and nowhere else');
    } finally { await opened.stop(); }
  } finally {
    await app3.close();
  }
});

const commitCount = (root) => Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root, stdio: 'pipe' }).toString().trim());

test('Historique Git : aucun dépôt créé sans accord, `on` initialise, `off` ne commite plus, dépôt existant alimenté', async () => {
  const tmp = tmpDir('aegis-vgit-');
  try {
    const root = path.join(tmp, 'vault');
    const gitDir = path.join(root, '.git');
    const vault = new ObsidianVaultClient({ vaultPath: root });
    await vault.ensureStructure();
    fs.writeFileSync(path.join(root, '00_Inbox', 'a.md'), 'un');

    assert.deepEqual(await vault.gitBackup(), { committed: false, files: 0, skipped: 'consent_required' });
    assert.equal(fs.existsSync(gitDir), false);

    vault.reconfigure({ vaultPath: root, gitBackupMode: 'off' });
    assert.deepEqual(await vault.gitBackup(), { committed: false, files: 0, skipped: 'disabled' });
    assert.equal(fs.existsSync(gitDir), false);

    vault.reconfigure({ vaultPath: root, gitBackupMode: 'on' });
    const first = await vault.gitBackup();
    assert.equal(first.committed, true);
    assert.ok(first.files > 0 && fs.existsSync(gitDir));
    assert.equal(commitCount(root), 1);

    fs.writeFileSync(path.join(root, '00_Inbox', 'b.md'), 'deux');
    vault.reconfigure({ vaultPath: root, gitBackupMode: 'off' });
    assert.deepEqual(await vault.gitBackup(), { committed: false, files: 0, skipped: 'disabled' });
    assert.equal(commitCount(root), 1);

    vault.reconfigure({ vaultPath: root, gitBackupMode: 'ask' });
    assert.equal((await vault.gitBackup()).committed, true);
    assert.equal(commitCount(root), 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Historique Git : priorité réglage > VAULT_GIT_BACKUP > ask, valeurs refusées, accord lié au dossier', () => {
  const tmp = tmpDir('aegis-vgitset-');
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    const resolve = (config) => resolveVaultSettings({ db, config });
    assert.equal(resolve(baseConfig(tmp)).git_backup, 'ask');
    assert.equal(resolve(baseConfig(tmp, { vaultGitBackup: 'n-importe-quoi' })).git_backup, 'ask', 'valeur inconnue : on demande');
    const config = baseConfig(tmp, { vaultGitBackup: 'off' });
    assert.equal(resolve(config).git_backup, 'off');
    assert.equal(resolve(config).sources.git_backup, 'server');
    const save = (input) => persistVaultSettings({ db, config, preview: previewVaultSettings({ db, config, input }), actor: 'test' });
    save({ git_backup: 'on' });
    assert.equal(resolve(config).git_backup, 'on');
    assert.equal(resolve(config).sources.git_backup, 'app');
    save({ sync_interval_minutes: 9 });
    assert.equal(resolve(config).git_backup, 'on', 'conservé tant que le dossier ne change pas');
    save({ vault_path: path.join(tmp, 'autre') });
    assert.equal(resolve(config).git_backup, 'off', 'accord à redonner pour un autre dossier');
    assert.equal(resolve(config).sources.git_backup, 'server');
    save({ vault_path: path.join(tmp, 'troisieme'), git_backup: 'on' });
    assert.equal(resolve(config).git_backup, 'on', 'accord redonné avec le nouveau dossier');
    save({ git_backup: null });
    assert.equal(resolve(config).git_backup, 'off');
    for (const bad of ['yes', 'ON', '', true, 1]) assert.throws(() => parseVaultSettingsInput({ git_backup: bad }), /ask, on or off/);
    assert.throws(() => db.prepare("UPDATE vault_settings SET git_backup = 'oui'").run(), /CHECK/);
    assert.ok(productionConfigErrors(loadConfig({ appEnv: 'production', vaultGitBackup: 'oui' })).some((m) => /VAULT_GIT_BACKUP/.test(m)));
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('API vault : accord Git demandé, état exposé, synchronisation et sauvegarde de nuit sans échec', async () => {
  const tmp = tmpDir('aegis-vgitapi-');
  const app = await startApp(tmp);
  try {
    const { ctx, call, admin } = app;
    const gitDir = path.join(ctx.vault.vaultPath, '.git');
    const status = async () => (await call('/api/v1/admin/vault/status', { headers: admin })).json;
    const put = (body) => call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body });
    const sync = () => call('/api/v1/admin/vault/sync', { method: 'POST', headers: admin });

    let state = await status();
    assert.deepEqual([state.git_backup, state.git_backup_source, state.git_repository, state.git_consent_required], ['ask', 'server', false, true]);

    const asked = await sync();
    assert.equal(asked.status, 200, asked.text);
    assert.equal(asked.json.sync.details.git.skipped, 'consent_required');
    assert.equal(asked.json.sync.status, 'ok', 'un accord attendu n’est pas un échec');
    const night = await ctx.scheduler.runJob('vault_backup');
    assert.equal(night.status, 'ok');
    assert.equal(night.details.git.skipped, 'consent_required');
    assert.equal(fs.existsSync(gitDir), false);

    const bad = await put({ git_backup: 'toujours' });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /ask, on or off/);

    const declined = await put({ git_backup: 'off' });
    assert.equal(declined.status, 200, declined.text);
    assert.equal(declined.json.settings.git_backup, 'off');
    assert.equal(declined.json.settings.sources.git_backup, 'app');
    assert.equal(declined.json.status.git_consent_required, false);
    const nightOff = await ctx.scheduler.runJob('vault_backup');
    assert.equal(nightOff.status, 'ok');
    assert.equal(nightOff.details.git.skipped, 'disabled');
    assert.equal(fs.existsSync(gitDir), false);

    const enabled = await put({ git_backup: 'on' });
    assert.equal(enabled.status, 200, enabled.text);
    assert.equal(enabled.json.sync.details.git.committed, true, 'première version enregistrée dès l’accord');
    assert.equal(enabled.json.status.git_repository, true);
    assert.equal(enabled.json.status.git_consent_required, false);
    assert.ok(fs.existsSync(gitDir));

    // Changement de dossier : le nouvel emplacement redemande l'accord.
    const moved = await put({ vault_path: path.join(tmp, 'vault-2') });
    assert.equal(moved.status, 200, moved.text);
    state = await status();
    assert.deepEqual([state.git_backup, state.git_repository, state.git_consent_required], ['ask', false, true]);
    await sync();
    assert.equal(fs.existsSync(path.join(tmp, 'vault-2', '.git')), false);
  } finally {
    await app.close();
  }
});
