import { isValidCivilDate } from '../engine/marketQuotes.js';
import { conditionalFetchText } from './httpCache.js';
import { consumeProviderQuota } from './providerQuota.js';

/**
 * Connecteur officiel Eurostat Dissemination API 1.0 (format JSON-stat 2.0).
 * 100 % gratuit, officiel, sans clé API ni inscription.
 *
 * Précautions vérifiées :
 * - Utiliser `sinceTimePeriod` (éviter `lastTimePeriod=1` sur séries à délais variables).
 * - Un filtre invalide peut renvoyer HTTP 200 avec `dimension` vide : vérifier systématiquement
 *   la présence des dimensions, tailles et observations avant extraction.
 * - Les valeurs `null` restent ignorées (jamais 0). Les statuts `p` (provisoire), `e` (estimé)
 *   et `b` (rupture de série) sont reflétés dans le suffixe `source`.
 */
export const EUROSTAT_API_BASE = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data';

export const EUROSTAT_CORE_SERIES = Object.freeze([
  {
    // The aggregate follows the number of members: 21 since Bulgaria joined in January 2026. The one of 20 members still answers, without any value.
    id: 'eurostat_unrate_ea',
    dataset: 'une_rt_m',
    params: { geo: 'EA21', s_adj: 'SA', age: 'TOTAL', unit: 'PC_ACT', sex: 'T' },
    theme: 'Euro area employment and cycle',
    indicator: 'Euro area unemployment rate (Eurostat EA21)',
    unit: '%',
    duration: 60,
    scale: 0.5,
  },
  {
    id: 'eurostat_hicp_rate_ea',
    dataset: 'prc_hicp_minr',
    params: { geo: 'EA', coicop18: 'TOTAL', unit: 'RCH_A' },
    theme: 'Inflation zone euro',
    indicator: 'Euro area HICP — year on year (Eurostat)',
    unit: '%',
    duration: 60,
    scale: 1.0,
  },
  {
    id: 'eurostat_hicp_index_ea',
    // `prc_hicp_midx` stops at December 2025. Both give 129.56 for that month: the index continues here.
    dataset: 'prc_hicp_minr',
    params: { geo: 'EA', coicop18: 'TOTAL', unit: 'I15' },
    theme: 'Inflation zone euro',
    indicator: 'Euro area HICP index (base 2015=100, Eurostat)',
    unit: 'index',
    duration: 60,
    scale: 2.0,
  },
]);

function normalizeEurostatPeriod(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidCivilDate(s) ? s : null;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return s;
  if (/^\d{4}-?Q[1-4]$/i.test(s)) return `${s.slice(0, 4)}-Q${s.slice(-1)}`;
  if (/^\d{4}M(0[1-9]|1[0-2])$/i.test(s)) return `${s.slice(0, 4)}-${s.slice(5, 7)}`;
  return null;
}

function orderedCategoryKeys(dim) {
  const idxMap = dim?.category?.index;
  if (Array.isArray(idxMap)) return idxMap;
  if (idxMap && typeof idxMap === 'object') {
    return Object.entries(idxMap).sort((a, b) => Number(a[1]) - Number(b[1])).map(([k]) => k);
  }
  return [];
}

