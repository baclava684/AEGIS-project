import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupDatabase, verifyRestore, verifyRestoreAside } from '../src/db/backup.js';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';

/** Turns of the event loop while something runs: none when it freezes the server. */
async function turnsDuring(work) { let turns = 0; let on = true; const count = () => { turns += 1; if (on) setImmediate(count); }; setImmediate(count); try { return { result: await work(), turns }; } finally { on = false; } }
function setup() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-aside-')); const db = openDatabase(path.join(dir, 'a.db')); migrateUp(db); return { dir, db, end: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } }; }

test('A backup is made and tried while the server goes on answering, with the same result', async () => {
  const { dir, db, end } = setup();
  try {
    const made = await turnsDuring(() => backupDatabase(db, path.join(dir, 'b'))); assert.equal(made.result.integrity, 'ok'); assert.ok(made.turns > 20, `${made.turns}`);
    const migrations = db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version); const tried = await turnsDuring(() => verifyRestoreAside(made.result.path, { expectedMigrations: migrations })); assert.ok(tried.turns > 20, `${tried.turns}`);
    const { duration_ms: a, ...aside } = tried.result; const { duration_ms: b, ...here } = verifyRestore(made.result.path, { expectedMigrations: migrations }); assert.deepEqual(aside, here); assert.ok(a >= 0 && b >= 0); assert.deepEqual(fs.readdirSync(path.join(dir, 'b')), [path.basename(made.result.path)]);
  } finally { end(); }
});

test('A bad backup is still refused, with its reason, and leaves nothing behind', async () => {
  const { dir, db, end } = setup();
  try {
    const { path: good } = await backupDatabase(db, path.join(dir, 'b')); await assert.rejects(verifyRestoreAside(good, { expectedMigrations: ['999_from_the_future'] }), /incomplete schema \(1 migrations missing, including 999_from_the_future\)/);
    const bad = path.join(dir, 'bad.sqlite'); fs.writeFileSync(bad, 'not a database, only some text that is long enough to be read as a header'.repeat(20)); await assert.rejects(verifyRestoreAside(bad), /not a database/); await assert.rejects(verifyRestoreAside(path.join(dir, 'none.sqlite')), /snapshot not found/);
    // A row that points to nothing: the copy is refused before it takes its final name.
    db.exec('PRAGMA foreign_keys = OFF; CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (p INTEGER REFERENCES parent(id)); INSERT INTO child VALUES (7);'); const before = fs.readdirSync(path.join(dir, 'b')); await assert.rejects(backupDatabase(db, path.join(dir, 'b')), /foreign_key_check verification failed \(1 rows\)/); assert.deepEqual(fs.readdirSync(path.join(dir, 'b')), before);
  } finally { end(); }
});
