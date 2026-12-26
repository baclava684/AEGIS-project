import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { backupDatabase, pruneBackups } from '../src/db/backup.js';
import { DRIVE_FULL_MESSAGE, driveRoom, freeBytes, isDriveFull } from '../src/db/driveRoom.js';
import { inTransaction } from '../src/db/transaction.js';
import { createHttpServer } from '../src/server.js';
import { STORED_TEXTS } from '../src/storedTexts.js';
import { freshDb } from './helpers/market-fixture.js';

/**
 * AEGIS on a drive that fills up. Nothing was lost, but nothing said why it no longer saved: "cannot rollback - no transaction is active", "sensitive details hidden", while the
 * state of the service stayed as it was, since the failure itself could not be written.
 */
const MB = 1_000_000;
/** Removed with the folder of the run (tests/helpers/test-env.js), once every database is closed: Windows removes no file that is still open. */
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-full-drive-'));
/** The drive announces this room; `refuses`: and writes nothing more. */
function drive(t, freeMb, { refuses = false, blocks = 1e6 } = {}) {
  const real = fs.writeFileSync;
  const mocks = [mock.method(fs, 'statfsSync', () => ({ bsize: 1000, blocks, bavail: freeMb * 1000 }))];
  if (refuses) mocks.push(mock.method(fs, 'writeFileSync', (file, ...rest) => { if (String(file).includes('.aegis-room-')) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); return real(file, ...rest); }));
  const calm = () => mocks.forEach((m) => m.mock.restore()); t.after(calm); return calm;
}
/** SQLite refuses the next page, as when the drive is full. */
const noMorePages = (db) => { db.exec(`PRAGMA max_page_count = ${db.prepare('PRAGMA page_count').get().page_count}`); };
const fillTable = (db) => { const add = db.prepare('INSERT INTO filler (v) VALUES (?)'); for (let i = 0; i < 2000; i += 1) add.run('x'.repeat(4000)); };

test('The real cause is said, not that of the rollback that follows it', () => {
  const db = freshDb(); db.exec('CREATE TABLE filler (v TEXT)'); noMorePages(db);
  assert.throws(() => inTransaction(db, () => fillTable(db)), (err) => isDriveFull(err) && /database or disk is full/.test(err.message));
  assert.equal(db.isTransaction, false); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM filler').get().n, 0, 'nothing written by halves'); db.close();
  for (const err of [Object.assign(new Error('x'), { code: 'ENOSPC' }), Object.assign(new Error('x'), { code: 'EDQUOT' }), new Error('database or disk is full')]) assert.equal(isDriveFull(err), true);
  for (const err of [null, new Error('disk I/O error'), Object.assign(new Error('x'), { code: 'EACCES' }), Object.assign(new Error('x'), { errcode: 5 })]) assert.equal(isDriveFull(err), false);
});

