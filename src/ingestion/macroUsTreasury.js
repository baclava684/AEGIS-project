import { isValidCivilDate } from '../engine/marketQuotes.js';
import { conditionalFetchText } from './httpCache.js';
import { latestYearlyFile } from './yearlyFile.js';

/**
 * Connecteur officiel U.S. Department of the Treasury — Daily Par Yield Curve Rates.
 * 100 % gratuit, domaine public, AUCUNE clé API requise.
 *
 * URL annuelle :
 * https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{YEAR}/all?type=daily_treasury_yield_curve&field_tdr_date_value={YEAR}&page&_format=csv
 *
 * Précautions vérifiées :
 * - Les colonnes évoluent au fil du temps (ex. « 4 Mo » ajouté en 2022, « 1.5 Month » en 2025) :
 *   on parse STRICTEMENT par nom d'en-tête, jamais par position.
 * - Les cellules vides signifient « maturité non publiée » → null (jamais 0).
 * - Les lignes arrivent de la plus récente à la plus ancienne (MM/DD/YYYY).
 */
const TENOR_SPECS = Object.freeze([
  { col: '3 Mo', key: '3m', label: 'US Treasury 3M yield (CMT)', duration: 15 },
  { col: '2 Yr', key: '2y', label: 'US Treasury 2Y yield (CMT)', duration: 30 },
  { col: '5 Yr', key: '5y', label: 'US Treasury 5Y yield (CMT)', duration: 45 },
  { col: '10 Yr', key: '10y', label: 'US Treasury 10Y yield (CMT)', duration: 60 },
  { col: '30 Yr', key: '30y', label: 'US Treasury 30Y yield (CMT)', duration: 90 },
]);

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i += 1; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseTreasuryDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidCivilDate(s) ? s : null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return isValidCivilDate(iso) ? iso : null;
}

/** Parse un CSV Daily Treasury Par Yield Curve en observations `macro_signals`. */
export function parseUsTreasuryCsv(csvText, { maxDates = 10, now = new Date() } = {}) {
  const raw = String(csvText || '').trim();
  if (!raw || /^<!doctype\s+html|^<html/i.test(raw)) {
    throw new Error('Invalid US Treasury CSV response.');
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('Empty US Treasury CSV.');

  const headers = splitCsvLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  const dateIdx = headers.findIndex((h) => h.toLowerCase() === 'date');
  if (dateIdx < 0) throw new Error('Date column missing from the US Treasury CSV.');

  const colIdx = TENOR_SPECS.map((spec) => ({
    ...spec,
    idx: headers.findIndex((h) => h.toLowerCase() === spec.col.toLowerCase()),
  })).filter((s) => s.idx >= 0);

  if (!colIdx.length) throw new Error('No recognised US Treasury maturity.');

  const today = now.toISOString().slice(0, 10);
  const parsedRows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const date = parseTreasuryDate(cols[dateIdx]);
    if (!date || date > today) continue;
    const values = {};
    let hasAny = false;
    for (const spec of colIdx) {
      const cell = cols[spec.idx];
      if (cell === undefined || cell === '') continue;
      const val = Number(cell);
      if (Number.isFinite(val)) {
        values[spec.key] = val;
        hasAny = true;
      }
    }
    if (hasAny) parsedRows.push({ date, values });
  }

  parsedRows.sort((a, b) => a.date.localeCompare(b.date));
  const recent = maxDates ? parsedRows.slice(-maxDates) : parsedRows;
  const nowIso = now.toISOString();
  const signals = [];

  for (let rIdx = 0; rIdx < recent.length; rIdx += 1) {
    const row = recent[rIdx];
    const prev = rIdx > 0 ? recent[rIdx - 1] : null;
    for (const spec of colIdx) {
      const val = row.values[spec.key];
      if (!Number.isFinite(val)) continue;
      const prevVal = prev?.values?.[spec.key];
      const delta = Number.isFinite(prevVal) ? val - prevVal : 0;
      const direction = Number(Math.max(-1, Math.min(1, delta / 0.5)).toFixed(3));
      const severity = Number(Math.min(1, Math.abs(delta) / 0.25).toFixed(3));
      signals.push({
        id: `ust_yield_${spec.key}_${row.date}`,
        theme: 'US sovereign rates',
        indicator: spec.label,
        value: Number(val.toFixed(4)),
        unit: '%',
        period: row.date,
        direction,
        impact_duration_days: spec.duration,
        severity,
        sectors_json: JSON.stringify([]),
        source: 'live:us-treasury-cmt',
        schema_version: 1,
        created: nowIso,
        updated: nowIso,
      });
    }
  }
  return signals;
}

/** Rates of the last ten sessions. `year` imposes a file; without it, the one that holds the latest rates on the date `now`. */
export async function fetchUsTreasuryYields({
  baseUrl = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv',
  year = null,
  now = new Date(),
  db = null,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  maxDates = 10,
} = {}) {
  if (year === null) return latestYearlyFile((y) => fetchUsTreasuryYields({ baseUrl, year: y, now, db, fetchImpl, timeoutMs, maxDates }), { now, isEmpty: (rows) => !rows.length });
  const cleanBase = String(baseUrl).replace(/\/$/, '');
  const url = `${cleanBase}/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
  const res = await conditionalFetchText({
    db,
    providerId: 'us_treasury',
    quota: true,
    url,
    ttlMs: 6 * 3_600_000,
    fetchImpl,
    timeoutMs,
    maxBytes: 2_000_000,
    headers: { Accept: 'text/csv,*/*', 'User-Agent': 'AEGIS/1.0' },
  });
  return parseUsTreasuryCsv(res.text, { maxDates, now });
}
