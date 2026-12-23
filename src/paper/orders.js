// @ts-check
/**
 * Cycle de vie d'un ordre SIMULÉ : états, transitions autorisées et journal en ajout seul.
 * Aucun connecteur de courtage n'existe dans ce dépôt ; rien ici ne peut atteindre un marché réel.
 *
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {import('../db/rows.js').OrderStatus} OrderStatus
 * @typedef {Pick<import('../db/rows.js').OrderRow, 'id' | 'status' | 'filled_quantity' | 'last_session' | 'reason'>} OrderState ce qu'une transition lit et change
 */

export const TRANSITIONS = Object.freeze(/** @type {Record<OrderStatus, OrderStatus[]>} */ ({
  created: ['validated', 'rejected'],
  validated: ['submitted', 'rejected'],
  submitted: ['accepted', 'rejected'],
  accepted: ['partially_filled', 'filled', 'cancelled', 'expired', 'error'],
  partially_filled: ['partially_filled', 'filled', 'cancelled', 'expired', 'error'],
  filled: [],
  rejected: [],
  cancelled: [],
  expired: [],
  error: [],
}));
export const OPEN_STATES = Object.freeze(/** @type {OrderStatus[]} */ (['accepted', 'partially_filled']));
/** @param {OrderStatus} status */
export const isTerminal = (status) => Object.hasOwn(TRANSITIONS, status) && TRANSITIONS[status].length === 0;

/**
 * @param {Database} db
 * @param {string} orderId
 * @param {OrderStatus | null} from
 * @param {OrderStatus} to
 * @param {{ sessionDate?: string | null, detail?: string | null, at: string }} event
 */
export function recordEvent(db, orderId, from, to, { sessionDate = null, detail = null, at }) {
  db.prepare('INSERT INTO paper_order_events (order_id, from_status, to_status, session_date, detail, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(orderId, from, to, sessionDate, detail, at);
}

/**
 * Applique une transition. L'UPDATE est conditionné à l'état lu : une transition concurrente échoue au lieu d'écraser.
 * @template {OrderState} T
 * @param {Database} db
 * @param {T} order
 * @param {OrderStatus} to
 * @param {{ sessionDate?: string | null, detail?: string | null, at: string, filled?: number }} change
 * @returns {T}
 */
export function transition(db, order, to, { sessionDate = null, detail = null, at, filled = order.filled_quantity }) {
  if (!TRANSITIONS[order.status]?.includes(to)) {
    throw Object.assign(new Error(`Forbidden order transition: ${order.status} → ${to}.`), { code: 'PAPER_ILLEGAL_TRANSITION', statusCode: 409 });
  }
  const res = db.prepare('UPDATE paper_orders SET status = ?, reason = ?, filled_quantity = ?, last_session = COALESCE(?, last_session), updated = ? WHERE id = ? AND status = ? AND filled_quantity = ?')
    .run(to, detail, filled, sessionDate, at, order.id, order.status, order.filled_quantity);
  if (Number(res.changes) !== 1) throw Object.assign(new Error('Order modified in the meantime.'), { code: 'PAPER_CONFLICT', statusCode: 409 });
  recordEvent(db, order.id, order.status, to, { sessionDate, detail, at });
  return { ...order, status: to, reason: detail, filled_quantity: filled, last_session: sessionDate || order.last_session };
}
