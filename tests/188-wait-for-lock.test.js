import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { ResearchStore } from '../src/engine/discovery/store.js';

/** Another program that reads the database for a while: a backup, an antivirus, a second window. */
const READER = `import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1]); db.exec('BEGIN; SELECT * FROM t;'); process.stdout.write('reading'); setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);`;
async function whileRead(file, open) {
  const first = new DatabaseSync(file); first.exec('CREATE TABLE t (x)'); first.exec('INSERT INTO t VALUES (1)'); first.close();
  const reader = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', READER, file], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise((resolve) => { reader.on('exit', resolve); });
  await new Promise((resolve) => { reader.stdout.once('data', resolve); });
  const started = performance.now();
  try { open(); } finally { await done; }
  return performance.now() - started;
}

test('A database that another program is reading: AEGIS waits for its turn instead of stopping at start-up', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-lock-'));
  try {
    const waited = await whileRead(path.join(dir, 'main.db'), () => { const db = openDatabase(path.join(dir, 'main.db')); assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal'); db.close(); });
    assert.ok(waited < 5000, `${waited}`);
    await whileRead(path.join(dir, 'research.db'), () => { const store = new ResearchStore(path.join(dir, 'research.db')); assert.equal(store.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal'); store.close(); });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
