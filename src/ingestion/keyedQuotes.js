/**
 * Adaptateurs de cours de clôture (EOD) pour fournisseurs à clé personnelle (palier gratuit).
 * La clé est créée par le propriétaire (Admin › Fournisseurs) ; aucune clé n'existe dans le dépôt.
 * Formes de réponse : documentation officielle des fournisseurs (non revérifiée en ligne ici).
 * Règles : inconnu = null, close > 0 sinon ligne écartée, jamais de clé dans erreurs ni `source`.
 */
import { fetchText as defaultFetchText } from './live.js';

export const KEYED_QUOTE_PROVIDERS = Object.freeze([
  Object.freeze({ id: 'eodhd', name: 'EODHD', free_tier: '20 appels/jour (historique limité à 1 an)', calls_per_day: 20, eu_coverage: true, docs_url: 'https://eodhd.com/financial-apis/api-for-historical-data-and-volumes' }),
  Object.freeze({ id: 'twelve_data', name: 'Twelve Data', free_tier: '800 appels/jour, 8 appels/minute (Euronext généralement hors palier gratuit)', calls_per_day: 800, eu_coverage: false, docs_url: 'https://twelvedata.com/docs' }),
  Object.freeze({ id: 'alpha_vantage', name: 'Alpha Vantage', free_tier: '25 appels/jour', calls_per_day: 25, eu_coverage: true, docs_url: 'https://www.alphavantage.co/documentation/' }),
  Object.freeze({ id: 'finnhub', name: 'Finnhub', free_tier: '60 appels/minute ; /quote limité aux actions US, /stock/candle réservé aux plans payants', calls_per_day: null, eu_coverage: false, docs_url: 'https://finnhub.io/docs/api' }),
]);

const EODHD_EXCHANGE = { PA: 'PA', AS: 'AS', BR: 'BR', LS: 'LSE', MI: 'MI', DE: 'XETRA' };
const AV_SUFFIX = { PA: 'PAR', AS: 'AMS', BR: 'BRU', LS: 'LIS', MI: 'MIL', DE: 'DEX', L: 'LON' };

function split(ticker) {
  const [code, market] = String(ticker || '').trim().toUpperCase().split('.');
  if (!code) throw new Error('Ticker vide');
  return { code, market: market || null };
}

/** `MC.PA` -> `MC.PA` (EODHD : code Bourse = suffixe Euronext). Ticker sans suffixe -> `.US`. */
export function eodhdSymbol(ticker) {
  const { code, market } = split(ticker);
  if (!market) return `${code}.US`;
  return `${code}.${EODHD_EXCHANGE[market] || market}`;
}

/** `MC.PA` -> `{ symbol: 'MC', exchange: 'Euronext' }` (Twelve Data). */
export function twelveDataSymbol(ticker) {
  const { code, market } = split(ticker);
  if (!market) return { symbol: code, exchange: null };
  return { symbol: code, exchange: ['PA', 'AS', 'BR', 'LS'].includes(market) ? 'Euronext' : null };
}

/** `MC.PA` -> `MC.PAR` (suffixe Alpha Vantage ; table surchargeable via `suffixes`). */
export function alphaVantageSymbol(ticker, suffixes = AV_SUFFIX) {
  const { code, market } = split(ticker);
  if (!market) return code;
  const suffix = suffixes[market];
  if (!suffix) throw new Error(`Place ${market} sans correspondance Alpha Vantage pour ${ticker}`);
  return `${code}.${suffix}`;
}

/** Finnhub gratuit : actions US uniquement (ticker sans suffixe de place). */
export function finnhubSymbol(ticker) {
  const { code, market } = split(ticker);
  if (market) throw new Error(`Finnhub gratuit : actions US uniquement (${ticker} non couvert)`);
  return code;
}

