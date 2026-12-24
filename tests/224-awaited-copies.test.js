import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { backupDatabase } from '../src/db/backup.js';
import { applyPendingRestore, cancelPendingRestore, listSnapshots, snapshotDir, stagePendingRestore } from '../src/db/pendingRestore.js';

async function app(t, overrides = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-awaited-'));
  const configOverrides = { dbPath: path.join(home, 'aegis.db'), vaultPath: path.join(home, 'drive', 'notes'), vaultBackupDir: path.join(home, 'backups'), enableLiveFetch: false, seedDemoData: false,
    vaultAutoRelocate: false, ...overrides };
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides });
  t.after(() => { try { ctx.close(); } catch { /* closed by the test */ } fs.rmSync(home, { recursive: true, force: true }); });
  return { ctx, home, notes: configOverrides.vaultPath };
}

test('Restoring: the backup chosen for the next start is kept by the nights that pass before it', async (t) => {
  const { ctx } = await app(t, { sqliteBackupRetention: 2 });
  for (let day = 1; day <= 4; day += 1) await backupDatabase(ctx.db, snapshotDir(ctx.config), { now: new Date(`2026-03-0${day}T02:00:00Z`) });
  const names = () => listSnapshots(ctx.config).map((copy) => copy.name.replace(/\.gz$/, ''));
  const oldest = names().at(-1);
  stagePendingRestore(ctx.config, oldest, { actor: 'test' });
  for (let night = 0; night < 2; night += 1) assert.notEqual((await ctx.scheduler.runJob('vault_backup')).status, 'failed');
  assert.ok(names().includes(oldest), 'kept, compressed or not');
  assert.equal(names().length, 3, 'the two last ones and the one that is awaited');
  ctx.close();
  assert.deepEqual([(await applyPendingRestore(ctx.config)).applied], [true]);
});

test('Restoring: once the request is cancelled, the backup follows the ordinary rule again', async (t) => {
  const { ctx } = await app(t, { sqliteBackupRetention: 2 });
  for (let day = 1; day <= 4; day += 1) await backupDatabase(ctx.db, snapshotDir(ctx.config), { now: new Date(`2026-03-0${day}T02:00:00Z`) });
  stagePendingRestore(ctx.config, listSnapshots(ctx.config).at(-1).name);
  cancelPendingRestore(ctx.config);
  await ctx.scheduler.runJob('vault_backup');
  assert.equal(listSnapshots(ctx.config).length, 2);
});

test('Notes folder missing: another setting is saved without making an empty folder; the folder chosen again is made', async (t) => {
  const { ctx, home, notes } = await app(t);
  await ctx.vault.upsertNote({ id: 'journal_mine', type: 'journal', folder: '00_Inbox', filename: 'Mine.md', autoBody: 'text' });
  fs.renameSync(path.join(home, 'drive'), path.join(home, 'unplugged'));

  const saved = await ctx.vaultSync.apply({ sync_interval_minutes: 10 }, { actor: 'test' });
  assert.equal(ctx.vaultSync.getSettings().settings?.sync_interval_minutes ?? saved.settings.sync_interval_minutes, 10, 'the setting is saved');
  assert.equal(fs.existsSync(path.join(home, 'drive')), false);
  assert.equal(saved.status.folder_missing, true);
  await ctx.vaultSync.reset({ actor: 'test' });
  assert.equal(fs.existsSync(path.join(home, 'drive')), false, 'nor by going back to the settings of the server');

  fs.renameSync(path.join(home, 'unplugged'), path.join(home, 'drive'));
  assert.equal((await ctx.scheduler.runJob('vault_sync')).status === 'failed', false);
  assert.ok(fs.existsSync(path.join(notes, '00_Inbox', 'Mine.md')), 'the drive is back, with its notes');
  assert.equal(ctx.vaultSync.status().folder_missing, false);

  fs.rmSync(path.join(home, 'drive'), { recursive: true, force: true });
  await ctx.vaultSync.apply({ vault_path: notes }, { actor: 'test' });
  assert.ok(fs.existsSync(notes), 'chosen again: made again');
});
