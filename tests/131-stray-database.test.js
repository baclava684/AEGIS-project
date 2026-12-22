import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { findStrayDatabases } from '../src/db/strayDatabase.js';
import { addCompany } from './helpers/market-fixture.js';

function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-stray-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function database(dir, name, fill) { const db = openDatabase(path.join(dir, name)); try { migrateUp(db); fill?.(db); } finally { closeDatabase(db); } }

test('Existing data under another file name: AEGIS refuses to create an empty database and says what to rename', (t) => {
  const dir = folder(t);
  database(dir, 'previous.db', (db) => addCompany(db, 'AIR.PA'));
  const before = fs.readdirSync(dir);
  assert.throws(() => openDatabase(path.join(dir, 'aegis.db')), (err) => err.code === 'STRAY_DATABASE' && err.message.includes('previous.db') && /rename that file to aegis\.db/.test(err.message));
  assert.deepEqual(fs.readdirSync(dir), before, 'nothing created or changed');
  fs.renameSync(path.join(dir, 'previous.db'), path.join(dir, 'aegis.db'));
  const db = openDatabase(path.join(dir, 'aegis.db'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 1, 'the renamed database opens with its data');
  closeDatabase(db);
});

test('No false alarm: demo, empty, unrelated or explicitly chosen databases never block a start', (t) => {
  const dir = folder(t);
  database(dir, 'demo.db', (db) => seedDatabase(db));
  database(dir, 'empty.db');
  fs.writeFileSync(path.join(dir, 'broken.db'), 'not a database');
  assert.deepEqual(findStrayDatabases(path.join(dir, 'aegis.db')), []);
  database(dir, 'other.db', (db) => addCompany(db, 'AIR.PA'));
  assert.deepEqual(findStrayDatabases(path.join(dir, 'chosen.db')), [], 'a path chosen by the operator is respected');
  database(dir, 'custom.db');
  assert.deepEqual(findStrayDatabases(path.join(dir, 'aegis.db')), [path.join(dir, 'other.db')]);
});
