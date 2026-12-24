import { conditionalFetchText } from './httpCache.js';
import { bulkUpsertMacroSignals } from './batchPool.js';
import { OECD_HEADERS } from './macroSeries.js';

/**
 * Connecteurs institutionnels mondiaux ZERO-KEY (8 sources officielles complémentaires) :
 * - World Bank API v2 (croissance PIB réel EMU/USA/FRA/DEU)
 * - NY Fed Markets Data API (SOFR, EFFR, OBFR — liquidité et stress financement USD)
 * - IMF DataMapper API v1 (PIB réel, dette publique % PIB, inflation)
 * - BIS SDMX CSV API v2 (taux directeurs banques centrales WS_CBPOL)
 * - OECD SDMX CSV API (Composite Leading Indicator CLI)
 * - US BLS Public API v2 (CPI-U, chômage, NFP — POST JSON officiel)
 * - INSEE BDM SDMX (séries souveraines françaises IPC / chômage)
 * - CoinGecko Public API v3 (BTC/ETH spot USD/EUR — baromètre appétit au risque / liquidité)
 *
 * Zéro donnée fabriquée : toute valeur absente/non numérique est ignorée.
 * Toutes les requêtes passent par `conditionalFetchText` (cache ETag/304, coalescing,
 * retry borné, stale-if-error) et respectent `consumeProviderQuota`.
 */

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i += 1; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function strictNum(v) {
  if (v === null || v === undefined || v === false || v === true) return NaN;
  if (typeof v === 'string' && !v.trim()) return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/** 1) World Bank API v2 JSON : `[metadata, [{ countryiso3code, date, value, indicator }]]` */
export function parseWorldBankJson(rawText, { idPrefix = 'wb', indicatorLabel = 'World Bank', unit = '%' } = {}) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  const rows = Array.isArray(parsed) && Array.isArray(parsed[1]) ? parsed[1] : [];
  const latestByCountry = new Map();
  for (const r of rows) {
    const val = strictNum(r?.value);
    const iso = String(r?.countryiso3code || r?.country?.id || '').toUpperCase();
    const year = String(r?.date || '').trim();
    if (!iso || !/^\d{4}$/.test(year) || !Number.isFinite(val)) continue;
    const prev = latestByCountry.get(iso);
    if (!prev || year > prev.period) {
      latestByCountry.set(iso, {
        id: `${idPrefix}_${iso.toLowerCase()}_${year}`,
        theme: 'Global Macro',
        indicator: `${indicatorLabel} (${iso})`,
        value: Number(val.toFixed(3)),
        unit,
        period: year,
        direction: val > 0 ? 1 : (val < 0 ? -1 : 0),
        severity: 0.4,
        source: `live:world-bank:${r?.indicator?.id || idPrefix}`,
      });
    }
  }
  return [...latestByCountry.values()];
}

/** 2) NY Fed Markets Data API JSON : `{ refRates: [{ effectiveDate, type, percentRate, volumeInBillions }] }` */
export function parseNyFedRatesJson(rawText, { expectedType = null } = {}) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  const list = Array.isArray(parsed?.refRates) ? parsed.refRates : [];
  const out = [];
  for (const r of list) {
    const date = String(r?.effectiveDate || '').slice(0, 10);
    const rate = strictNum(r?.percentRate);
    const type = String(r?.type || expectedType || '').toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(rate) || !type) continue;
    if (expectedType && type !== expectedType.toUpperCase()) continue;
    out.push({
      id: `nyfed_${type.toLowerCase()}_${date}`,
      theme: 'USD liquidity',
      indicator: `${type} rate (NY Fed)`,
      value: Number(rate.toFixed(4)),
      unit: '%',
      period: date,
      direction: 0,
      severity: 0.45,
      source: `live:ny-fed:${type.toLowerCase()}`,
    });
  }
  return out.sort((a, b) => b.period.localeCompare(a.period));
}

/**
 * 3) IMF DataMapper API v1 JSON : `{ values: { INDICATOR: { COUNTRY: { "2025": 2.4 } } } }`. The answer goes on for several years after the current
 * one: these are projections, and the last year of the list is not the latest observation. `EURO` is the euro area.
 */
