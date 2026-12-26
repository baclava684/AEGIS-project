// @ts-check
/**
 * Portefeuille simulé persistant : ordres, exécution à la séance suivante, comptabilité et protections.
 *
 * Règles de causalité :
 *  - un ordre décidé le jour D ne peut être exécuté que sur une séance STRICTEMENT postérieure à D ;
 *  - une séance n'est traitée que lorsqu'elle est close et que ses barres sont arrivées ;
 *  - chaque séance est une transaction : une interruption reprend à la séance non validée, sans double exécution
 *    (`UNIQUE(order_id, session_date)` et `last_session` changent ensemble).
 */
import crypto from 'node:crypto';
import { affordableBuyQuantity, simulateFill, triggeredPrice } from '../engine/simulation/execution.js';
import { addCalendarDays, attestableFrom, exchangeOf, hasVerifiedClose, isUntrustedSource, marketDate, sessionOpening } from '../engine/marketQuotes.js';
import { isTradingDay, tradingDaysBetween } from '../engine/exchangeCalendar.js';
import { purchaseTax, purchaseTaxListOutdated } from '../engine/purchaseTax.js';
import { stoppedStocks } from '../engine/stoppedStocks.js';
import { zonedParts } from '../scheduler/calendar.js';
import { assessExposure, drawdownPct, evaluateOrder, largestQuantity, protectionFor } from '../risk/engine.js';
import { currentPolicy } from '../risk/policy.js';
import { marketFacts } from '../risk/marketFacts.js';
import { dueDividends } from './dividends.js';
import { OPEN_STATES, recordEvent, transition } from './orders.js';
import { appliedSplits, priceToday, sharesFrom } from './splits.js';
import { inTransaction } from '../db/transaction.js';
import { isDemoSnapshot } from '../db/demoData.js';
import { isNumber } from '../risk/numbers.js';

/**
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {import('../db/rows.js').PortfolioRow} PortfolioRow
 * @typedef {import('../db/rows.js').OrderRow} OrderRow
 * @typedef {import('../db/rows.js').FillRow} FillRow
 * @typedef {import('../db/rows.js').Protection} Protection
 * @typedef {import('../risk/policy.js').RiskPolicy} RiskPolicy
 * @typedef {import('./orders.js').OrderState} OrderState
 *
 * @typedef {Pick<OrderRow, 'ticker' | 'side' | 'type' | 'quantity' | 'limit_price' | 'stop_price' | 'time_in_force' | 'client_order_id'>} OrderSpec demande validée
 * @typedef {import('../risk/marketFacts.js').Bar} Bar
 * @typedef {Bar & { open: number, high: number, low: number }} CompleteBar
 * @typedef {{ ticker: string, quantity: number, cost_basis: number, sector: string | null, name: string | null, price: number | null, price_date: string | null, value: number }} ValuedPosition
 * @typedef {{ kind: 'cash' | 'position' | 'history_revised', ticker?: string, expected: number, stored: number | null }} ReconciliationIssue
 */

/** @param {number} v */
const cents = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const TIMEZONE = 'Europe/Paris';
/** Une barre du jour n'est définitive qu'après la collecte de l'historique (18:45). */
const SESSION_FINAL_HOUR = 19;
const MAX_ORDER_ERRORS = 3;
/** Écart de clôture au-delà duquel l'historique a été révisé (split, correction) après une exécution. */
const HISTORY_REVISION_TOLERANCE = 0.005;

/** @param {string} message @param {number} [statusCode] @param {{ code?: string }} [extra] */
const fail = (message, statusCode = 400, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
/** @param {string} prefix */
const newId = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('hex')}`;

/**
 * Valeur d'une requête, si elle est dans la liste.
 * @template {string} T
 * @param {readonly T[]} list
 * @param {unknown} value
 * @returns {value is T}
 */
const oneOf = (list, value) => list.some((item) => item === value);

/** @param {Database} db @param {string} id */
const orderRow = (db, id) => /** @type {OrderRow | undefined} */ (db.prepare('SELECT * FROM paper_orders WHERE id = ?').get(id));

/** Ordre qui vient d'être écrit dans la même transaction. @param {Database} db @param {string} id @returns {OrderRow} */
function storedOrder(db, id) {
  const order = orderRow(db, id);
  if (!order) throw fail('Order not found.', 404);
  return order;
}

/** @param {Database} db @returns {PortfolioRow | null} */
export function openPortfolio(db) {
  return /** @type {PortfolioRow | undefined} */ (db.prepare('SELECT * FROM paper_portfolios WHERE archived_at IS NULL').get()) || null;
}

/** Dernier jour civil dont la séance est définitivement close. */
export function lastFinalDate(now = new Date()) {
  const today = marketDate(now, TIMEZONE);
  return zonedParts(now, TIMEZONE).hour >= SESSION_FINAL_HOUR ? today : addCalendarDays(today, -1);
}

/**
 * @param {Database} db
 * @param {{ name?: unknown, initialCash?: unknown, now?: Date }} [options]
 */
export function createPortfolio(db, { name = 'Simulated portfolio', initialCash, now = new Date() } = {}) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw fail('Name required (80 characters maximum).');
  if (typeof initialCash !== 'number' || !Number.isFinite(initialCash) || initialCash < 1_000 || initialCash > 100_000_000) throw fail('Virtual capital required, between 1,000 and 100,000,000 EUR.');
  const at = now.toISOString();
  const today = marketDate(now, TIMEZONE);
  return inTransaction(db, () => {
    if (openPortfolio(db)) throw fail('A simulated portfolio is already open: archive it before creating another one.', 409);
    const id = newId('ppf');
    const cash = cents(initialCash);
    db.prepare(`INSERT INTO paper_portfolios (id, name, initial_cash, cash, peak_equity, start_date, last_session, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, name.trim(), cash, cash, cash, today, today, at, at);
    db.prepare('INSERT INTO paper_equity (portfolio_id, date, cash, equity, gross_exposure, drawdown_pct) VALUES (?, ?, ?, ?, 0, 0)').run(id, today, cash, cash);
    return openPortfolio(db);
  });
}

