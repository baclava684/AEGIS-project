import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';

test('Migrations SQLite : up -> down -> up rejouées à blanc sans erreur', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-mig-'));
  const dbPath = path.join(tmp, 'mig.db');
  const db = openDatabase(dbPath);
  try {
    const up1 = migrateUp(db);
    assert.deepEqual(up1, ['001_initial']);

    // Idempotence de migrateUp
    const upAgain = migrateUp(db);
    assert.deepEqual(upAgain, []);

    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM companies').get().c, 8);

    // Down propre
    const down = migrateDown(db, 1);
    assert.deepEqual(down, ['001_initial']);
    const remainingTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    assert.equal(remainingTables.length, 0);

    // Replay up propre
    const up2 = migrateUp(db);
    assert.deepEqual(up2, ['001_initial']);
    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM dividends').get().c, 12);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
