import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDatabase } from '../src/db/backup.js';
import { seedDemoShowcase } from '../src/db/demoShowcase.js';
import { snapshotBeforeLoss } from '../src/db/pendingRestore.js';
import { seedDatabase } from '../src/db/seed.js';
import { createPortfolio } from '../src/paper/engine.js';
import { freshDb } from './helpers/market-fixture.js';

/** The guide was followed to the letter on a new copy of the project: its command to restore a backup failed twice, and did not say where it had looked. */
test('A backup is restored and tried by its name alone; one that is not found is said with those that exist', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-restore-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const db = path.join(dir, 'a.db'); const root = fileURLToPath(new URL('..', import.meta.url));
  const run = (script, ...args) => { const { status, stdout, stderr } = spawnSync(process.execPath, ['--no-warnings', path.join(root, 'scripts', script), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, AEGIS_IGNORE_DOTENV: '1', DB_PATH: db, VAULT_BACKUP_DIR: path.join(dir, 'b'), OBSIDIAN_VAULT_PATH: path.join(dir, 'v') } }); return { status, text: stdout + stderr, json: () => JSON.parse(stdout) }; };
  const none = run('db-restore.js', 'mine.sqlite'); assert.notEqual(none.status, 0); assert.match(none.text, /Backup not found: mine\.sqlite\. No backup in .*sqlite/);
  assert.equal(run('migrate.js', 'up').status, 0); const made = run('db-backup.js').json(); const name = path.basename(made.path);
  assert.equal(run('db-verify-backup.js', name).status, 0);
  const refused = run('db-restore.js', name); assert.notEqual(refused.status, 0); assert.match(refused.text, /--force is required.*copy of it is kept/); const wrong = run('db-restore.js', 'other.sqlite', '--force'); assert.notEqual(wrong.status, 0); assert.ok(wrong.text.includes(name), wrong.text);
  for (const given of [name, made.path, path.relative(dir, made.path)]) { const done = run('db-restore.js', given, '--force'); assert.equal(done.status, 0, done.text); assert.ok(fs.existsSync(done.json().previous)); }
  assert.notEqual(run('db-restore.js', `../${name}`, '--force').status, 0, 'a path is taken as it is');
});

/** The guide has a backup made during the demonstration, then real data loaded: the home page said "Data may be missing", of the fictitious orders of the demonstration. */
test('A backup of the demonstration is not data that was lost; one of real use still is', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-demo-backup-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const config = { vaultBackupDir: path.join(dir, 'b') }; const folder = path.join(dir, 'b', 'sqlite');
  const demo = freshDb(); t.after(() => demo.close()); seedDatabase(demo); seedDemoShowcase(demo);
  assert.ok(demo.prepare('SELECT COUNT(*) AS n FROM paper_orders').get().n > 10); await backupDatabase(demo, folder);
  const real = freshDb(); t.after(() => real.close()); assert.equal(snapshotBeforeLoss(config, real), null);
  const used = freshDb(); t.after(() => used.close()); const { id } = createPortfolio(used, { initialCash: 10_000 }); const add = used.prepare('INSERT INTO paper_equity (portfolio_id, date, cash, equity, gross_exposure, drawdown_pct) VALUES (?, ?, 1, 1, 0, 0)'); for (let i = 1; i <= 30; i += 1) add.run(id, `2026-11-${String(i).padStart(2, '0')}`); const { path: kept } = await backupDatabase(used, folder);
  assert.equal(snapshotBeforeLoss(config, real)?.name, path.basename(kept)); assert.equal(snapshotBeforeLoss(config, demo), null, 'nor is it said during the demonstration');
});
