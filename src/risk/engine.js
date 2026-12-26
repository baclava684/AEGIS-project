// @ts-check
/**
 * Moteur de risque : fonctions pures, indépendantes de tout modèle d'analyse.
 *
 * `evaluateOrder` reçoit un ordre, un portefeuille et des faits de marché. Il n'accepte volontairement aucun
 * paramètre de score ou de confiance. Une donnée manquante bloque un achat au lieu d'être supposée bonne ;
 * une vente qui réduit une position reste possible (sauf arrêt d'urgence), pour ne jamais enfermer le risque.
 */

import { isNumber, round } from './numbers.js';

/**
 * @typedef {import('./policy.js').RiskPolicy} RiskPolicy
 * @typedef {import('../db/rows.js').Protection} Protection
 * @typedef {import('../db/rows.js').Side} Side
 *
 * @typedef {{ ticker: string, value: number, quantity: number, sector: string | null }} Holding position détenue
 * @typedef {Holding & { side: Side, purchase_tax_bps?: number, session?: string | null }} PendingOrder ordre accepté, pas encore exécuté ; `session` : la seule où il peut l'être, sinon `null`
 * @typedef {{ protection: Protection, equity: number, cash: number, positions: Holding[], pending?: PendingOrder[], buys_today?: number }} RiskPortfolio
 *
 * @typedef {object} RiskFacts faits de marché ; `null` signifie « non mesuré » et interdit un achat
 * @property {number | null} price
 * @property {string | null} sector
 * @property {number | null} history_sessions
 * @property {number | null} data_age_sessions
 * @property {number | null} median_turnover
 * @property {number | null} annual_volatility_pct
 * @property {{ ticker: string, value: number } | null} max_correlation la plus forte corrélation mesurée ; `null` sans aucune position comparable
 * @property {string[]} [unmeasured_correlations] positions dont la corrélation n'est pas mesurable : elles interdisent un achat
 * @property {number | null} last_move_pct
 * @property {number} [purchase_tax_bps]
 * @property {boolean} source_ok
 *
 * @typedef {{ rule: string, observed: number | null, limit: number | null, ok: boolean, missing: boolean }} RiskCheck
 * @typedef {{ allowed: boolean, breaches: RiskCheck[], checks: RiskCheck[] }} RiskVerdict
 */

/** @param {number} part @param {number} total */
const pct = (part, total) => (total > 0 ? (part / total) * 100 : null);

/**
 * @param {object} input
 * @param {RiskPolicy} input.policy politique validée
 * @param {RiskPortfolio} input.portfolio
 * @param {{ ticker: string, side: Side, quantity: number, session?: string }} input.order `session` : la première où il sera exécuté
 * @param {RiskFacts} input.market
 * @returns {RiskVerdict}
 */
