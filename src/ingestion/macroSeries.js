/**
 * Séries macroéconomiques officielles et gratuites : BCE Data Portal (SDMX CSV), Eurostat
 * (JSON-stat 2.0) et OCDE (SDMX CSV). Aucune clé. Les observations sont stockées telles que
 * publiées dans `macro_observations` (migration 028), sans transformation ni interpolation.
 *
 * Premier passage : historique complet depuis `BACKFILL_FROM` (des milliers de points par série) ;
 * ensuite, seules les dernières observations sont relues (révisions comprises : upsert par période).
 */
import { parseCsvLine } from '../engine/csv.js';
import { rollBack } from '../db/transaction.js';

export const BACKFILL_FROM = '2000-01-01';

const ECB = { provider: 'ecb', licence: 'ESCB reuse policy: cite “Source : statistiques BCE”' };
const EUROSTAT = { provider: 'eurostat', licence: 'Eurostat: reuse authorised provided the source is acknowledged (Decision 2011/833/EU)' };
const OECD_CLI = { flow: 'OECD.SDD.STES,DSD_STES@DF_CLI,4.1', keyTemplate: '{areas}.M.LI...AA...H' };
const OECD = { provider: 'oecd', licence: 'OECD: OECD terms of use, source attribution required' };

/** Catalogue : chaque entrée = une série unique, vérifiée en réel le 2026-12-16. */
export const MACRO_SERIES = Object.freeze([
  { id: 'ecb_estr', ...ECB, key: 'EST/B.EU000A2X2A25.WT', label: '€STR (euro short-term rate)', unit: 'pct', frequency: 'B' },
  { id: 'ecb_dfr', ...ECB, key: 'FM/B.U2.EUR.4F.KR.DFR.LEV', label: 'ECB deposit facility rate', unit: 'pct', frequency: 'B' },
  { id: 'ecb_yc_2y', ...ECB, key: 'YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y', label: 'AAA curve euro area, 2Y rate', unit: 'pct', frequency: 'B' },
  { id: 'ecb_yc_10y', ...ECB, key: 'YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y', label: 'AAA curve euro area, 10Y rate', unit: 'pct', frequency: 'B' },
  { id: 'eurostat_hicp_ea', ...EUROSTAT, dataset: 'prc_hicp_minr', filters: { unit: 'RCH_A', coicop18: 'TOTAL', geo: 'EA' }, label: 'Euro area HICP, year on year', unit: 'pct', frequency: 'M' },
  { id: 'eurostat_hicp_fr', ...EUROSTAT, dataset: 'prc_hicp_minr', filters: { unit: 'RCH_A', coicop18: 'TOTAL', geo: 'FR' }, label: 'France HICP, year on year', unit: 'pct', frequency: 'M' },
  { id: 'eurostat_unemployment_fr', ...EUROSTAT, dataset: 'une_rt_m', filters: { s_adj: 'SA', age: 'TOTAL', sex: 'T', unit: 'PC_ACT', geo: 'FR' }, label: 'France unemployment (SA, % of labour force)', unit: 'pct', frequency: 'M' },
  { id: 'oecd_cli_fr', ...OECD, ...OECD_CLI, refArea: 'FRA', label: 'OECD composite leading indicator, France', unit: 'index', frequency: 'M' },
  { id: 'oecd_cli_de', ...OECD, ...OECD_CLI, refArea: 'DEU', label: 'OECD composite leading indicator, Germany', unit: 'index', frequency: 'M' },
  { id: 'oecd_cli_us', ...OECD, ...OECD_CLI, refArea: 'USA', label: 'OECD composite leading indicator, United States', unit: 'index', frequency: 'M' },
  { id: 'oecd_cli_g7', ...OECD, ...OECD_CLI, refArea: 'G7', label: 'OECD composite leading indicator, G7', unit: 'index', frequency: 'M' },
]);

const BASE_URLS = {
  ecb: 'https://data-api.ecb.europa.eu/service/data',
  eurostat: 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data',
  oecd: 'https://sdmx.oecd.org/public/rest/data',
};

