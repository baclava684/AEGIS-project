import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