export function evaluateOrder({ policy, portfolio, order, market }) {
  /** @type {RiskCheck[]} */
  const breaches = [];
  /** @type {RiskCheck[]} */
  const checks = [];
  /** @param {string} rule @param {number | null} observed @param {number | null} limit @param {boolean} ok */
  const check = (rule, observed, limit, ok, { missing = false } = {}) => {
    const row = { rule, observed: round(observed), limit, ok, missing };
    checks.push(row);
    if (!ok) breaches.push(row);
  };

  if (portfolio.protection === 'shutdown') check('emergency_shutdown', null, null, false);
  const held = portfolio.positions.find((p) => p.ticker === order.ticker) || null;
  const pending = portfolio.pending || [];

  if (order.side === 'sell') {
    const reserved = pending.filter((o) => o.side === 'sell' && o.ticker === order.ticker).reduce((s, o) => s + o.quantity, 0);
    const available = (held?.quantity || 0) - reserved;
    check('no_short_selling', order.quantity, available, order.quantity <= available);
    return { allowed: breaches.length === 0, breaches, checks };
  }

  if (portfolio.protection === 'suspended') check('simulation_suspended', null, null, false);

  // Limiteur de cadence (principe de NautilusTrader) : arrête une boucle d'ordres. Les ventes ne sont jamais freinées.
  const submitted = portfolio.buys_today;
  if (isNumber(submitted)) check('order_rate', submitted + 1, policy.max_orders_per_day, submitted < policy.max_orders_per_day);
  else check('order_rate', null, policy.max_orders_per_day, false, { missing: true });

  // Qualité des données : tout élément manquant interdit un achat.
  /** @param {string} rule @param {number | null} value @param {number} limit @param {(value: number) => boolean} test */
  const need = (rule, value, limit, test) => (isNumber(value) ? check(rule, value, limit, test(value)) : check(rule, null, limit, false, { missing: true }));
  check('data_source', null, null, market.source_ok === true);
  need('history', market.history_sessions, policy.min_history_sessions, (v) => v >= policy.min_history_sessions);
  need('data_freshness', market.data_age_sessions, policy.max_data_age_sessions, (v) => v <= policy.max_data_age_sessions);
  need('market_anomaly', market.last_move_pct, policy.max_daily_move_pct, (v) => Math.abs(v) <= policy.max_daily_move_pct);
  need('volatility', market.annual_volatility_pct, policy.max_annual_volatility_pct, (v) => v <= policy.max_annual_volatility_pct);

  const value = isNumber(market.price) && market.price > 0 ? order.quantity * market.price : null;
  if (value === null || !(portfolio.equity > 0)) {
    check('price', null, null, false, { missing: true });
    return { allowed: false, breaches, checks };
  }
  const buys = pending.filter((o) => o.side === 'buy');
  /** @param {(order: PendingOrder) => boolean} test */
  const pendingFor = (test) => buys.filter(test).reduce((s, o) => s + o.value, 0);
  // Les achats en attente du même titre qui peuvent s'exécuter à la même séance prennent le même volume : ils comptent ensemble (ADR-051).
  const sameSession = pendingFor((o) => o.ticker === order.ticker && (!o.session || !order.session || o.session === order.session)) + value;
  need('liquidity', isNumber(market.median_turnover) && market.median_turnover > 0 ? pct(sameSession, market.median_turnover) : null, policy.max_adv_participation_pct, (v) => v <= policy.max_adv_participation_pct);
  // Trésorerie nécessaire : prix, frais, glissement et taxe d'achat, propre à chaque titre (docs/PURCHASE-TAXES.md).
  /** @param {number} amount @param {number | undefined} taxBps */
  const withCosts = (amount, taxBps) => amount * (1 + (policy.fee_bps + policy.slippage_bps + (taxBps || 0)) / 10_000);
  const cashNeeded = withCosts(value, market.purchase_tax_bps) + buys.reduce((s, o) => s + withCosts(o.value, o.purchase_tax_bps), 0);
  check('cash', cashNeeded, round(portfolio.cash), cashNeeded <= portfolio.cash);
  /** @param {string} rule @param {number} amount @param {number} limit */
  const limitPct = (rule, amount, limit) => { const observed = pct(amount, portfolio.equity); check(rule, observed, limit, observed !== null && observed <= limit + 1e-9); };
  limitPct('order_size', value, policy.max_order_pct);
  limitPct('position_size', (held?.value || 0) + pendingFor((o) => o.ticker === order.ticker) + value, policy.max_position_pct);
  limitPct('gross_exposure', portfolio.positions.reduce((s, p) => s + p.value, 0) + pendingFor(() => true) + value, policy.max_gross_exposure_pct);
  // Secteur inconnu : tous les titres non classés partagent la même limite (jamais « hors contrôle »).
  const sector = market.sector || null;
  limitPct('sector_exposure', portfolio.positions.filter((p) => (p.sector || null) === sector).reduce((s, p) => s + p.value, 0)
    + pendingFor((o) => (o.sector || null) === sector) + value, policy.max_sector_pct);
  const names = new Set([...portfolio.positions.map((p) => p.ticker), ...buys.map((o) => o.ticker), order.ticker]);
  check('position_count', names.size, policy.max_positions, names.size <= policy.max_positions);
  // Un dépassement mesuré est montré avec sa valeur ; sinon, une seule position non comparable suffit à refuser.
  const highest = market.max_correlation;
  if (highest && highest.value > policy.max_correlation) check('correlation', highest.value, policy.max_correlation, false);
  else if (market.unmeasured_correlations?.length) check('correlation', null, policy.max_correlation, false, { missing: true });
  else if (highest) check('correlation', highest.value, policy.max_correlation, true);
  return { allowed: breaches.length === 0, breaches, checks };
}