export function parseImfDataMapperJson(rawText, { indicatorCode, indicatorLabel = 'IMF', unit = '%', countries = ['USA', 'FRA', 'DEU', 'EURO', 'CHN', 'JPN'], now = new Date() } = {}) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  const block = parsed?.values?.[indicatorCode];
  if (!block || typeof block !== 'object') return [];
  const out = []; const currentYear = String(now.getUTCFullYear());
  for (const iso of countries) {
    const series = block[iso];
    if (!series || typeof series !== 'object') continue;
    const years = Object.keys(series).filter((y) => /^\d{4}$/.test(y) && y <= currentYear && Number.isFinite(strictNum(series[y]))).sort();
    if (!years.length) continue;
    const latestYear = years.at(-1);
    const val = strictNum(series[latestYear]);
    out.push({
      id: `imf_${indicatorCode.toLowerCase()}_${iso.toLowerCase()}_${latestYear}`,
      theme: 'Global Macro',
      indicator: `${indicatorLabel} (${iso})`,
      value: Number(val.toFixed(3)),
      unit,
      period: latestYear,
      direction: val > 0 ? 1 : (val < 0 ? -1 : 0),
      severity: 0.35,
      source: `live:imf-datamapper:${indicatorCode}`,
    });
  }
  return out;
}

/** 4) BIS SDMX CSV API v2 : détecte les colonnes `REF_AREA`, `TIME_PERIOD`, `OBS_VALUE`. */
export function parseBisPolicyCsv(rawText) {
  const lines = String(rawText || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toUpperCase());
  const areaIdx = headers.findIndex((h) => h === 'REF_AREA' || h.startsWith('REF_AREA:'));
  const timeIdx = headers.findIndex((h) => h === 'TIME_PERIOD' || h.startsWith('TIME_PERIOD:'));
  const valIdx = headers.findIndex((h) => h === 'OBS_VALUE' || h.startsWith('OBS_VALUE:'));
  if (areaIdx < 0 || timeIdx < 0 || valIdx < 0) return [];
  const latestByArea = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const area = String(cols[areaIdx] || '').split(':')[0].trim().toUpperCase();
    const period = String(cols[timeIdx] || '').trim();
    const val = strictNum(cols[valIdx]);
    if (!area || !/^\d{4}(-\d{2})?(-\d{2})?$/.test(period) || !Number.isFinite(val)) continue;
    const prev = latestByArea.get(area);
    if (!prev || period > prev.period) {
      latestByArea.set(area, {
        id: `bis_cbp_${area.toLowerCase()}_${period}`,
        theme: 'Central banks',
        indicator: `BIS policy rate (${area})`,
        value: Number(val.toFixed(3)),
        unit: '%',
        period,
        direction: 0,
        severity: 0.4,
        source: 'live:bis-sdmx:ws_cbpol',
      });
    }
  }
  return [...latestByArea.values()];
}

/** 5) OECD SDMX CSV API : Composite Leading Indicator (CLI) — `REF_AREA`, `TIME_PERIOD`, `OBS_VALUE`. */
export function parseOecdCliCsv(rawText) {
  const lines = String(rawText || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toUpperCase());
  const areaIdx = headers.findIndex((h) => h === 'REF_AREA' || h === 'LOCATION');
  const timeIdx = headers.findIndex((h) => h === 'TIME_PERIOD' || h === 'TIME');
  const valIdx = headers.findIndex((h) => h === 'OBS_VALUE' || h === 'VALUE');
  if (areaIdx < 0 || timeIdx < 0 || valIdx < 0) return [];
  const latest = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const area = String(cols[areaIdx] || '').trim().toUpperCase();
    const period = String(cols[timeIdx] || '').trim();
    const val = strictNum(cols[valIdx]);
    if (!area || !/^\d{4}-\d{2}$/.test(period) || !Number.isFinite(val)) continue;
    const prev = latest.get(area);
    if (!prev || period > prev.period) {
      latest.set(area, {
        id: `oecd_cli_${area.toLowerCase()}_${period}`,
        theme: 'Economic cycle',
        indicator: `OECD composite leading indicator CLI (${area})`,
        value: Number(val.toFixed(3)),
        unit: 'pts',
        period,
        direction: val >= 100 ? 1 : -1,
        severity: 0.45,
        source: 'live:oecd-sdmx:df_cli',
      });
    }
  }
  return [...latest.values()];
}

/** 6) US BLS Public API v2 JSON : `{ status: 'REQUEST_SUCCEEDED', Results: { series: [{ seriesID, data: [{ year, period, value }] }] } }` */
export const BLS_SERIES_META = Object.freeze({
  CUSR0000SA0: { key: 'cpi_u', label: 'US CPI-U (BLS)', unit: 'idx' },
  CUSR0000SA0L1E: { key: 'core_cpi', label: 'US Core CPI (BLS)', unit: 'idx' },
  LNS14000000: { key: 'unrate', label: 'US unemployment rate (BLS)', unit: '%' },
  CES0000000001: { key: 'nfp', label: 'US nonfarm payrolls NFP (BLS)', unit: 'k' },
});

