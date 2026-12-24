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

/** US listings carry no exchange suffix. The SEC, and the free plan of Finnhub, know no others. */
export const isUsListing = (ticker) => !ticker.includes('.');

/**
 * Visits the followed stocks, at most `limit` per pass, each pass going on where the previous one stopped: every stock has its turn, not only the first in alphabetical order.
 * `visit` returns false to end the pass (quota reached); the next one then starts after that stock, so that one which is always refused does not stop the others for ever.
 */
export async function visitFollowed(db, source, { limit, keep = () => true }, visit) {
  const followed = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((row) => row.ticker).filter(keep);
  const turn = startingAt(followed, readIngestionCheckpoint(db, source)?.nextTicker ?? null);
  let visited = 0;
  for (const ticker of turn.slice(0, limit)) {
    visited += 1;
    if (await visit(ticker) === false) break;
  }
  if (turn.length) writeIngestionCheckpoint(db, source, turn[visited % turn.length]);
}
