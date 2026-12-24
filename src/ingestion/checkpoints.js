/** Petit registre de priorité de parcours. Ne contient ni contact, ni clé, ni montant. */
const validSource = (source) => typeof source === 'string' && /^[a-z0-9_]{1,64}$/.test(source);
const validTicker = (ticker) => ticker === null || (typeof ticker === 'string' && /^[A-Za-z0-9.^_-]{1,24}$/.test(ticker));

export function readIngestionCheckpoint(db, source) {
  if (!validSource(source)) throw new Error('Invalid checkpoint source.');
  const row = db.prepare('SELECT next_ticker, updated_at FROM ingestion_checkpoints WHERE source = ?').get(source);
  if (!row) return null;
  if (!validTicker(row.next_ticker)) throw new Error('Inconsistent ingestion checkpoint.');
  return { nextTicker: row.next_ticker, updatedAt: row.updated_at };
}

export function writeIngestionCheckpoint(db, source, nextTicker) {
  if (!validSource(source) || !validTicker(nextTicker)) throw new Error('Invalid ingestion checkpoint.');
  const updatedAt = new Date().toISOString();
  db.prepare(`INSERT INTO ingestion_checkpoints (source,next_ticker,updated_at) VALUES (?,?,?)
    ON CONFLICT(source) DO UPDATE SET next_ticker=excluded.next_ticker,updated_at=excluded.updated_at`)
    .run(source,nextTicker,updatedAt);
}

/** The followed stocks in alphabetical order, starting with the one where the previous pass stopped, or the next one if it is no longer followed. */
export function startingAt(tickers, nextTicker) {
  const exact = tickers.indexOf(nextTicker);
  const successor = nextTicker === null ? -1 : tickers.findIndex((ticker) => ticker >= nextTicker);
  const start = exact >= 0 ? exact : Math.max(0, successor);
  return [...tickers.slice(start), ...tickers.slice(0, start)];
}