test('No transaction is undone without looking whether SQLite has already done it', () => {
  const root = path.resolve(import.meta.dirname, '../src'); const bare = [];
  for (const file of fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.includes('appClient'))) for (const line of fs.readFileSync(path.join(root, file), 'utf8').split('\n')) if (/exec\(['"`]ROLLBACK/.test(line) && !/isTransaction/.test(line)) bare.push(`${file}: ${line.trim()}`);
  assert.deepEqual(bare, [], 'use rollBack() of src/db/transaction.js');
});

test('Room: enough, little, none, or not known', (t) => {
  const dir = folder(t); const dbPath = path.join(dir, 'a.sqlite'); fs.writeFileSync(dbPath, Buffer.alloc(30 * MB)); const paths = { dbPath, vaultPath: path.join(dir, 'vault/not/yet'), backupDir: path.join(dir, 'copies') };
  const state = (...args) => { const calm = drive(t, ...args); try { return driveRoom(paths); } finally { calm(); } };
  assert.deepEqual(state(500), { state: 'ok', free_mb: 500, needed_mb: 160 }); assert.deepEqual(state(120), { state: 'low', free_mb: 120, needed_mb: 160 });
  assert.equal(state(5).state, 'low', 'a writing still passes'); assert.equal(state(5, { refuses: true }).state, 'full'); assert.equal(state(0, { refuses: true }).state, 'full');
  assert.equal(state(0).state, 'unknown', 'a network drive that announces nothing and takes what it is given'); assert.equal(state(0, { blocks: 0 }).state, 'unknown');
  assert.deepEqual(fs.readdirSync(dir), ['a.sqlite'], 'the trial leaves nothing'); assert.ok(freeBytes(path.join(dir, 'x/y/z')) > 0);
});

test('A backup that would fill the drive is refused beforehand, and one that fails leaves nothing', async (t) => {
  const dir = folder(t); const db = freshDb(); db.exec('CREATE TABLE filler (v TEXT)'); fillTable(db);
  const calm = drive(t, 12); await assert.rejects(backupDatabase(db, dir), (err) => isDriveFull(err) && /^Not enough room on the drive for this copy: \d+ MB to write, 12 MB free\./.test(err.message)); calm();
  assert.deepEqual(fs.readdirSync(dir), []);
  const silent = drive(t, 0); const { path: copy } = await backupDatabase(db, dir); silent(); assert.ok(fs.existsSync(copy), 'no figure to rely on: the copy is tried');
  // Journals left by the versions before this one, a kilobyte at each failure.
  const old = 'aegis-2026-12-01T03-00-00-000Z-0123abcd.sqlite.part-journal'; const recent = 'aegis-2026-12-25T03-00-00-000Z-0123abcd.sqlite.part-journal'; for (const name of [old, recent]) fs.writeFileSync(path.join(dir, name), 'x');
  fs.utimesSync(path.join(dir, old), new Date(Date.now() - 2 * 86_400_000), new Date(Date.now() - 2 * 86_400_000)); assert.deepEqual(pruneBackups(dir).removed_partial, [old]); assert.ok(fs.existsSync(path.join(dir, recent))); db.close();
});

async function service(t) {
  const dir = folder(t); const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, backoffMs: [1, 1, 1], configOverrides: { dbPath: path.join(dir, 'a.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'copies') } });
  const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); t.after(async () => { server.closeAllConnections(); server.close(); await ctx.close(); });
  const { key } = ctx.security.createApiKey({ name: 'x', role: 'owner' }); const base = `http://127.0.0.1:${server.address().port}`;
  const health = async () => (await fetch(`${base}/health`)).json();
  const write = async (n) => { const r = await fetch(`${base}/api/v1/journal`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ title: `Entry number ${n}`, body_md: 'Some words. '.repeat(9000) }) }); return { status: r.status, body: await r.json() }; };
  return { ctx, health, write };
}

test('Service: the state comes from the drive, a refused writing says why, and all starts again with some room', async (t) => {
  const { ctx, health, write } = await service(t); assert.equal((await health()).drive.state, 'ok'); assert.equal((await health()).drive.free_mb, undefined, 'the size of the drive is nobody else\'s business');
  let calm = drive(t, 60); let h = await health(); assert.deepEqual([h.status, h.drive.state, h.drive.free_mb], ['degraded', 'low', 60]);
  const refused = await ctx.scheduler.runJob('vault_backup'); assert.equal(refused.status, 'ok', '60 MB are enough for this small one'); calm();
  calm = drive(t, 1); const failed = await ctx.scheduler.runJob('vault_backup'); assert.equal(failed.status, 'failed'); assert.match(failed.error, /^Not enough room on the drive/); h = await health(); calm();
  assert.deepEqual(h.jobs.vault_backup.reasons, [{ code: 'drive_full' }]); assert.equal(h.jobs.vault_backup.last_error, 'Job error; see the administrator logs.');

  calm = drive(t, 0, { refuses: true }); noMorePages(ctx.db); let answer; for (let i = 0; i < 20 && answer?.status !== 507; i += 1) answer = await write(i);
  assert.deepEqual([answer.status, answer.body], [507, { error: DRIVE_FULL_MESSAGE, code: 'DRIVE_FULL' }]); assert.equal((await health()).drive.state, 'full');
  calm(); ctx.db.exec('PRAGMA max_page_count = 1000000'); assert.equal((await write(99)).status, 201); assert.equal((await health()).drive.state, 'ok');
});

test('The scheduler goes on when it can no longer write that a task failed', async (t) => {
  const { ctx } = await service(t); const { scheduler, db } = ctx; const lost = []; const onLost = (err) => lost.push(err.message); process.on('unhandledRejection', onLost); t.after(() => process.off('unhandledRejection', onLost));
  db.exec('CREATE TABLE filler (v TEXT)'); noMorePages(db); assert.throws(() => fillTable(db), /disk is full/);
  await scheduler.runJob('evaluate_alerts').catch((err) => assert.ok(isDriveFull(err), err.message)); await new Promise((resolve) => { setImmediate(resolve); }); assert.deepEqual(lost, []);
  db.exec('PRAGMA max_page_count = 1000000'); assert.equal((await scheduler.runJob('evaluate_alerts')).status, 'ok');
});

test('Both sentences have their French', () => {
  for (const text of [DRIVE_FULL_MESSAGE, 'Not enough room on the drive for this copy: {0} MB to write, {1} MB free. Free some space, then try again.']) assert.ok(STORED_TEXTS[text], text);
});