function numOrNull(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function validDate(value, now) {
  const d = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  if (new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) return null;
  if (d > now.toISOString().slice(0, 10)) return null;
  return d;
}

function buildRows(items, ticker, sourceId, sourceName, now) {
  const byDate = new Map();
  for (const it of items) {
    const date = validDate(it.date, now);
    const close = numOrNull(it.close);
    if (!date || close === null || close <= 0) continue;
    byDate.set(date, {
      ticker, date,
      open: numOrNull(it.open), high: numOrNull(it.high), low: numOrNull(it.low),
      close, volume: numOrNull(it.volume),
      source: `${sourceName}:${sourceId}-eod`,
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function parseEodhd(payload, ticker, { sourceName = 'quotes_primary', now = new Date() } = {}) {
  if (!Array.isArray(payload)) throw new Error(`Réponse EODHD inattendue pour ${ticker}`);
  return buildRows(payload.filter((r) => r && typeof r === 'object'), ticker, 'eodhd', sourceName, now);
}

export function parseTwelveData(payload, ticker, { sourceName = 'quotes_primary', now = new Date() } = {}) {
  if (!payload || typeof payload !== 'object') throw new Error(`Réponse Twelve Data inattendue pour ${ticker}`);
  if (payload.status === 'error' || !Array.isArray(payload.values)) {
    throw new Error(`Twelve Data a refusé la requête pour ${ticker} (code ${Number.isFinite(Number(payload.code)) ? Number(payload.code) : 'inconnu'})`);
  }
  return buildRows(payload.values.map((v) => ({ ...v, date: v?.datetime })), ticker, 'twelve-data', sourceName, now);
}

export function parseAlphaVantage(payload, ticker, { sourceName = 'quotes_primary', now = new Date() } = {}) {
  if (!payload || typeof payload !== 'object') throw new Error(`Réponse Alpha Vantage inattendue pour ${ticker}`);
  // Quota, clé invalide ou limite : HTTP 200 avec Note / Information / Error Message -> jamais des données.
  if (payload.Note || payload.Information || payload['Error Message']) {
    throw new Error(`Alpha Vantage a refusé la requête pour ${ticker} (quota, clé ou symbole)`);
  }
  const series = payload['Time Series (Daily)'];
  if (!series || typeof series !== 'object') throw new Error(`Série quotidienne Alpha Vantage absente pour ${ticker}`);
  const items = Object.entries(series).map(([date, v]) => ({
    date, open: v?.['1. open'], high: v?.['2. high'], low: v?.['3. low'], close: v?.['4. close'], volume: v?.['5. volume'],
  }));
  return buildRows(items, ticker, 'alpha-vantage', sourceName, now);
}

/** Finnhub /quote : {c,h,l,o,pc,d,dp,t} ; t = epoch secondes. Une seule ligne (cours du jour). */
export function parseFinnhubQuote(payload, ticker, { sourceName = 'quotes_primary', now = new Date() } = {}) {
  if (!payload || typeof payload !== 'object') throw new Error(`Réponse Finnhub inattendue pour ${ticker}`);
  if (payload.error) throw new Error(`Finnhub a refusé la requête pour ${ticker}`);
  const t = Number(payload.t);
  const date = Number.isFinite(t) && t > 0 ? new Date(t * 1000).toISOString().slice(0, 10) : null;
  return buildRows([{ date, open: payload.o, high: payload.h, low: payload.l, close: payload.c, volume: null }], ticker, 'finnhub', sourceName, now);
}

function requireKey(apiKey, provider) {
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    throw new Error(`clé ${provider} absente : à saisir dans Admin › Fournisseurs`);
  }
  return apiKey.trim();
}

function safeJson(text, provider) {
  try { return JSON.parse(text); } catch { throw new Error(`Réponse ${provider} illisible (JSON invalide)`); }
}

/** Exécute la requête ; toute erreur est expurgée de la clé avant d'être relancée. */
async function call(url, key, { fetchText, fetchImpl, timeoutMs, headers, provider }) {
  try {
    return safeJson(await fetchText(url, { fetchImpl, timeoutMs, headers: { Accept: 'application/json', ...headers } }), provider);
  } catch (err) {
    const msg = String(err?.message || 'erreur inconnue').split(key).join('***');
    throw new Error(msg);
  }
}

const defaults = (o) => ({ fetchText: o.fetchText || defaultFetchText, fetchImpl: o.fetchImpl, timeoutMs: o.timeoutMs ?? 10_000 });

export async function fetchEodhd({ ticker, apiKey, from = null, sourceName, now, ...o }) {
  const key = requireKey(apiKey, 'EODHD');
  const url = new URL(`https://eodhd.com/api/eod/${encodeURIComponent(eodhdSymbol(ticker))}`);
  url.searchParams.set('fmt', 'json');
  if (from) url.searchParams.set('from', from);
  url.searchParams.set('api_token', key); // EODHD n'accepte la clé qu'en paramètre de requête
  return parseEodhd(await call(url.toString(), key, { ...defaults(o), provider: 'EODHD' }), ticker, { sourceName, now });
}

export async function fetchTwelveData({ ticker, apiKey, outputsize = 30, exchange, sourceName, now, ...o }) {
  const key = requireKey(apiKey, 'Twelve Data');
  const m = twelveDataSymbol(ticker);
  const url = new URL('https://api.twelvedata.com/time_series');
  url.searchParams.set('symbol', m.symbol);
  if (exchange ?? m.exchange) url.searchParams.set('exchange', exchange ?? m.exchange);
  url.searchParams.set('interval', '1day');
  url.searchParams.set('outputsize', String(outputsize));
  return parseTwelveData(await call(url.toString(), key, { ...defaults(o), provider: 'Twelve Data', headers: { Authorization: `apikey ${key}` } }), ticker, { sourceName, now });
}

export async function fetchAlphaVantage({ ticker, apiKey, suffixes, outputsize = 'compact', sourceName, now, ...o }) {
  const key = requireKey(apiKey, 'Alpha Vantage');
  const url = new URL('https://www.alphavantage.co/query');
  url.searchParams.set('function', 'TIME_SERIES_DAILY');
  url.searchParams.set('symbol', alphaVantageSymbol(ticker, suffixes));
  url.searchParams.set('outputsize', outputsize);
  url.searchParams.set('apikey', key); // clé uniquement en paramètre de requête
  return parseAlphaVantage(await call(url.toString(), key, { ...defaults(o), provider: 'Alpha Vantage' }), ticker, { sourceName, now });
}

export async function fetchFinnhubQuote({ ticker, apiKey, sourceName, now, ...o }) {
  const key = requireKey(apiKey, 'Finnhub');
  const url = new URL('https://finnhub.io/api/v1/quote');
  url.searchParams.set('symbol', finnhubSymbol(ticker));
  return parseFinnhubQuote(await call(url.toString(), key, { ...defaults(o), provider: 'Finnhub', headers: { 'X-Finnhub-Token': key } }), ticker, { sourceName, now });
}
