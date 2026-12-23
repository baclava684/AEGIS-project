import { parsePagination, readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { decisionDetail, latestDecisions, latestRegime, regimeHistory } from '../engine/intelligence/service.js';
import { DECISION_POLICY, DECISION_STATES } from '../engine/intelligence/decision.js';
import { defaultTickers } from '../engine/intelligence/engine.js';
import { driftReport, getModel, listModels, setModelStatus } from '../engine/modelRegistry.js';
import { archivePortfolio, cancelOrder, createPortfolio, lastFinalDate, openPortfolio, portfolioReport, portfolioView, processPortfolio, setProtection, submitOrder } from '../paper/engine.js';
import { currentPolicy, POLICY_FIELDS, updatePolicy } from '../risk/policy.js';
import { isUntrustedSource } from '../engine/marketQuotes.js';
import { correlationMatrix, stressPortfolio } from '../risk/stress.js';
import { isDemoSnapshot } from '../db/demoData.js';

/**
 * Centre de commande AEGIS : régime, décisions, portefeuille simulé, risque et modèles.
 *
 * Lectures publiques, comme les prévisions et stratégies existantes (aucun acteur ni secret renvoyé) ; avec
 * REQUIRE_AUTH_FOR_PRIVATE_READS=true, tout ce qui décrit le portefeuille demande une session.
 * Écritures : `write:analyses` pour simuler, annuler et ARRÊTER ; `admin:jobs` strict pour assouplir une limite,
 * reprendre après un arrêt ou changer le statut d'un modèle. Aucune route ne transmet d'ordre à un marché.
 */
const TICKER = /^[A-Z0-9.^_-]{1,32}$/;
const ORDER_FIELDS = 'id, client_order_id, ticker, side, type, quantity, filled_quantity, limit_price, stop_price, time_in_force, status, decision_date, last_session, attempts, reason, origin, created, updated';

const DEMO_FIXED = { error: 'The demo is a fixed snapshot: nothing is recomputed on fictitious prices. Start AEGIS with real data to compute your own results.', code: 'demo_snapshot' };
const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
const publicOrder = ({ risk_json: raw, request_hash: _h, actor: _a, portfolio_id: _p, expires_on: _e, ...order }) => ({ ...order, ...(raw === undefined ? {} : { risk: parse(raw) }) });
const riskEvents = (db, limit = 50) => db.prepare('SELECT seq, kind, detail, at FROM risk_events ORDER BY seq DESC LIMIT ?').all(limit);

/** Synthèse unique : tout provient de la base ou des connecteurs ; un élément absent vaut `null`. */
export function commandCenter(ctx, now = new Date(), { portfolio: readable = true } = {}) {
  const { db } = ctx;
  const health = ctx.ingestion.getSourcesHealth();
  const statuses = Object.values(health.sources);
  const count = (s) => statuses.filter((x) => x.status === s).length;
  const lastSync = db.prepare("SELECT job, ended_at, status FROM job_runs WHERE job LIKE 'ingest_%' AND status IN ('ok', 'degraded') AND rows > 0 ORDER BY ended_at DESC LIMIT 1").get() || null;
  const failures = db.prepare(`SELECT job, status, started_at FROM job_runs r WHERE started_at = (SELECT MAX(started_at) FROM job_runs x WHERE x.job = r.job) AND status = 'failed' ORDER BY started_at DESC LIMIT 10`).all();
  const regime = latestRegime(db);
  const decisions = latestDecisions(db);
  const first = decisions[0] ? decisionDetail(db, decisions[0].ticker, { history: 1 }) : null;
  const report = readable ? portfolioReport(db, { now }) : null;
  const models = listModels(db);
  const drift = driftReport(db);
  const freshness = db.prepare('SELECT MAX(d) AS last_bar, COUNT(d) AS tickers FROM (SELECT (SELECT MAX(q.date) FROM quotes_daily q WHERE q.ticker = c.ticker) AS d FROM companies c)').get();
  const alerts = readable ? [] : [{ code: 'portfolio_locked', level: 'info', detail: null }];
  if (report && report.protection.state !== 'active') alerts.push({ code: `protection_${report.protection.state}`, level: 'critical', detail: report.protection.reason });
  if (report && report.reconciliation?.ok === false) alerts.push({ code: 'reconciliation_failed', level: 'critical', detail: null });
  for (const l of report?.exposure.limits ?? []) if (l.breached) alerts.push({ code: 'limit_breached', level: 'warning', detail: l.rule, observed: l.observed, limit: l.limit });
  if (health.sourcesDown.length) alerts.push({ code: 'sources_down', level: 'warning', detail: health.sourcesDown.join(', ') });
  for (const f of failures) alerts.push({ code: 'job_failed', level: 'warning', detail: f.job, at: f.started_at });
  if (drift.status === 'drift_detected') alerts.push({ code: 'market_drift', level: 'warning', detail: null, at: drift.as_of });
  if (!decisions.length) alerts.push({ code: 'decisions_never_computed', level: 'info', detail: null });
  return {
    generated_at: now.toISOString(), mode: 'simulation', live_trading: false, portfolio_locked: !readable,
    system: {
      engine: ctx.config.enableScheduler === false ? 'manual' : 'automatic', data_mode: health.mode, sources: { total: statuses.length, ok: count('ok'), degraded: count('degraded'), down: count('down'), never_run: count('never_run'), disabled: count('disabled') },
      last_sync: lastSync, last_bar: freshness.last_bar, tickers_with_quotes: freshness.tickers,
      modules: (first?.modules || []).map((m) => ({ id: m.id, role: m.role, version: m.version, coverage: { ok: 0, total: 0 } })),
      running: ctx.intelligence.running,
    },
    alerts,
    regime: regime && { as_of: regime.as_of, regime: regime.regime, volatility_state: regime.volatility_state, liquidity_state: regime.liquidity_state, uncertainty: regime.uncertainty },
    decisions: { as_of: decisions.map((d) => d.as_of).sort().at(-1) ?? null, counts: Object.fromEntries(DECISION_STATES.map((s) => [s, decisions.filter((d) => d.state === s).length])), items: decisions },
    portfolio: report && { id: report.id, name: report.name, currency: report.currency, initial_cash: report.initial_cash, equity: report.equity, cash: report.cash, return_pct: report.return_pct, drawdown_pct: report.drawdown_pct, positions: report.positions.length, open_orders: report.open_orders, last_session: report.last_session, curve: report.curve.slice(-120).map((p) => [p.date, p.equity]) },
    risk: { protection: report?.protection ?? null, limits: report?.exposure.limits ?? null, policy_version: currentPolicy(db).version },
    models: { total: models.filter((m) => m.status !== 'retired').length, validated: models.filter((m) => ['validated', 'simulation_active'].includes(m.status)).length, rejected: models.filter((m) => m.status === 'rejected').length, active: models.filter((m) => m.status === 'simulation_active').length, drift: drift.status },
  };
}

/** The correlation module names the closest position held: that is portfolio data. */
function withoutHoldings(decision) {
  return { ...decision, modules: decision.modules?.map((m) => (m.metrics && 'closest_holding' in m.metrics ? { ...m, metrics: { ...m.metrics, closest_holding: null, closest_holding_correlation: null } } : m)) };
}

/** Couverture réelle de chaque module sur les dernières décisions (utilisable / total). */
function moduleCoverage(db) {
  const rows = db.prepare(`SELECT record_json FROM decision_records d WHERE d.rowid = (SELECT x.rowid FROM decision_records x WHERE x.ticker = d.ticker ORDER BY x.as_of DESC, x.created DESC, x.rowid DESC LIMIT 1)`).all();
  const out = new Map();
  for (const { record_json: raw } of rows) for (const m of parse(raw)?.modules || []) {
    const c = out.get(m.id) || { ok: 0, total: 0 };
    c.total += 1; if (m.status === 'ok') c.ok += 1;
    out.set(m.id, c);
  }
  return out;
}

export async function handle(c) {
  const { req, res, method, pathname, urlObj, ip, ctx, db, security, authorizeWrite, authorizeAdmin, canReadPrivate, authorizePrivateRead } = c;
  const now = new Date();
  const audit = (principal, action, resource, details = {}) => security.audit({ actor: principal.actor, action, resource, details });

  if (method === 'GET' && pathname === '/api/v1/command-center') {
    const out = commandCenter(ctx, now, { portfolio: canReadPrivate(req) });
    const coverage = moduleCoverage(db);
    for (const m of out.system.modules) m.coverage = coverage.get(m.id) || m.coverage;
    return sendJson(res, 200, out);
  }
  if (method === 'GET' && pathname === '/api/v1/regime') {
    return sendJson(res, 200, { regime: latestRegime(db), history: regimeHistory(db), drift: driftReport(db), validation: listModels(db).filter((m) => m.kind === 'regime') });
  }

  // ---- Actualités réelles : métadonnées et lien vers l'éditeur, jamais une ligne de démonstration ----
  if (method === 'GET' && pathname === '/api/v1/news') {
    const pg = parsePagination(urlObj, { defaultLimit: 20, maxLimit: 100 });
    const rows = db.prepare('SELECT id, date, title, source, url, impact, regulation, tickers_json, created FROM news ORDER BY date DESC, rowid DESC LIMIT 1000').all().filter((r) => !isUntrustedSource(r.source));
    return sendJson(res, 200, { total: rows.length, limit: pg.limit, offset: pg.offset,
      news: rows.slice(pg.offset, pg.offset + pg.limit).map(({ tickers_json: tickers, regulation, created, ...n }) => ({ ...n, url: /^https?:\/\//.test(n.url || '') ? n.url : null, regulation: regulation === 1, tickers: parse(tickers) || [], retrieved_at: created })) });
  }

  // ---- Décisions ----
  if (method === 'GET' && pathname === '/api/v1/decisions') {
    const state = urlObj.searchParams.get('state');
    if (state && !DECISION_STATES.includes(state)) return sendJson(res, 400, { error: 'invalid state.' });
    return sendJson(res, 200, { states: DECISION_STATES, policy: DECISION_POLICY, decisions: latestDecisions(db, { state }) });
  }
  if (method === 'POST' && pathname === '/api/v1/decisions/refresh') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const rl = security.checkRateLimit(`decisions:${ip}`, { maxRequests: 6, windowMs: 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'Limit reached: 6 computations per minute.' }, { 'Retry-After': String(rl.retryAfterSec) });
    await readJsonBody(req);
    if (isDemoSnapshot(db)) return sendJson(res, 409, DEMO_FIXED);
    const out = await ctx.intelligence.refresh({ now });
    audit(principal, 'refresh_decisions', out.as_of);
    return sendJson(res, 200, out);
  }
  const decision = method === 'GET' ? pathname.match(/^\/api\/v1\/decisions\/([^/]{1,64})$/) : null;
  if (decision) {
    let ticker;
    try { ticker = decodeURIComponent(decision[1]).toUpperCase(); } catch { ticker = ''; }
    if (!TICKER.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
    const detail = decisionDetail(db, ticker);
    return detail ? sendJson(res, 200, canReadPrivate(req) ? detail : withoutHoldings(detail)) : sendJson(res, 404, { error: 'No decision recorded for this stock.' });
  }

  // ---- Portefeuille simulé et risque : une seule garde pour toutes leurs lectures ----
  if (method === 'GET' && /^\/api\/v1\/(paper|risk)(\/|$)/.test(pathname) && !authorizePrivateRead(req, res)) return true;
  if (method === 'GET' && pathname === '/api/v1/paper') return sendJson(res, 200, { mode: 'simulation', live_trading: false, portfolio: portfolioReport(db, { now }) });
  if (method === 'POST' && pathname === '/api/v1/paper/portfolio') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const body = await readJsonBody(req);
    if (body?.action === 'archive') {
      const out = archivePortfolio(db, { now });
      audit(principal, 'paper_archive', out.id);
      return sendJson(res, 200, out);
    }
    const pf = createPortfolio(db, { name: body?.name, initialCash: body?.initial_cash, now });
    audit(principal, 'paper_create', pf.id, { initial_cash: pf.initial_cash });
    return sendJson(res, 201, { portfolio: portfolioReport(db, { now }) });
  }
  if (method === 'GET' && pathname === '/api/v1/paper/orders') {
    const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    const pf = openPortfolio(db);
    if (!pf) return sendJson(res, 200, { total: 0, limit: pg.limit, offset: pg.offset, orders: [] });
    return sendJson(res, 200, { total: db.prepare('SELECT COUNT(*) AS c FROM paper_orders WHERE portfolio_id = ?').get(pf.id).c, limit: pg.limit, offset: pg.offset,
      orders: db.prepare(`SELECT ${ORDER_FIELDS} FROM paper_orders WHERE portfolio_id = ? ORDER BY created DESC, rowid DESC LIMIT ? OFFSET ?`).all(pf.id, pg.limit, pg.offset) });
  }
  if (method === 'POST' && pathname === '/api/v1/paper/orders') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const { order, duplicate } = submitOrder(db, await readJsonBody(req), { actor: principal.actor, now });
    if (!duplicate) audit(principal, 'paper_order', order.id, { ticker: order.ticker, side: order.side, status: order.status });
    return sendJson(res, duplicate ? 200 : 201, { duplicate, order: publicOrder(order) });
  }
  const orderMatch = pathname.match(/^\/api\/v1\/paper\/orders\/(pord_[a-f0-9]{18})(\/cancel)?$/);
  if (orderMatch && method === 'GET' && !orderMatch[2]) {
    const order = db.prepare('SELECT * FROM paper_orders WHERE id = ?').get(orderMatch[1]);
    if (!order) return sendJson(res, 404, { error: 'Order not found.' });
    return sendJson(res, 200, { order: publicOrder(order), events: db.prepare('SELECT from_status, to_status, session_date, detail, at FROM paper_order_events WHERE order_id = ? ORDER BY seq').all(order.id),
      fills: db.prepare('SELECT session_date, quantity, price, fee, tax, slippage, bar_source FROM paper_fills WHERE order_id = ? ORDER BY session_date').all(order.id) });
  }
  if (orderMatch && method === 'POST' && orderMatch[2]) {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const order = cancelOrder(db, orderMatch[1], { now });
    audit(principal, 'paper_cancel', order.id);
    return sendJson(res, 200, { order: publicOrder(order) });
  }
  if (method === 'POST' && pathname === '/api/v1/paper/process') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    if (isDemoSnapshot(db)) return sendJson(res, 409, DEMO_FIXED);
    const out = processPortfolio(db, { now });
    audit(principal, 'paper_process', out.status, { sessions: out.sessions });
    return sendJson(res, 200, out);
  }

  // ---- Risque ----
  if (method === 'GET' && pathname === '/api/v1/risk') {
    const { version, policy, reason, created, fallback } = currentPolicy(db);
    const report = portfolioReport(db, { now });
    const pf = openPortfolio(db);
    const asOf = lastFinalDate(now);
    const held = report?.positions.map((p) => p.ticker) || [];
    return sendJson(res, 200, {
      mode: 'simulation', as_of: asOf,
      policy: { version, values: policy, reason, created, fallback, bounds: Object.fromEntries(Object.entries(POLICY_FIELDS).map(([k, [def, min, max]]) => [k, { default: def, min, max }])) },
      protection: report?.protection ?? null, drawdown_pct: report?.drawdown_pct ?? null, exposure: report?.exposure ?? null,
      stress: pf ? stressPortfolio(db, portfolioView(db, pf, { now }), { asOf, policy }) : null,
      correlation: { scope: held.length >= 2 ? 'portfolio' : 'watchlist', ...correlationMatrix(db, held.length >= 2 ? held : defaultTickers(db), { asOf }) },
      events: riskEvents(db),
    });
  }
  if (method === 'PUT' && pathname === '/api/v1/risk/policy') {
    const principal = authorizeAdmin(req, res, 'admin:jobs');
    if (!principal) return true;
    const body = await readJsonBody(req);
    const out = updatePolicy(db, body?.changes, { actor: principal.actor, reason: body?.reason, now });
    audit(principal, 'risk_policy', String(out.version), { changes: body.changes });
    return sendJson(res, 200, { version: out.version, values: out.policy });
  }
  let protection = null;
  if (method === 'POST' && pathname === '/api/v1/risk/suspend') protection = 'suspended';
  if (method === 'POST' && pathname === '/api/v1/risk/shutdown') protection = 'shutdown';
  if (method === 'POST' && pathname === '/api/v1/risk/resume') protection = 'active';
  if (protection) {
    // Arrêter doit être facile, repartir doit être délibéré.
    const principal = protection === 'active' ? authorizeAdmin(req, res, 'admin:jobs') : authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const body = await readJsonBody(req);
    const pf = setProtection(db, protection, { actor: principal.actor, reason: body?.reason, now });
    audit(principal, `risk_${protection}`, pf.id);
    return sendJson(res, 200, { protection: { state: pf.protection, reason: pf.protection_reason, since: pf.protection_since } });
  }

  // ---- Registre de modèles ----
  if (method === 'GET' && pathname === '/api/v1/models') return sendJson(res, 200, { models: listModels(db, { full: c.urlObj.searchParams.get('detail') === 'full' }), drift: driftReport(db) });
  const model = pathname.match(/^\/api\/v1\/models\/([^/]{1,200})(\/status)?$/);
  if (model) {
    let id;
    try { id = decodeURIComponent(model[1]); } catch { id = ''; }
    if (!/^[A-Za-z0-9._@:+-]{3,160}$/.test(id)) return sendJson(res, 400, { error: 'Invalid model identifier.' });
    if (method === 'GET' && !model[2]) {
      const m = getModel(db, id);
      return m ? sendJson(res, 200, { model: m }) : sendJson(res, 404, { error: 'Model not found.' });
    }
    if (method === 'POST' && model[2]) {
      const principal = authorizeAdmin(req, res, 'admin:jobs');
      if (!principal) return true;
      const body = await readJsonBody(req);
      const m = setModelStatus(db, id, body?.status, { now });
      audit(principal, 'model_status', id, { status: m.status });
      return sendJson(res, 200, { model: m });
    }
  }
  return false;
}
