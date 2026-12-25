import crypto from 'node:crypto';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { consumeProviderQuota } from './providerQuota.js';
import { recordProviderCall } from './providerMetrics.js';
import { currencyUnit, inMajorUnit } from './currencyUnits.js';

/**
 * Adaptateurs et parseurs réels pour les 3 fournisseurs à clé gratuite précédemment
 * marqués `registry_only` : Alpha Vantage, Finnhub et Twelve Data.
 *
 * Sécurité :
 * - Finnhub : clé transmise via l'en-tête `X-Finnhub-Token` (jamais dans l'URL).
 * - Twelve Data : clé transmise via l'en-tête `Authorization: apikey <key>` (jamais dans l'URL).
 * - Alpha Vantage : l'API n'accepte que `?apikey=` (pas d'en-tête) ; les URL sont toujours
 *   masquées dans les messages d'erreur.
 * - Quotas suivis dans `provider_usage` avant chaque appel réseau.
 */
const numOrNull = (value) => {
  if (value === undefined || value === null || value === '' || value === 'None' || value === '-') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

function parseJson(payload, label) {
  if (typeof payload !== 'string') return payload;
  try { return JSON.parse(payload); } catch { throw new Error(`Unreadable ${label} response (JSON expected).`); }
}

function assertOkOrMaskError(res, label) {
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${label}.`);
}

// ------------------------------------------------------------------ Alpha Vantage
function assertAlphaVantageBody(data) {
  if (!data || typeof data !== 'object') throw new Error('Invalid Alpha Vantage response.');
  if (typeof data.Note === 'string' && data.Note.trim()) {
    throw Object.assign(new Error('Alpha Vantage quota reached (per-minute or daily limit).'), { code: 'PROVIDER_QUOTA_EXCEEDED' });
  }
  if (typeof data.Information === 'string' && data.Information.trim()) {
    const isQuota = /rate limit|requests per day|call frequency|premium/i.test(data.Information);
    throw Object.assign(new Error(isQuota ? 'Alpha Vantage quota or plan restriction reached.' : 'Unexpected Alpha Vantage message.'), { code: isQuota ? 'PROVIDER_QUOTA_EXCEEDED' : 'PROVIDER_ERROR' });
  }
  if (typeof data['Error Message'] === 'string' && data['Error Message'].trim()) {
    throw new Error('Symbol or request rejected by Alpha Vantage.');
  }
}

export function parseAlphaVantageQuote(payload, ticker, source = 'quotes_alpha_vantage') {
  const data = parseJson(payload, 'Alpha Vantage');
  assertAlphaVantageBody(data);
  const gq = data['Global Quote'];
  if (!gq || typeof gq !== 'object' || !gq['05. price']) {
    throw new Error(`Alpha Vantage price unavailable for ${ticker}.`);
  }
  const date = String(gq['07. latest trading day'] || '').slice(0, 10);
  const close = numOrNull(gq['05. price']);
  if (!isValidCivilDate(date) || close === null || close <= 0) {
    throw new Error(`Invalid Alpha Vantage price for ${ticker}.`);
  }
  return {
    ticker,
    date,
    open: numOrNull(gq['02. open']),
    high: numOrNull(gq['03. high']),
    low: numOrNull(gq['04. low']),
    close,
    volume: numOrNull(gq['06. volume']) !== null ? Math.round(numOrNull(gq['06. volume'])) : null,
    source: `${source}:alpha-vantage-global-quote`,
  };
}

export function parseAlphaVantageDailyHistory(payload, ticker, { maxDays = 100, source = 'alpha_vantage:daily' } = {}) {
  const data = parseJson(payload, 'Alpha Vantage');
  assertAlphaVantageBody(data);
  const series = data['Time Series (Daily)'];
  if (!series || typeof series !== 'object') {
    throw new Error(`Alpha Vantage history unavailable for ${ticker}.`);
  }
  const rows = [];
  for (const [date, bar] of Object.entries(series)) {
    if (!isValidCivilDate(date) || !bar || typeof bar !== 'object') continue;
    const close = numOrNull(bar['4. close']);
    if (close === null || close <= 0) continue;
    const vol = numOrNull(bar['5. volume']);
    rows.push({
      ticker,
      date,
      open: numOrNull(bar['1. open']),
      high: numOrNull(bar['2. high']),
      low: numOrNull(bar['3. low']),
      close,
      adj_close: null,
      volume: vol !== null && vol >= 0 ? Math.round(vol) : null,
      source,
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return maxDays ? rows.slice(-maxDays) : rows;
}

export function parseAlphaVantageEarnings(payload, ticker, { maxPeriods = 12 } = {}) {
  const data = parseJson(payload, 'Alpha Vantage');
  assertAlphaVantageBody(data);
  const list = Array.isArray(data.quarterlyEarnings) ? data.quarterlyEarnings : [];
  return list.slice(0, maxPeriods).map((row) => {
    const pubDate = String(row.reportedDate || '').slice(0, 10);
    const fiscal = String(row.fiscalDateEnding || '').slice(0, 10);
    if (!isValidCivilDate(pubDate) || !isValidCivilDate(fiscal)) return null;
    const q = Math.floor((Number(fiscal.slice(5, 7)) - 1) / 3) + 1;
    const period = `${fiscal.slice(0, 4)}-Q${q}`;
    return {
      id: `earn_av_${ticker}_${period}`,
      ticker,
      period,
      date_publication: pubDate,
      revenue: null,
      revenue_est: null,
      eps: numOrNull(row.reportedEPS),
      eps_est: numOrNull(row.estimatedEPS),
      guidance: null,
      fcf: null,
      net_debt: null,
      per: null,
      ebit_margin_pct: null,
      source: 'alpha_vantage:earnings',
    };
  }).filter(Boolean);
}

// ------------------------------------------------------------------ Finnhub
export function parseFinnhubQuote(payload, ticker, source = 'quotes_finnhub') {
  const data = parseJson(payload, 'Finnhub');
  if (!data || typeof data !== 'object') throw new Error(`Invalid Finnhub response for ${ticker}.`);
  if (typeof data.error === 'string' && data.error.trim()) {
    throw new Error(/limit/i.test(data.error) ? 'Finnhub quota reached.' : 'Finnhub request rejected.');
  }
  const close = numOrNull(data.c);
  const ts = numOrNull(data.t);
  if (close === null || close <= 0 || ts === null || ts <= 0) {
    throw new Error(`Finnhub price unavailable for ${ticker}.`);
  }
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  if (!isValidCivilDate(date)) throw new Error(`Invalid Finnhub date for ${ticker}.`);
  return {
    ticker,
    date,
    open: numOrNull(data.o) > 0 ? numOrNull(data.o) : null,
    high: numOrNull(data.h) > 0 ? numOrNull(data.h) : null,
    low: numOrNull(data.l) > 0 ? numOrNull(data.l) : null,
    close,
    volume: null, // Finnhub /quote ne fournit pas le volume journalier.
    source: `${source}:finnhub-quote`,
  };
}

export function parseFinnhubCompanyNews(payload, ticker, { now = new Date(), sourceName = 'Finnhub News' } = {}) {
  const data = parseJson(payload, 'Finnhub');
  if (!Array.isArray(data)) throw new Error('Invalid Finnhub news response.');
  const today = now.toISOString().slice(0, 10);
  return data.slice(0, 30).map((entry) => {
    const title = String(entry?.headline || '').trim().slice(0, 240);
    const ts = numOrNull(entry?.datetime);
    if (!title || ts === null || ts <= 0 || ts >= 8.64e12) return null; // one absurd moment must not lose the others
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    if (!isValidCivilDate(date) || date > today) return null;
    const url = typeof entry.url === 'string' && /^https:\/\//i.test(entry.url) ? entry.url : null;
    const rawId = entry.id ? String(entry.id) : `${ticker}:${date}:${title}`;
    return {
      id: `news_fh_${crypto.createHash('sha256').update(rawId).digest('hex').slice(0, 24)}`,
      date,
      title,
      source: entry.source ? `${sourceName} (${String(entry.source).slice(0, 40)})` : sourceName,
      url,
      summary: String(entry.summary || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400),
      sentiment: 0,
      tickers: [ticker],
      sectors: [],
      impact: 'faible',
      regulation: 0,
    };
  }).filter(Boolean);
}

export function parseFinnhubEarnings(payload, ticker, { maxPeriods = 8 } = {}) {
  const data = parseJson(payload, 'Finnhub');
  if (!Array.isArray(data)) throw new Error('Invalid Finnhub earnings response.');
  return data.slice(0, maxPeriods).map((row) => {
    const fiscal = String(row?.period || '').slice(0, 10);
    if (!isValidCivilDate(fiscal)) return null;
    const q = Number.isInteger(row?.quarter) && row.quarter >= 1 && row.quarter <= 4
      ? row.quarter
      : Math.floor((Number(fiscal.slice(5, 7)) - 1) / 3) + 1;
    const year = Number.isInteger(row?.year) ? row.year : Number(fiscal.slice(0, 4));
    const period = `${year}-Q${q}`;
    return {
      id: `earn_fh_${ticker}_${period}`,
      ticker,
      period,
      date_publication: fiscal,
      revenue: null,
      revenue_est: null,
      eps: numOrNull(row?.actual),
      eps_est: numOrNull(row?.estimate),
      guidance: null,
      fcf: null,
      net_debt: null,
      per: null,
      ebit_margin_pct: null,
      source: 'finnhub:earnings',
    };
  }).filter(Boolean);
}

// ------------------------------------------------------------------ Twelve Data
function assertTwelveDataBody(data) {
  if (!data || typeof data !== 'object') throw new Error('Invalid Twelve Data response.');
  if (data.status === 'error' || (Number.isFinite(Number(data.code)) && Number(data.code) >= 400)) {
    const code = Number(data.code);
    if (code === 429) throw Object.assign(new Error('Twelve Data quota reached.'), { code: 'PROVIDER_QUOTA_EXCEEDED' });
    throw new Error(`Twelve Data error${code ? ` (${code})` : ''}.`);
  }
}

export function parseTwelveDataQuote(payload, ticker, source = 'quotes_twelve_data') {
  const data = parseJson(payload, 'Twelve Data');
  assertTwelveDataBody(data);
  const close = numOrNull(data.close ?? data.price);
  const date = String(data.datetime || '').slice(0, 10);
  if (close === null || close <= 0 || !isValidCivilDate(date)) {
    throw new Error(`Twelve Data price unavailable for ${ticker}.`);
  }
  const vol = numOrNull(data.volume);
  return inMajorUnit({
    ticker,
    date,
    open: numOrNull(data.open),
    high: numOrNull(data.high),
    low: numOrNull(data.low),
    close,
    volume: vol !== null && vol >= 0 ? Math.round(vol) : null,
    source: `${source}:twelve-data-quote`,
  }, data.currency);
}

export function parseTwelveDataTimeSeries(payload, ticker, { source = 'twelve_data:time_series' } = {}) {
  const data = parseJson(payload, 'Twelve Data');
  assertTwelveDataBody(data);
  if (!Array.isArray(data.values) || !data.values.length) {
    throw new Error(`Empty Twelve Data history for ${ticker}.`);
  }
  const rows = [];
  for (const bar of data.values) {
    const date = String(bar?.datetime || '').slice(0, 10);
    const close = numOrNull(bar?.close);
    if (!isValidCivilDate(date) || close === null || close <= 0) continue;
    const vol = numOrNull(bar?.volume);
    rows.push(inMajorUnit({
      ticker,
      date,
      open: numOrNull(bar?.open),
      high: numOrNull(bar?.high),
      low: numOrNull(bar?.low),
      close,
      adj_close: null,
      volume: vol !== null && vol >= 0 ? Math.round(vol) : null,
      source,
    }, data.meta?.currency));
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

export function parseTwelveDataDividends(payload, ticker) {
  const data = parseJson(payload, 'Twelve Data');
  assertTwelveDataBody(data);
  const list = Array.isArray(data.dividends) ? data.dividends : [];
  // In pence or in pounds? Twelve Data does not say it for a dividend: not read.
  const { currency, factor } = currencyUnit(data.meta?.currency);
  if (factor !== 1) return [];
  return list.map((row) => {
    const exDate = String(row?.ex_date || '').slice(0, 10);
    const amount = numOrNull(row?.amount);
    if (!isValidCivilDate(exDate) || amount === null || amount <= 0 || !currency || !/^[A-Z]{3}$/.test(currency)) return null;
    return {
      id: `div_td_${ticker}_${exDate}`,
      ticker,
      fiscal_year: Number(exDate.slice(0, 4)),
      // Stored value: part of the unique identity of a dividend (idx_dividends_event). Only its display is translated.
      label: 'Dividende Twelve Data',
      amount,
      yield_pct: null,
      announce_date: null,
      ex_date: exDate,
      pay_date: null,
      currency,
      status: 'unknown',
      source: 'twelve_data:dividends',
    };
  }).filter(Boolean);
}

// ------------------------------------------------------------------ Tiingo & EODHD
export function eodhdSymbol(ticker) {
  const raw = String(ticker || '').trim().toUpperCase();
  if (!raw) return raw;
  return raw.includes('.') ? raw : `${raw}.US`;
}

export function parseTiingoPrices(payload, ticker, { source = 'tiingo:daily' } = {}) {
  const data = parseJson(payload, 'Tiingo');
  if (!Array.isArray(data) || !data.length) throw new Error(`Tiingo history unavailable for ${ticker}.`);
  const rows = [];
  for (const bar of data) {
    const date = String(bar?.date || '').slice(0, 10);
    const close = numOrNull(bar?.close);
    if (!isValidCivilDate(date) || close === null || close <= 0) continue;
    const vol = numOrNull(bar?.volume);
    rows.push({
      ticker,
      date,
      open: numOrNull(bar?.open),
      high: numOrNull(bar?.high),
      low: numOrNull(bar?.low),
      close,
      adj_close: numOrNull(bar?.adjClose),
      volume: vol !== null && vol >= 0 ? Math.round(vol) : null,
      source,
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) throw new Error(`No valid Tiingo bar for ${ticker}.`);
  return inSharesOfToday(rows, new Map(data.map((bar) => [String(bar?.date || '').slice(0, 10), numOrNull(bar?.splitFactor)])));
}

/**
 * Tiingo gives the prices as they were traded, and the ratio of each split on its day (`splitFactor`). The history of AEGIS is in the shares of today, like that of Yahoo:
 * the prices before a split are divided by its ratio, the volumes multiplied. `adjClose` would also take the dividends off.
 */
function inSharesOfToday(rows, splitOn) {
  let ratio = 1;
  const divided = (value) => (value === null ? null : Number((value / ratio).toFixed(6)));
  for (const row of [...rows].reverse()) {
    if (ratio !== 1) {
      for (const field of ['open', 'high', 'low', 'close']) row[field] = divided(row[field]);
      if (row.volume !== null) row.volume = Math.round(row.volume * ratio);
    }
    const split = splitOn.get(row.date);
    if (split > 0) ratio *= split;
  }
  return rows;
}

export function parseTiingoQuote(payload, ticker, source = 'quotes_tiingo') {
  const rows = parseTiingoPrices(payload, ticker, { source: `${source}:tiingo-daily` });
  const latest = rows.at(-1);
  return {
    ticker,
    date: latest.date,
    open: latest.open,
    high: latest.high,
    low: latest.low,
    close: latest.close,
    adj_close: latest.adj_close,
    volume: latest.volume,
    source: `${source}:tiingo-daily`,
  };
}

export function parseEodhdPrices(payload, ticker, { source = 'eodhd:eod' } = {}) {
  const data = parseJson(payload, 'EODHD');
  if (!Array.isArray(data) || !data.length) throw new Error(`EODHD history unavailable for ${ticker}.`);
  const rows = [];
  for (const bar of data) {
    const date = String(bar?.date || '').slice(0, 10);
    const close = numOrNull(bar?.close);
    if (!isValidCivilDate(date) || close === null || close <= 0) continue;
    const vol = numOrNull(bar?.volume);
    rows.push({
      ticker,
      date,
      open: numOrNull(bar?.open),
      high: numOrNull(bar?.high),
      low: numOrNull(bar?.low),
      close,
      adj_close: numOrNull(bar?.adjusted_close),
      volume: vol !== null && vol >= 0 ? Math.round(vol) : null,
      source,
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) throw new Error(`No valid EODHD bar for ${ticker}.`);
  return rows;
}

export function parseEodhdQuote(payload, ticker, source = 'quotes_eodhd') {
  const rows = parseEodhdPrices(payload, ticker, { source: `${source}:eodhd-eod` });
  const latest = rows.at(-1);
  return {
    ticker,
    date: latest.date,
    open: latest.open,
    high: latest.high,
    low: latest.low,
    close: latest.close,
    adj_close: latest.adj_close,
    volume: latest.volume,
    source: `${source}:eodhd-eod`,
  };
}

// ------------------------------------------------------------------ Fabrique d'adaptateurs
export function createExtraProviderAdapters({ db, config, fetchImpl = fetch, resolveSecret = null }) {
  const timeoutMs = config.liveFetchTimeoutMs || 8_000;
  const secretFor = (id, fallback = '') => (resolveSecret ? resolveSecret(id)?.value : fallback) || '';

  const callJson = async (providerId, url, { headers = {}, cost = 1, label }) => {
    try {
      consumeProviderQuota(db, providerId, { cost });
    } catch (err) {
      recordProviderCall(db, providerId, { ok: false, quotaBlocked: true, errorCode: 'QUOTA_EXCEEDED' });
      throw err;
    }
    const startedAt = Date.now();
    let res;
    try {
      res = await fetchImpl(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'AEGIS/1.0', ...headers },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      recordProviderCall(db, providerId, { ok: false, latencyMs: Date.now() - startedAt, errorCode: 'NETWORK_ERROR' });
      throw new Error(`${label} connection unavailable.`);
    }
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      recordProviderCall(db, providerId, { ok: false, status: res.status, latencyMs, errorCode: `HTTP_${res.status}` });
      assertOkOrMaskError(res, label);
    }
    recordProviderCall(db, providerId, { ok: true, status: res.status, latencyMs });
    return parseJson(await res.text(), label);
  };

  const avRequest = async (params) => {
    const key = secretFor('alpha_vantage', config.alphaVantageApiKey);
    if (!key) throw new Error('Alpha Vantage not configured: add a key in Admin › Providers.');
    const url = new URL('https://www.alphavantage.co/query');
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    url.searchParams.set('apikey', key);
    return callJson('alpha_vantage', url.toString(), { label: 'Alpha Vantage' });
  };

  const finnhubRequest = async (path, params) => {
    const key = secretFor('finnhub', config.finnhubApiKey);
    if (!key) throw new Error('Finnhub not configured: add a key in Admin › Providers.');
    const url = new URL(`https://finnhub.io/api/v1/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    return callJson('finnhub', url.toString(), { headers: { 'X-Finnhub-Token': key }, label: 'Finnhub' });
  };

  const twelveRequest = async (path, params) => {
    const key = secretFor('twelve_data', config.twelveDataApiKey);
    if (!key) throw new Error('Twelve Data not configured: add a key in Admin › Providers.');
    const url = new URL(`https://api.twelvedata.com/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    return callJson('twelve_data', url.toString(), { headers: { Authorization: `apikey ${key}` }, label: 'Twelve Data' });
  };

  const tiingoRequest = async (ticker, startDate = null) => {
    const key = secretFor('tiingo', config.tiingoApiKey);
    if (!key) throw new Error('Tiingo not configured: add a key in Admin › Providers.');
    const url = new URL(`https://api.tiingo.com/tiingo/daily/${encodeURIComponent(ticker)}/prices`);
    if (startDate) url.searchParams.set('startDate', startDate);
    return callJson('tiingo', url.toString(), { headers: { Authorization: `Token ${key}` }, label: 'Tiingo' });
  };

  const eodhdRequest = async (ticker, from = null) => {
    const key = secretFor('eodhd', config.eodhdApiKey);
    if (!key) throw new Error('EODHD not configured: add a key in Admin › Providers.');
    const url = new URL(`https://eodhd.com/api/eod/${encodeURIComponent(eodhdSymbol(ticker))}`);
    url.searchParams.set('fmt', 'json');
    if (from) url.searchParams.set('from', from);
    url.searchParams.set('api_token', key);
    return callJson('eodhd', url.toString(), { label: 'EODHD' });
  };

  return {
    // Quotes
    quotes_alpha_vantage: async (ticker) => parseAlphaVantageQuote(await avRequest({ function: 'GLOBAL_QUOTE', symbol: ticker }), ticker),
    quotes_finnhub: async (ticker) => parseFinnhubQuote(await finnhubRequest('quote', { symbol: ticker }), ticker),
    quotes_twelve_data: async (ticker) => parseTwelveDataQuote(await twelveRequest('quote', { symbol: ticker }), ticker),
    quotes_tiingo: async (ticker) => parseTiingoQuote(await tiingoRequest(ticker, new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10)), ticker),
    quotes_eodhd: async (ticker) => parseEodhdQuote(await eodhdRequest(ticker, new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10)), ticker),

    // Historique journalier OHLCV (utilisé par le backfill)
    history_alpha_vantage: async (ticker) => parseAlphaVantageDailyHistory(await avRequest({ function: 'TIME_SERIES_DAILY', symbol: ticker, outputsize: 'compact' }), ticker),
    history_twelve_data: async (ticker, outputsize = 5000) => parseTwelveDataTimeSeries(await twelveRequest('time_series', { symbol: ticker, interval: '1day', outputsize: String(outputsize) }), ticker),
    history_tiingo: async (ticker, startDate = '2016-01-01') => parseTiingoPrices(await tiingoRequest(ticker, startDate), ticker),
    history_eodhd: async (ticker, from = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10)) => parseEodhdPrices(await eodhdRequest(ticker, from), ticker),

    // Dividendes / résultats / actualités complémentaires
    dividends_twelve_data: async (ticker) => parseTwelveDataDividends(await twelveRequest('dividends', { symbol: ticker }), ticker),
    earnings_alpha_vantage: async (ticker) => parseAlphaVantageEarnings(await avRequest({ function: 'EARNINGS', symbol: ticker }), ticker),
    earnings_finnhub: async (ticker) => parseFinnhubEarnings(await finnhubRequest('stock/earnings', { symbol: ticker }), ticker),
    news_finnhub: async (ticker) => {
      const to = new Date().toISOString().slice(0, 10);
      const from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      return parseFinnhubCompanyNews(await finnhubRequest('company-news', { symbol: ticker, from, to }), ticker);
    },
  };
}
