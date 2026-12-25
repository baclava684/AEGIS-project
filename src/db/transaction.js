// @ts-check
/**
 * Undoes the transaction in progress. SQLite undoes it by itself when the drive is full or a file cannot be read: asking again then fails, and "cannot rollback" took the place of the
 * real cause everywhere.
 * @param {import('./rows.js').Database} db
 */
export function rollBack(db) { if (db.isTransaction) db.exec('ROLLBACK'); }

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
    rollBack(db);
    throw err;
  }
}
