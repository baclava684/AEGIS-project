// Découverte de l'univers des émetteurs cotés à Paris.
// Source officielle : flux AMF « Info-financière » (Opendatasoft Explore v2.1, dataset flux-amf-new-prod),
// agrégé par émetteur (group_by) ; chaque symbole est ensuite validé contre Yahoo chart (`.PA`, EUR, EQUITY).
//
// Constat sur le champ « code marché » (identificationsociete_iso_code_tkr_iso_cd_mch) : sur les données
// réelles, la seule valeur observée est « 99 » (non renseigné / autre). Il ne permet donc PAS de filtrer
// Euronext Paris ; la place de cotation est établie par Yahoo (exchangeName « PAR »). Inconnu = null.
import { fetchText as defaultFetchText } from './live.js';

export const AMF_BASE_URL = 'https://www.info-financiere.gouv.fr/api/explore/v2.1/catalog/datasets/flux-amf-new-prod/records';
export const YAHOO_CHART_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; Meridien/1.0)' };
const F = {
  ticker: 'identificationsociete_iso_code_tkr_iso_cd_tkr',
  mch: 'identificationsociete_iso_code_tkr_iso_cd_mch',
  isin: 'identificationsociete_iso_cd_isi',
  lei: 'identificationsociete_iso_cd_lei',
  name: 'identificationsociete_iso_nom_soc',
  country: 'identificationsociete_iso_pay_ss',
};
const TICKER_RE = /^[A-Z0-9]{2,6}$/;
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Construit l'URL Explore v2.1 (agrégation DISTINCT par émetteur, publiés depuis `days` jours). */
export function buildDiscoveryUrl({ baseUrl = AMF_BASE_URL, days = 400, now = new Date(), limit = 10_000 } = {}) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const groupBy = [F.ticker, F.isin, F.lei, F.name, F.country, F.mch];
  const select = [
    `${F.ticker} as ticker`, `${F.isin} as isin`, `${F.lei} as lei`, `${F.name} as name`,
    `${F.country} as country`, `${F.mch} as mch`, 'max(uin_dat_amf) as last_seen',
  ].join(', ');
  const where = `uin_dat_amf >= date'${since}' AND ${F.ticker} is not null AND ${F.isin} is not null`;
  const qs = new URLSearchParams({ select, group_by: groupBy.join(', '), where, limit: String(limit) });
  return `${baseUrl}?${qs.toString()}`;
}

/** Parse la réponse ODS ; écarte les valeurs fictives (ticker 99999999, ISIN 99…) ; une ligne par ticker (la plus récente). */
export function parseAmfIssuers(text) {
  const body = JSON.parse(text);
  const results = Array.isArray(body?.results) ? body.results : [];
  const byTicker = new Map();
  for (const r of results) {
    const ticker = clean(r.ticker ?? r[F.ticker])?.toUpperCase() ?? null;
    const isin = clean(r.isin ?? r[F.isin])?.toUpperCase() ?? null;
    if (!ticker || !TICKER_RE.test(ticker) || /^9+$/.test(ticker)) continue;
    if (!isin || !ISIN_RE.test(isin) || isin.startsWith('99')) continue;
    const row = {
      ticker_local: ticker, isin,
      lei: clean(r.lei ?? r[F.lei]), name: clean(r.name ?? r[F.name]),
      country: clean(r.country ?? r[F.country]), market_code: clean(r.mch ?? r[F.mch]),
      last_seen: clean(r.last_seen),
    };
    const prev = byTicker.get(ticker);
    if (!prev || String(row.last_seen || '') > String(prev.last_seen || '')) byTicker.set(ticker, row);
  }
  return [...byTicker.values()].sort((a, b) => a.ticker_local.localeCompare(b.ticker_local));
}

export async function discoverParisIssuers({ fetchText = defaultFetchText, fetchImpl, timeoutMs = 30_000, days = 400, baseUrl = AMF_BASE_URL, now } = {}) {
  const url = buildDiscoveryUrl({ baseUrl, days, now });
  const text = await fetchText(url, { fetchImpl, timeoutMs });
  return parseAmfIssuers(text);
}

