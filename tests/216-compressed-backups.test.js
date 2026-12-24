import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { backupDatabase, compressBackups, lastBeforeLoss, pruneBackups, snapshotNames } from '../src/db/backup.js';
import { compressOlder, readNote } from '../src/db/compressedCopy.js';
import { closeDatabase, openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { applyPendingRestore, listSnapshots, snapshotDir, stagePendingRestore } from '../src/db/pendingRestore.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Five nights of backups of a real schema; the user writes one more message each day. */
async function nights(t, n = 5) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-gz-'));
  const config = { dbPath: path.join(home, 'aegis.db'), vaultBackupDir: path.join(home, 'backups') };
  const db = openDatabase(config.dbPath);
  migrateUp(db);
  db.exec("INSERT INTO assistant_conversations VALUES ('c', 'k', 't', 'x', 'x')");
  const add = db.prepare("INSERT INTO assistant_messages (id, conversation_id, role, content, created_at) VALUES (?, 'c', 'user', ?, 'x')");
  const originals = {};
  for (let i = 1; i <= n; i += 1) {
    for (let k = 0; k < 20; k += 1) add.run(`m${i}_${k}`, `day ${i} é ${'text '.repeat(200)}`);
    const { path: file } = await backupDatabase(db, snapshotDir(config), { now: new Date(`2026-03-0${i}T02:00:00Z`) });
    fs.utimesSync(file, new Date(`2026-03-0${i}T02:00:01Z`), new Date(`2026-03-0${i}T02:00:01Z`));
    originals[path.basename(file)] = fs.readFileSync(file);
  }
  t.after(() => { if (db.isOpen) closeDatabase(db); fs.rmSync(home, { recursive: true, force: true }); });
  return { home, config, db, dir: snapshotDir(config), originals };
}
const days = (names) => names.map((name) => `${name.slice(14, 16)}${name.endsWith('.gz') ? ' gz' : ''}`);

test('Backups: all but the two last become ordinary .gz files with the same bytes and the same date', async (t) => {
  const { dir, config, originals } = await nights(t);
  const result = await compressBackups(dir);
  assert.deepEqual([result.compressed, result.failed], [3, undefined]);
  assert.deepEqual(days(snapshotNames(dir)), ['05', '04', '03 gz', '02 gz', '01 gz']);
  assert.equal(fs.readdirSync(dir).length, 5, 'nothing else is left');
  let freed = 0;
  for (const { name, bytes, created_at: at } of listSnapshots(config)) {
    const original = originals[name.replace(/\.gz$/, '')];
    const stored = fs.readFileSync(path.join(dir, name));
    assert.ok((name.endsWith('.gz') ? zlib.gunzipSync(stored) : stored).equals(original), name);
    assert.equal(at, `2026-03-${name.slice(14, 16)}T02:00:01.000Z`);
    freed += original.length - bytes;
  }
  assert.ok(result.freed_bytes === freed && freed > 0);
  assert.deepEqual((await compressBackups(dir)).compressed, 0, 'nothing to do the next time');
});

test('Backups: a copy that cannot be compressed, or that must wait, stays as it is', async (t) => {
  const { dir, originals } = await nights(t, 4);
  assert.equal((await compressBackups(dir, { budgetMs: -1 })).compressed, 0, 'no time left tonight');
  const { failed } = await compressOlder(dir, snapshotNames(dir), { ownRows: () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } });
  assert.deepEqual(failed, { name: snapshotNames(dir).at(-1), error: 'ENOSPC' });
  const zipped = `${snapshotNames(dir).at(-1)}.gz.part`;
  fs.writeFileSync(path.join(dir, zipped), 'left by a power cut');
  for (const [name, bytes] of Object.entries(originals)) assert.ok(fs.readFileSync(path.join(dir, name)).equals(bytes), name);
  assert.equal((await compressBackups(dir)).compressed, 2);
  fs.writeFileSync(path.join(dir, zipped), 'x'); fs.utimesSync(path.join(dir, zipped), 1, 1);
  assert.deepEqual(pruneBackups(dir).removed_partial, [zipped]);
});

test('Restore: a compressed backup is restored, even when it was chosen before the night that compressed it', async (t) => {
  const { dir, config, db, home } = await nights(t);
  closeDatabase(db);
  const oldest = snapshotNames(dir).at(-1);
  stagePendingRestore(config, oldest, { actor: 'test' });
  await compressBackups(dir);
  const outcome = await applyPendingRestore(config);
  assert.deepEqual([outcome.applied, outcome.error], [true, null]);
  const restored = openDatabase(config.dbPath);
  assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM assistant_messages').get().n, 20);
  closeDatabase(restored);
  assert.deepEqual(fs.readdirSync(home).filter((name) => name.startsWith('aegis-')), [], 'no temporary file left');
});

test('Restore: a damaged compressed backup is refused, and the database stays', async (t) => {
  const { dir, config, db } = await nights(t);
  closeDatabase(db);
  await compressBackups(dir);
  const name = snapshotNames(dir).at(-1);
  const bytes = fs.readFileSync(path.join(dir, name));
  bytes[bytes.length >> 1] ^= 0xff;
  fs.writeFileSync(path.join(dir, name), bytes);
  const before = fs.readFileSync(config.dbPath);
  stagePendingRestore(config, name);
  const outcome = await applyPendingRestore(config);
  assert.equal(outcome.applied, false);
  assert.ok(outcome.error);
  assert.ok(fs.readFileSync(config.dbPath).equals(before));
});

test('After a loss: the good backup is found and kept from what its compressed file says of itself', async (t) => {
  const { dir, config } = await nights(t);
  await compressBackups(dir);
  assert.deepEqual(snapshotNames(dir).slice(2).map((name) => readNote(path.join(dir, name))), [{ own_rows: 60 }, { own_rows: 40 }, { own_rows: 20 }]);
  assert.equal(readNote(path.join(dir, snapshotNames(dir)[0])), null, 'not a compressed copy');
  const compressed = listSnapshots(config).slice(2);
  assert.equal(lastBeforeLoss(dir, compressed, 0).name, compressed[0].name);
  assert.equal(lastBeforeLoss(dir, compressed, 40), null);
});

test('Trial of a compressed backup from the command line', async (t) => {
  const { dir } = await nights(t, 3);
  await compressBackups(dir);
  const file = path.join(dir, snapshotNames(dir).at(-1));
  assert.match(file, /\.gz$/);
  const result = JSON.parse(execFileSync(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts', 'db-verify-backup.js'), file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  assert.equal(result.restore_tested, true);
  assert.ok(result.rows > 20);
});
