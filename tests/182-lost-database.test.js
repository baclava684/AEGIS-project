import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAppContext } from '../src/app.js';
import { pruneBackups } from '../src/db/backup.js';
import { migrateDown, pendingMigrations } from '../src/db/migrator.js';
import { listSnapshots } from '../src/db/pendingRestore.js';
import { commandCenter } from '../src/routes/command.js';

const home = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-lost-')); return { dir, dbPath: path.join(dir, 'aegis.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups') }; };
const start = ({ dbPath, vaultPath, vaultBackupDir }, extra = {}) => createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true,
  configOverrides: { dbPath, vaultPath, vaultBackupDir, enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true, ...extra } });
const alertsOf = (ctx) => commandCenter(ctx).alerts.filter((a) => a.code === 'data_missing');

/** One backup per day with this number of forecasts, the last one being the most recent. Every backup has the same prices: they come back after a loss. */
function backups(forecasts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-prune-'));
  forecasts.forEach((n, i) => {
    const db = new DatabaseSync(path.join(dir, `aegis-2026-12-${String(i + 1).padStart(2, '0')}T03-00-00-000Z-0000000${i % 10}.sqlite`));
    db.exec(`CREATE TABLE forecasts (id INTEGER); CREATE TABLE quotes_daily (id INTEGER); WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 500) INSERT INTO quotes_daily SELECT x FROM c;`);
    const insert = db.prepare('INSERT INTO forecasts VALUES (?)'); for (let k = 0; k < n; k += 1) insert.run(k); db.close();
  });
  const days = () => fs.readdirSync(dir).filter((name) => name.endsWith('.sqlite')).map((name) => Number(name.slice(14, 16))).sort((a, b) => a - b);
  return { dir, days };
}

test('A database emptied by accident does not end up deleting the last good backup', () => {
  // Three good days, then twenty days on a new database, which slowly fills up.
  const { dir, days } = backups([90, 95, 100, ...Array.from({ length: 20 }, (_, i) => i)]);
  pruneBackups(dir, { keepLast: 14 });
  assert.deepEqual(days(), [3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23], 'the backup of day 3, and the last fourteen');
  pruneBackups(dir, { keepLast: 1 }); assert.deepEqual(days(), [3, 23]);
  fs.rmSync(dir, { recursive: true });
});

test('Without a loss, only the last backups are kept, and an unreadable one protects nothing', () => {
  const { dir, days } = backups([40, 50, 60, 70, 80]); fs.writeFileSync(path.join(dir, 'aegis-2026-12-02T03-00-00-000Z-00000001.sqlite'), 'damaged');
  assert.equal(pruneBackups(dir, { keepLast: 2 }).kept, 2); assert.deepEqual(days(), [4, 5]);
  fs.rmSync(dir, { recursive: true });
  // A few rows less are not a loss: a strategy or an alert that was deleted.
  const small = backups([9, 1, 1]); pruneBackups(small.dir, { keepLast: 1 }); assert.deepEqual(small.days(), [3]); fs.rmSync(small.dir, { recursive: true });
});

test('Reading a backup leaves nothing next to it, and what earlier versions left is removed', async () => {
  const h = home(); const ctx = await start(h); await ctx.scheduler.runJob('vault_backup'); commandCenter(ctx);
  const dir = path.join(h.vaultBackupDir, 'sqlite'); const [snapshot] = fs.readdirSync(dir); assert.equal(fs.readdirSync(dir).length, 1);
  const old = snapshot.replace(/^aegis-\d{4}/, 'aegis-2025');
  for (const [name, content] of [[`${snapshot}-wal`, ''], [`${snapshot}-shm`, 'x'], [`${old}-shm`, 'x'], ['mine-wal', ''], [`${old}-wal`, 'data']]) fs.writeFileSync(path.join(dir, name), content);
  pruneBackups(dir, {});
  assert.deepEqual(fs.readdirSync(dir).sort(), [snapshot, `${old}-shm`, `${old}-wal`, 'mine-wal'].sort(), 'only the empty ones, and only those of a backup');
  ctx.close(); fs.rmSync(h.dir, { recursive: true });
});

