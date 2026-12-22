import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase, pruneBackups, verifyRestore, SNAPSHOT_PATTERN } from '../src/db/backup.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createAppContext } from '../src/app.js';
import { createAlertRule, listAlertEvents } from '../src/engine/alerts.js';

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Essai de restauration : chemin réel, comptages, schéma attendu, répertoire temporaire nettoyé', async () => {
  const dir = tmpDir('aegis-restoretest-');
  try {
    const db = openDatabase(path.join(dir, 'live.sqlite'));
    migrateUp(db);
    db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c1', 'AAA', 'Alpha', 'T', 'FR', 'EUR', 1, 'fixture:test', 'x', 'x')").run();
    const snapshot = await backupDatabase(db, path.join(dir, 'bk'));
    const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
    const tmpRoot = path.join(dir, 'tmp');
    fs.mkdirSync(tmpRoot);
    const ok = verifyRestore(snapshot.path, { expectedMigrations: versions, tmpRoot });
    assert.equal(ok.restore_tested, true);
    assert.equal(ok.migrations, versions.length);
    assert.ok(ok.tables > 20 && ok.rows >= 1);
    assert.deepEqual(fs.readdirSync(tmpRoot), [], 'aucun résidu temporaire');
    assert.throws(() => verifyRestore(snapshot.path, { expectedMigrations: [...versions, '999_future'], tmpRoot }), /incomplete schema/);
    assert.deepEqual(fs.readdirSync(tmpRoot), [], 'nettoyé aussi en cas d’échec');
    // Snapshot corrompu : refusé par la vérification d'intégrité du chemin de restauration.
    const corrupt = path.join(dir, 'bk', 'corrupt.sqlite');
    fs.writeFileSync(corrupt, Buffer.alloc(8192, 7));
    assert.throws(() => verifyRestore(corrupt, { tmpRoot }));
    // Snapshot vide (aucune table) : refusé.
    const empty = path.join(dir, 'empty.sqlite');
    new DatabaseSync(empty).close();
    assert.throws(() => verifyRestore(empty, { tmpRoot }), /without any table/);
    closeDatabase(db);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Rétention : les plus récents conservés, fichier protégé, .part anciens purgés, fichiers étrangers intacts', () => {
  const dir = tmpDir('aegis-prune-');
  try {
    const names = [];
    for (let day = 1; day <= 6; day += 1) {
      const name = `aegis-2026-12-0${day}T03-00-00-000Z-0000000${day}.sqlite`;
      assert.ok(SNAPSHOT_PATTERN.test(name));
      fs.writeFileSync(path.join(dir, name), 'x');
      names.push(name);
    }
    assert.ok(SNAPSHOT_PATTERN.test('other-2026-11-30T03-00-00-000Z-0a1b2c3d.sqlite'), 'snapshots taken under another prefix stay managed');
    assert.ok(!SNAPSHOT_PATTERN.test('other-manual-copy.sqlite'));
    fs.writeFileSync(path.join(dir, 'notes-operateur.txt'), 'ne pas toucher');
    fs.writeFileSync(path.join(dir, 'aegis-manuel.sqlite'), 'copie manuelle');
    const oldPart = `${names[0]}.part`;
    const freshPart = `${names[1]}.part`;
    fs.writeFileSync(path.join(dir, oldPart), 'x');
    fs.writeFileSync(path.join(dir, freshPart), 'x');
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    fs.utimesSync(path.join(dir, oldPart), twoDaysAgo, twoDaysAgo);

    const report = pruneBackups(dir, { keepLast: 3, protect: path.join(dir, names[0]) });
    assert.deepEqual(report.removed.sort(), [names[1], names[2]].sort(), 'les 3 plus récents + le protégé restent');
    assert.deepEqual(report.removed_partial, [oldPart]);
    assert.equal(report.kept, 4);
    const left = fs.readdirSync(dir).sort();
    for (const keep of [names[0], names[3], names[4], names[5], 'notes-operateur.txt', 'aegis-manuel.sqlite', freshPart]) assert.ok(left.includes(keep), keep);
    assert.deepEqual(pruneBackups(path.join(dir, 'absent')), { kept: 0, removed: [], removed_partial: [] });
    assert.throws(() => pruneBackups(dir, { keepLast: 0 }), RangeError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Job vault_backup : essai de restauration et rétention rapportés ; un échec déclenche l’alerte de santé', async () => {
  const dir = tmpDir('aegis-backupjob-');
  const cfg = { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), sqliteBackupRetention: 2 };
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, backoffMs: [1, 1, 1], configOverrides: cfg });
  try {
    const runs = [];
    for (let i = 0; i < 3; i += 1) runs.push(await ctx.scheduler.runJob('vault_backup'));
    for (const run of runs) {
      assert.equal(run.status, 'ok');
      assert.equal(run.details.database.restore_test.restore_tested, true);
    }
    const sqliteDir = path.join(cfg.vaultBackupDir, 'sqlite');
    assert.equal(fs.readdirSync(sqliteDir).filter((n) => SNAPSHOT_PATTERN.test(n)).length, 2, 'rétention = 2');
    assert.equal(runs[2].details.database.retention.removed.length, 1);
    assert.ok(fs.existsSync(runs[2].details.database.path), 'le snapshot du jour n’est jamais supprimé');

    // Schéma vivant en avance sur le snapshot (migration fantôme) : l'essai de restauration échoue → job en échec → alerte.
    ctx.db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES ('key_ops', 'ops', 'h', '[\"admin:jobs\"]', 1, 'x')").run();
    createAlertRule(ctx.db, 'key_ops', { name: 'Sauvegardes', kind: 'job_health', params: { jobs: ['vault_backup'] } });
    const original = ctx.db.prepare.bind(ctx.db);
    ctx.db.prepare = (sql) => (sql.startsWith('SELECT version FROM schema_migrations')
      ? { all: () => [...original(sql).all(), { version: '999_fantome' }] }
      : original(sql));
    const failed = await ctx.scheduler.runJob('vault_backup');
    ctx.db.prepare = original;
    assert.equal(failed.status, 'failed');
    const [event] = listAlertEvents(ctx.db, 'key_ops').data;
    assert.equal(event.details.job, 'vault_backup');
    const files = fs.readdirSync(sqliteDir);
    assert.equal(files.filter((n) => SNAPSHOT_PATTERN.test(n)).length, 2, 'aucun snapshot antérieur supprimé sur échec');
    assert.equal(files.filter((n) => n.endsWith('.sqlite.restore-failed')).length, 2, 'un snapshot en quarantaine par tentative (retries: 2)');
  } finally {
    ctx.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