/** Période publiée → date civile de rattachement (mois et trimestre : premier jour). */
export function periodToDate(period) {
  const p = String(period || '');
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p);
  if (m) return p;
  m = /^(\d{4})-(\d{2})$/.exec(p);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${p}-01`;
  m = /^(\d{4})-Q([1-4])$/.exec(p);
  if (m) return `${m[1]}-${String((+m[2] - 1) * 3 + 1).padStart(2, '0')}-01`;
  m = /^(\d{4})$/.exec(p);
  if (m) return `${p}-01-01`;
  return null;
}

/** SDMX CSV (BCE `format=csvdata`, OCDE `application/vnd.sdmx.data+csv`) → [{ period, value }]. */
export function parseSdmxCsv(text, { refArea = null } = {}) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 1) throw new Error('Empty SDMX response.');
  const header = parseCsvLine(lines[0]);
  const iPeriod = header.indexOf('TIME_PERIOD');
  const iValue = header.indexOf('OBS_VALUE');
  const iArea = header.indexOf('REF_AREA');
  if (iPeriod < 0 || iValue < 0) throw new Error('Unexpected SDMX response (TIME_PERIOD / OBS_VALUE missing).');
  if (refArea && iArea < 0) throw new Error('SDMX response without REF_AREA: area cannot be isolated.');
  const out = [];
  for (const line of lines.slice(1)) {
    const row = parseCsvLine(line);
    if (refArea && row[iArea] !== refArea) continue;
    const raw = row[iValue];
    const value = raw === '' || raw === undefined ? NaN : Number(raw);
    if (!Number.isFinite(value) || !periodToDate(row[iPeriod])) continue; // valeur manquante : jamais 0
    out.push({ period: row[iPeriod], value });
  }
  return out;
}

/**
 * JSON-stat 2.0 (Eurostat) → [{ period, value }]. Toutes les dimensions autres que `time`
 * doivent être réduites à une seule modalité par les filtres : sinon la réponse est rejetée.
 */
export function parseJsonStat(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!data || !Array.isArray(data.id) || !Array.isArray(data.size) || !data.dimension || !data.value) {
    throw new Error('Unexpected JSON-stat response.');
  }
  const timePos = data.id.indexOf('time');
  if (timePos < 0) throw new Error('Missing time dimension.');
  data.id.forEach((dim, i) => {
    if (i !== timePos && data.size[i] !== 1) throw new Error(`Dimension ${dim} not filtered (${data.size[i]} categories).`);
  });
  const timeIndex = data.dimension.time.category.index;
  const out = [];
  for (const [period, pos] of Object.entries(timeIndex)) {
    const raw = Array.isArray(data.value) ? data.value[pos] : data.value[String(pos)];
    if (raw === null || raw === undefined || !Number.isFinite(Number(raw)) || !periodToDate(period)) continue;
    out.push({ period, value: Number(raw) });
  }
  return out.sort((a, b) => a.period.localeCompare(b.period));
}

/** URL d'une série ; `since` = date civile (historique) ou null (dernières observations). */
export function seriesUrl(series, { since = null, baseUrls = BASE_URLS, areas: areasOverride = null } = {}) {
  if (series.provider === 'ecb') {
    const url = new URL(`${baseUrls.ecb}/${series.key}`);
    url.searchParams.set('format', 'csvdata');
    if (since) url.searchParams.set('startPeriod', since);
    else url.searchParams.set('lastNObservations', '15');
    return url.toString();
  }
  if (series.provider === 'eurostat') {
    const url = new URL(`${baseUrls.eurostat}/${series.dataset}`);
    url.searchParams.set('format', 'JSON');
    for (const [k, v] of Object.entries(series.filters)) url.searchParams.set(k, v);
    if (since) url.searchParams.set('sinceTimePeriod', since.slice(0, 7));
    else url.searchParams.set('lastTimePeriod', '6');
    return url.toString();
  }
  if (series.provider === 'oecd') {
    // Une requête pour toutes les zones du même flux (l'API OCDE limite fortement le débit).
    const areas = (Array.isArray(areasOverride) && areasOverride.length ? areasOverride : [series.refArea]).join('+');
    const url = new URL(`${baseUrls.oecd}/${series.flow}/${series.keyTemplate.replace('{areas}', areas)}`);
    if (since) url.searchParams.set('startPeriod', since.slice(0, 7));
    else url.searchParams.set('lastNObservations', '6');
    return url.toString();
  }
  throw new Error(`Unknown macro provider: ${series.provider}`);
}

/** Node adds `Accept-Language: *` to a request that names no language, and the OECD answers "500 Internal server error" to it (seen on 2026-12-24), unless its cache already has the answer. */
export const OECD_HEADERS = Object.freeze({ 'Accept-Language': 'en' });

function headersFor(series) {
  if (series.provider === 'oecd') return { Accept: 'application/vnd.sdmx.data+csv', ...OECD_HEADERS };
  if (series.provider === 'eurostat') return { Accept: 'application/json' };
  return { Accept: 'text/csv' };
}

/**
 * Collecte séquentielle de toutes les séries ; l'échec d'une série n'arrête pas les autres.
 * `hasHistory(seriesId)` décide entre rattrapage complet et relecture des dernières périodes.
 */
export async function fetchMacroSeries({
  fetchText, fetchImpl, timeoutMs = 30_000, series = MACRO_SERIES, hasHistory = () => false, today, now = () => new Date(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), retryDelayMs = 3_000, pauseMs = 500,
}) {
  const retrievedAt = now().toISOString();
  const limit = today || retrievedAt.slice(0, 10);
  const items = [];
  const failed = [];
  const responses = new Map(); // requête OCDE groupée : une réponse partagée par les séries du même flux
  const refused = new Map(); // and so is its failure: the source is not asked again, three times over, for each of them
  const get = async (url, s) => {
    if (responses.has(url)) return responses.get(url);
    if (refused.has(url)) throw refused.get(url);
    let lastError;
    // Jusqu'à trois tentatives espacées (délai dépassé, 429, 503) : la BCE dépasse parfois 30 s et
    // l'OCDE limite le débit par fenêtres de temps.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt) await sleep(attempt === 1 ? retryDelayMs : retryDelayMs * 7);
      try {
        const body = await fetchText(url, { fetchImpl, timeoutMs, headers: headersFor(s) });
        responses.set(url, body);
        return body;
      } catch (err) { lastError = err; }
    }
    refused.set(url, lastError);
    throw lastError;
  };
  let first = true;
  for (const s of series) {
    try {
      const since = hasHistory(s.id) ? null : BACKFILL_FROM;
      let url;
      if (s.provider === 'oecd') {
        const group = series.filter((o) => o.provider === 'oecd' && o.flow === s.flow);
        const groupSince = group.some((o) => !hasHistory(o.id)) ? BACKFILL_FROM : null;
        url = seriesUrl(s, { since: groupSince, areas: group.map((o) => o.refArea) });
      } else {
        url = seriesUrl(s, { since });
      }
      if (!first && !responses.has(url) && !refused.has(url)) await sleep(pauseMs);
      first = false;
      const body = await get(url, s);
      const points = s.provider === 'eurostat' ? parseJsonStat(body) : parseSdmxCsv(body, { refArea: s.refArea || null });
      if (!points.length) throw new Error('Empty series.');
      for (const p of points) {
        const periodDate = periodToDate(p.period);
        if (!periodDate || periodDate > limit) continue; // aucune période future
        items.push({
          id: `${s.id}_${p.period}`, series_id: s.id, provider: s.provider, label: s.label, unit: s.unit,
          frequency: s.frequency, period: p.period, period_date: periodDate, value: p.value,
          source_url: url, licence: s.licence, retrieved_at: retrievedAt,
        });
      }
    } catch {
      failed.push(s.id);
    }
  }
  return { items, failed, retrievedAt };
}

/** Upsert idempotent (clé série + période) ; une révision publiée remplace la valeur. */
export function persistMacroObservations(db, items) {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO macro_observations (id, series_id, provider, label, unit, frequency, period, period_date, value, source_url, licence, retrieved_at, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(series_id, period) DO UPDATE SET
      value = excluded.value, label = excluded.label, unit = excluded.unit, source_url = excluded.source_url,
      licence = excluded.licence, retrieved_at = excluded.retrieved_at, updated = excluded.updated
  `);
  let written = 0;
  db.exec('BEGIN');
  try {
    for (const it of items || []) {
      if (!it?.series_id || !Number.isFinite(it.value) || !it.period_date) continue;
      stmt.run(it.id, it.series_id, it.provider, it.label, it.unit, it.frequency, it.period, it.period_date, it.value,
        it.source_url, it.licence, it.retrieved_at, now, now);
      written += 1;
    }
    db.exec('COMMIT');
  } catch (err) {
    rollBack(db);
    throw err;
  }
  return written;
}

