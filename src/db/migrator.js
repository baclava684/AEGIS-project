import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';
import { rollBack } from './transaction.js';

const MIGRATIONS_DIR = path.join(ROOT_DIR, 'migrations');

/** Certaines bases de développement ont déjà enregistré une variante antérieure de 003.
 * SQLite ne supporte pas ADD COLUMN IF NOT EXISTS ; réparer uniquement les colonnes absentes,
 * dans la transaction de 004, sans réinitialiser les données ni présumer d'une attestation. */
function repairLegacy003(db) {
  const columns = {
    quotes_daily: ['close_verified_at', 'close_verification'],
    forecasts: ['outcome_quote_date', 'outcome_quote_source', 'outcome_quote_verified_at', 'outcome_quote_verification'],
    discord_forecasts: ['outcome_quote_date', 'outcome_quote_source', 'outcome_quote_verified_at', 'outcome_quote_verification'],
  };
  for (const [table, names] of Object.entries(columns)) {
    const present = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((col) => col.name));
    if (!present.size) throw new Error(`Migration 004: table ${table} missing.`);
    for (const name of names) if (!present.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`);
  }
}

export function listMigrationVersions() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.up.sql'))
    .map((f) => f.replace(/\.up\.sql$/, ''))
    .sort();
}

/** Migrations that an existing database has not received yet. Empty for a new database: it has nothing to lose. */
export function pendingMigrations(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()) return [];
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  return applied.size ? listMigrationVersions().filter((version) => !applied.has(version)) : [];
}

let newestKnown = null;
/** Did a newer AEGIS change the structure of this database? An older program put back over it would open it without a word, and could leave out a part of what the other one keeps. */
export function writtenByNewer(db) {
  newestKnown ??= listMigrationVersions().at(-1);
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()) && db.prepare('SELECT 1 FROM schema_migrations WHERE version > ? LIMIT 1').get(newestKnown) !== undefined;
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
  // Another program may be migrating the same database (the server and the bridge of an AI assistant, just after an update): each one waits for the other, then looks
  // again, under the lock, at what is left to do. With the list read at the start, a migration could be applied twice.
  const isApplied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?');

  for (const version of versions) {
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, `${version}.up.sql`), 'utf8');
    db.exec('BEGIN IMMEDIATE;');
    try {
      if (isApplied.get(version)) { db.exec('COMMIT;'); continue; }
      if (version === '004_legacy_integrity') repairLegacy003(db);
      db.exec(sql);
      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(version, new Date().toISOString());
      db.exec('COMMIT;');
      newlyApplied.push(version);
    } catch (err) {
      rollBack(db);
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
      throw new Error(`Down migration not found: ${downPath}`);
    }
    const sql = fs.readFileSync(downPath, 'utf8');
    db.exec('BEGIN;');
    try {
      db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(version);
      db.exec(sql);
      db.exec('COMMIT;');
      reverted.push(version);
    } catch (err) {
      rollBack(db);
      throw err;
    }
  }
  return reverted;
}
