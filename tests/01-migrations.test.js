import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';

test('Migrations SQLite : up -> down -> up rejouées à blanc sans erreur (001 + 002)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-mig-'));
  const dbPath = path.join(tmp, 'mig.db');
  const db = openDatabase(dbPath);
  try {
    const up1 = migrateUp(db);
    assert.deepEqual(up1, ['001_initial', '002_admin_and_sync']);

    // Idempotence de migrateUp
    const upAgain = migrateUp(db);
    assert.deepEqual(upAgain, []);

    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM companies').get().c, 8);

    // 002 est réversible seule : les colonnes ajoutées disparaissent puis reviennent
    const down2 = migrateDown(db, 1);
    assert.deepEqual(down2, ['002_admin_and_sync']);
    const colsAfterDown = db.prepare('PRAGMA table_info(access_requests)').all().map((r) => r.name);
    assert.ok(!colsAfterDown.includes('status'), 'La colonne status doit disparaître avec 002');
    assert.ok(!db.prepare('PRAGMA table_info(discord_forecasts)').all().some((r) => r.name === 'source_message_id'));
    const reUp2 = migrateUp(db);
    assert.deepEqual(reUp2, ['002_admin_and_sync']);
    assert.ok(db.prepare('PRAGMA table_info(access_requests)').all().some((r) => r.name === 'status'));

    // Down complet : plus aucune table
    const down = migrateDown(db, 2);
    assert.deepEqual(down, ['002_admin_and_sync', '001_initial']);
    const remainingTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    assert.equal(remainingTables.length, 0);

    // Replay up propre
    const up2 = migrateUp(db);
    assert.deepEqual(up2, ['001_initial', '002_admin_and_sync']);
    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM dividends').get().c, 12);

    // Les nouvelles colonnes ont bien leurs défauts
    const req = db.prepare("INSERT INTO access_requests (id, reference, prenom, nom, email, profil, objectif, rgpd_consent, created) VALUES ('a1','ACC-2026-000001','A','B','a@b.fr','particulier','test',1,'2026-12-01T00:00:00Z')").run();
    assert.equal(req.changes, 1);
    assert.equal(db.prepare('SELECT status FROM access_requests WHERE id = ?').get('a1').status, 'pending');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