/**
 * Archive le portefeuille ouvert : ses ordres ouverts sont annulés, tout son historique reste en base.
 * @param {Database} db
 * @param {{ now?: Date }} [options]
 */
export function archivePortfolio(db, { now = new Date() } = {}) {
  const at = now.toISOString();
  return inTransaction(db, () => {
    const pf = openPortfolio(db);
    if (!pf) throw fail('No simulated portfolio open.', 404);
    cancelOpenOrders(db, pf.id, () => true, 'portfolio_archived', at);
    db.prepare('UPDATE paper_portfolios SET archived_at = ?, updated = ? WHERE id = ?').run(at, at, pf.id);
    return { id: pf.id, archived_at: at };
  });
}

/** @param {Database} db @param {string} portfolioId */
function openOrders(db, portfolioId) {
  return /** @type {OrderRow[]} */ (db.prepare(`SELECT * FROM paper_orders WHERE portfolio_id = ? AND status IN (${OPEN_STATES.map(() => '?').join(',')}) ORDER BY created, rowid`).all(portfolioId, ...OPEN_STATES));
}

/** @param {Database} db @param {string} portfolioId @param {(order: OrderRow) => boolean} predicate @param {string} reason @param {string} at */
function cancelOpenOrders(db, portfolioId, predicate, reason, at) {
  let n = 0;
  for (const order of openOrders(db, portfolioId)) if (predicate(order)) { transition(db, order, 'cancelled', { detail: reason, at }); n += 1; }
  return n;
}

/**
 * Dernière clôture connue à une date (jamais postérieure), pour valoriser sans inventer de cours.
 * @param {Database} db @param {string} ticker @param {string} date
 */
function markAt(db, ticker, date) {
  return /** @type {{ date: string, close: number } | undefined} */ (db.prepare('SELECT date, close FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1').get(ticker, date)) || null;
}

/** @param {Database} db @param {string} ticker */
const companyOf = (db, ticker) => /** @type {Pick<import('../db/rows.js').CompanyRow, 'isin' | 'sector'> | undefined} */ (db.prepare('SELECT isin, sector FROM companies WHERE ticker = ?').get(ticker));

/**
 * Taxe due par l'acheteur (docs/PURCHASE-TAXES.md), en points de base, à une date.
 * @param {Database} db @param {string} ticker @param {string} date
 */
const taxBps = (db, ticker, date) => purchaseTax({ ticker, isin: companyOf(db, ticker)?.isin }, date).bps;

/** @param {Database} db @param {string} portfolioId @param {string} date @returns {ValuedPosition[]} */
function positionsAt(db, portfolioId, date) {
  const rows = db.prepare(`SELECT p.ticker, p.quantity, p.cost_basis, c.sector, c.name FROM paper_positions p LEFT JOIN companies c ON c.ticker = p.ticker
    WHERE p.portfolio_id = ? ORDER BY p.ticker`).all(portfolioId);
  return /** @type {Array<Pick<ValuedPosition, 'ticker' | 'quantity' | 'cost_basis' | 'sector' | 'name'>>} */ (rows).map((p) => {
    const mark = markAt(db, p.ticker, date);
    return { ...p, sector: p.sector && p.sector !== 'Non classé' ? p.sector : null, price: mark?.close ?? null, price_date: mark?.date ?? null,
      // Sans aucun cours : valorisation prudente à zéro, signalée par price = null.
      value: mark ? cents(mark.close * p.quantity) : 0 };
  });
}

/** @param {string} a @param {string | null} b */
const laterOf = (a, b) => (b && b > a ? b : a);

/** First session after a day in which the simulation runs the orders of a stock: Paris and the exchange of the stock are both open. @param {string} ticker @param {string} after */
function nextSession(ticker, after) {
  let date = addCalendarDays(after, 1);
  while (!isTradingDay('PA', date) || !isTradingDay(exchangeOf(ticker) || 'PA', date)) date = addCalendarDays(date, 1);
  return date;
}

/**
 * Vue consolidée utilisée par le moteur de risque et l'API.
 * @param {Database} db
 * @param {PortfolioRow} pf
 * @param {{ now?: Date }} [options]
 */