test('AEGIS started on an emptied database says so, with the date of the backup', async () => {
  const h = home();
  const first = await start(h); await first.scheduler.runJob('vault_backup');
  assert.deepEqual(alertsOf(first), [], 'nothing to say as long as the database is there'); first.close();
  const [good] = listSnapshots(h);
  // Emptied file: what a power cut or a synchronisation conflict can leave.
  for (const suffix of ['-wal', '-shm']) fs.rmSync(`${h.dbPath}${suffix}`, { force: true });
  fs.writeFileSync(h.dbPath, '');
  const second = await start(h, { seedDemoData: false });
  assert.deepEqual(alertsOf(second), [{ code: 'data_missing', level: 'critical', detail: null, at: good.created_at }]);
  assert.equal(second.db.prepare("SELECT COUNT(*) AS n FROM errors WHERE message = 'A backup holds much more data than the database'").get().n, 1);
  second.close();
  fs.rmSync(h.dir, { recursive: true });
});

test('An update of the database is preceded by a backup, a first start is not', async () => {
  const h = home();
  const first = await start(h); assert.deepEqual(listSnapshots(h), [], 'a new database has nothing to lose');
  const companies = first.db.prepare('SELECT COUNT(*) AS n FROM companies').get().n;
  migrateDown(first.db, 1); const [missing] = pendingMigrations(first.db); assert.ok(missing); first.close();
  const second = await start(h); const snapshots = listSnapshots(h);
  assert.equal(snapshots.length, 1); assert.deepEqual(pendingMigrations(second.db), []); second.close();
  const saved = new DatabaseSync(path.join(h.vaultBackupDir, 'sqlite', snapshots[0].name), { readOnly: true });
  assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM companies').get().n, companies);
  assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM schema_migrations WHERE version = ?').get(missing).n, 0, 'made before the update'); saved.close();
  (await start(h)).close(); assert.equal(listSnapshots(h).length, 1, 'no backup when nothing changes');
  fs.rmSync(h.dir, { recursive: true });
});

test('Without a folder for the backup, the update is done and the missing backup is said', async () => {
  const h = home(); const first = await start(h); migrateDown(first.db, 1); first.close();
  fs.rmSync(h.vaultBackupDir, { recursive: true, force: true }); fs.writeFileSync(h.vaultBackupDir, 'a file where the folder should be');
  const second = await start(h);
  assert.deepEqual(pendingMigrations(second.db), []);
  assert.equal(second.db.prepare("SELECT COUNT(*) AS n FROM errors WHERE message = 'No backup before the update of the database'").get().n, 1);
  second.close(); fs.rmSync(h.dir, { recursive: true });
});

test('Desktop application: a full or unplugged disk is a cause of its own, not a fault of the new version', () => {
  const main = fs.readFileSync(new URL('../desktop/main.js', import.meta.url), 'utf8');
  const causes = [...main.slice(main.indexOf('const CAUSES = ['), main.indexOf('];', main.indexOf('const CAUSES = ['))).matchAll(/\[\/(.+?)\/i, '(cause\.\w+)'\]/g)].map(([, source, cause]) => [new RegExp(source, 'i'), cause]);
  const causeOf = (message) => causes.find(([pattern]) => pattern.test(message))?.[1];
  // Messages of SQLite and of Node, as they are written on a full disk, a damaged file, a locked one and a folder that cannot be written.
  assert.deepEqual(['ERR_SQLITE_ERROR disk I/O error', 'ENOSPC: no space left on device, write', 'file is not a database', 'database is locked', 'EACCES: permission denied'].map(causeOf),
    ['cause.io', 'cause.full', 'cause.corrupt', 'cause.busy', 'cause.denied']);
  assert.equal(causeOf('Cannot read properties of undefined'), undefined, 'a real fault of a version is still one');
});
