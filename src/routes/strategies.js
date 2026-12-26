import { proposeStrategy, listStrategies } from '../engine/strategies.js';
import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { runBacktestSweep, SWEEP_DEFAULT_COSTS_BPS, SWEEP_REBALANCE } from '../engine/backtestSweep.js';
import { bySeverity, latestMacros } from '../engine/macroSnapshot.js';
import { dividendsAYearLater } from '../engine/dividendRhythm.js';
import { declaredFiscalYear } from '../engine/dividends.js';
import { marketDate } from '../engine/marketQuotes.js';
import { LATEST_PERIOD_FIRST } from '../engine/yearBefore.js';

/** Stratégies (liste, proposition) et calendrier (dividendes, résultats, macro). */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ip, ctx, db, config, security, authorizeWrite } = c;
  // ---- Strategies ----
  // ---- Balayage de paramètres d'une stratégie vs buy-and-hold et 1/N (TD-008) : calcul lourd, budget dédié ----
  const sweepMatch = method === 'GET' ? pathname.match(/^\/api\/v1\/strategies\/([a-z0-9.-]{1,120})\/sweep$/) : null; // `slugify` keeps the dots: the default name ends with “(50% div.)”
  if (sweepMatch) {
    const keys = [...urlObj.searchParams.keys()];
    if (new Set(keys).size !== keys.length || keys.some((k) => !['years', 'costs_bps', 'rebalance', 'risk_free_pct'].includes(k))) {
      return sendJson(res, 400, { error: 'Parameters: years, costs_bps, rebalance, risk_free_pct (once each).' });
    }
    const rl = security.checkRateLimit(`sweep:${ip}`, { maxRequests: 10, windowMs: 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'Sweep limited to 10 computations per minute.' }, { 'Retry-After': String(rl.retryAfterSec) });
    const strategy = db.prepare('SELECT slug, name, allocations_json FROM strategies WHERE slug = ?').get(sweepMatch[1]);
    if (!strategy) return sendJson(res, 404, { error: 'Strategy not found.' });
    const years = urlObj.searchParams.has('years') ? Number(urlObj.searchParams.get('years')) : 3;
    if (!Number.isInteger(years) || years < 1 || years > 10) return sendJson(res, 400, { error: 'years: integer from 1 to 10.' });
    const list = (name, fallback) => (urlObj.searchParams.has(name) ? urlObj.searchParams.get(name).split(',').map((v) => v.trim()).filter(Boolean) : fallback);
    const riskFree = urlObj.searchParams.has('risk_free_pct') ? Number(urlObj.searchParams.get('risk_free_pct')) : null;
    if (riskFree !== null && (!Number.isFinite(riskFree) || riskFree < -5 || riskFree > 20)) return sendJson(res, 400, { error: 'risk_free_pct between -5 and 20.' });
    const allocations = JSON.parse(strategy.allocations_json).map((a) => ({ ticker: a.ticker, weight: a.weight }));
    const sweep = runBacktestSweep(db, allocations, {
      years, timezone: config.timezone, riskFreeRatePct: riskFree,
      rebalance: list('rebalance', SWEEP_REBALANCE), costsBps: list('costs_bps', SWEEP_DEFAULT_COSTS_BPS).map(Number),
    });
    return sendJson(res, 200, { strategy: { slug: strategy.slug, name: strategy.name }, sweep });
  }

  if (method === 'GET' && pathname === '/api/v1/strategies') {
    const strategies = listStrategies(db);
    return sendJson(res, 200, { strategies });
  }
  if (method === 'POST' && pathname === '/api/v1/strategies/propose') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const body = await readJsonBody(req);
    const created = await proposeStrategy(db, ctx.vault, body, { timezone: config.timezone, benchmarkTicker: config.backtestBenchmarkTicker });
    security.audit({ actor: principal.actor, action: 'propose_strategy', resource: created.slug });
    return sendJson(res, 201, created);
  }

  // ---- Calendar (dividends with 3 dates + earnings + macro) ----
  if (method === 'GET' && pathname === '/api/v1/calendar') {
    const dividends = db.prepare('SELECT d.*, c.name AS company_name FROM dividends d LEFT JOIN companies c ON c.ticker = d.ticker ORDER BY d.ex_date ASC').all()
      .map((row) => ({ ...row, kind: /^Dividende (?:Yahoo|Twelve Data)$/.test(row.label) ? null : row.label, declared_fiscal_year: declaredFiscalYear(row) }));
    const earnings = db.prepare(`SELECT * FROM earnings ${LATEST_PERIOD_FIRST}`).all();
    const macro = latestMacros(db, new Date().toISOString()).sort(bySeverity);
    return sendJson(res, 200, { dividends, a_year_later: dividendsAYearLater(db, { asOf: marketDate(new Date(), config.timezone) }), earnings, macro });
  }
  return false;
}
