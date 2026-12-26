import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { openDatabase, shareWithOtherProcesses } from '../src/db/database.js';
import { listMigrationVersions, migrateUp } from '../src/db/migrator.js';

const run = promisify(execFile);
const module = (file) => JSON.stringify(new URL(`../src/${file}`, import.meta.url).href);
/** Removed with the folder of the run (tests/helpers/test-env.js), once every database is closed: Windows removes no file that is still open. */
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-together-'));

/** Several programs that all wait for the same instant, then run `work`. */
async function together(count, work) {
  const code = `const { openDatabase } = await import(${module('db/database.js')}); const { migrateUp } = await import(${module('db/migrator.js')});
    const { KnowledgeStore } = await import(${module('knowledge/store.js')}); while (Date.now() < ${Date.now() + 700}); ${work}`;
  return (await Promise.all(Array.from({ length: count }, () => run(process.execPath, ['--no-warnings', '--input-type=module', '-e', code])))).map((result) => result.stdout);
}

test('Five programs that start together on a new database all open it, and each migration is applied once', async (t) => {
  const dir = temporary(t);
  for (let round = 0; round < 3; round += 1) {
    const file = JSON.stringify(path.join(dir, `${round}.db`));
    const applied = await together(5, `const db = openDatabase(${file}); process.stdout.write(migrateUp(db).join(' ')); db.close();`);
    assert.deepEqual(applied.flatMap((list) => list.split(' ').filter(Boolean)).sort(), listMigrationVersions());
  }
});

test('The search index opened by several programs together is made without an error', async (t) => {
  const dir = temporary(t);
  for (let round = 0; round < 3; round += 1) await together(5, `new KnowledgeStore(${JSON.stringify(path.join(dir, `${round}.sqlite`))}).close();`);
});

test('A migration applied by another program since the list was read is not applied again', (t) => {
  const file = path.join(temporary(t), 'a.db');
  const [first, second] = [openDatabase(file), openDatabase(file)];
  t.after(() => { first.close(); second.close(); });
  // The other program finishes its work just after this one has read the list.
  const prepare = second.prepare.bind(second);
  second.prepare = (sql) => {
    const statement = prepare(sql);
    if (!/^SELECT version FROM schema_migrations$/.test(sql)) return statement;
    return { all: () => { const seen = statement.all(); migrateUp(first); return seen; } };
  };
  assert.deepEqual(migrateUp(second), []);
  assert.equal(prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, listMigrationVersions().length);
});

test('Another error than a lock is given at once', () => {
  const error = Object.assign(new Error('disk I/O error'), { errcode: 10 });
  let calls = 0;
  assert.throws(() => shareWithOtherProcesses({ exec: (sql) => { calls += 1; if (/journal_mode/.test(sql)) throw error; } }), error);
  assert.equal(calls, 2);
});