export function portfolioView(db, pf, { now = new Date() } = {}) {
  const positions = positionsAt(db, pf.id, lastFinalDate(now));
  const equity = cents(pf.cash + positions.reduce((s, p) => s + p.value, 0));
  const pending = openOrders(db, pf.id).map((o) => {
    const mark = markAt(db, o.ticker, lastFinalDate(now));
    const quantity = o.quantity - o.filled_quantity;
    const sector = companyOf(db, o.ticker)?.sector;
    // Un ordre du jour n'a qu'une séance ; un ordre valable plusieurs séances peut toutes les prendre.
    const session = o.time_in_force === 'day' ? nextSession(o.ticker, laterOf(o.decision_date, pf.last_session)) : null;
    return { ticker: o.ticker, session, side: o.side, quantity, purchase_tax_bps: o.side === 'buy' ? taxBps(db, o.ticker, marketDate(now, TIMEZONE)) : 0, value: quantity * Math.max(mark?.close || 0, o.limit_price || 0, o.stop_price || 0), sector: sector && sector !== 'Non classé' ? sector : null };
  });
  // Toutes les demandes d'achat du jour comptent, refus compris : c'est la cadence qui est limitée.
  const { c: buysToday } = /** @type {{ c: number }} */ (db.prepare("SELECT COUNT(*) AS c FROM paper_orders WHERE portfolio_id = ? AND side = 'buy' AND decision_date = ?").get(pf.id, marketDate(now, TIMEZONE)));
  return { id: pf.id, buys_today: buysToday, cash: pf.cash, equity, positions, pending, peak_equity: pf.peak_equity, protection: pf.protection };
}

/**
 * Titres auxquels un nouvel achat est comparé : les positions, et les achats qui attendent leur séance.
 * @param {ReturnType<typeof portfolioView>} view
 */
export const committedTickers = (view) => [...new Set([...view.positions, ...view.pending.filter((o) => o.side === 'buy')].map((p) => p.ticker))];

/** Contenu d'une requête : rien n'est supposé sur ses types. @param {unknown} body @returns {OrderSpec} */
function normalizeOrder(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('JSON object required.');
  const input = /** @type {Record<string, unknown>} */ (body);
  const ticker = String(input.ticker || '').trim().toUpperCase();
  if (!/^[A-Z0-9.^_-]{1,32}$/.test(ticker)) throw fail('invalid ticker.');
  const { side, quantity } = input;
  if (!oneOf(['buy', 'sell'], side)) throw fail('side must be buy or sell.');
  const type = input.type ?? 'market';
  if (!oneOf(['market', 'limit', 'stop'], type)) throw fail('type must be market, limit or stop.');
  if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000_000) throw fail('quantity must be a positive integer.');
  /** @param {'limit_price' | 'stop_price'} name @param {boolean} required */
  const price = (name, required) => {
    const value = input[name];
    if (!required) { if (value != null) throw fail(`${name} is not allowed for a ${type} order.`); return null; }
    if (typeof value !== 'number' || !(value > 0) || !Number.isFinite(value)) throw fail(`${name} must be a positive price.`);
    return value;
  };
  const tif = input.time_in_force ?? 'day';
  if (!oneOf(['day', 'gtc'], tif)) throw fail('time_in_force must be day or gtc.');
  const key = input.client_order_id;
  if (typeof key !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(key)) throw fail('client_order_id required (1 to 64 characters: letters, digits, . _ : -).');
  return { ticker, side, type, quantity, limit_price: price('limit_price', type === 'limit'), stop_price: price('stop_price', type === 'stop'), time_in_force: tif, client_order_id: key };
}

/**
 * What to say after a refusal: the largest quantity that would pass if it were asked for now. None in another currency, which the portfolio cannot hold; nothing to say when this
 * request was the last purchase of the day, since the next one is refused whatever its size.
 * @param {Parameters<typeof largestQuantity>[0]} asked @param {boolean} sameCurrency @returns {number | undefined}
 */
function quantityToAskNext(asked, sameCurrency) {
  if (!sameCurrency) return 0;
  if (asked.order.side === 'buy' && (asked.portfolio.buys_today ?? 0) + 1 >= asked.policy.max_orders_per_day) return undefined;
  return largestQuantity(asked);
}

/**
 * Crée un ordre simulé. Rejouer la même requête avec le même `client_order_id` renvoie l'ordre existant ;
 * la même clé avec un contenu différent est refusée (409). Un refus du risque est enregistré, pas masqué.
 * @param {Database} db
 * @param {unknown} input
 * @param {{ actor: string, now?: Date, origin?: string }} options
 */
