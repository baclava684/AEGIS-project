import { getDbPerfStats } from '../db/database.js';
import { LLM_USAGE_PERIODS, summarizeLlmUsage } from '../engine/aiUsage.js';
import { summarizeDataQuality } from '../engine/dataQuality.js';
import { buildMacroFeatures } from '../engine/macroFeatures.js';
import { buildMacroSnapshot } from '../engine/macroSnapshot.js';
import { readJsonBody, parsePagination } from '../http/request.js';
import { sendJson, sendCsv } from '../http/responses.js';
import { buildDataDiagnostics } from '../ingestion/dataDiagnostics.js';
import { getCacheStats, pruneHttpCache } from '../ingestion/httpCache.js';
import { buildProviderHealthSummary } from '../ingestion/providerMetrics.js';
import { getProviderUsageSummary } from '../ingestion/providerQuota.js';
import { listQuoteConsensus, listQuoteObservations, pruneQuoteObservations } from '../ingestion/quoteRouter.js';

/**
 * Qualité, provenance et opérations sur les données locales : macro, fournisseurs, consensus, cache, diagnostics, export CSV/JSON.
 * Une ligne par route : « MÉTHODE chemin » exact, puis ce qu'elle répond.
 */
/** What each file holds, the latest first. */
const EXPORTS = {
  quotes: { from: 'SELECT ticker, date, open, high, low, close, volume, CASE WHEN adj_close > 0 THEN adj_close END AS adj_close, source FROM quotes_daily', order: 'date DESC, ticker ASC', byStock: true },
  dividends: { from: 'SELECT ticker, fiscal_year, label, amount, currency, announce_date, ex_date, pay_date, status, source FROM dividends', order: 'ex_date DESC, ticker ASC', byStock: true },
  earnings: { from: 'SELECT ticker, period, date_publication, revenue, revenue_est, eps, eps_est, fcf, net_debt, guidance, source FROM earnings', order: 'date_publication DESC, ticker ASC', byStock: true },
  macro: { from: 'SELECT id, theme, indicator, value, unit, period, direction, severity, source FROM macro_signals', order: 'period DESC, indicator ASC' },
  news: { from: 'SELECT id, date, title, source, url, sentiment, impact, regulation FROM news', order: 'date DESC, id ASC' },
};
const MOST_EXPORTED = 20_000;

/** Beyond the limit, the prices stop at the end of a session: a day cut in the middle looked like a day on which half of the stocks were not quoted. */
function exportRows(db, dataset, ticker) {
  const { from, order, byStock } = EXPORTS[dataset]; const one = byStock && ticker;
  const rows = db.prepare(`${from} ${one ? 'WHERE ticker = ?' : ''} ORDER BY ${order} LIMIT ?`).all(...(one ? [ticker] : []), MOST_EXPORTED + 1);
  if (rows.length <= MOST_EXPORTED) return rows;
  return dataset === 'quotes' && !one ? rows.filter((row) => row.date > rows[rows.length - 1].date) : rows.slice(0, MOST_EXPORTED);
}

