import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer, shutdownServer } from '../src/server.js';
import net from 'node:net';
import { OPERATIONS } from '../src/operations/catalogue.js';
import { applyPendingRestore, readPendingRestore, stagePendingRestore } from '../src/db/pendingRestore.js';
import { backupDatabase } from '../src/db/backup.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { I18N_CATALOG } from '../src/web/i18n.js';

const ADMIN = process.env.DEFAULT_ADMIN_API_KEY;

async function withServer(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ops-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    configOverrides: { dbPath: path.join(tmp, 'ops.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'), sessionSecret: 'ops-secret', defaultAdminApiKey: ADMIN },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, { method = 'GET', body, key = ADMIN, headers = {} } = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: await res.json() };
  };
  /** Lance une opération et attend sa fin par l'endpoint de suivi. */
  const run = async (id, body = {}) => {
    const started = await call(`/api/v1/admin/operations/${id}/run`, { method: 'POST', body });
    assert.equal(started.status, 202, JSON.stringify(started.body));
    assert.equal(started.body.run.status, 'running');
    for (let i = 0; i < 600; i += 1) {
      const { body: state } = await call(`/api/v1/admin/operations/runs/${started.body.run.id}`);
      if (state.run.status !== 'running') return state.run;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Opération ${id} non terminée.`);
  };
  try {
    await fn({ ctx, tmp, call, run });
  } finally {
    await ctx.operations?.shutdown();
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('Opérations : catalogue et lancement réservés à l’administrateur, anti-CSRF et confirmation exigés', async () => {
  await withServer(async ({ ctx, call, run }) => {
    assert.equal((await call('/api/v1/admin/operations', { key: null })).status, 401);
    assert.equal((await call('/api/v1/admin/operations/backup/run', { method: 'POST', body: {}, key: null })).status, 401);
    const viewer = ctx.security.createApiKey({ name: 'Lecteur', role: 'viewer' }).key;
    assert.equal((await call('/api/v1/admin/operations', { key: viewer })).status, 403);
    assert.equal((await call('/api/v1/admin/operations/backup/run', { method: 'POST', body: {}, key: viewer })).status, 403);

    const catalogue = await call('/api/v1/admin/operations');
    assert.equal(catalogue.status, 200);
    assert.deepEqual(catalogue.body.operations.map((op) => op.id), OPERATIONS.map((op) => op.id));
    assert.ok(catalogue.body.operations.every((op) => op.last_run === null));
    assert.equal(catalogue.body.operations.find((op) => op.id === 'holiday_purge').destructive, true);

    // Session : écriture refusée sans l'en-tête anti-CSRF.
    const login = await call('/api/v1/auth/login', { method: 'POST', body: { api_key: ADMIN }, key: null, headers: { 'X-Requested-With': 'aegis-spa' } });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const noCsrf = await call('/api/v1/admin/operations/holiday_scan/run', { method: 'POST', body: {}, key: null, headers: { Cookie: cookie } });
    assert.equal(noCsrf.status, 403);
    assert.match(noCsrf.body.error, /X-Requested-With/);

    for (const confirm of [undefined, true, 'backup']) {
      const refused = await call('/api/v1/admin/operations/holiday_purge/run', { method: 'POST', body: { confirm } });
      assert.equal(refused.status, 400);
      assert.equal(refused.body.code, 'confirmation_required');
    }
    // admin:owner pour préparer une restauration.
    const admin = ctx.security.createApiKey({ name: 'Admin', role: 'admin' }, { actor: { scopes: ['admin:owner', 'admin:jobs'] } }).key;
    assert.equal((await call('/api/v1/admin/operations/restore_prepare/run', { method: 'POST', body: { confirm: 'restore_prepare' }, key: admin })).status, 403);

    // Validation stricte des paramètres.
    const invalid = [
      ['retention_report', { params: { older_than_days: 0 } }],
      ['retention_report', { params: { as_of: '2026-02-30' } }],
      ['retention_report', { params: { extra: 1 } }],
      ['bias_audit', { params: { ticker: '--db' } }],
      ['bias_audit', { params: { bars: '7' } }],
      ['discover', { params: { source: 'database' } }],
      ['restore_test', { params: { snapshot: '../ops.db' } }],
      ['import_market', { confirm: 'import_market', params: { payload: [] } }],
    ];
    for (const [id, body] of invalid) assert.equal((await call(`/api/v1/admin/operations/${id}/run`, { method: 'POST', body })).status, 400, id);
    assert.equal((await call('/api/v1/admin/operations/inconnue/run', { method: 'POST', body: {} })).status, 404);
    // Base de démonstration / collecte désactivée : précondition explicite.
    assert.equal((await call('/api/v1/admin/operations/collect/run', { method: 'POST', body: {} })).status, 409);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM operation_runs').get().n, 0, 'aucune exécution créée par un refus');

    const audited = await run('vault_audit');
    assert.equal(audited.status, 'succeeded', audited.error);
    assert.ok(audited.result.metrics.markdown_files > 0);
    const actions = ctx.db.prepare("SELECT action FROM audit_log WHERE resource = 'vault_audit' ORDER BY rowid").all().map((r) => r.action);
    assert.deepEqual(actions, ['operation_run', 'operation_finished']);
  });
});

test('Opérations : verrou par opération, sauvegarde, purge et import exécutés de bout en bout', async () => {
  await withServer(async ({ ctx, tmp, call, run }) => {
    const first = await call('/api/v1/admin/operations/backup/run', { method: 'POST', body: {} });
    assert.equal(first.status, 202);
    const second = await call('/api/v1/admin/operations/backup/run', { method: 'POST', body: {} });
    assert.equal(second.status, 409);
    await ctx.operations.drain();
    const done = (await call(`/api/v1/admin/operations/runs/${first.body.run.id}`)).body.run;
    assert.equal(done.status, 'succeeded', done.error);
    assert.equal(done.result.metrics.restore_tested, true);
    assert.ok(fs.existsSync(path.join(tmp, 'backups', 'sqlite', done.result.metrics.file)));
    const tested = await run('restore_test', { params: { snapshot: done.result.metrics.file } });
    assert.equal(tested.status, 'succeeded', tested.error);

    // Barre fantôme : 1er janvier 2026 (férié à Paris), plate et sans volume.
    ctx.db.prepare(`INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated)
      VALUES ('q_phantom', 'AIR.PA', '2026-01-01', 10, 10, 10, 10, 0, 10, 'test:fixture', 1, '2026-01-02', '2026-01-02')`).run();
    const scan = await run('holiday_scan');
    assert.equal(scan.status, 'succeeded', scan.error);
    assert.ok(scan.result.metrics.phantom_bars >= 1);
    const purge = await run('holiday_purge', { confirm: 'holiday_purge' });
    assert.equal(purge.status, 'succeeded', purge.error);
    assert.equal(purge.result.metrics.deleted, scan.result.metrics.phantom_bars);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM quotes_daily WHERE id = 'q_phantom'").get().n, 0);

    const payload = {
      companies: [{ ticker: 'OPSTEST', name: 'Ops Test', sector: 'Industrie', country: 'FR', currency: 'EUR', source: 'fournisseur:test' }],
      quotes: [{ ticker: 'OPSTEST', date: '2026-03-02', close: 12.5, source: 'fournisseur:test' }],
    };
    const imported = await run('import_market', { confirm: 'import_market', params: { payload } });
    assert.equal(imported.status, 'succeeded', imported.error);
    assert.equal(ctx.db.prepare("SELECT close FROM quotes_daily WHERE ticker = 'OPSTEST'").get().close, 12.5);
    assert.deepEqual(imported.params, { companies: 1, quotes: 1 }, 'le contenu importé n’est pas conservé');

    // Provenance non fiable : le script refuse, l'exécution est en échec avec un message lisible.
    const refused = await run('import_market', { confirm: 'import_market', params: { payload: { companies: [{ ...payload.companies[0], source: 'seed:demo' }] } } });
    assert.equal(refused.status, 'failed');
    assert.match(refused.error, /untrusted source/);

    const retention = await run('retention_report', { params: { older_than_days: 30 } });
    assert.equal(retention.status, 'succeeded', retention.error);
    assert.equal(retention.result.metrics.rows_deleted, 0);

    const last = (await call('/api/v1/admin/operations')).body;
    assert.equal(last.operations.find((op) => op.id === 'import_market').last_run.status, 'failed');
    assert.ok(last.backups.length >= 2);
  });
});

test('Opérations : restauration différée appliquée une seule fois, base précédente conservée', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ops-restore-'));
  const config = { dbPath: path.join(tmp, 'live.db'), vaultBackupDir: path.join(tmp, 'backups') };
  try {
    let db = openDatabase(config.dbPath);
    migrateUp(db);
    db.exec("CREATE TABLE marker (v TEXT); INSERT INTO marker VALUES ('avant')");
    const snapshot = await backupDatabase(db, path.join(config.vaultBackupDir, 'sqlite'));
    db.exec("UPDATE marker SET v = 'après'");
    closeDatabase(db);
    assert.equal(await applyPendingRestore(config), null);
    assert.throws(() => stagePendingRestore(config, '../live.db'), (err) => err.statusCode === 400);
    stagePendingRestore(config, path.basename(snapshot.path), { actor: 'test' });
    assert.equal(readPendingRestore(config).snapshot, path.basename(snapshot.path));
    const outcome = await applyPendingRestore(config);
    assert.equal(outcome.applied, true, outcome.error);
    assert.ok(fs.existsSync(path.join(tmp, outcome.previous)));
    assert.equal(readPendingRestore(config), null);
    assert.equal(await applyPendingRestore(config), null);
    db = openDatabase(config.dbPath);
    assert.equal(db.prepare('SELECT v FROM marker').get().v, 'avant');
    closeDatabase(db);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Arrêt demandé depuis l’application : une connexion ouverte sans requête ne bloque pas la fermeture', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ops-stop-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    configOverrides: { dbPath: path.join(tmp, 'stop.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'), sessionSecret: 'ops-secret' },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const socket = net.connect(server.address().port, '127.0.0.1');
  socket.on('error', () => {});
  try {
    await new Promise((resolve) => socket.once('connect', resolve));
    await shutdownServer(server, ctx, { timeoutMs: 8000 });
    assert.equal(server.listening, false);
  } finally {
    socket.destroy();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Opérations : chaque opération, paramètre et option a son libellé en français et en anglais', () => {
  const keys = [];
  for (const op of OPERATIONS) {
    keys.push(`ops.op.${op.id}.title`, `ops.op.${op.id}.desc`, `ops.group.${op.group}`);
    if (op.destructive) keys.push(`ops.op.${op.id}.confirm`);
    for (const param of op.params) {
      keys.push(`ops.param.${param.name}`);
      for (const option of param.options || []) if (!/^\d+$/.test(option.value)) keys.push(`ops.opt.${option.value}`);
    }
  }
  for (const locale of ['fr-FR', 'en']) assert.deepEqual(keys.filter((k) => !(k in I18N_CATALOG[locale])), [], locale);
});
