import { DECISION_POLICY, DECISION_STATES } from '../engine/intelligence/decision.js';
import { decisionDetail, latestDecisions } from '../engine/intelligence/service.js';
import { paperOrders, paperPortfolio, riskReport } from '../engine/portfolioViews.js';

/**
 * MCP tools for decisions, risk and the simulated portfolio: they read, and nothing else.
 *
 * No tool can create an order, change a limit, restart after a stop or activate a model: a person does it, in the terminal or with the API.
 * This is not only a promise of the code below: SQLite refuses any write while one of these tools runs (`readOnly`).
 */
const TICKER = /^[A-Z0-9.^_-]{1,32}$/;
const CURVE_SESSIONS = 60; const DECISION_HISTORY = 10; const ORDERS = { default: 50, max: 200 };
const annotations = Object.freeze({ readOnlyHint: true });

const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode, ...(statusCode === 400 ? { code: 'MCP_INVALID_ARGUMENTS' } : {}) });

const TOOLS = [
  {
    definition: {
      name: 'list_decisions', requiredScope: 'read:data', annotations,
      description: 'Latest AEGIS decision for each stock: conclusion, score, confidence, uncertainty, reasons for and against. An analysis in simulation, never an order or advice.',
      inputSchema: { type: 'object', properties: { state: { type: 'string', enum: [...DECISION_STATES] } } },
    },
    run: (db, { state = null }) => ({ states: DECISION_STATES, policy: DECISION_POLICY, decisions: latestDecisions(db, { state }) }),
  },
  {
    definition: {
      name: 'get_decision', requiredScope: 'read:data', annotations,
      description: `One decision in full: the twelve modules with their evidence and sources, facts, costs, limits checked, and the last ${DECISION_HISTORY} decisions for this stock.`,
      inputSchema: { type: 'object', required: ['ticker'], properties: { ticker: { type: 'string' } } },
    },
    run: (db, args) => {
      const ticker = args.ticker.trim().toUpperCase();
      if (!TICKER.test(ticker)) throw failure(400, 'Invalid MCP arguments: ticker is not a stock symbol.');
      const detail = decisionDetail(db, ticker, { history: DECISION_HISTORY });
      if (!detail) throw failure(404, `No decision recorded for ${ticker}: one is made each trading day for the stocks on the watchlist and for those the simulated portfolio holds.`);
      return detail;
    },
  },
  {
    definition: {
      name: 'get_risk_report', requiredScope: 'read:data', annotations,
      description: 'Risk policy with its bounds, protection state, drawdown, exposure against each limit, stress tests, correlations and last risk events of the simulated portfolio. Limits cannot be changed from here.',
      inputSchema: { type: 'object', properties: {} },
    },
    run: (db) => riskReport(db),
  },
  {
    definition: {
      name: 'get_paper_portfolio', requiredScope: 'read:data', annotations,
      description: `Simulated portfolio: cash, equity, positions, costs, exposure, reconciliation and the last ${CURVE_SESSIONS} sessions of its curve. Fictitious money; null when no portfolio is open.`,
      inputSchema: { type: 'object', properties: {} },
    },
    run: (db) => paperPortfolio(db, { curveLimit: CURVE_SESSIONS }),
  },
  {
    definition: {
      name: 'list_paper_orders', requiredScope: 'read:data', annotations,
      description: `Latest simulated orders, newest first, with their status and the reason of a refusal (limit: ${ORDERS.default} by default, ${ORDERS.max} at most). Orders cannot be created or cancelled from here.`,
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    },
    run: (db, { limit = ORDERS.default }) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > ORDERS.max) throw failure(400, `Invalid MCP arguments: limit must be an integer between 1 and ${ORDERS.max}.`);
      return { mode: 'simulation', live_trading: false, ...paperOrders(db, { limit }) };
    },
  },
];

export const PORTFOLIO_TOOL_DEFINITIONS = TOOLS.map((tool) => tool.definition);

/** Runs `read` while SQLite refuses every write on this connection. `read` must be synchronous: nothing else can run in between. */
export function readOnly(db, read) {
  db.exec('PRAGMA query_only = ON');
  try { return read(); } finally { db.exec('PRAGMA query_only = OFF'); }
}

/** Every declared tool that `invokeMcpTool` does not know must be one of these. */
export function runPortfolioTool(name, args, db) {
  const tool = TOOLS.find(({ definition }) => definition.name === name);
  if (!tool) throw failure(501, `MCP tool declared but not implemented: ${name}`);
  return readOnly(db, () => tool.run(db, args));
}
