import { isValidCivilDate } from '../engine/marketQuotes.js';
import { conditionalFetchText } from './httpCache.js';
import { consumeProviderQuota } from './providerQuota.js';

/**
 * Connecteur officiel FRED (Federal Reserve Economic Data — St. Louis Fed).
 * Point d'accès CSV public : `https://fred.stlouisfed.org/graph/fredgraph.csv?id={SERIES_ID}`
 * 100 % gratuit, officiel, AUCUNE clé API requise.
 *
 * Précautions vérifiées :
 * - La colonne date s'appelle `observation_date` (ou `DATE` sur d'anciens exports).
 * - Les valeurs manquantes sont représentées par `.` ou chaîne vide → ignorées, jamais 0.
 * - Chaque série conserve sa fréquence et son unité d'origine sans interpolation.
 */
export const FRED_CORE_SERIES = Object.freeze([
  { id: 'VIXCLS', key: 'vix', theme: 'Volatilité et crédit', indicator: 'Indice VIX (CBOE)', unit: 'pts', duration: 10 },
  { id: 'BAMLH0A0HYM2', key: 'hy_oas', theme: 'Volatilité et crédit', indicator: 'Spread crédit US High Yield OAS', unit: '%', duration: 20 },
  { id: 'BAMLC0A0CM', key: 'ig_oas', theme: 'Volatilité et crédit', indicator: 'Spread crédit US Investment Grade OAS', unit: '%', duration: 20 },
  { id: 'T10Y2Y', key: 't10y2y', theme: 'Taux souverains US', indicator: 'Pente US Treasury 10A − 2A (FRED)', unit: 'pp', duration: 45 },
  { id: 'FEDFUNDS', key: 'fedfunds', theme: 'Politique monétaire US', indicator: 'Taux directeur Fed Funds effectif', unit: '%', duration: 90 },
  { id: 'DGS10', key: 'dgs10', theme: 'Taux souverains US', indicator: 'Rendement US Treasury 10 ans (FRED)', unit: '%', duration: 60 },
  { id: 'DGS2', key: 'dgs2', theme: 'Taux souverains US', indicator: 'Rendement US Treasury 2 ans (FRED)', unit: '%', duration: 30 },
  { id: 'UNRATE', key: 'unrate', theme: 'Emploi et cycle US', indicator: 'Taux de chômage US (UNRATE)', unit: '%', duration: 60 },
  { id: 'CPIAUCSL', key: 'cpiaucsl', theme: 'Inflation', indicator: 'Indice des prix US CPI-U (CPIAUCSL)', unit: 'index', duration: 60 },
  { id: 'T10YIE', key: 't10yie', theme: 'Inflation', indicator: 'Anticipations d’inflation US 10 ans (breakeven T10YIE)', unit: '%', duration: 45 },
  { id: 'DFII10', key: 'dfii10', theme: 'Taux souverains US', indicator: 'Rendement réel US Treasury 10 ans (TIPS DFII10)', unit: '%', duration: 60 },
  { id: 'DTWEXBGS', key: 'dxy_broad', theme: 'Change et liquidité', indicator: 'Indice dollar US pondéré large (DTWEXBGS)', unit: 'index', duration: 20 },
]);

function isValidPeriod(period) {
  return isValidCivilDate(period) || /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
}

/** Parse un export CSV `fredgraph.csv` mono-série en lignes compatibles `macro_signals`. */
export function parseFredCsv(csvText, seriesSpec, { maxObs = 5, now = new Date() } = {}) {
  const raw = String(csvText || '').trim();
  if (!raw || /^<!doctype\s+html|^<html/i.test(raw)) {
    throw new Error(`Réponse FRED CSV invalide pour ${seriesSpec.id}.`);
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error(`CSV FRED vide pour ${seriesSpec.id}.`);

  const headers = lines[0].split(',').map((h) => h.replace(/^\uFEFF/, '').trim());
  const dateIdx = headers.findIndex((h) => h.toLowerCase() === 'observation_date' || h.toLowerCase() === 'date');
  const valIdx = headers.findIndex((h) => h.toUpperCase() === seriesSpec.id.toUpperCase());
  if (dateIdx < 0 || valIdx < 0) {
    throw new Error(`Colonnes FRED attendues absentes pour ${seriesSpec.id}.`);
  }

  const today = now.toISOString().slice(0, 10);
  const obs = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const rawDate = cols[dateIdx] || '';
    const cell = cols[valIdx] || '';
    if (!cell || cell === '.' || cell.toLowerCase() === 'nan') continue;
    const val = Number(cell);
    if (!Number.isFinite(val)) continue;
    // FRED monthly renvoie souvent YYYY-MM-01 : garder la date valide non future.
    if (!isValidPeriod(rawDate) || rawDate > today) continue;
    obs.push({ date: rawDate, value: val });
  }
  obs.sort((a, b) => a.date.localeCompare(b.date));
  const recent = maxObs ? obs.slice(-maxObs) : obs;
  const nowIso = now.toISOString();

  return recent.map((row, idx) => {
    const prev = idx > 0 ? recent[idx - 1].value : null;
    const delta = Number.isFinite(prev) ? row.value - prev : 0;
    const scale = seriesSpec.id === 'VIXCLS' ? 10 : seriesSpec.id === 'CPIAUCSL' ? 2 : 0.5;
    return {
      id: `fred_${seriesSpec.key}_${row.date}`,
      theme: seriesSpec.theme,
      indicator: seriesSpec.indicator,
      value: Number(row.value.toFixed(4)),
      unit: seriesSpec.unit,
      period: row.date,
      direction: Number(Math.max(-1, Math.min(1, delta / scale)).toFixed(3)),
      impact_duration_days: seriesSpec.duration,
      severity: Number(Math.min(1, Math.abs(delta) / (scale * 0.6)).toFixed(3)),
      sectors_json: JSON.stringify([]),
      source: 'live:fred-csv',
      schema_version: 1,
      created: nowIso,
      updated: nowIso,
    };
  });
}

/** Collecte les séries cœur FRED (sans clé API, cache conditionnel HTTP). */
export async function fetchFredMacroSeries({
  baseUrl = 'https://fred.stlouisfed.org/graph/fredgraph.csv',
  series = FRED_CORE_SERIES,
  lookbackDays = 400,
  db = null,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  maxObs = 5,
} = {}) {
  const start = new Date(Date.now() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const items = [];
  const failed = [];
  for (const spec of series) {
    try {
      consumeProviderQuota(db, 'fred');
      const url = `${baseUrl}?id=${encodeURIComponent(spec.id)}&cosd=${encodeURIComponent(start)}`;
      const res = await conditionalFetchText({
        db,
        providerId: 'fred',
        url,
        ttlMs: 6 * 3_600_000,
        fetchImpl,
        timeoutMs,
        maxBytes: 2_000_000,
        headers: { Accept: 'text/csv,*/*', 'User-Agent': 'Meridien/1.0' },
      });
      items.push(...parseFredCsv(res.text, spec, { maxObs }));
    } catch {
      failed.push(spec.id);
    }
  }
  Object.defineProperty(items, 'failed_series', { value: failed, enumerable: false });
  return items;
}
