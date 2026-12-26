import { lastFinalDate, openPortfolio, openedSession, portfolioReport, portfolioView } from '../paper/engine.js';
import { currentPolicy, POLICY_FIELDS } from '../risk/policy.js';
import { correlationMatrix, stressPortfolio } from '../risk/stress.js';
import { defaultTickers } from './intelligence/engine.js';

/** What the API and the MCP tools show of the risk and of the simulated orders. Reads only. */
const ORDER_FIELDS = 'id, client_order_id, ticker, side, type, quantity, filled_quantity, limit_price, stop_price, time_in_force, status, decision_date, last_session, attempts, reason, origin, created, updated';
const SIMULATION = Object.freeze({ mode: 'simulation', live_trading: false });

/** Of a refused order, the limits that it broke and the quantity that would have passed. */
function refusalOf(verdict) {
  if (!verdict) return {};
  try { const { breaches, largest_quantity: largest } = JSON.parse(verdict); return { risk: { breaches, largest_quantity: largest } }; } catch { return {}; }
}

/** Latest orders of the open portfolio, newest first. */
export function paperOrders(db, { limit, offset = 0, now = new Date() }) {
  const pf = openPortfolio(db);
  if (!pf) return { total: 0, limit, offset, orders: [] };
  return { total: db.prepare('SELECT COUNT(*) AS c FROM paper_orders WHERE portfolio_id = ?').get(pf.id).c, limit, offset,
    orders: db.prepare(`SELECT ${ORDER_FIELDS}, CASE WHEN status = 'rejected' THEN risk_json END AS verdict FROM paper_orders WHERE portfolio_id = ? ORDER BY created DESC, rowid DESC LIMIT ? OFFSET ?`).all(pf.id, limit, offset)
      .map(({ verdict, ...order }) => ({ ...order, ...refusalOf(verdict), opened_session: openedSession(db, { ...order, portfolio_id: pf.id }, now) })) };
}

export const paperPortfolio = (db, options) => ({ ...SIMULATION, portfolio: portfolioReport(db, options) });

/** Policy with its bounds, protection, exposure, stress tests, correlations and last events. */
export function riskReport(db, { now = new Date() } = {}) {
  const { version, policy, reason, created, fallback } = currentPolicy(db);
  const report = portfolioReport(db, { now });
  const pf = openPortfolio(db);
  const asOf = lastFinalDate(now);
  const held = report?.positions.map((p) => p.ticker) || [];
  return {
    mode: 'simulation', as_of: asOf,
    policy: { version, values: policy, reason, created, fallback, bounds: Object.fromEntries(Object.entries(POLICY_FIELDS).map(([k, [def, min, max]]) => [k, { default: def, min, max }])) },
    protection: report?.protection ?? null, drawdown_pct: report?.drawdown_pct ?? null, exposure: report?.exposure ?? null,
    equity: report?.equity ?? null, currency: report?.currency ?? null, names: Object.fromEntries((report?.positions ?? []).map((p) => [p.ticker, p.name])),
    stress: pf ? stressPortfolio(db, portfolioView(db, pf, { now }), { asOf, policy }) : null,
    correlation: { scope: held.length >= 2 ? 'portfolio' : 'watchlist', ...correlationMatrix(db, held.length >= 2 ? held : defaultTickers(db), { asOf }) },
    events: db.prepare('SELECT seq, kind, detail, at FROM risk_events ORDER BY seq DESC LIMIT 50').all(),
  };
}
