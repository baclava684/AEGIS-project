import fs from 'node:fs';
import path from 'node:path';
import { buildChartSeries, CHART_SESSIONS, TICKER_PATTERN } from '../engine/chartSeries.js';
import { crossReference } from '../engine/crossref.js';
import { computeCalibrationScorecard } from '../engine/learning.js';
import { priceToEarnings } from '../engine/dividends.js';
import { latestReleases } from '../ingestion/amf.js';
import { changeOfSession, weekOfPrices } from '../engine/priceChanges.js';
import { addCalendarDays, filingCurrency, hasVerifiedClose, isUntrustedSource, marketDate, marketSchedule } from '../engine/marketQuotes.js';
import { inSharesOf, sharesSince } from '../engine/stockSplits.js';
import { LATEST_PERIOD_FIRST, sameYearBefore } from '../engine/yearBefore.js';
import { readJsonBody, parsePagination, pageEnvelope, countRows } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { publicForecast } from '../http/serializers.js';
import { notesFor } from '../vault/companyContext.js';
import { isVaultTrouble } from '../vault/trouble.js';

/**
 * Lit la dernière étude Alpha158 (`alpha158-ic-AAAA-MM-JJ.json`) et extrait la position d'une
 * société. Lecture seule, aucune valeur inventée : `available:false` et motif sinon.
 */
function companyFactorSnapshot(dir, ticker) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^alpha158-ic-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); } catch { files = []; }
  if (!files.length) return { available: false, reason: 'no_study', ticker };
  let study;
  try { study = JSON.parse(fs.readFileSync(path.join(dir, files.at(-1)), 'utf8')); } catch { return { available: false, reason: 'unreadable_study', ticker }; }
  const pct = study?.snapshot?.percentiles?.[ticker];
  const meta = new Map((study.factors || []).map((f) => [f.factor, f]));
  const base = {
    ticker,
    study: { generated_at: study.generated_at ?? null, date: study.snapshot?.date ?? null, period: study.protocol ? `${study.protocol.start} → ${study.protocol.end}` : null,
      horizon_sessions: study.protocol?.horizon_sessions ?? null, universe: study.universe?.tickers ?? null, limitations: study.limitations || [] },
  };
  if (!pct) return { available: false, reason: 'ticker_not_in_snapshot', ...base };
  return {
    available: true,
    ...base,
    factors: (study.snapshot.factors || []).filter((f) => Number.isFinite(pct[f])).map((f) => {
      const m = meta.get(f) || {};
      return {
        factor: f,
        percentile: pct[f],
        rank_ic_mean: m.rank_ic_mean ?? null,
        t_stat: m.t_stat ?? null,
        // Extrême historiquement associé au meilleur rendement relatif sur l'horizon de l'étude.
        favorable_extreme: Number.isFinite(m.rank_ic_mean) ? (m.rank_ic_mean > 0 ? 'high' : 'low') : null,
      };
    }),
  };
}

/** Notes of a company, or null when they cannot be read (folder unplugged, Obsidian closed): prices and forecasts are shown all the same. */
async function notesOf(vault, ticker, mayRead) {
  try { return notesFor(await vault.getCompanyContext(ticker), mayRead); }
  catch (err) { if (!isVaultTrouble(err)) throw err; return null; }
}