/** Analyse une réponse Yahoo chart → {ok, ...} ou {ok:false, reason}. */
export function parseYahooValidation(text, ticker) {
  let body;
  try { body = JSON.parse(text); } catch { return { ok: false, reason: 'yahoo_json_invalide' }; }
  const result = body?.chart?.result?.[0];
  if (!result?.meta) return { ok: false, reason: 'yahoo_aucun_resultat' };
  const meta = result.meta;
  if (meta.currency !== 'EUR') return { ok: false, reason: `devise_${meta.currency ?? 'inconnue'}` };
  if (meta.instrumentType !== 'EQUITY') return { ok: false, reason: `type_${meta.instrumentType ?? 'inconnu'}` };
  const ts = Array.isArray(result.timestamp) ? result.timestamp : [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  let last = null;
  for (let i = closes.length - 1; i >= 0; i--) {
    if (typeof closes[i] === 'number' && Number.isFinite(closes[i]) && Number.isFinite(ts[i])) { last = ts[i]; break; }
  }
  if (last === null) return { ok: false, reason: 'aucune_cotation_recente' };
  return {
    ok: true, symbol: `${ticker}.PA`, currency: 'EUR', instrument_type: 'EQUITY',
    exchange: clean(meta.fullExchangeName) ?? clean(meta.exchangeName),
    long_name: clean(meta.longName) ?? clean(meta.shortName),
    last_close_date: new Date(last * 1000).toISOString().slice(0, 10),
  };
}

export async function validateYahooSymbol({ ticker, fetchText = defaultFetchText, fetchImpl, timeoutMs = 10_000 } = {}) {
  const url = `${YAHOO_CHART_BASE}/${encodeURIComponent(ticker)}.PA?interval=1d&range=5d`;
  try {
    const text = await fetchText(url, { fetchImpl, timeoutMs, headers: YAHOO_HEADERS });
    return parseYahooValidation(text, ticker);
  } catch (err) {
    const m = /^HTTP (\d{3})/.exec(err?.message || '');
    return { ok: false, reason: m ? (m[1] === '404' ? 'yahoo_introuvable' : `http_${m[1]}`) : 'reseau' };
  }
}

/** Orchestration : dédoublonne, valide (concurrence bornée), plafonne, isole les échecs. */
export async function buildUniverse({
  discover, validate, existingTickers = new Set(), existingIsins = new Set(),
  max = 400, concurrency = 4, delayMs = 0,
} = {}) {
  const issuers = await discover();
  const rejected = [];
  let skipped_existing = 0;
  const candidates = [];
  for (const it of issuers) {
    const sym = `${it.ticker_local}.PA`;
    if (existingTickers.has(sym) || existingTickers.has(it.ticker_local) || existingIsins.has(it.isin)) { skipped_existing++; continue; }
    candidates.push(it);
  }
  const companies = [];
  const seenIsins = new Set();
  let idx = 0;
  const worker = async () => {
    while (idx < candidates.length && companies.length < max) {
      const it = candidates[idx++];
      let v;
      try { v = await validate({ ticker: it.ticker_local }); } catch { v = { ok: false, reason: 'erreur_validation' }; }
      if (!v?.ok) { rejected.push({ ticker: it.ticker_local, reason: v?.reason || 'invalide' }); }
      else if (companies.length >= max || seenIsins.has(it.isin)) { /* plafond atteint ou ISIN déjà retenu */ }
      else {
        seenIsins.add(it.isin);
        companies.push({
          ticker: v.symbol, name: it.name || v.long_name || it.ticker_local, isin: it.isin, lei: it.lei,
          country: it.country, currency: 'EUR', sector: null, source: 'live:amf-universe+yahoo',
        });
      }
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  companies.sort((a, b) => a.ticker.localeCompare(b.ticker));
  return { companies, rejected, skipped_existing };
}