export function submitOrder(db, input, { actor, now = new Date(), origin = 'manual' }) {
  const spec = normalizeOrder(input);
  const hash = crypto.createHash('sha256').update(JSON.stringify(spec)).digest('hex');
  const at = now.toISOString();
  return inTransaction(db, () => {
    const pf = openPortfolio(db);
    if (!pf) throw fail('No simulated portfolio open.', 404);
    const existing = /** @type {OrderRow | undefined} */ (db.prepare('SELECT * FROM paper_orders WHERE portfolio_id = ? AND client_order_id = ?').get(pf.id, spec.client_order_id));
    if (existing) {
      if (existing.request_hash !== hash) throw fail('client_order_id already used for a different order.', 409);
      return { order: existing, duplicate: true };
    }
    const { policy, version } = currentPolicy(db);
    const view = portfolioView(db, pf, { now });
    const facts = marketFacts(db, spec.ticker, { now, heldTickers: committedTickers(view) });
    if (!facts.known) throw fail(`Unknown stock: ${spec.ticker}.`, 404);
    // Le contrôle porte sur le prix le plus défavorable connu : un achat limite/stop au-dessus du cours compte à ce prix.
    const riskFacts = { ...facts, price: facts.price === null ? null : Math.max(facts.price, spec.limit_price || 0, spec.stop_price || 0) };
    const asked = { policy, portfolio: view, order: { ...spec, session: nextSession(spec.ticker, marketDate(now, TIMEZONE)) }, market: riskFacts };
    const verdict = evaluateOrder(asked); const risk = verdict.allowed ? verdict : { ...verdict, largest_quantity: quantityToAskNext(asked, facts.currency === pf.currency) };
    /** @type {OrderState} */
    let order = {
      id: newId('pord'), status: 'created', filled_quantity: 0, last_session: null, reason: null,
    };
    db.prepare(`INSERT INTO paper_orders (id, portfolio_id, client_order_id, request_hash, ticker, side, type, quantity, limit_price, stop_price, time_in_force,
      status, decision_date, origin, risk_json, actor, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?, ?, ?, ?, ?)`)
      .run(order.id, pf.id, spec.client_order_id, hash, spec.ticker, spec.side, spec.type, spec.quantity, spec.limit_price, spec.stop_price, spec.time_in_force,
        marketDate(now, TIMEZONE), origin, JSON.stringify({ policy_version: version, ...risk }), actor, at, at);
    recordEvent(db, order.id, null, 'created', { at });
    if (!risk.allowed) {
      const detail = `risk:${risk.breaches.map((b) => b.rule).join(',')}`;
      order = transition(db, order, 'rejected', { detail, at });
      db.prepare("INSERT INTO risk_events (portfolio_id, kind, actor, detail, at) VALUES (?, 'order_blocked', ?, ?, ?)").run(pf.id, actor, `${spec.side} ${spec.quantity} ${spec.ticker} — ${detail}`, at);
    } else {
      order = transition(db, order, 'validated', { detail: `policy_version:${version}`, at });
      order = transition(db, order, 'submitted', { at });
      // Acceptation par le simulateur : seuls les titres cotés en euro sont comptabilisables (aucune conversion implicite).
      if (facts.currency !== pf.currency) order = transition(db, order, 'rejected', { detail: `currency:${facts.currency}`, at });
      else order = transition(db, order, 'accepted', { at });
    }
    return { order: storedOrder(db, order.id), duplicate: false };
  });
}

/**
 * The session that an open order already belongs to: its next one, once it has opened. The prices are then known to whoever looks at them, though the simulation only reads
 * them in the evening: cancelling would keep the orders that turn out well and drop the others (ADR-051). `null` while the order can still be cancelled. No session runs
 * the order of a stock that has stopped trading, nor those of the demonstration, whose day never moves.
 * @param {Database} db @param {OrderRow} order @param {Date} [now]
 * @returns {string | null}
 */
export function openedSession(db, order, now = new Date()) {
  const pf = openPortfolio(db);
  if (!pf || pf.id !== order.portfolio_id || !OPEN_STATES.includes(order.status) || isDemoSnapshot(db) || stoppedStocks(db, [order.ticker]).length) return null;
  const session = nextSession(order.ticker, laterOf(order.decision_date, pf.last_session));
  return sessionOpening(order.ticker, session) <= now ? session : null;
}

/** @param {Database} db @param {string} id @param {{ now?: Date }} [options] */
export function cancelOrder(db, id, { now = new Date() } = {}) {
  return inTransaction(db, () => {
    const order = storedOrder(db, id);
    if (order.status === 'cancelled') return order;
    const session = openedSession(db, order, now);
    if (session) throw fail(`Session already open, the order can no longer be cancelled: ${session}`, 409, { code: 'PAPER_SESSION_OPENED' });
    transition(db, order, 'cancelled', { detail: 'user_request', at: now.toISOString() });
    return storedOrder(db, id);
  });
}

/**
 * Suspension, arrêt d'urgence ou reprise. La reprise est toujours une action humaine motivée.
 * @param {Database} db
 * @param {unknown} state
 * @param {{ actor: string, reason: unknown, now?: Date }} options
 */
export function setProtection(db, state, { actor, reason, now = new Date() }) {
  if (!oneOf(['active', 'suspended', 'shutdown'], state)) throw fail('Invalid protection state.');
  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.length > 500) throw fail('Reason required (5 to 500 characters).');
  return inTransaction(db, () => {
    const pf = openPortfolio(db);
    if (!pf) throw fail('No simulated portfolio open.', 404);
    if (pf.protection === 'shutdown' && state === 'suspended') throw fail('Emergency stop active: only an explicit resume can lift it.', 409);
    applyProtection(db, pf, state, { actor, reason: reason.trim(), at: now.toISOString() });
    // Reprise après drawdown : le sommet repart de la valeur courante, sinon la suspension se redéclencherait aussitôt.
    if (state === 'active' && pf.protection !== 'active') {
      db.prepare('UPDATE paper_portfolios SET peak_equity = ? WHERE id = ?').run(Math.max(0.01, portfolioView(db, pf, { now }).equity), pf.id);
    }
    return openPortfolio(db);
  });
}

