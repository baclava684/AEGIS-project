import { isValidCivilDate } from '../engine/marketQuotes.js';
import { conditionalFetchText } from './httpCache.js';

/**
 * Connecteur officiel Banque Centrale Européenne (ECB Data Portal — SDMX REST 2.1).
 * 100 % gratuit, sans clé API, sans compte.
 * Conditions BCE : citation explicite de la BCE comme source, reproduction fidèle ;
 * toute dérivation ou calcul doit être mentionné explicitement.
 * Endpoint migré de sdw-wsrest.ecb.europa.eu (arrêté le 2025-10-01) vers data-api.ecb.europa.eu.
 */
export const ECB_DATA_API_BASE = 'https://data-api.ecb.europa.eu/service/data';

export const ECB_SERIES = Object.freeze([
  {
    id: 'ecb_deposit_rate',
    dataflow: 'FM',
    sdmxCode: 'B.U2.EUR.4F.KR.DFR.LEV',
    theme: 'Taux directeurs zone euro',
    indicator: 'Taux facilité de dépôt BCE',
    unit: '%',
    impact_duration_days: 90,
    severity: 0.9,
    sectors: ['Banques', 'Industrie', 'Aéronautique & Défense', 'Luxe', 'Immobilier'],
  },
  {
    id: 'ecb_mrr_rate',
    dataflow: 'FM',
    sdmxCode: 'B.U2.EUR.4F.KR.MRR_FR.LEV',
    theme: 'Taux directeurs zone euro',
    indicator: 'Taux principal de refinancement BCE',
    unit: '%',
    impact_duration_days: 90,
    severity: 0.85,
    sectors: ['Banques', 'Industrie', 'Immobilier'],
  },
  {
    id: 'ecb_yield_10y_aaa',
    dataflow: 'YC',
    sdmxCode: 'B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y',
    theme: 'Courbe des taux zone euro',
    indicator: 'Rendement souverain AAA 10 ans zone euro',
    unit: '%',
    impact_duration_days: 60,
    severity: 0.85,
    sectors: ['Industrie', 'Technologie', 'Semi-conducteurs', 'Santé'],
  },
  {
    id: 'ecb_yield_2y_aaa',
    dataflow: 'YC',
    sdmxCode: 'B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y',
    theme: 'Courbe des taux zone euro',
    indicator: 'Rendement souverain AAA 2 ans zone euro',
    unit: '%',
    impact_duration_days: 45,
    severity: 0.75,
    sectors: ['Banques', 'Industrie', 'Consommation'],
  },
  {
    id: 'ecb_hicp_headline',
    dataflow: 'HICP',
    sdmxCode: 'M.U2.N.000000.4D0.ANR',
    theme: 'Inflation zone euro',
    indicator: 'IPCH global zone euro (glissement annuel)',
    unit: '%',
    impact_duration_days: 60,
    severity: 0.85,
    sectors: ['Consommation', 'Luxe', 'Énergie', 'Industrie'],
  },
  {
    id: 'ecb_hicp_core',
    dataflow: 'HICP',
    sdmxCode: 'M.U2.N.XEF000.4D0.ANR',
    theme: 'Inflation zone euro',
    indicator: 'IPCH sous-jacent hors énergie et alimentation',
    unit: '%',
    impact_duration_days: 60,
    severity: 0.8,
    sectors: ['Consommation', 'Luxe', 'Santé', 'Industrie'],
  },
]);

