/** Petit registre de priorité de parcours. Ne contient ni contact, ni clé, ni montant. */
const validSource = (source) => typeof source === 'string' && /^[a-z0-9_]{1,64}$/.test(source);
const validTicker = (ticker) => ticker === null || (typeof ticker === 'string' && /^[A-Za-z0-9.^_-]{1,24}$/.test(ticker));

export function readIngestionCheckpoint(db, source) {
  if (!validSource(source)) throw new Error('Source de checkpoint invalide.');
  const row = db.prepare('SELECT next_ticker, updated_at FROM ingestion_checkpoints WHERE source = ?').get(source);
  if (!row) return null;
  if (!validTicker(row.next_ticker)) throw new Error('Checkpoint d’ingestion incohérent.');
  return { nextTicker: row.next_ticker, updatedAt: row.updated_at };
}

export function writeIngestionCheckpoint(db, source, nextTicker) {
  if (!validSource(source) || !validTicker(nextTicker)) throw new Error('Checkpoint d’ingestion invalide.');
  const updatedAt = new Date().toISOString();
  db.prepare(`INSERT INTO ingestion_checkpoints (source,next_ticker,updated_at) VALUES (?,?,?)
    ON CONFLICT(source) DO UPDATE SET next_ticker=excluded.next_ticker,updated_at=excluded.updated_at`)
    .run(source,nextTicker,updatedAt);
}
