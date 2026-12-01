import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';

const MIGRATIONS_DIR = path.join(ROOT_DIR, 'migrations');

function listMigrationVersions() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.up.sql'))
    .map((f) => f.replace(/\.up\.sql$/, ''))
    .sort();
}

export function migrateUp(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version)
  );
  const versions = listMigrationVersions();
  const newlyApplied = [];

  for (const version of versions) {
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, `${version}.up.sql`), 'utf8');
    db.exec('BEGIN;');
    try {
      db.exec(sql);
      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(version, new Date().toISOString());
      db.exec('COMMIT;');
      newlyApplied.push(version);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
  return newlyApplied;
}

/**
 * Annule les `steps` dernières migrations appliquées, dans une transaction.
 * La ligne `schema_migrations` est retirée AVANT l'exécution du script `down` : celui-ci peut
 * (comme 001) dropper la table elle-même, et surtout un futur `002.down.sql` ne la droppera pas —
 * sans cette suppression `migrateUp` ne rejouerait jamais la migration annulée.
 */
export function migrateDown(db, steps = 1) {
  const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
  if (!hasTable) return [];

  const applied = db.prepare('SELECT version FROM schema_migrations ORDER BY version DESC').all().map((r) => r.version);
  const toRevert = applied.slice(0, steps);
  const reverted = [];

  for (const version of toRevert) {
    const downPath = path.join(MIGRATIONS_DIR, `${version}.down.sql`);
    if (!fs.existsSync(downPath)) {
      throw new Error(`Migration down introuvable : ${downPath}`);
    }
    const sql = fs.readFileSync(downPath, 'utf8');
    db.exec('BEGIN;');
    try {
      db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(version);
      db.exec(sql);
      db.exec('COMMIT;');
      reverted.push(version);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
  return reverted;
}
