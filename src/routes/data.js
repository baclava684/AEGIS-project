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

/** Qualité, provenance et opérations sur les données locales : macro, fournisseurs, consensus, cache, diagnostics, export CSV/JSON. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, db, security, authorizeWrite } = c;
  // ---- Qualité et provenance des données locales (comptes seulement, lecture publique comme l'aperçu) ----
  if (method === 'GET' && pathname === '/api/v1/macro') {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
    return sendJson(res, 200, buildMacroSnapshot(db));
  }
  if (method === 'GET' && pathname === '/api/v1/macro/features') {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
    return sendJson(res, 200, buildMacroFeatures(db));
  }
  if (method === 'GET' && pathname === '/api/v1/data/providers/health') {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
    return sendJson(res, 200, buildProviderHealthSummary({
      db,
      providers: ctx.providers,
      ingestion: ctx.ingestion,
      usage: getProviderUsageSummary(db),
      cacheStats: getCacheStats(db),
    }));
  }
  // ---- Usage LLM (journal migration 031 : aucun prompt ni secret, agrégats seulement) ----
  if (method === 'GET' && pathname === '/api/v1/ai/usage') {
    const keys = [...urlObj.searchParams.keys()];
    if (keys.some((k) => k !== 'period') || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Paramètres inconnus ou répétés.' });
    const period = urlObj.searchParams.get('period') || 'today';
    if (!LLM_USAGE_PERIODS.includes(period)) return sendJson(res, 400, { error: `Période invalide : attendu ${LLM_USAGE_PERIODS.join(', ')}.` });
    return sendJson(res, 200, summarizeLlmUsage(db, { period }));
  }
  if (method === 'GET' && pathname === '/api/v1/data/consensus') {
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
    const { limit } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    return sendJson(res, 200, { consensus: listQuoteConsensus(db, { ticker, limit }) });
  }
  if (method === 'GET' && pathname === '/api/v1/data/observations') {
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    const providerId = urlObj.searchParams.get('provider')?.trim().toLowerCase() || null;
    if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
    if (providerId && !/^[a-z0-9_-]{1,40}$/.test(providerId)) return sendJson(res, 400, { error: 'provider invalide.' });
    const { limit } = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    return sendJson(res, 200, { observations: listQuoteObservations(db, { ticker, providerId, limit }) });
  }
  if (method === 'POST' && pathname === '/api/v1/data/consensus/run') {
    const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 4096);
    const rawTicker = typeof body?.ticker === 'string' && body.ticker.trim() ? body.ticker.trim().toUpperCase() : null;
    if (rawTicker && !/^[A-Z0-9.^_-]{1,24}$/.test(rawTicker)) return sendJson(res, 400, { error: 'ticker invalide.' });
    const targets = rawTicker
      ? [rawTicker]
      : db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker LIMIT 12').all().map((r) => r.ticker);
    const results = [];
    for (const t of targets) {
      try {
        const out = await ctx.ingestion.fetchConsensusQuote(t);
        results.push({ ticker: t, ok: true, status: out.consensus?.status || 'single_source', close: out.data?.close ?? null, spread_bps: out.consensus?.spread_bps ?? 0, providers_count: out.consensus?.providers_count ?? 1 });
      } catch {
        results.push({ ticker: t, ok: false, error: 'indisponible' });
      }
    }
    security.audit({ actor: principal.actor, action: 'quote_consensus_run', resource: rawTicker || 'watchlist', details: { tickers: targets.length } });
    return sendJson(res, 200, { results });
  }
  if (method === 'POST' && pathname === '/api/v1/data/cache/prune') {
    const principal = authorizeWrite(req, res, 'admin:jobs', { rateLimit: 5 });
    if (!principal) return true;
    const body = await readJsonBody(req, 4096);
    const maxAgeDays = body?.max_age_days === undefined ? 30 : Number(body.max_age_days);
    const maxEntries = body?.max_entries === undefined ? 500 : Number(body.max_entries);
    const obsMaxAgeDays = body?.obs_max_age_days === undefined ? 90 : Number(body.obs_max_age_days);
    if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0 || maxAgeDays > 365) return sendJson(res, 400, { error: 'max_age_days invalide (0–365).' });
    if (!Number.isInteger(maxEntries) || maxEntries < 10 || maxEntries > 10_000) return sendJson(res, 400, { error: 'max_entries invalide (10–10000).' });
    if (!Number.isInteger(obsMaxAgeDays) || obsMaxAgeDays < 1 || obsMaxAgeDays > 3650) return sendJson(res, 400, { error: 'obs_max_age_days invalide (1–3650).' });
    const cache = pruneHttpCache(db, { maxAgeDays, maxEntries });
    const observationsDeleted = pruneQuoteObservations(db, { maxAgeDays: obsMaxAgeDays });
    security.audit({ actor: principal.actor, action: 'data_cache_prune', resource: 'http_cache', details: { ...cache, observations_deleted: observationsDeleted } });
    return sendJson(res, 200, { cache, observations_deleted: observationsDeleted, stats: getCacheStats(db) });
  }
  if (method === 'GET' && pathname === '/api/v1/data/diagnostics') {
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
    return sendJson(res, 200, buildDataDiagnostics(db, { ticker }));
  }
  if (method === 'GET' && pathname === '/api/v1/data/capacity') {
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
  }
  if (method === 'POST' && pathname === '/api/v1/data/consensus/batch') {
    const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 16_384);
    const concurrency = body?.concurrency === undefined ? 4 : Number(body.concurrency);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
      return sendJson(res, 400, { error: 'concurrency doit être un entier entre 1 et 8.' });
    }
    let targets;
    if (Array.isArray(body?.tickers) && body.tickers.length) {
      if (body.tickers.length > 50) return sendJson(res, 400, { error: 'Maximum 50 tickers par lot.' });
      targets = [...new Set(body.tickers.map((t) => String(t).trim().toUpperCase()))];
      if (targets.some((t) => !/^[A-Z0-9.^_-]{1,24}$/.test(t))) return sendJson(res, 400, { error: 'ticker invalide dans tickers.' });
    } else {
      targets = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((r) => r.ticker);
    }
    const batch = await ctx.ingestion.fetchConsensusBatch(targets, { concurrency });
    security.audit({ actor: principal.actor, action: 'quote_consensus_batch', resource: 'watchlist', details: { tickers: targets.length, concurrency } });
    return sendJson(res, 200, batch);
  }
  if (method === 'POST' && pathname === '/api/v1/data/breakers/reset') {
    const principal = authorizeWrite(req, res, 'admin:jobs', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 2048);
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : null;
    if (name && !/^[a-z0-9_]{1,48}$/.test(name)) return sendJson(res, 400, { error: 'name invalide.' });
    const reset = ctx.ingestion.resetBreakers(name);
    if (!reset) return sendJson(res, 404, { error: 'Circuit breaker inconnu.' });
    security.audit({ actor: principal.actor, action: 'data_breakers_reset', resource: name || 'all', details: { count: reset.length } });
    return sendJson(res, 200, { reset, sources: ctx.ingestion.getSourcesHealth() });
  }
  if (method === 'GET' && pathname === '/api/v1/data/quality') {
    if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
    return sendJson(res, 200, { ...summarizeDataQuality(db), sources: ctx.ingestion.getSourcesHealth() });
  }

  // ---- Export CSV/JSON des jeux de données locaux (protection contre l'injection de formule CSV) ----
  if (method === 'GET' && pathname === '/api/v1/data/export') {
    const dataset = String(urlObj.searchParams.get('dataset') || 'quotes').toLowerCase();
    const format = String(urlObj.searchParams.get('format') || 'csv').toLowerCase();
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
    if (!['csv', 'json', 'excel'].includes(format)) return sendJson(res, 400, { error: 'format doit valoir csv, excel ou json.' });
    const queries = {
      quotes: ticker
        ? ['SELECT ticker, date, open, high, low, close, volume, adj_close, source FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 5000', [ticker]]
        : ['SELECT ticker, date, open, high, low, close, volume, adj_close, source FROM quotes_daily ORDER BY date DESC, ticker ASC LIMIT 5000', []],
      dividends: ticker
        ? ['SELECT ticker, fiscal_year, label, amount, currency, announce_date, ex_date, pay_date, status, source FROM dividends WHERE ticker = ? ORDER BY ex_date DESC LIMIT 2000', [ticker]]
        : ['SELECT ticker, fiscal_year, label, amount, currency, announce_date, ex_date, pay_date, status, source FROM dividends ORDER BY ex_date DESC LIMIT 2000', []],
      earnings: ticker
        ? ['SELECT ticker, period, date_publication, revenue, revenue_est, eps, eps_est, fcf, net_debt, guidance, source FROM earnings WHERE ticker = ? ORDER BY date_publication DESC LIMIT 2000', [ticker]]
        : ['SELECT ticker, period, date_publication, revenue, revenue_est, eps, eps_est, fcf, net_debt, guidance, source FROM earnings ORDER BY date_publication DESC LIMIT 2000', []],
      macro: ['SELECT id, theme, indicator, value, unit, period, direction, severity, source FROM macro_signals ORDER BY period DESC, indicator ASC LIMIT 2000', []],
      news: ['SELECT id, date, title, source, url, sentiment, impact, regulation FROM news ORDER BY date DESC LIMIT 1000', []],
    };
    if (!queries[dataset]) return sendJson(res, 400, { error: 'dataset invalide (quotes, dividends, earnings, macro, news).' });
    const rows = db.prepare(queries[dataset][0]).all(...queries[dataset][1]);
    if (format === 'json') {
      return sendJson(res, 200, { dataset, count: rows.length, rows });
    }
    return sendCsv(res, rows, { format, filenameParts: [dataset, ticker] });
  }
  return false;
}