export function parseBlsJson(rawText) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  if (parsed?.status && parsed.status !== 'REQUEST_SUCCEEDED') return [];
  const series = Array.isArray(parsed?.Results?.series) ? parsed.Results.series : [];
  const out = [];
  for (const s of series) {
    const meta = BLS_SERIES_META[s?.seriesID];
    if (!meta || !Array.isArray(s.data)) continue;
    const row = s.data.find((d) => /^M(0[1-9]|1[0-2])$/.test(String(d?.period || '')) && Number.isFinite(strictNum(d?.value)));
    if (!row) continue;
    const mm = String(row.period).slice(1);
    const period = `${row.year}-${mm}`;
    out.push({
      id: `bls_${meta.key}_${period}`,
      theme: meta.key.includes('cpi') ? 'Inflation' : 'Emploi',
      indicator: meta.label,
      value: strictNum(row.value),
      unit: meta.unit,
      period,
      direction: 0,
      severity: 0.45,
      source: `live:bls-v2:${s.seriesID}`,
    });
  }
  return out;
}

/** 7) INSEE BDM SDMX XML (`<Obs TIME_PERIOD="2026-11" OBS_VALUE="1.8" />`) — parseur sans dépendance externe. */
export function parseInseeBdmSdmxXml(rawText, { seriesId = 'bdm', label = 'INSEE BDM', unit = '%' } = {}) {
  const xml = String(rawText || '');
  const obsRegex = /<Obs\b[^>]*>/gi;
  let best = null;
  let m;
  while ((m = obsRegex.exec(xml)) !== null) {
    const tag = m[0];
    const tp = tag.match(/TIME_PERIOD="([^"]+)"/i)?.[1];
    const ov = tag.match(/OBS_VALUE="([^"]+)"/i)?.[1];
    const val = strictNum(ov);
    if (!tp || !/^\d{4}(-\d{2}|-Q[1-4])?$/.test(tp) || !Number.isFinite(val)) continue;
    if (!best || tp > best.period) {
      best = {
        id: `insee_${seriesId}_${tp}`,
        theme: 'Macro France',
        indicator: label,
        value: Number(val.toFixed(3)),
        unit,
        period: tp,
        direction: 0,
        severity: 0.35,
        source: `live:insee-bdm:${seriesId}`,
      };
    }
  }
  return best ? [best] : [];
}

/** 8) CoinGecko Public API v3 JSON : `{ bitcoin: { usd, eur, usd_24h_change }, ethereum: { ... } }` */
export function parseCoinGeckoSimplePrice(rawText, { asOfDate = new Date().toISOString().slice(0, 10) } = {}) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  if (!parsed || typeof parsed !== 'object') return [];
  const out = [];
  for (const [coin, sym] of [['bitcoin', 'btc'], ['ethereum', 'eth']]) {
    const row = parsed[coin];
    if (!row || typeof row !== 'object') continue;
    const usd = strictNum(row.usd);
    const chg = strictNum(row.usd_24h_change);
    if (Number.isFinite(usd) && usd > 0) {
      out.push({
        id: `cg_${sym}_usd_${asOfDate}`,
        theme: 'Liquidity / Risk',
        indicator: `${sym.toUpperCase()} / USD (CoinGecko)`,
        value: Number(usd.toFixed(2)),
        unit: 'USD',
        period: asOfDate,
        direction: Number.isFinite(chg) ? (chg >= 0 ? 1 : -1) : 0,
        severity: 0.3,
        source: `live:coingecko:${coin}`,
      });
    }
  }
  return out;
}

