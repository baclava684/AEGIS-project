/** Transaction d'écriture : tout est validé, ou rien. */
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
