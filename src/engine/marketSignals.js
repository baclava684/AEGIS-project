import { withoutDividend } from './dividends.js';
import { registerSourcePolicy } from './sourcePolicy.js';
import { addCalendarDays, isValidCivilDate, hasVerifiedClose } from './marketQuotes.js';
import { standardDeviation } from './statistics.js';

/**
 * Signaux descriptifs de marché (cahier des charges §5.5) calculés sur les cours locaux éligibles :
 * nouveaux plus hauts / plus bas 52 semaines, gaps d'ouverture, volume relatif, changement de volatilité.
 * Chaque ligne porte ses dates d'observation, sa source et l'état d'attestation. Données brutes, non ajustées
 * des divisions ni des dividendes ; univers local uniquement ; aucune cause n'est attribuée.
 */
const DAY_MS = 86_400_000;
const MAX_AGE_DAYS = 4;
const HISTORY = 320;
/** Observations needed for the gap, the volume and the volatility (80 returns). The yearly range is computed by the database. */
const RECENT = 81;

function invalid(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** Extrêmes des 365 jours qui précèdent la dernière observation, celle-ci exclue. */
function yearlyRange([cur, ...past]) {
  const since = cur ? addCalendarDays(cur.date, -365) : null;
  const closes = past.filter((r) => r.date >= since).map((r) => r.close);
  return { observations: closes.length, high: Math.max(...closes), low: Math.min(...closes) };
}

/**
 * Calcule les signaux d'un titre à partir de ses observations éligibles, de la plus récente à la plus ancienne.
 * `range` : extrêmes de l'année, déjà calculés par la base ; sinon tirés de `rows`.
 */
export function signalsForSeries(rows, asOf, range = yearlyRange(rows)) {
  const out = { high_52w: null, low_52w: null, gap: null, relative_volume: null, volatility_change: null, reasons: [] };
  if (!rows.length) { out.reasons.push('no_eligible_quote'); return out; }
  const [cur, prev] = rows;
  if (daysBetween(cur.date, asOf) > MAX_AGE_DAYS) { out.reasons.push('stale_observation'); return out; }
  // 52 semaines : observations des 365 jours précédant la dernière, au moins 200 pour conclure.
  const { observations, high, low } = range;
  if (observations >= 200) {
    if (cur.close > high) out.high_52w = { close: cur.close, previous_high: high, beyond_pct: (cur.close / high - 1) * 100, observations };
    if (cur.close < low) out.low_52w = { close: cur.close, previous_low: low, beyond_pct: (1 - cur.close / low) * 100, observations };
  } else out.reasons.push('history_below_200_for_52w');
  if (prev && Number.isFinite(cur.open) && cur.open > 0) {
    out.gap = { gap_pct: (cur.open / prev.close - 1) * 100, open: cur.open, previous_close: prev.close, previous_date: prev.date };
  } else out.reasons.push('no_open_or_previous_close');
  const pastVol = rows.slice(1, 21).map((r) => r.volume);
  if (Number.isFinite(cur.volume) && pastVol.length === 20 && pastVol.every((v) => Number.isFinite(v) && v >= 0)) {
    const avg = pastVol.reduce((s, v) => s + v, 0) / 20;
    if (avg > 0) out.relative_volume = { ratio: cur.volume / avg, volume: cur.volume, average_20: avg };
  } else out.reasons.push('volume_history_insufficient');
  const closes = rows.slice(0, RECENT).map((r) => r.close);
  if (closes.length === RECENT) {
    const logReturns = closes.slice(0, 80).map((c, i) => Math.log(c / closes[i + 1]));
    const recent = standardDeviation(logReturns.slice(0, 20), { sample: true });
    const prior = standardDeviation(logReturns.slice(20, 80), { sample: true });
    if (recent !== null && prior > 0) out.volatility_change = { ratio: recent / prior, recent_20_annualized_pct: recent * Math.sqrt(252) * 100, prior_60_annualized_pct: prior * Math.sqrt(252) * 100 };
  } else out.reasons.push('history_below_81_for_volatility');
  return out;
}

export function computeMarketSignals(db, { date, limit = 20, country = null } = {}) {
  if (!isValidCivilDate(date) || !Number.isInteger(limit) || limit < 1 || limit > 100 || (country !== null && !/^[A-Z]{2}$/.test(country))) {
    throw invalid('Invalid date, limit or country.');
  }
  registerSourcePolicy(db);
  const companies = db.prepare(`SELECT ticker, name, country, currency FROM companies ${country ? 'WHERE country = ?' : ''} ORDER BY ticker`).all(...(country ? [country] : []));
  const stmt = db.prepare(`SELECT ticker, date, open, close, volume, source, close_verified_at, close_verification FROM quotes_daily
    WHERE ticker = ? AND date <= ? AND aegis_source_eligible(source) = 1 AND close > 0 ORDER BY date DESC LIMIT ${RECENT}`);
  const rangeStmt = db.prepare(`SELECT COUNT(*) AS observations, MAX(close) AS high, MIN(close) AS low FROM (SELECT close FROM quotes_daily
    WHERE ticker = ? AND date < ? AND date >= ? AND aegis_source_eligible(source) = 1 AND close > 0 ORDER BY date DESC LIMIT ${HISTORY - 1})`);
  const highs = []; const lows = []; const gaps = []; const volumes = []; const vols = [];
  const coverage = { companies: companies.length, evaluated: 0, stale_or_missing: 0 };
  for (const c of companies) {
    const rows = stmt.all(c.ticker, date);
    const last = rows[0]?.date;
    const s = signalsForSeries(rows, date, last && rangeStmt.get(c.ticker, last, addCalendarDays(last, -365)));
    if (s.reasons.includes('no_eligible_quote') || s.reasons.includes('stale_observation')) { coverage.stale_or_missing += 1; continue; }
    coverage.evaluated += 1;
    const base = { ticker: c.ticker, name: c.name, country: c.country, currency: c.currency, date: rows[0].date, source: rows[0].source, close_attested: hasVerifiedClose(rows[0]) };
    if (s.high_52w) highs.push({ ...base, ...s.high_52w });
    if (s.low_52w) lows.push({ ...base, ...s.low_52w });
    if (s.gap) gaps.push({ ...base, ...s.gap });
    if (s.relative_volume) volumes.push({ ...base, ...s.relative_volume });
    if (s.volatility_change) vols.push({ ...base, ...s.volatility_change });
  }
  const top = (list, key, fn = (x) => x[key]) => list.sort((a, b) => fn(b) - fn(a) || a.ticker.localeCompare(b.ticker)).slice(0, limit);
  return {
    requested_date: date,
    universe: 'local_companies_non_demo',
    coverage,
    // Classement par dépassement relatif de l'extrême précédent (comparable entre titres), pas par prix.
    new_52w_highs: top(highs, 'beyond_pct'),
    new_52w_lows: top(lows, 'beyond_pct'),
    largest_gaps: top(gaps, 'gap_pct', (x) => Math.abs(x.gap_pct)).map((r) => ({ ...r, dividend: withoutDividend(db, r.ticker, r.previous_date, r.date, { close: r.open, previous_close: r.previous_close }) })),
    relative_volume: top(volumes, 'ratio'),
    volatility_change: top(vols, 'ratio', (x) => Math.abs(Math.log(x.ratio))),
    warnings: [
      'Raw prices not adjusted for splits or dividends: a gap may come from a corporate action.',
      'Local universe only; observations older than 4 days are ignored (delayed data).',
      '52 weeks: at least 200 eligible observations over 365 days; volatility: 20 recent returns against 60 earlier ones.',
      'Descriptive signal, not an explanation: correlation is not causation.',
    ],
  };
}