/** @param {Database} db @param {PortfolioRow} pf @param {Protection} state @param {{ actor: string, reason: string, at: string }} event */
function applyProtection(db, pf, state, { actor, reason, at }) {
  db.prepare('UPDATE paper_portfolios SET protection = ?, protection_reason = ?, protection_since = ?, updated = ? WHERE id = ?')
    .run(state, state === 'active' ? null : reason, state === 'active' ? null : at, at, pf.id);
  db.prepare('INSERT INTO risk_events (portfolio_id, kind, actor, detail, at) VALUES (?, ?, ?, ?, ?)')
    .run(pf.id, state === 'active' ? 'resumed' : state, actor, reason, at);
  if (state === 'shutdown') cancelOpenOrders(db, pf.id, () => true, 'emergency_shutdown', at);
  else if (state === 'suspended') cancelOpenOrders(db, pf.id, (o) => o.side === 'buy', 'simulation_suspended', at);
}

/** @param {Bar | undefined} b @returns {b is CompleteBar} */
const validBar = (b) => b !== undefined && isNumber(b.open) && isNumber(b.high) && isNumber(b.low) && isNumber(b.close) && Math.min(b.open, b.high, b.low, b.close) > 0
  && b.high >= Math.max(b.open, b.close) - 1e-9 && b.low <= Math.min(b.open, b.close) + 1e-9 && !isUntrustedSource(b.source);

/**
 * Part d'un achat soumise à la taxe : elle porte sur les achats nets du jour, ventes du même titre déduites.
 * @param {Database} db @param {PortfolioRow} pf @param {OrderRow} order @param {string} session @param {number} quantity
 */
function taxableQuantity(db, pf, order, session, quantity) {
  const { net } = /** @type {{ net: number }} */ (db.prepare("SELECT COALESCE(SUM(CASE side WHEN 'buy' THEN quantity ELSE -quantity END), 0) AS net FROM paper_fills WHERE portfolio_id = ? AND ticker = ? AND session_date = ?").get(pf.id, order.ticker, session));
  return Math.max(0, net + quantity) - Math.max(0, net);
}

/**
 * Exécute un ordre sur une barre. `reason` dit pourquoi rien n'a été exécuté.
 * @param {Database} db @param {PortfolioRow} pf @param {OrderRow} order @param {CompleteBar} bar @param {string} session @param {RiskPolicy} policy
 * @param {Map<string, number>} volumeUsed volume déjà pris sur la séance, par titre
 * @param {string} at
 * @returns {{ order: OrderRow, reason: string | null }}
 */
