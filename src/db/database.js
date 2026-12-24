import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertNoStrayDatabase } from './strayDatabase.js';

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    assertNoStrayDatabase(dbPath);
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;'); // first: the next line needs a lock, and must wait for it
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA cache_size = -32000;');
  if (dbPath !== ':memory:') {
    try { db.exec('PRAGMA mmap_size = 134217728;'); } catch { /* optionnel selon FS */ }
  }
  return db;
}

/** Statistiques de débit / mémoire SQLite en lecture seule. */
export function getDbPerfStats(db) {
  if (!db) return null;
  const val = (pragma) => {
    try {
      const row = db.prepare(`PRAGMA ${pragma};`).get();
      return row ? Object.values(row)[0] : null;
    } catch {
      return null;
    }
  };
  const pageSize = Number(val('page_size')) || 0;
  const pageCount = Number(val('page_count')) || 0;
  return {
    journal_mode: val('journal_mode'),
    synchronous: val('synchronous'),
    cache_size_kb: Math.abs(Number(val('cache_size')) || 0),
    page_size: pageSize,
    page_count: pageCount,
    approx_bytes: pageSize * pageCount,
    wal_autocheckpoint: val('wal_autocheckpoint'),
  };
}

export function closeDatabase(db) {
  if (db && typeof db.close === 'function') {
    db.close();
  }
}
