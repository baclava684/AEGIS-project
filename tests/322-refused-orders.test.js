/** A refused order says by how much, and which quantity would have passed: "Order size" alone taught nothing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolio, processPortfolio, submitOrder } from '../src/paper/engine.js';
import { paperOrders } from '../src/engine/portfolioViews.js';
import { evaluateOrder, largestQuantity } from '../src/risk/engine.js';
import { DEFAULT_POLICY } from '../src/risk/policy.js';
import { addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

const MARKET = { price: 100, source_ok: true, history_sessions: 500, data_age_sessions: 0, last_move_pct: 1, annual_volatility_pct: 20, median_turnover: 1e9, sector: 'A', purchase_tax_bps: 0, max_correlation: null };
const PORTFOLIO = { protection: 'active', positions: [], pending: [], buys_today: 0, equity: 100_000, cash: 100_000 };
const ask = ({ order = {}, portfolio = {}, market = {}, policy = {} } = {}) => ({ policy: { ...DEFAULT_POLICY, ...policy }, portfolio: { ...PORTFOLIO, ...portfolio }, market: { ...MARKET, ...market }, order: { ticker: 'T.PA', side: 'buy', quantity: 1000, ...order } });

test('The largest quantity is the last one that the same rules accept', () => {
  const held = (value, sector = 'A') => ({ ticker: 'H.PA', sector, quantity: 1, value }); const each = [
    [ask(), Math.floor(100_000 * DEFAULT_POLICY.max_order_pct / 100 / 100), 'the size of an order'],
    [ask({ portfolio: { cash: 1_000 } }), 9, 'the money, with the costs'], [ask({ market: { median_turnover: 50_000 } }), Math.floor(50_000 * DEFAULT_POLICY.max_adv_participation_pct / 100 / 100), 'the turnover of the stock'],
    [ask({ portfolio: { positions: [held(DEFAULT_POLICY.max_sector_pct * 1000 - 700)] } }), 7, 'the sector'], [ask({ order: { quantity: 1 }, market: { price: 90_000 } }), 0, 'one share is already too much'],
    [ask({ market: { source_ok: false } }), 0, 'not a matter of quantity'], [ask({ portfolio: { protection: 'shutdown' } }), 0, 'stopped'], [ask({ market: { price: null } }), 0, 'no price'],
    [ask({ order: { side: 'sell', quantity: 50 }, portfolio: { positions: [{ ticker: 'T.PA', sector: 'A', quantity: 12, value: 1_200 }] } }), 12, 'what is held'], [ask({ order: { side: 'sell', quantity: 50 } }), 0, 'nothing held']];
  for (const [input, expected, why] of each) { assert.equal(evaluateOrder(input).allowed, false, why); assert.equal(largestQuantity(input), expected, why); }
  const rand = rng(7); let refused = 0;
  for (let i = 0; i < 400; i += 1) {
    const input = ask({ order: { quantity: 1 + Math.floor(rand() * 5_000) }, portfolio: { cash: rand() * 100_000, positions: [held(rand() * 60_000, rand() < 0.5 ? 'A' : 'B')] }, market: { price: 1 + rand() * 900, median_turnover: 1e4 + rand() * 1e7, purchase_tax_bps: 40 } });
    if (evaluateOrder(input).allowed) continue;
    refused += 1; const n = largestQuantity(input); const passes = (quantity) => evaluateOrder({ ...input, order: { ...input.order, quantity } }).allowed; assert.ok(n < input.order.quantity && !passes(n + 1) && (n === 0 || passes(n)), `case ${i}: ${n}`);
  }
  assert.ok(refused > 200, `${refused} refused orders`);
});

test('Written with the order, shown in the list, and the quantity passes when it is asked for', (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); addCompany(db, 'T.PA'); addSeries(db, 'T.PA', sessions(400, '2026-12-22'), { price: 50 }); const now = new Date('2026-12-22T19:00:00Z');
  createPortfolio(db, { initialCash: 100_000, now }); processPortfolio(db, { now }); const send = (quantity, id) => submitOrder(db, { client_order_id: id, ticker: 'T.PA', side: 'buy', type: 'market', quantity }, { actor: 'x', now }).order;
  const refused = send(5_000, 'a'); assert.equal(refused.status, 'rejected'); const { largest_quantity: n, breaches } = JSON.parse(refused.risk_json); assert.ok(n > 0 && breaches.some((b) => b.rule === 'order_size'));
  const accepted = send(n, 'b'); assert.equal(accepted.status, 'accepted'); assert.equal(JSON.parse(accepted.risk_json).largest_quantity, undefined);
  const { orders } = paperOrders(db, { limit: 10, now }); assert.deepEqual(orders.map((o) => o.risk?.largest_quantity), [undefined, n]); assert.equal(orders[1].risk_json, undefined); assert.equal(orders[1].verdict, undefined);
});

test('No quantity in another currency, and nothing is promised once the purchases of the day are spent', (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); for (const ticker of ['T.PA', 'U.PA']) { addCompany(db, ticker); addSeries(db, ticker, sessions(400, '2026-12-22'), { price: 50 }); } db.exec("UPDATE companies SET currency = 'USD' WHERE ticker = 'U.PA'");
  const now = new Date('2026-12-22T19:00:00Z'); createPortfolio(db, { initialCash: 100_000, now }); let n = 0;
  const refuse = (ticker, side = 'buy') => { const { order } = submitOrder(db, { client_order_id: `o${n += 1}`, ticker, side, type: 'market', quantity: 5_000 }, { actor: 'x', now }); assert.equal(order.status, 'rejected'); return JSON.parse(order.risk_json); };
  assert.equal(refuse('U.PA').largest_quantity, 0); for (let i = 2; i < DEFAULT_POLICY.max_orders_per_day; i += 1) assert.ok(refuse('T.PA').largest_quantity > 0, `purchase ${i}`);
  assert.equal(refuse('T.PA').largest_quantity, undefined, 'the last one of the day'); assert.equal(refuse('T.PA').largest_quantity, undefined, 'one too many'); assert.equal(refuse('T.PA', 'sell').largest_quantity, 0, 'a sale is not counted');
});