function applyFill(db, pf, order, bar, session, policy, volumeUsed, at) {
  const remaining = order.quantity - order.filled_quantity;
  const position = /** @type {{ quantity: number, cost_basis: number } | undefined} */ (db.prepare('SELECT quantity, cost_basis FROM paper_positions WHERE portfolio_id = ? AND ticker = ?').get(pf.id, order.ticker));
  const spec = { side: order.side, type: order.type, quantity: remaining, limitPrice: order.limit_price, stopPrice: order.stop_price };
  const costs = { feeBps: policy.fee_bps, slippageBps: policy.slippage_bps, maxVolumeShare: policy.max_volume_share_pct / 100 };
  let maxQuantity = Math.max(0, Math.floor((bar.volume || 0) * costs.maxVolumeShare) - (volumeUsed.get(order.ticker) || 0));
  const purchaseTaxBps = order.side === 'buy' ? taxBps(db, order.ticker, session) : 0;
  if (order.side === 'buy') {
    const base = triggeredPrice(spec, bar);
    // Marge de deux centimes : les arrondis du montant, des frais et de la taxe ne peuvent pas rendre la trésorerie négative.
    if (base !== null) maxQuantity = Math.min(maxQuantity, affordableBuyQuantity(base * (1 + policy.slippage_bps / 10_000), pf.cash - 0.02, { feeBps: policy.fee_bps + purchaseTaxBps }));
  } else {
    maxQuantity = Math.min(maxQuantity, position?.quantity || 0);
  }
  const fill = simulateFill(spec, bar, { ...costs, maxQuantity });
  if (fill.reason !== null) return { order, reason: fill.reason === 'zero_quantity' ? 'capacity' : fill.reason };
  const notional = cents(fill.notional);
  const fee = cents(fill.fee);
  const tax = purchaseTaxBps ? cents(taxableQuantity(db, pf, order, session, fill.quantity) * fill.price * purchaseTaxBps / 10_000) : 0;
  db.prepare(`INSERT INTO paper_fills (id, order_id, portfolio_id, ticker, side, session_date, quantity, price, fee, tax, slippage, bar_close, bar_source, created)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId('pfl'), order.id, pf.id, order.ticker, order.side, session, fill.quantity, fill.price, fee, tax, cents(fill.slippage), bar.close, bar.source, at);
  if (order.side === 'buy') {
    pf.cash = cents(pf.cash - notional - fee - tax);
    db.prepare(`INSERT INTO paper_positions (portfolio_id, ticker, quantity, cost_basis, updated) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(portfolio_id, ticker) DO UPDATE SET quantity = quantity + excluded.quantity, cost_basis = cost_basis + excluded.cost_basis, updated = excluded.updated`)
      .run(pf.id, order.ticker, fill.quantity, cents(notional + fee + tax), at);
  } else {
    if (!position) throw fail('No position to sell.', 409, { code: 'PAPER_NO_POSITION' });
    pf.cash = cents(pf.cash + notional - fee);
    const left = position.quantity - fill.quantity;
    if (left === 0) db.prepare('DELETE FROM paper_positions WHERE portfolio_id = ? AND ticker = ?').run(pf.id, order.ticker);
    else db.prepare('UPDATE paper_positions SET quantity = ?, cost_basis = ?, updated = ? WHERE portfolio_id = ? AND ticker = ?')
      .run(left, cents(position.cost_basis * left / position.quantity), at, pf.id, order.ticker);
  }
  volumeUsed.set(order.ticker, (volumeUsed.get(order.ticker) || 0) + fill.quantity);
  const filled = order.filled_quantity + fill.quantity;
  return { order: transition(db, order, filled === order.quantity ? 'filled' : 'partially_filled', { sessionDate: session, detail: `${fill.quantity} @ ${fill.price.toFixed(4)}`, at, filled }), reason: null };
}

/**
 * Dividendes simulés, crédités bruts à la date de détachement sur la quantité détenue avant ce jour.
 * @param {Database} db @param {PortfolioRow} pf @param {string} session
 */
function creditDividends(db, pf, session) {
  const insert = db.prepare('INSERT INTO paper_dividends (portfolio_id, dividend_id, ticker, ex_date, quantity, amount) VALUES (?, ?, ?, ?, ?, ?)');
  for (const { ticker, ex_date: exDate, quantity, payments } of dueDividends(db, pf, session)) {
    for (const payment of payments) {
      const amount = cents(quantity * payment.amount);
      insert.run(pf.id, payment.id, ticker, exDate, quantity, amount);
      pf.cash = cents(pf.cash + amount);
    }
  }
}

/** Nom court d'une erreur, sans son message (il peut contenir des données). @param {unknown} err */
const errorName = (err) => String((err instanceof Error && 'code' in err && err.code) || (err instanceof Error ? err.name : 'Error')).slice(0, 40);

/** @param {Database} db @param {PortfolioRow} pf @param {string} session @param {RiskPolicy} policy @param {string} at */
function processSession(db, pf, session, policy, at) {
  creditDividends(db, pf, session);
  /** @type {Map<string, number>} */
  const volumeUsed = new Map();
  // Ventes d'abord (elles libèrent du risque), puis achats, dans l'ordre d'arrivée.
  const queue = openOrders(db, pf.id).filter((o) => o.decision_date < session).sort((a, b) => (a.side === b.side ? 0 : a.side === 'sell' ? -1 : 1));
  for (let order of queue) {
    if (!isTradingDay(exchangeOf(order.ticker) || 'PA', session)) continue;
    db.exec('SAVEPOINT paper_order');
    try {
      const bar = /** @type {Bar | undefined} */ (db.prepare('SELECT date, open, high, low, close, volume, source FROM quotes_daily WHERE ticker = ? AND date = ?').get(order.ticker, session));
      /** @type {string | null} */
      let reason = bar ? 'bar_incomplete' : 'no_market_bar';
      if (validBar(bar)) ({ order, reason } = applyFill(db, pf, order, bar, session, policy, volumeUsed, at));
      const attempts = order.attempts + 1;
      db.prepare('UPDATE paper_orders SET attempts = ?, last_session = ? WHERE id = ?').run(attempts, session, order.id);
      if (OPEN_STATES.includes(order.status) && (order.time_in_force === 'day' || attempts >= policy.gtc_sessions)) {
        transition(db, order, 'expired', { sessionDate: session, detail: reason || 'time_in_force', at });
      }
      db.exec('RELEASE paper_order');
    } catch (err) {
      if (db.isTransaction) { db.exec('ROLLBACK TO paper_order'); }
      db.exec('RELEASE paper_order');
      const fresh = storedOrder(db, order.id);
      pf.cash = /** @type {{ cash: number }} */ (db.prepare('SELECT cash FROM paper_portfolios WHERE id = ?').get(pf.id)).cash;
      const { c: earlier } = /** @type {{ c: number }} */ (db.prepare("SELECT COUNT(*) AS c FROM paper_order_events WHERE order_id = ? AND detail LIKE 'execution_error%'").get(order.id));
      const detail = `execution_error:${errorName(err)}`;
      if (earlier + 1 >= MAX_ORDER_ERRORS) transition(db, fresh, 'error', { sessionDate: session, detail, at });
      else recordEvent(db, fresh.id, fresh.status, fresh.status, { sessionDate: session, detail, at });
    }
    // La trésorerie est écrite à chaque ordre : l'annulation d'un ordre fautif repart d'un état exact.
    db.prepare('UPDATE paper_portfolios SET cash = ? WHERE id = ?').run(pf.cash, pf.id);
  }

  const positions = positionsAt(db, pf.id, session);
  const equity = cents(pf.cash + positions.reduce((s, p) => s + p.value, 0));
  const peak = Math.max(pf.peak_equity, equity);
  const protection = protectionFor({ policy, equity, peakEquity: peak, current: pf.protection });
  db.prepare('INSERT INTO paper_equity (portfolio_id, date, cash, equity, gross_exposure, drawdown_pct, stale_marks) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(pf.id, session, pf.cash, equity, cents(equity - pf.cash), drawdownPct(equity, peak), positions.filter((p) => p.price_date !== session).length);
  db.prepare('UPDATE paper_portfolios SET cash = ?, peak_equity = ?, last_session = ?, updated = ? WHERE id = ?').run(pf.cash, peak, session, at, pf.id);
  if (protection.changed) applyProtection(db, pf, protection.state, { actor: 'risk-engine', reason: `drawdown ${protection.drawdown_pct?.toFixed(2)} % ≥ ${policy.max_drawdown_pct} %`, at });
}

/** Stocks held, or waiting for an order. @param {Database} db @param {string} portfolioId */
const tickersOf = (db, portfolioId) => /** @type {Array<{ ticker: string }>} */ (db.prepare(`SELECT ticker FROM paper_positions WHERE portfolio_id = ? UNION SELECT ticker FROM paper_orders WHERE portfolio_id = ? AND status IN ('accepted', 'partially_filled')`).all(portfolioId, portfolioId)).map((r) => r.ticker);

/**
 * A bar written during the session, by the collection of the day: its high, low and close are not those of the evening. An exchange whose hours are not known cannot be judged.
 * @param {{ ticker: string, date: string, updated: string, source: string, close_verified_at: string | null, close_verification: string | null }} bar @param {Date} now
 */
function isProvisional(bar, now) {
  const from = attestableFrom(bar.ticker, bar.date);
  return from !== null && Date.parse(bar.updated) < from.getTime() && !hasVerifiedClose(bar, { now });
}

/**
 * Stocks whose final bar of the session has not arrived. An exchange that was closed that day will never give one.
 * @param {Database} db @param {string[]} tickers @param {string} date @param {Date} now
 */
function awaitedBars(db, tickers, date, now) {
  const next = db.prepare('SELECT ticker, date, updated, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date >= ? AND close > 0 ORDER BY date LIMIT 1');
  return tickers.filter((ticker) => {
    if (!isTradingDay(exchangeOf(ticker) || 'PA', date)) return false;
    const bar = /** @type {Parameters<typeof isProvisional>[0] | undefined} */ (next.get(ticker, date));
    return !bar || (bar.date === date && isProvisional(bar, now));
  });
}

/**
 * Traite toutes les séances closes et disponibles ; idempotent et reprenable.
 * @param {Database} db
 * @param {{ now?: Date, maxSessions?: number, beforeCommit?: ((date: string) => void) | null }} [options]
 */
export function processPortfolio(db, { now = new Date(), maxSessions = 400, beforeCommit = null } = {}) {
  const pf0 = openPortfolio(db);
  if (!pf0) return { status: 'no_portfolio', sessions: 0, waiting_for: [] };
  const final = lastFinalDate(now);
  let sessions = 0;
  /** @type {string[]} */
  let waiting = [];
  // A stock that has stopped trading will not get its bar: waiting for it would delay the orders of all the others.
  const stopped = new Set(stoppedStocks(db, tickersOf(db, pf0.id)).map((stock) => stock.ticker));
  for (let date = addCalendarDays(pf0.last_session, 1); date <= final && sessions < maxSessions; date = addCalendarDays(date, 1)) {
    if (!isTradingDay('PA', date)) continue;
    const { policy } = currentPolicy(db);
    const missing = awaitedBars(db, tickersOf(db, pf0.id).filter((ticker) => !stopped.has(ticker)), date, now);
    // Barres pas encore collectées : attendre plutôt qu'expirer un ordre à tort, dans la limite de fraîcheur de la politique.
    if (missing.length && tradingDaysBetween('PA', date, final) < policy.max_data_age_sessions) { waiting = missing; break; }
    inTransaction(db, () => {
      const pf = openPortfolio(db);
      if (!pf || pf.id !== pf0.id || pf.last_session >= date) return;
      processSession(db, pf, date, policy, now.toISOString());
      beforeCommit?.(date);
    });
    sessions += 1;
  }
  const reconciliation = reconcile(db, { now });
  return { status: waiting.length ? 'waiting_for_data' : 'up_to_date', sessions, waiting_for: waiting, reconciliation };
}

/**
 * Rejoue les exécutions pour prouver trésorerie et positions ; toute divergence suspend la simulation.
 * @param {Database} db
 * @param {{ now?: Date, enforce?: boolean }} [options]
 */
export function reconcile(db, { now = new Date(), enforce = true } = {}) {
  const pf = openPortfolio(db);
  if (!pf) return null;
  const fills = /** @type {FillRow[]} */ (db.prepare('SELECT * FROM paper_fills WHERE portfolio_id = ? ORDER BY session_date, rowid').all(pf.id));
  let cash = pf.initial_cash;
  /** @type {Map<string, FillRow[]>} */
  const byTicker = new Map();
  /** @type {ReconciliationIssue[]} */
  const issues = [];
  for (const f of fills) {
    const notional = cents(f.quantity * f.price);
    cash = cents(f.side === 'buy' ? cash - notional - f.fee - (f.tax ?? 0) : cash + notional - f.fee);
    byTicker.set(f.ticker, [...(byTicker.get(f.ticker) || []), f]);
  }
  const splits = new Map([...byTicker.keys()].map((ticker) => [ticker, appliedSplits(db, pf.id, ticker)]));
  const quantities = new Map([...byTicker].map(([ticker, list]) => [ticker, sharesFrom(list, splits.get(ticker) || [])]));
  for (const s of /** @type {Array<{ cash: number }>} */ (db.prepare('SELECT cash FROM paper_splits WHERE portfolio_id = ?').all(pf.id))) cash = cents(cash + s.cash);
  for (const d of /** @type {Array<{ amount: number }>} */ (db.prepare('SELECT amount FROM paper_dividends WHERE portfolio_id = ?').all(pf.id))) cash = cents(cash + d.amount);
  if (Math.abs(cash - pf.cash) > 0.005) issues.push({ kind: 'cash', expected: cash, stored: pf.cash });
  const stored = new Map(/** @type {Array<{ ticker: string, quantity: number }>} */ (db.prepare('SELECT ticker, quantity FROM paper_positions WHERE portfolio_id = ?').all(pf.id)).map((p) => [p.ticker, p.quantity]));
  for (const ticker of new Set([...quantities.keys(), ...stored.keys()])) {
    if ((quantities.get(ticker) || 0) !== (stored.get(ticker) || 0)) issues.push({ kind: 'position', ticker, expected: quantities.get(ticker) || 0, stored: stored.get(ticker) || 0 });
  }
  // Historique révisé après exécution (split, correction fournisseur) sur une position encore ouverte.
  for (const ticker of stored.keys()) {
    const f = fills.findLast((x) => x.ticker === ticker);
    if (!f) continue;
    const bar = /** @type {{ close: number } | undefined} */ (db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date = ?').get(ticker, f.session_date));
    const expected = priceToday(f.bar_close, f, splits.get(ticker) || []);
    if (!bar || Math.abs(bar.close / expected - 1) > HISTORY_REVISION_TOLERANCE) issues.push({ kind: 'history_revised', ticker, expected, stored: bar?.close ?? null });
  }
  if (issues.length && enforce && pf.protection === 'active') {
    const at = now.toISOString();
    inTransaction(db, () => {
      db.prepare("INSERT INTO risk_events (portfolio_id, kind, actor, detail, at) VALUES (?, 'reconciliation_failed', 'risk-engine', ?, ?)").run(pf.id, JSON.stringify(issues).slice(0, 2000), at);
      applyProtection(db, pf, 'suspended', { actor: 'risk-engine', reason: 'reconciliation failed', at });
    });
  }
  return { ok: issues.length === 0, issues };
}

/**
 * État complet pour l'API (positions valorisées, courbe, expositions, réconciliation).
 * @param {Database} db
 * @param {{ now?: Date, curveLimit?: number }} [options]
 */
export function portfolioReport(db, { now = new Date(), curveLimit = 1300 } = {}) {
  const pf = openPortfolio(db);
  if (!pf) return null;
  const view = portfolioView(db, pf, { now });
  const { policy, version } = currentPolicy(db);
  const curve = /** @type {Array<Omit<import('../db/rows.js').EquityRow, 'portfolio_id'>>} */ (db.prepare('SELECT date, cash, equity, gross_exposure, drawdown_pct, stale_marks FROM paper_equity WHERE portfolio_id = ? ORDER BY date DESC LIMIT ?').all(pf.id, curveLimit)).reverse();
  const costs = /** @type {{ fees: number, taxes: number, slippage: number, fills: number, untaxed: number }} */ (db.prepare(`SELECT COALESCE(SUM(fee), 0) AS fees, COALESCE(SUM(tax), 0) AS taxes, COALESCE(SUM(slippage), 0) AS slippage, COUNT(*) AS fills,
    COUNT(*) FILTER (WHERE side = 'buy' AND tax IS NULL) AS untaxed FROM paper_fills WHERE portfolio_id = ?`).get(pf.id));
  const { total: dividends } = /** @type {{ total: number }} */ (db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM paper_dividends WHERE portfolio_id = ?').get(pf.id));
  return {
    mode: 'simulation',
    id: pf.id, name: pf.name, currency: pf.currency, start_date: pf.start_date, last_session: pf.last_session,
    initial_cash: pf.initial_cash, cash: pf.cash, equity: view.equity, peak_equity: pf.peak_equity,
    return_pct: (view.equity / pf.initial_cash - 1) * 100,
    drawdown_pct: drawdownPct(view.equity, pf.peak_equity),
    protection: { state: pf.protection, reason: pf.protection_reason, since: pf.protection_since },
    positions: view.positions.map((p) => ({ ticker: p.ticker, name: p.name, sector: p.sector, quantity: p.quantity, cost_basis: p.cost_basis, price: p.price, price_date: p.price_date,
      value: p.price === null ? null : p.value, weight_pct: p.price === null || !(view.equity > 0) ? null : (p.value / view.equity) * 100,
      unrealized_pnl: p.price === null ? null : cents(p.value - p.cost_basis) })),
    open_orders: view.pending.length,
    // `purchases_without_tax` : exécutions antérieures au décompte des taxes, laissées telles quelles.
    costs: { fees: cents(costs.fees), taxes: cents(costs.taxes), slippage: cents(costs.slippage), fills: costs.fills, purchases_without_tax: costs.untaxed,
      tax_list_outdated: purchaseTaxListOutdated(marketDate(now, TIMEZONE)) },
    dividends: cents(dividends),
    // Never counted in silence, nor left out in silence: the page says which ones and why.
    dividends_held_back: dueDividends(db, pf, pf.last_session).filter((due) => due.reason).map(({ ticker, ex_date, reason, sources }) => ({ ticker, ex_date, reason, sources })),
    splits: db.prepare('SELECT ticker, ex_date, ratio, quantity_before, quantity_after, cash FROM paper_splits WHERE portfolio_id = ? ORDER BY ex_date DESC LIMIT 20').all(pf.id),
    exposure: assessExposure({ policy, portfolio: view }),
    policy_version: version,
    curve,
    reconciliation: reconcile(db, { now, enforce: false }),
  };
}
