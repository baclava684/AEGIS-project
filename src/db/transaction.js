// @ts-check
/**
 * Transaction d'écriture : tout est validé, ou rien.
 * @template T
 * @param {import('./rows.js').Database} db
 * @param {() => T} fn
 * @returns {T}
 */
export function inTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* transaction déjà annulée par SQLite */ }
    throw err;
  }
}
