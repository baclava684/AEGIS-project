import { conditionalFetchText } from './httpCache.js';
import { consumeProviderQuota } from './providerQuota.js';
import { recordProviderCall } from './providerMetrics.js';
import { bulkUpsertMacroSignals } from './batchPool.js';

/**
 * Adaptateurs FREE-KEY supplémentaires :
 * - Polygon.io (`polygon_io`) : OHLCV EOD US via en-tête `Authorization: Bearer` (jamais en URL).
 * - US Energy Information Administration (`eia_open_data`) : WTI / Brent / Henry Hub spot macro.
 */

export function parsePolygonPrevAgg(rawText, ticker) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  const r = Array.isArray(parsed?.results) ? parsed.results[0] : null;
  if (!r || !Number.isFinite(Number(r.c)) || Number(r.c) <= 0) {
    throw new Error(`Cours Polygon indisponible pour ${ticker}`);
  }
  const ts = Number(r.t);
  if (!Number.isFinite(ts) || ts <= 0) throw new Error(`Date Polygon absente pour ${ticker}`);
  const date = new Date(ts).toISOString().slice(0, 10);
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    ticker: String(ticker).toUpperCase(),
    date,
    open: num(r.o),
    high: num(r.h),
    low: num(r.l),
    close: Number(r.c),
    volume: num(r.v),
    currency: 'USD',
    source: 'polygon_io:prev-agg',
  };
}

export function parseEiaSpotJson(rawText, { seriesKey = 'wti', label = 'Pétrole WTI spot (EIA)', unit = 'USD/bbl' } = {}) {
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  const rows = Array.isArray(parsed?.response?.data) ? parsed.response.data : [];
  let best = null;
  for (const r of rows) {
    const period = String(r?.period || '').slice(0, 10);
    const val = Number(r?.value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(period) || !Number.isFinite(val) || val <= 0) continue;
    if (!best || period > best.period) {
      best = {
        id: `eia_${seriesKey}_${period}`,
        theme: 'Énergie & Inflation',
        indicator: label,
        value: Number(val.toFixed(3)),
        unit,
        period,
        direction: 0,
        severity: 0.45,
        source: `live:eia-v2:${seriesKey}`,
      };
    }
  }
  return best ? [best] : [];
}

export async function fetchPolygonQuote({
  db = null,
  apiKey,
  ticker,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  now = () => new Date(),
} = {}) {
  if (!apiKey) throw new Error('Clé Polygon.io absente (POLYGON_API_KEY ou Admin › Fournisseurs).');
  if (db) consumeProviderQuota(db, 'polygon_io', { now: now() });
  const sym = encodeURIComponent(String(ticker).toUpperCase());
  const url = `https://api.polygon.io/v2/aggs/ticker/${sym}/prev?adjusted=true`;
  const startedAt = Date.now();
  const res = await conditionalFetchText({
    db,
    providerId: 'polygon_io',
    url,
    logicalKey: `polygon:prev:${sym}`,
    ttlMs: 10 * 60_000,
    fetchImpl,
    timeoutMs,
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    now,
  });
  const quote = parsePolygonPrevAgg(res.text, ticker);
  recordProviderCall(db, 'polygon_io', { ok: true, status: res.status || 200, latencyMs: Math.max(0, Date.now() - startedAt), now: now() });
  return quote;
}

export async function fetchEiaEnergyMacro({
  db = null,
  apiKey,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  now = () => new Date(),
} = {}) {
  if (!apiKey) throw new Error('Clé EIA absente (EIA_API_KEY ou Admin › Fournisseurs).');
  if (db) consumeProviderQuota(db, 'eia_open_data', { now: now() });
  // La clé EIA est obligatoire en paramètre de requête : on utilise une logicalKey sans secret
  // pour ne jamais stocker d'URL contenant la clé dans http_cache ou les messages d'erreur.
  const url = `https://api.eia.gov/v2/petroleum/pri/spt/data/?api_key=${encodeURIComponent(apiKey)}&frequency=daily&data[0]=value&facets[series][]=RWTC&facets[series][]=RBRTE&sort[0][column]=period&sort[0][direction]=desc&length=6`;
  const res = await conditionalFetchText({
    db,
    providerId: 'eia_open_data',
    url,
    logicalKey: 'eia:petrol-spot:rwtc-rbrte',
    ttlMs: 6 * 3600_000,
    fetchImpl,
    timeoutMs,
    now,
  });
  const parsed = JSON.parse(res.text);
  const rows = Array.isArray(parsed?.response?.data) ? parsed.response.data : [];
  const wtiRows = rows.filter((r) => String(r?.series || '').toUpperCase() === 'RWTC');
  const brentRows = rows.filter((r) => String(r?.series || '').toUpperCase() === 'RBRTE');
  const items = [
    ...parseEiaSpotJson({ response: { data: wtiRows } }, { seriesKey: 'wti', label: 'Pétrole WTI spot (EIA)', unit: 'USD/bbl' }),
    ...parseEiaSpotJson({ response: { data: brentRows } }, { seriesKey: 'brent', label: 'Pétrole Brent spot (EIA)', unit: 'USD/bbl' }),
  ];
  const written = db ? bulkUpsertMacroSignals(db, items, { now: now() }).written : 0;
  return { items, written, degraded: false, sourcesDown: [] };
}