/** Lecture API : catalogue avec dernière valeur, ou historique d'une série. */
export function listMacroSeries(db) {
  const latest = db.prepare(`
    SELECT o.series_id, o.period, o.period_date, o.value, o.retrieved_at,
      (SELECT COUNT(*) FROM macro_observations c WHERE c.series_id = o.series_id) AS observations
    FROM macro_observations o
    WHERE o.period_date = (SELECT MAX(period_date) FROM macro_observations m WHERE m.series_id = o.series_id)
  `).all();
  const byId = new Map(latest.map((row) => [row.series_id, row]));
  return MACRO_SERIES.map((s) => {
    const row = byId.get(s.id);
    return {
      id: s.id, provider: s.provider, label: s.label, unit: s.unit, frequency: s.frequency, licence: s.licence,
      latest: row ? { period: row.period, value: row.value, retrieved_at: row.retrieved_at } : null,
      observations: row?.observations ?? 0,
    };
  });
}

export function macroSeriesHistory(db, seriesId, { from = null, limit = 5000 } = {}) {
  const bounded = Math.min(20_000, Math.max(1, Number.parseInt(limit, 10) || 5000));
  const rows = from
    ? db.prepare('SELECT period, period_date, value FROM macro_observations WHERE series_id = ? AND period_date >= ? ORDER BY period_date ASC LIMIT ?').all(seriesId, from, bounded)
    : db.prepare('SELECT period, period_date, value FROM (SELECT period, period_date, value FROM macro_observations WHERE series_id = ? ORDER BY period_date DESC LIMIT ?) ORDER BY period_date ASC').all(seriesId, bounded);
  return rows.map((r) => ({ ...r }));
}