/**
 * For an order that the rules refuse, the largest quantity that they would have allowed; 0 when the quantity is not the reason. Asked of the same rules: the ones that depend on the
 * quantity only get harder as it grows.
 * @param {Parameters<typeof evaluateOrder>[0]} input
 */
export function largestQuantity(input) {
  const allowed = (/** @type {number} */ quantity) => evaluateOrder({ ...input, order: { ...input.order, quantity } }).allowed;
  if (!allowed(1)) return 0;
  let accepted = 1; let refused = input.order.quantity;
  while (refused - accepted > 1) { const middle = Math.floor((accepted + refused) / 2); if (allowed(middle)) accepted = middle; else refused = middle; }
  return accepted;
}

/**
 * Protection automatique : le franchissement du drawdown suspend, et seul un humain peut reprendre.
 * @param {{ policy: Pick<RiskPolicy, 'max_drawdown_pct'>, equity: number, peakEquity: number, current?: Protection }} input
 * @returns {{ state: Protection, changed: boolean, drawdown_pct: number | null }}
 */
export function protectionFor({ policy, equity, peakEquity, current = 'active' }) {
  if (current === 'shutdown') return { state: 'shutdown', changed: false, drawdown_pct: drawdownPct(equity, peakEquity) };
  const drawdown = drawdownPct(equity, peakEquity);
  if (current === 'suspended') return { state: 'suspended', changed: false, drawdown_pct: drawdown };
  const halt = drawdown === null || drawdown >= policy.max_drawdown_pct;
  return { state: halt ? 'suspended' : 'active', changed: halt, drawdown_pct: drawdown };
}

/**
 * @param {number} equity
 * @param {number} peakEquity
 * @returns {number | null}
 */
export function drawdownPct(equity, peakEquity) {
  if (!(peakEquity > 0) || !Number.isFinite(equity)) return null;
  return Math.max(0, (1 - equity / peakEquity) * 100);
}

/**
 * Expositions courantes et utilisation des limites, pour le centre de risque.
 * @param {{ policy: RiskPolicy, portfolio: Pick<RiskPortfolio, 'equity' | 'positions'> & { peak_equity: number } }} input
 */
export function assessExposure({ policy, portfolio }) {
  const { equity, positions } = portfolio;
  const gross = positions.reduce((s, p) => s + p.value, 0);
  /** @param {{ weight_pct: number | null }} a @param {{ weight_pct: number | null }} b */
  const byWeight = (a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0);
  const weights = positions.map((p) => ({ ticker: p.ticker, sector: p.sector || null, weight_pct: pct(p.value, equity) })).sort(byWeight);
  /** @type {Map<string | null, number>} */
  const sectors = new Map();
  for (const p of positions) sectors.set(p.sector || null, (sectors.get(p.sector || null) || 0) + p.value);
  const sectorRows = [...sectors].map(([sector, value]) => ({ sector, weight_pct: pct(value, equity) })).sort(byWeight);
  const hhi = gross > 0 ? positions.reduce((s, p) => s + (p.value / gross) ** 2, 0) : null;
  /** @param {string} rule @param {number} observed @param {number} limit */
  const usage = (rule, observed, limit) => ({ rule, observed: round(observed, 2), limit, usage_pct: Number.isFinite(observed) && limit > 0 ? round((observed / limit) * 100, 1) : null, breached: Number.isFinite(observed) && observed > limit });
  return {
    gross_exposure_pct: pct(gross, equity),
    weights,
    sectors: sectorRows,
    herfindahl: hhi,
    effective_positions: hhi ? 1 / hhi : null,
    limits: [
      usage('gross_exposure', pct(gross, equity) ?? 0, policy.max_gross_exposure_pct),
      usage('position_size', weights[0]?.weight_pct ?? 0, policy.max_position_pct),
      usage('sector_exposure', sectorRows[0]?.weight_pct ?? 0, policy.max_sector_pct),
      usage('position_count', positions.length, policy.max_positions),
      usage('drawdown', drawdownPct(equity, portfolio.peak_equity) ?? 0, policy.max_drawdown_pct),
    ],
  };
}