/** Orchestrateur parallèle : collecte toutes les sources macro globales zero-key en parallèle. */
export async function fetchGlobalMacroBundle({
  db = null,
  config = {},
  fetchImpl = fetch,
  timeoutMs = 10_000,
  now = () => new Date(),
  include = null,
} = {}) {
  const allowed = (id) => !include || include.includes(id);
  const items = [];
  const sourcesDown = [];
  const tasks = [];
  const today = now().toISOString().slice(0, 10);
  const year = now().getUTCFullYear();

  const pushTask = (providerId, fn) => {
    if (!allowed(providerId)) return;
    tasks.push((async () => {
      try {
        const rows = await fn();
        items.push(...rows);
      } catch (err) {
        sourcesDown.push(`${providerId}:${err instanceof Error ? err.message : 'err'}`);
      }
    })());
  };

  pushTask('world_bank', async () => {
    const base = config.worldBankApiBase || 'https://api.worldbank.org/v2';
    const res = await conditionalFetchText({
      db, providerId: 'world_bank', quota: true,
      // One line per country and per year. Since 1960, the 100 lines of the page only held the first two countries: ten years are enough.
      url: `${base}/country/EMU;USA;FRA;DEU/indicator/NY.GDP.MKTP.KD.ZG?format=json&per_page=100&date=${year - 10}:${year}`,
      ttlMs: 24 * 3600_000, fetchImpl, timeoutMs, now,
    });
    return parseWorldBankJson(res.text, { idPrefix: 'wb_gdp', indicatorLabel: 'Real GDP growth', unit: '%' });
  });

  pushTask('ny_fed_markets', async () => {
    const base = config.nyFedApiBase || 'https://markets.newyorkfed.org/api';
    const [sofrRes, effrRes] = await Promise.all([
      conditionalFetchText({ db, providerId: 'ny_fed_markets', quota: true, url: `${base}/rates/secured/sofr/last/5.json`, ttlMs: 3600_000, fetchImpl, timeoutMs, now }),
      conditionalFetchText({ db, providerId: 'ny_fed_markets', quota: true, url: `${base}/rates/unsecured/effr/last/5.json`, ttlMs: 3600_000, fetchImpl, timeoutMs, now }),
    ]);
    return [
      ...parseNyFedRatesJson(sofrRes.text, { expectedType: 'SOFR' }).slice(0, 1),
      ...parseNyFedRatesJson(effrRes.text, { expectedType: 'EFFR' }).slice(0, 1),
    ];
  });

  pushTask('imf_sdmx', async () => {
    const base = config.imfApiBase || 'https://www.imf.org/external/datamapper/api/v1';
    const res = await conditionalFetchText({
      db, providerId: 'imf_sdmx', quota: true,
      url: `${base}/NGDP_RPCH/USA/FRA/DEU/EURO/CHN/JPN`,
      headers: { Accept: 'application/json', 'User-Agent': 'AEGIS/1.0 (macro-research)' },
      ttlMs: 24 * 3600_000, fetchImpl, timeoutMs, now,
    });
    return parseImfDataMapperJson(res.text, { indicatorCode: 'NGDP_RPCH', indicatorLabel: 'IMF real GDP growth, estimate of the year', unit: '%', now: now() });
  });

  pushTask('bis_stats', async () => {
    const base = config.bisApiBase || 'https://stats.bis.org/api/v2/data/dataflow/BIS';
    const res = await conditionalFetchText({
      db, providerId: 'bis_stats', quota: true,
      url: `${base}/WS_CBPOL/1.0/M.US+XM+GB+JP+CH?lastNObservations=1&format=csv`,
      headers: { 'User-Agent': 'AEGIS/1.0 (macro-research)', 'Accept-Language': 'en' },
      ttlMs: 12 * 3600_000, fetchImpl, timeoutMs, now,
    });
    return parseBisPolicyCsv(res.text);
  });

  pushTask('oecd_sdmx', async () => {
    const base = config.oecdApiBase || 'https://sdmx.oecd.org/public/rest/data';
    const res = await conditionalFetchText({
      db, providerId: 'oecd_sdmx', quota: true,
      url: `${base}/OECD.SDD.STES,DSD_STES@DF_CLI/.M.LI...AA...H?lastNObservations=1&format=csvfilewithlabels`,
      headers: { ...OECD_HEADERS },
      ttlMs: 12 * 3600_000, fetchImpl, timeoutMs, now,
    });
    return parseOecdCliCsv(res.text);
  });

  pushTask('coingecko_public', async () => {
    const base = config.coingeckoApiBase || 'https://api.coingecko.com/api/v3';
    const res = await conditionalFetchText({
      db, providerId: 'coingecko_public', quota: true,
      url: `${base}/simple/price?ids=bitcoin,ethereum&vs_currencies=usd,eur&include_24hr_change=true`,
      ttlMs: 15 * 60_000, fetchImpl, timeoutMs, now,
    });
    return parseCoinGeckoSimplePrice(res.text, { asOfDate: today });
  });

  await Promise.allSettled(tasks);
  const written = db ? bulkUpsertMacroSignals(db, items, { now: now() }).written : 0;
  return {
    items,
    written,
    degraded: sourcesDown.length > 0 && items.length === 0 ? true : sourcesDown.length > 0,
    sourcesDown,
  };
}