/** Parse une réponse JSON-stat 2.0 Eurostat en lignes compatibles `macro_signals`. */
export function parseEurostatJsonStat(payload, spec, { maxObs = 5, now = new Date() } = {}) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error(`Unreadable Eurostat response (${spec.id}).`); }
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.id) || !Array.isArray(data.size) || !data.dimension || typeof data.dimension !== 'object') {
    throw new Error(`Invalid Eurostat JSON-stat structure (${spec.id}).`);
  }
  const timeDimPos = data.id.findIndex((d) => String(d).toLowerCase() === 'time');
  if (timeDimPos < 0 || !data.size[timeDimPos]) {
    throw new Error(`Time dimension missing (${spec.id}).`);
  }
  const timeDimName = data.id[timeDimPos];
  const timeKeys = orderedCategoryKeys(data.dimension[timeDimName]);
  if (!timeKeys.length) throw new Error(`Empty Eurostat series (${spec.id}).`);

  // Calcul des strides row-major pour lire un cube JSON-stat quelle que soit l'ordre des dimensions.
  const strides = new Array(data.size.length).fill(1);
  for (let i = data.size.length - 2; i >= 0; i -= 1) {
    strides[i] = strides[i + 1] * data.size[i + 1];
  }
  const values = data.value;
  if (!values || (typeof values !== 'object' && !Array.isArray(values))) {
    throw new Error(`Eurostat values missing (${spec.id}).`);
  }
  const statuses = data.status && typeof data.status === 'object' ? data.status : null;
  const readVal = (idx) => (Array.isArray(values) ? values[idx] : values[String(idx)]);
  const readStatus = (idx) => {
    if (!statuses) return null;
    const raw = Array.isArray(statuses) ? statuses[idx] : statuses[String(idx)];
    return typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : null;
  };

  // Vérifier qu'aucune dimension autre que `time` n'a une cardinalité > 1 sans ambiguïté (prendre index 0 si singleton).
  const today = now.toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);
  const obs = [];
  for (let t = 0; t < timeKeys.length; t += 1) {
    const period = normalizeEurostatPeriod(timeKeys[t]);
    if (!period) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(period) && period > today) continue;
    if (/^\d{4}-\d{2}$/.test(period) && period > currentMonth) continue;
    const flatIdx = t * strides[timeDimPos];
    const raw = readVal(flatIdx);
    if (raw === null || raw === undefined || raw === '') continue;
    const val = Number(raw);
    if (!Number.isFinite(val)) continue;
    obs.push({ period, value: val, flag: readStatus(flatIdx) });
  }

  if (!obs.length) throw new Error(`No usable Eurostat observation (${spec.id}).`);
  obs.sort((a, b) => a.period.localeCompare(b.period));
  const recent = maxObs ? obs.slice(-maxObs) : obs;
  const nowIso = now.toISOString();
  const scale = spec.scale || 1;

  return recent.map((row, idx) => {
    const prev = idx > 0 ? recent[idx - 1].value : null;
    const delta = Number.isFinite(prev) ? row.value - prev : 0;
    const flagSuffix = row.flag && /^[peb]$/.test(row.flag) ? `:${row.flag}` : '';
    return {
      id: `${spec.id}_${row.period}`,
      theme: spec.theme,
      indicator: spec.indicator,
      value: Number(row.value.toFixed(4)),
      unit: spec.unit,
      period: row.period,
      direction: Number(Math.max(-1, Math.min(1, delta / scale)).toFixed(3)),
      impact_duration_days: spec.duration,
      severity: Number(Math.min(1, Math.abs(delta) / (scale * 0.6)).toFixed(3)),
      sectors_json: JSON.stringify([]),
      source: `live:eurostat-jsonstat:${spec.dataset}${flagSuffix}`,
      schema_version: 1,
      created: nowIso,
      updated: nowIso,
    };
  });
}

/** Construit l'URL officielle Eurostat avec `sinceTimePeriod` (recommandé plutôt que `lastTimePeriod`). */
export function buildEurostatUrl(spec, { baseUrl = EUROSTAT_API_BASE, sinceTimePeriod = null } = {}) {
  const cleanBase = String(baseUrl || EUROSTAT_API_BASE).replace(/\/$/, '');
  const url = new URL(`${cleanBase}/${encodeURIComponent(spec.dataset)}`);
  url.searchParams.set('format', 'JSON');
  url.searchParams.set('lang', 'EN');
  for (const [k, v] of Object.entries(spec.params || {})) {
    url.searchParams.set(k, String(v));
  }
  if (sinceTimePeriod) url.searchParams.set('sinceTimePeriod', sinceTimePeriod);
  return url.toString();
}

/** Collecte les séries cœur Eurostat (sans clé API, cache HTTP conditionnel 12 h). */
export async function fetchEurostatMacroSeries({
  baseUrl = EUROSTAT_API_BASE,
  series = EUROSTAT_CORE_SERIES,
  sinceMonths = 18,
  db = null,
  ttlMs = 12 * 3_600_000,
  fetchImpl = fetch,
  timeoutMs = 12_000,
  maxObs = 5,
  now = () => new Date(),
} = {}) {
  const ref = now();
  const startDate = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - sinceMonths, 1));
  const sinceTimePeriod = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, '0')}`;
  const items = [];
  const failed = [];
  for (const spec of series) {
    try {
      consumeProviderQuota(db, 'eurostat');
      const url = buildEurostatUrl(spec, { baseUrl, sinceTimePeriod });
      const res = await conditionalFetchText({
        db,
        providerId: 'eurostat',
        url,
        ttlMs,
        fetchImpl,
        timeoutMs,
        maxBytes: 2_000_000,
        headers: { Accept: 'application/json', 'User-Agent': 'AEGIS/1.0 (macro-research)' },
        now,
      });
      items.push(...parseEurostatJsonStat(res.text, spec, { maxObs, now: ref }));
    } catch {
      failed.push(spec.id);
    }
  }
  if (!items.length) throw new Error('Eurostat API unavailable for all series.');
  Object.defineProperty(items, 'failed_series', { value: failed, enumerable: false });
  return items;
}
