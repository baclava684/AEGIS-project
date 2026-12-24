import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertNoStrayDatabase } from './strayDatabase.js';

const SQLITE_BUSY = 5;
const WAIT_MS = 5000;

/**
 * Waits for the locks of the other processes, and writes in a separate journal (WAL). SQLite does not wait for the lock that this change needs, whatever `busy_timeout`
 * says: two programs that open the same new file at the same moment (the server and the bridge of an AI assistant) would stop one of them with "database is locked".
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function shareWithOtherProcesses(db) {
  db.exec(`PRAGMA busy_timeout = ${WAIT_MS};`);
  for (const until = Date.now() + WAIT_MS; ;) {
    try { db.exec('PRAGMA journal_mode = WAL;'); return; } catch (err) {
      if ((err.errcode & 0xff) !== SQLITE_BUSY || Date.now() > until) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + Math.random() * 20);
    }
  }
}

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    assertNoStrayDatabase(dbPath);
  }
  const db = new DatabaseSync(dbPath);
  shareWithOtherProcesses(db);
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
