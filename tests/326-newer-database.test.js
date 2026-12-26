/** A database that a newer AEGIS has used, opened by an older one: said, on every page, and nothing is lost. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAppContext } from '../src/app.js';
import { listMigrationVersions, writtenByNewer } from '../src/db/migrator.js';
import { buildHealthPayload } from '../src/routes/system.js';

test('A newer structure is recognised by its later migration, not by one that was only renamed', () => {
  const db = new DatabaseSync(':memory:'); assert.equal(writtenByNewer(db), false, 'a new database');
  db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'); const add = db.prepare("INSERT INTO schema_migrations VALUES (?, '2026-01-01')"); assert.equal(writtenByNewer(db), false);
  for (const version of listMigrationVersions()) add.run(version); assert.equal(writtenByNewer(db), false); add.run('003_an_older_name'); assert.equal(writtenByNewer(db), false);
  add.run('999_from_the_future'); assert.equal(writtenByNewer(db), true); db.close();
});

test('AEGIS opens it, says so, and leaves the data where they are', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-newer-')); const open = () => createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), seedDemoData: true } });
  let ctx = null; t.after(() => { ctx?.close(); fs.rmSync(dir, { recursive: true, force: true }); }); ctx = await open(); // closed first: Windows does not remove an open file
  assert.equal(buildHealthPayload(ctx).newer_database, false); const companies = ctx.db.prepare('SELECT COUNT(*) n FROM companies').get().n;
  // The newer program may be at work beside this one: it is seen without starting again.
  const other = new DatabaseSync(path.join(dir, 'a.db')); other.exec("CREATE TABLE from_the_future (id TEXT); INSERT INTO schema_migrations VALUES ('999_from_the_future', '2030-01-01')"); other.close(); assert.equal(buildHealthPayload(ctx).newer_database, true); ctx.close();
  ctx = await open(); const health = buildHealthPayload(ctx); assert.equal(health.newer_database, true); assert.notEqual(health.status, 'ok'); assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM companies').get().n, companies);
  assert.match(ctx.db.prepare("SELECT GROUP_CONCAT(message) m FROM errors").get().m ?? '', /newer version of AEGIS/);
});
