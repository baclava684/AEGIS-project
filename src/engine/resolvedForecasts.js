/**
 * The resolved forecasts, read once and kept until one of them changes. The confidence of each new forecast, the scorecard of the home page and the public record all need
 * them. Each used to read every column of all of them, 11 kB per forecast: with 48 followed stocks for eleven months, 1.6 s without any answer at each visit of the home page,
 * and 40 s for the forecasts of an evening.
 */
import { hasVerifiedOutcome } from './marketQuotes.js';

const clamp01 = (value) => Math.min(1, Math.max(0, value));
/** Below this strength, a layer said nothing. */
const MIN_STRENGTH = 0.03;
const kept = new WeakMap();

/** What each layer had announced, and whether the price went that way. */
function signalsOf(row) {
  let drivers;
  try { drivers = JSON.parse(row.drivers_json || '[]'); } catch { drivers = []; }
  if (!Array.isArray(drivers)) return [];
  const up = row.outcome_price - row.reference_price >= 0 ? 1 : -1;
  return drivers.filter((d) => d?.layer && Number.isFinite(d.direction) && d.direction !== 0).map((d) => ({
    layer: d.layer,
    strength: clamp01(Math.abs(d.direction) * clamp01(Number(d.intensity ?? 1)) * clamp01(Number(d.seriousness ?? 1)) * clamp01(Number(d.source_confidence ?? 1))),
    agrees: Math.sign(d.direction) === up,
  })).filter(({ strength }) => strength >= MIN_STRENGTH);
}

/** Every number read, each with its own weight, and multiplied by the row: a change of any of them, or an exchange between two rows, changes the sum. */
const NUMBERS = ['reference_price', 'p10', 'p50', 'p90', 'confidence', 'outcome_price', 'direction_correct', 'in_band', 'brier', 'error_pct']
  .map((column, i) => `${(i + 1) / 7} * COALESCE(${column}, -9)`).join(' + ');

/** Changes with any resolved forecast. Read again only when something was written to the database, by this process or by another. */
function versionOf(db) {
  return JSON.stringify(db.prepare(`SELECT COUNT(*) AS n, MAX(updated) AS updated, MAX(resolved_at) AS resolved, TOTAL(rowid * (${NUMBERS})) AS numbers,
    COUNT(outcome_quote_verified_at) AS attested, COUNT(DISTINCT source) AS sources, COUNT(DISTINCT outcome_quote_source) AS quotes FROM forecasts WHERE status = 'resolved'`).get());
}
const writesOf = (db) => `${db.prepare('PRAGMA data_version').get().data_version}|${db.prepare('SELECT total_changes() AS n').get().n}`;

function read(db) {
  return db.prepare(`SELECT id, ticker, horizon, regime, status, issued_at, target_date, reference_price, p10, p50, p90, confidence, source, sources_json, drivers_json, resolved_at, created, updated,
      outcome_price, outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification, direction_correct, in_band, brier, error_pct
    FROM forecasts WHERE status = 'resolved' ORDER BY resolved_at ASC`).all().map((row) => {
    const { sources_json: _sources, drivers_json: _drivers, ...rest } = row;
    const resolvedMs = Date.parse(row.resolved_at || row.updated || '');
    // The verdict depends on the row alone; the moment of the reading only decides whether it was already resolved.
    const attested = Number.isFinite(resolvedMs) && hasVerifiedOutcome(row, { now: new Date(resolvedMs) });
    return Object.freeze({ ...rest, resolved_ms: resolvedMs, attested, signals: attested ? signalsOf(row) : [] });
  });
}

/** Every resolved forecast, oldest resolution first, without its texts. The rows are shared: they cannot be changed. */
export function resolvedForecasts(db) {
  const writes = writesOf(db);
  const known = kept.get(db);
  if (known?.writes === writes) return known.rows;
  const version = versionOf(db);
  if (known?.version === version) { known.writes = writes; return known.rows; }
  const rows = read(db);
  kept.set(db, { writes, version, rows });
  return rows;
}

/** Those whose outcome is attested (`hasVerifiedOutcome`) and was known at `now`. */
export function attestedForecasts(db, { now = new Date() } = {}) {
  const at = now.getTime();
  return resolvedForecasts(db).filter((row) => row.attested && row.resolved_ms <= at);
}