const ROUTES = new Map([
  // ---- Qualité et provenance des données locales (comptes seulement, lecture publique comme l'aperçu) ----
  ['GET /api/v1/macro', ({ res, urlObj, db }) => {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'No parameter expected.' });
    return sendJson(res, 200, buildMacroSnapshot(db));
  }],
  ['GET /api/v1/macro/features', ({ res, urlObj, db }) => {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'No parameter expected.' });
    return sendJson(res, 200, buildMacroFeatures(db));
  }],
  ['GET /api/v1/data/providers/health', ({ res, urlObj, ctx, db }) => {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'No parameter expected.' });
    return sendJson(res, 200, buildProviderHealthSummary({
      db,
      providers: ctx.providers,
      ingestion: ctx.ingestion,
      usage: getProviderUsageSummary(db),
      cacheStats: getCacheStats(db),
    }));
  }],
  // ---- Usage LLM (journal migration 031 : aucun prompt ni secret, agrégats seulement) ----
  ['GET /api/v1/ai/usage', ({ res, urlObj, db }) => {
    const keys = [...urlObj.searchParams.keys()];
    if (keys.some((k) => k !== 'period') || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Unknown or repeated parameters.' });
    const period = urlObj.searchParams.get('period') || 'today';
    if (!LLM_USAGE_PERIODS.includes(period)) return sendJson(res, 400, { error: `Invalid period: expected ${LLM_USAGE_PERIODS.join(', ')}.` });
    return sendJson(res, 200, summarizeLlmUsage(db, { period }));
  }],
  ['GET /api/v1/data/consensus', ({ res, urlObj, db }) => {
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    const { limit } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    return sendJson(res, 200, { consensus: listQuoteConsensus(db, { ticker, limit }) });
  }],
  ['GET /api/v1/data/observations', ({ res, urlObj, db }) => {
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    const providerId = urlObj.searchParams.get('provider')?.trim().toLowerCase() || null;
    if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    if (providerId && !/^[a-z0-9_-]{1,40}$/.test(providerId)) return sendJson(res, 400, { error: 'invalid provider.' });
    const { limit } = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    return sendJson(res, 200, { observations: listQuoteObservations(db, { ticker, providerId, limit }) });
  }],
  ['POST /api/v1/data/consensus/run', async ({ req, res, ctx, db, security, authorizeWrite }) => {
    const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 4096);
    const rawTicker = typeof body?.ticker === 'string' && body.ticker.trim() ? body.ticker.trim().toUpperCase() : null;
    if (rawTicker && !/^[A-Z0-9.^_-]{1,24}$/.test(rawTicker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    const targets = rawTicker
      ? [rawTicker]
      : db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker LIMIT 12').all().map((r) => r.ticker);
    const results = [];
    for (const t of targets) {
      try {
        const out = await ctx.ingestion.fetchConsensusQuote(t);
        results.push({ ticker: t, ok: true, status: out.consensus?.status || 'single_source', close: out.data?.close ?? null, spread_bps: out.consensus?.spread_bps ?? 0, providers_count: out.consensus?.providers_count ?? 1 });
      } catch {
        results.push({ ticker: t, ok: false, error: 'unavailable' });
      }
    }
    security.audit({ actor: principal.actor, action: 'quote_consensus_run', resource: rawTicker || 'watchlist', details: { tickers: targets.length } });
    return sendJson(res, 200, { results });
  }],
  ['POST /api/v1/data/cache/prune', async ({ req, res, db, security, authorizeWrite }) => {
    const principal = authorizeWrite(req, res, 'admin:jobs', { rateLimit: 5 });
    if (!principal) return true;
    const body = await readJsonBody(req, 4096);
    const maxAgeDays = body?.max_age_days === undefined ? 30 : Number(body.max_age_days);
    const maxEntries = body?.max_entries === undefined ? 500 : Number(body.max_entries);
    const obsMaxAgeDays = body?.obs_max_age_days === undefined ? 90 : Number(body.obs_max_age_days);
    if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0 || maxAgeDays > 365) return sendJson(res, 400, { error: 'invalid max_age_days (0–365).' });
    if (!Number.isInteger(maxEntries) || maxEntries < 10 || maxEntries > 10_000) return sendJson(res, 400, { error: 'invalid max_entries (10–10000).' });
    if (!Number.isInteger(obsMaxAgeDays) || obsMaxAgeDays < 1 || obsMaxAgeDays > 3650) return sendJson(res, 400, { error: 'invalid obs_max_age_days (1–3650).' });
    const cache = pruneHttpCache(db, { maxAgeDays, maxEntries });
    const observationsDeleted = pruneQuoteObservations(db, { maxAgeDays: obsMaxAgeDays });
    security.audit({ actor: principal.actor, action: 'data_cache_prune', resource: 'http_cache', details: { ...cache, observations_deleted: observationsDeleted } });
    return sendJson(res, 200, { cache, observations_deleted: observationsDeleted, stats: getCacheStats(db) });
  }],
  ['GET /api/v1/data/diagnostics', ({ res, urlObj, db }) => {
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    return sendJson(res, 200, buildDataDiagnostics(db, { ticker }));
  }],
  ['GET /api/v1/data/capacity', ({ res, ctx, db }) => {
    const health = buildProviderHealthSummary({ db, providers: ctx.providers, ingestion: ctx.ingestion });
    const breakers = ctx.ingestion.getSourcesHealth();
    const breakerValues = Object.values(breakers.sources || {});
    return sendJson(res, 200, {
      providers: {
        total: health.total_providers,
        zero_key: health.zero_key_count,
        free_key: health.free_key_count,
      },
      breakers: {
        total: breakerValues.length,
        open: breakerValues.filter((b) => b.state === 'OPEN').length,
        half_open: breakerValues.filter((b) => b.state === 'HALF_OPEN').length,
        closed: breakerValues.filter((b) => b.state === 'CLOSED').length,
      },
      database: getDbPerfStats(db),
      cache: health.cache,
      processing: {
        backfill_concurrency_default: ctx.config.backfillConcurrency || 4,
        quote_fetch_mode: ctx.config.quoteFetchMode || 'fallback',
        quote_outlier_bps: ctx.config.quoteOutlierBps || 200,
        quota_reserve_ratio: ctx.config.quotaReserveRatio ?? 0.2,
        bulk_chunk_size: 500,
      },
    });
  }],
  ['POST /api/v1/data/consensus/batch', async ({ req, res, ctx, db, security, authorizeWrite }) => {
    const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 16_384);
    const concurrency = body?.concurrency === undefined ? 4 : Number(body.concurrency);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
      return sendJson(res, 400, { error: 'concurrency must be an integer between 1 and 8.' });
    }
    let targets;
    if (Array.isArray(body?.tickers) && body.tickers.length) {
      if (body.tickers.length > 50) return sendJson(res, 400, { error: 'Maximum 50 tickers per batch.' });
      targets = [...new Set(body.tickers.map((t) => String(t).trim().toUpperCase()))];
      if (targets.some((t) => !/^[A-Z0-9.^_-]{1,24}$/.test(t))) return sendJson(res, 400, { error: 'invalid ticker in tickers.' });
    } else {
      targets = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((r) => r.ticker);
    }
    const batch = await ctx.ingestion.fetchConsensusBatch(targets, { concurrency });
    security.audit({ actor: principal.actor, action: 'quote_consensus_batch', resource: 'watchlist', details: { tickers: targets.length, concurrency } });
    return sendJson(res, 200, batch);
  }],
  ['POST /api/v1/data/breakers/reset', async ({ req, res, ctx, security, authorizeWrite }) => {
    const principal = authorizeWrite(req, res, 'admin:jobs', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 2048);
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : null;
    if (name && !/^[a-z0-9_]{1,48}$/.test(name)) return sendJson(res, 400, { error: 'invalid name.' });
    const reset = ctx.ingestion.resetBreakers(name);
    if (!reset) return sendJson(res, 404, { error: 'Unknown circuit breaker.' });
    security.audit({ actor: principal.actor, action: 'data_breakers_reset', resource: name || 'all', details: { count: reset.length } });
    return sendJson(res, 200, { reset, sources: ctx.ingestion.getSourcesHealth() });
  }],
  ['GET /api/v1/data/quality', ({ res, urlObj, ctx, db }) => {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'No parameter expected.' });
    return sendJson(res, 200, { ...summarizeDataQuality(db), sources: ctx.ingestion.getSourcesHealth() });
  }],

  // ---- Export CSV/JSON des jeux de données locaux (protection contre l'injection de formule CSV) ----
  ['GET /api/v1/data/export', ({ res, urlObj, db }) => {
    const dataset = String(urlObj.searchParams.get('dataset') || 'quotes').toLowerCase();
    const format = String(urlObj.searchParams.get('format') || 'csv').toLowerCase();
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    if (!['csv', 'json', 'excel'].includes(format)) return sendJson(res, 400, { error: 'format must be csv, excel or json.' });
    if (!Object.hasOwn(EXPORTS, dataset)) return sendJson(res, 400, { error: 'invalid dataset (quotes, dividends, earnings, macro, news).' });
    const rows = exportRows(db, dataset, ticker);
    if (format === 'json') {
      return sendJson(res, 200, { dataset, count: rows.length, rows });
    }
    return sendCsv(res, rows, { format, filenameParts: [dataset, ticker] });
  }],
]);

/** Répond si la requête correspond à une route de ce module ; sinon `false`, et le serveur interroge le module suivant. */
export async function handle(c) {
  const answer = ROUTES.get(`${c.method} ${c.pathname}`);
  return answer ? answer(c) : false;
}
