/**
 * Answers of the MCP tools, sized for the assistant that reads them. After a year, the open forecasts of eight stocks weighed 6.3 million characters: what an assistant cannot read
 * is not an answer. The latest figures come first, the reasons only for the stock that is asked for, and what is left out is counted.
 */
import { computeDividendYields, listDividendEvents } from '../engine/dividends.js';
import { addCalendarDays } from '../engine/marketQuotes.js';
import { computeMovers } from '../engine/movers.js';
import { latestNotes } from '../vault/companyContext.js';

const MOST_ROWS = 100;
const FIGURES = ['id', 'ticker', 'horizon', 'issued_at', 'target_date', 'status', 'reference_price', 'p10', 'p50', 'p90', 'expected_return_pct', 'confidence', 'regime', 'degraded', 'review_flagged', 'source'];
const REASONS = { scenarios: 'scenarios_json', drivers: 'drivers_json', invalidation: 'invalidation_json', sources: 'sources_json', missing_layers: 'missing_layers_json' };

function parsed(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * Open forecasts: the latest of each stock and horizon, with the number of earlier ones still open; with its reasons when one stock is asked for.
 * `all`: every open forecast of a stock, the latest first, figures only.
 */
export function openForecasts(db, { ticker = null, all = false } = {}) {
  const rows = db.prepare(`SELECT ${FIGURES.join(', ')} FROM forecasts WHERE status = 'open' AND (? IS NULL OR ticker = ?) ORDER BY julianday(issued_at) DESC, ticker, horizon`).all(ticker, ticker);
  if (all) return rows.slice(0, MOST_ROWS);
  const latest = new Map();
  for (const row of rows) {
    const key = `${row.ticker} ${row.horizon}`;
    const shown = latest.get(key);
    if (shown) shown.earlier_open += 1;
    else latest.set(key, { ...row, earlier_open: 0 });
  }
  const answer = [...latest.values()];
  if (!ticker) return answer;
  const reasons = db.prepare(`SELECT ${Object.values(REASONS).join(', ')} FROM forecasts WHERE id = ?`);
  return answer.map((row) => { const stored = reasons.get(row.id); return { ...row, ...Object.fromEntries(Object.entries(REASONS).map(([name, column]) => [name, parsed(stored[column])])) }; });
}

/** An answer as text: no spaces to lay it out, and no digits that only come from the way computers count (196.940002441406). Half the size, the same figures. */
export function readable(answer) {
  return JSON.stringify(answer, (_, value) => (typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(8)) : value));
}

const only = (row, fields) => Object.fromEntries(fields.map((field) => [field, row[field] ?? null]));

/** Dividends of the last twelve months and those to come, sorted by date. Beyond the limit, the oldest are left out. */
export function dividendEvents(db, { asOf, ticker = null, timing = null, limit }) {
  const events = listDividendEvents(db, { asOf, ticker, timing, limit, from: timing === null && !ticker ? addCalendarDays(asOf, -365) : null });
  const data = events.data.map((row) => only(row, ['ticker', 'name', 'amount', 'currency', 'label', 'ex_date', 'pay_date', 'announce_date', 'record_date', 'status', 'timing', 'known_at', 'source']));
  return { ...events, data: timing === 'upcoming' ? data : data.reverse() };
}

/** Yields, the highest first; with the calculation of each one when a stock is asked for. */
export function dividendYields(db, { asOf, ticker = null, limit }) {
  const yields = computeDividendYields(db, { asOf, ticker, limit });
  if (ticker) return yields;
  return { ...yields, data: yields.data.map((row) => ({ ...only(row, ['ticker', 'name', 'listing_currency', 'yield_pct', 'unavailable_reason', 'flags']), trailing_sum: row.calculation?.trailing_sum ?? null })), details: 'Ask for one ticker to have the payments, the price and the payout ratio behind its yield.' };
}

/** The strongest moves of the last session known, `limit` in each list. */
export function movers(db, { limit }) {
  const all = computeMovers(db); const light = (rows) => rows.slice(0, limit).map((row) => only(row, ['ticker', 'name', 'currency', 'date', 'previous_date', 'close', 'previous_close', 'change_pct', 'volume', 'traded_value', 'source', 'close_attested', 'previous_close_attested', 'dividend']));
  return { ...all, gainers: light(all.gainers), losers: light(all.losers), active: light(all.active) };
}

/** Notes of a company: their text, and what is needed to find them again. The header of the file repeats the same fields, and its fingerprints serve the synchronisation only. */
export function companyNotes(context) {
  const light = ({ id, path, type, status, updated, links, meta, human_notes: human, excerpt }) => ({ id, path, type, status, updated, links, tags: meta?.tags ?? [], human_notes: human, excerpt });
  return Object.fromEntries(Object.entries(latestNotes(context)).map(([key, value]) => [key, Array.isArray(value) ? value.map(light) : value]));
}

/** What a forecast read before being made: how many notes of each kind. Their text needs another right (`read:vault`), and weighed ten times the forecast itself. */
export function notesRead(context) {
  return { read_at: context.read_at, total_related_notes: context.total_related_notes, counts: latestNotes(context).counts };
}