/** First day of a chart, counted from the last price and not from today: a delisted stock, or a computer switched off for months, would have an empty chart. */
function rangeStart(db, ticker, days, today) {
  if (days === null) return '0000-01-01';
  const last = db.prepare('SELECT MAX(date) AS d FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0').get(ticker, today).d ?? today;
  return new Date(Date.parse(`${last}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

async function analyze({ req, res, ctx, security, authorizeWrite }, ticker) {
  const principal = authorizeWrite(req, res, 'write:analyses');
  if (!principal) return true;
  const body = await readJsonBody(req);
  let result;
  try { result = await ctx.pipeline.runForCompany(ticker, { horizon: body.horizon || '3M' }); }
  catch (err) {
    if (!isVaultTrouble(err)) throw err;
    return sendJson(res, 503, { error: 'No analysis for now: it starts by reading your notes, and they cannot be read (folder missing, or Obsidian closed).' });
  }
  security.audit({ actor: principal.actor, action: 'run_analysis', resource: ticker, correlationId: result.artifacts.correlation_id });
  return sendJson(res, 201, { ...result, vaultContext: notesFor(result.vaultContext, security.hasScope(principal, 'read:vault')) });
}

/** What the price did over the last session and over the week. */
const changesOf = (db, company, today) => ({
  day_change_pct: changeOfSession(db, company.ticker, today), week_change_pct: weekOfPrices(db, [company], { weekStart: addCalendarDays(today, -7), today })[0]?.change ?? null,
});

/** Published accounts of a company, the latest first: earnings per share in the shares of today, revenue against the same period a year before, and what the price makes of them. */
function accountsOf(db, company, { today, quotes }) {
  const price = quotes.find((q) => q.close > 0 && !isUntrustedSource(q.source))?.close ?? null;
  const rows = db.prepare(`SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? ${LATEST_PERIOD_FIRST}`).all(company.ticker, today);
  const earnings = rows.map((row) => {
    const before = sameYearBefore(row, rows, company.currency);
    return { ...row, currency: filingCurrency(row.source) || company.currency, eps_today: Number.isFinite(row.eps) ? inSharesOf(db, company.ticker, { value: row.eps, from: row.date_publication }) : null,
      revenue_change_pct: row.revenue > 0 && before?.revenue > 0 ? (row.revenue / before.revenue - 1) * 100 : null };
  });
  return { earnings, price_to_earnings: priceToEarnings(db, company, { asOf: today, price }) };
}

/** Nothing is judged before a first forecast falls due: the page says when, rather than "missing data". */
const firstDue = (db, { n_resolved: judged }, today) => (judged ? null : db.prepare("SELECT MIN(target_date) AS first FROM forecasts WHERE status = 'open' AND target_date >= ?").get(today).first);

/** Sociétés, aperçu global, historique OHLCV, graphiques et déclenchement de l’analyse. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, db, config, security, authorizeWrite, canReadPrivate } = c;
  // ---- Overview ----
  if (method === 'GET' && pathname === '/api/v1/overview') {
    const now = new Date();
    const today = marketDate(now, config.timezone);
    // Liste de suivi : l'univers élargi (watchlist = 0) alimente movers et validation, pas la vue globale.
    const companies = db.prepare('SELECT * FROM companies WHERE watchlist = 1 ORDER BY ticker ASC').all().map((c) => {
      const quoteToday = marketDate(now, marketSchedule(c.ticker)?.timezone || config.timezone);
      const q = db.prepare('SELECT ticker, close, date, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(c.ticker, quoteToday);
      const fc = db.prepare("SELECT p50, confidence, status, review_flagged, issued_at, reference_price FROM forecasts WHERE ticker = ? AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC LIMIT 1").get(c.ticker, now.toISOString());
      const rec = db.prepare('SELECT action, conviction FROM recommendations WHERE ticker = ? AND julianday(created) <= julianday(?) ORDER BY julianday(created) DESC LIMIT 1').get(c.ticker, now.toISOString());
      return {
        ...c,
        latest_close: q?.close ?? null,
        latest_date: q?.date ?? null,
        latest_source: q?.source ?? null,
        latest_close_verified: q ? hasVerifiedClose(q, { timezone: config.timezone }) : false,
        ...changesOf(db, c, quoteToday),
        // In the shares of the price beside it: after a split of 4 for 1, a forecast of 2,500 stood next to a price of 600.
        latest_p50: fc ? Number((fc.p50 / sharesSince(db, { ...fc, ticker: c.ticker })).toFixed(6)) : null,
        latest_action: rec?.action ?? null,
        latest_review_flagged: fc?.review_flagged === 1,
      };
    });
    const scorecard = await computeCalibrationScorecard(db, null, { timezone: config.timezone });
    const upcoming_dividends = db.prepare('SELECT * FROM dividends WHERE ex_date >= ? AND julianday(created) <= julianday(?) ORDER BY ex_date ASC LIMIT 12').all(today, now.toISOString());
    const releases = latestReleases(db, companies.map((c) => c.ticker), { from: addCalendarDays(today, -14), to: today });
    return sendJson(res, 200, { companies, scorecard, first_due: firstDue(db, scorecard, today), upcoming_dividends, releases });
  }

  // ---- Companies ----
  if (method === 'POST' && pathname === '/api/v1/companies') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const body = await readJsonBody(req, 4096);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'JSON object required.' });
    const ticker = String(body.ticker || '').trim().toUpperCase();
    const name = String(body.name || '').trim().slice(0, 120);
    const sector = String(body.sector || 'Other').trim().slice(0, 80);
    const country = String(body.country || (ticker.endsWith('.PA') ? 'FR' : 'US')).trim().toUpperCase().slice(0, 2);
    const currency = String(body.currency || (country === 'US' ? 'USD' : 'EUR')).trim().toUpperCase().slice(0, 3);
    const watchlist = body.watchlist === false ? 0 : 1;
    if (!/^[A-Z0-9.^_-]{1,24}$/.test(ticker) || !name || !/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency)) {
      return sendJson(res, 400, { error: 'Invalid fields (ticker, name, country ISO-2, currency ISO-3).' });
    }
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker);
    if (existing) {
      db.prepare('UPDATE companies SET name = ?, sector = ?, country = ?, currency = ?, watchlist = ?, updated = ? WHERE ticker = ?')
        .run(name, sector, country, currency, watchlist, now, ticker);
    } else {
      db.prepare('INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(`co_${ticker}`, ticker, name, sector, country, currency, watchlist, 'operator:manual', now, now);
    }
    security.audit({ actor: principal.actor, action: existing ? 'company_update' : 'company_create', resource: ticker, details: { watchlist: Boolean(watchlist) } });
    return sendJson(res, existing ? 200 : 201, { company: db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker) });
  }
  const watchlistMatch = pathname.match(/^\/api\/v1\/companies\/([A-Za-z0-9.^_-]{1,24})\/watchlist$/);
  if (method === 'POST' && watchlistMatch) {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const ticker = decodeURIComponent(watchlistMatch[1]).toUpperCase();
    const existing = db.prepare('SELECT ticker FROM companies WHERE ticker = ?').get(ticker);
    if (!existing) return sendJson(res, 404, { error: `Company not found: ${ticker}` });
    const body = await readJsonBody(req, 1024);
    if (typeof body?.watchlist !== 'boolean') return sendJson(res, 400, { error: 'Boolean watchlist field required.' });
    db.prepare('UPDATE companies SET watchlist = ?, updated = ? WHERE ticker = ?').run(body.watchlist ? 1 : 0, new Date().toISOString(), ticker);
    security.audit({ actor: principal.actor, action: 'company_watchlist', resource: ticker, details: { watchlist: body.watchlist } });
    return sendJson(res, 200, { company: db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker) });
  }
  if (method === 'GET' && pathname === '/api/v1/companies') {
    const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    const total = countRows(db, 'SELECT COUNT(*) AS c FROM companies');
    const rows = db.prepare(`SELECT * FROM companies ORDER BY ${urlObj.searchParams.get('order') === 'followed' ? 'watchlist DESC, ' : ''}ticker ASC LIMIT ? OFFSET ?`).all(pg.limit, pg.offset);
    return sendJson(res, 200, { companies: rows, pagination: pageEnvelope(pg, total) });
  }

  // Facteurs Alpha158 (Qlib) : position de la société dans la dernière étude transversale.
  const factorsMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/factors$/);
  if (method === 'GET' && factorsMatch) {
    const ticker = decodeURIComponent(factorsMatch[1]);
    if (!/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    return sendJson(res, 200, companyFactorSnapshot(config.researchArtifactsDir, ticker));
  }

  // Historique OHLCV d'une société par plage (graphique chandeliers du terminal).
  const historyMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/history$/);
  if (method === 'GET' && historyMatch) {
    const ticker = decodeURIComponent(historyMatch[1]);
    if (!/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    const company = db.prepare('SELECT ticker, name, currency FROM companies WHERE ticker = ?').get(ticker);
    if (!company) return sendJson(res, 404, { error: `Company not found: ${ticker}` });
    const range = String(urlObj.searchParams.get('range') || '1y').toLowerCase();
    const RANGE_DAYS = { '3m': 92, '6m': 183, '1y': 366, '3y': 1096, '5y': 1827, max: null };
    if (!Object.hasOwn(RANGE_DAYS, range)) return sendJson(res, 400, { error: 'range must be 3m, 6m, 1y, 3y, 5y or max.' });
    const quoteToday = marketDate(new Date(), marketSchedule(ticker)?.timezone || config.timezone);
    const days = RANGE_DAYS[range];
    const from = rangeStart(db, ticker, days, quoteToday);
    // Valeurs inconnues conservées à null (jamais 0) ; bornées à 10 000 barres.
    const bars = db.prepare(`SELECT date, open, high, low, close, volume, CASE WHEN adj_close > 0 THEN adj_close END AS adj_close, source FROM quotes_daily
      WHERE ticker = ? AND date >= ? AND date <= ? AND close IS NOT NULL AND close > 0 ORDER BY date ASC LIMIT 10000`).all(ticker, from, quoteToday)
      .map((b) => ({ ...b, open: b.open > 0 ? b.open : null, high: b.high > 0 ? b.high : null, low: b.low > 0 ? b.low : null, volume: b.volume >= 0 ? b.volume : null }));
    const dividends = db.prepare('SELECT ex_date, amount, currency, status FROM dividends WHERE ticker = ? AND ex_date IS NOT NULL AND ex_date >= ? AND ex_date <= ? ORDER BY ex_date ASC')
      .all(ticker, from, quoteToday);
    return sendJson(res, 200, { ticker, currency: company.currency, range, from: bars[0]?.date ?? null, to: bars.at(-1)?.date ?? null, count: bars.length, bars, dividends });
  }

  const companyMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)$/);
  if (method === 'GET' && companyMatch) {
    const ticker = decodeURIComponent(companyMatch[1]);
    const company = db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker);
    if (!company) return sendJson(res, 404, { error: `Company not found: ${ticker}` });
    const now = new Date();
    const today = marketDate(now, config.timezone);
    const quoteToday = marketDate(now, marketSchedule(ticker)?.timezone || config.timezone);
    const quotes = db.prepare('SELECT * FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 90').all(ticker, quoteToday)
      .map((q) => ({ ...q, close_verified: hasVerifiedClose(q, { timezone: config.timezone }) }));
    const { earnings, price_to_earnings } = accountsOf(db, company, { today, quotes });
    const dividends = db.prepare('SELECT * FROM dividends WHERE ticker = ? ORDER BY fiscal_year DESC, ex_date DESC').all(ticker);
    const forecasts = db.prepare('SELECT * FROM forecasts WHERE ticker = ? AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC LIMIT 10').all(ticker, now.toISOString())
      .map((f) => ({ ...publicForecast(f), shares_since: sharesSince(db, f) }));
    const recommendations = db.prepare('SELECT * FROM recommendations WHERE ticker = ? AND julianday(created) <= julianday(?) ORDER BY julianday(created) DESC LIMIT 10').all(ticker, now.toISOString());
    const lessons = db.prepare('SELECT * FROM lessons WHERE ticker = ? ORDER BY date DESC, id DESC LIMIT 10').all(ticker);
    const vault_context = await notesOf(ctx.vault, ticker, canReadPrivate(req, 'read:vault'));
    const { day_change_pct, week_change_pct } = changesOf(db, company, quoteToday);
    return sendJson(res, 200, { company, quotes, day_change_pct, week_change_pct, earnings, price_to_earnings, dividends, forecasts, recommendations, lessons, vault_context, intelligence: /^[A-Za-z0-9.^_-]{1,24}$/.test(ticker) ? crossReference(db, ticker, { asOf: today }) : null });
  }

  // ---- Graphique OHLC + indicateurs (chandeliers, SMA/EMA/RSI/MACD/Bollinger) ----
  // Lecture publique comme les autres données de cours ; le mode 'demo' signale
  // explicitement un repli sur des cours non éligibles à la recherche.
  const chartMatch = pathname.match(/^\/api\/v1\/charts\/([^/]+)$/);
  if (method === 'GET' && chartMatch) {
    const ticker = decodeURIComponent(chartMatch[1]);
    if (!TICKER_PATTERN.test(ticker)) return sendJson(res, 400, { error: 'Invalid ticker.' });
    const sessionsRaw = urlObj.searchParams.get('sessions');
    const sessions = sessionsRaw === null ? CHART_SESSIONS.default : Number(sessionsRaw);
    if (!Number.isInteger(sessions) || sessions < CHART_SESSIONS.min || sessions > CHART_SESSIONS.max) {
      return sendJson(res, 400, { error: `sessions must be an integer between ${CHART_SESSIONS.min} and ${CHART_SESSIONS.max}.` });
    }
    try {
      return sendJson(res, 200, buildChartSeries(db, ticker, { sessions }));
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (status === 500) throw err;
      return sendJson(res, status, { error: err.message });
    }
  }

  // Trigger company analysis pipeline (vault read → 7 layers → forecast → reco → persist)
  const analyzeMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/analyze$/);
  if (method === 'POST' && analyzeMatch) return analyze(c, decodeURIComponent(analyzeMatch[1]));
  return false;
}