function validPeriod(period) {
  const s = String(period || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidCivilDate(s);
  if (/^\d{4}-\d{2}$/.test(s)) {
    const m = Number(s.slice(5, 7));
    return m >= 1 && m <= 12;
  }
  return /^\d{4}-Q[1-4]$/.test(s);
}

/**
 * Parse une réponse CSV SDMX BCE (`?format=csvdata`).
 * Extrait uniquement TIME_PERIOD et OBS_VALUE sans inventer de valeur.
 */
export function parseEcbCsvSeries(csvText, seriesMeta, { source = 'ecb_data_portal' } = {}) {
  const lines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error(`Série BCE vide ou illisible (${seriesMeta.id}).`);
  const splitCsv = (line) => {
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i += 1; }
        else quoted = !quoted;
      } else if (ch === ',' && !quoted) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };
  const headers = splitCsv(lines[0]).map((h) => h.toUpperCase());
  const timeIdx = headers.indexOf('TIME_PERIOD');
  const valIdx = headers.indexOf('OBS_VALUE');
  if (timeIdx === -1 || valIdx === -1) throw new Error(`Schéma CSV BCE inattendu (${seriesMeta.id}).`);
  const obs = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsv(lines[i]);
    const period = cols[timeIdx];
    const rawVal = cols[valIdx];
    if (!validPeriod(period) || rawVal === '' || rawVal === undefined) continue;
    const value = Number(rawVal);
    if (!Number.isFinite(value)) continue;
    obs.push({ period, value });
  }
  if (!obs.length) throw new Error(`Aucune observation BCE exploitable (${seriesMeta.id}).`);
  obs.sort((a, b) => a.period.localeCompare(b.period));
  const latest = obs.at(-1);
  const previous = obs.length >= 2 ? obs.at(-2) : null;
  // Direction purement descriptive du signe de variation (taux/inflation en hausse = pression négative actions croissance, neutralisée à 0 si stable).
  const delta = previous ? latest.value - previous.value : 0;
  let direction = 0;
  if (previous && Math.abs(delta) > 1e-6) {
    direction = Math.max(-0.5, Math.min(0.5, Number((-delta * 0.4).toFixed(3))));
  }
  return {
    id: `${seriesMeta.id}_${latest.period}`,
    series_id: seriesMeta.id,
    theme: seriesMeta.theme,
    indicator: seriesMeta.indicator,
    value: latest.value,
    previous_value: previous ? previous.value : null,
    unit: seriesMeta.unit,
    period: latest.period,
    direction,
    impact_duration_days: seriesMeta.impact_duration_days,
    severity: seriesMeta.severity,
    sectors: seriesMeta.sectors,
    source: `${source}:${seriesMeta.dataflow}/${seriesMeta.sdmxCode}`,
  };
}

/** Construit l'URL officielle ECB Data Portal pour une série. */
export function buildEcbSeriesUrl(seriesMeta, { baseUrl = ECB_DATA_API_BASE, lastN = 5 } = {}) {
  const cleanBase = String(baseUrl || ECB_DATA_API_BASE).replace(/\/$/, '');
  return `${cleanBase}/${seriesMeta.dataflow}/${seriesMeta.sdmxCode}?format=csvdata&lastNObservations=${lastN}`;
}

/** Récupère les séries macro officielles BCE avec cache HTTP conditionnel (ETag / 304) ; tolère un échec partiel. */
export async function fetchEcbMacroSeries({
  baseUrl = ECB_DATA_API_BASE,
  db = null,
  ttlMs = 6 * 3_600_000,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  series = ECB_SERIES,
} = {}) {
  const items = [];
  const failed = [];
  for (const meta of series) {
    const url = buildEcbSeriesUrl(meta, { baseUrl, lastN: 5 });
    try {
      const res = await conditionalFetchText({
        db,
        providerId: 'ecb_data_portal',
        url,
        ttlMs,
        fetchImpl,
        timeoutMs,
        maxBytes: 2_000_000,
        headers: {
          Accept: 'text/csv, application/vnd.ecb.data+csv;version=1.0.0',
          'User-Agent': 'Meridien/1.0 (macro-research)',
        },
      });
      items.push(parseEcbCsvSeries(res.text, meta));
    } catch {
      failed.push(meta.id);
    }
  }
  if (!items.length) throw new Error('Portail de données BCE indisponible pour toutes les séries.');
  Object.defineProperty(items, 'failed_series', { value: failed, enumerable: false });
  return items;
}
