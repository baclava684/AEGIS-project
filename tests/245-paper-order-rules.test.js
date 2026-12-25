import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { paperOrders } from '../src/engine/portfolioViews.js';
import { cancelOrder, createPortfolio, processPortfolio, submitOrder } from '../src/paper/engine.js';
import { updatePolicy } from '../src/risk/policy.js';
import { createHttpServer } from '../src/server.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

// Friday 13 November 2026 in the evening; Paris is one hour ahead of UTC, New York five hours behind.
const DAYS = sessions(300, '2026-11-13');
const FRIDAY = DAYS.at(-1);
const [MONDAY, TUESDAY] = ['2026-11-16', '2026-11-17'];
const at = (day, time) => new Date(`${day}T${time}:00Z`);
let orders = 0;
const send = (db, order, now = at(FRIDAY, '20:00')) => submitOrder(db, { ticker: 'A.PA', side: 'buy', quantity: 5, client_order_id: `k${orders += 1}`, ...order }, { actor: 'test', now }).order;

function open(...tickers) {
  const db = freshDb();
  for (const [i, ticker] of tickers.entries()) { addCompany(db, ticker, { sector: `Sector ${i}` }); addSeries(db, ticker, DAYS, { seed: 3 + i, volume: 100_000 }); }
  createPortfolio(db, { initialCash: 100_000, now: at(FRIDAY, '19:00') });
  return db;
}
const refused = { statusCode: 409, code: 'PAPER_SESSION_OPENED' };

test('An order is cancelled until its session opens, not after: its prices are then known', () => {
  const db = open('A.PA');
  assert.equal(cancelOrder(db, send(db).id, { now: at('2026-11-15', '12:00') }).status, 'cancelled', 'during the weekend');
  assert.equal(cancelOrder(db, send(db).id, { now: at(MONDAY, '07:59') }).status, 'cancelled', 'a minute before the opening');
  const kept = send(db);
  for (const time of ['08:00', '14:00', '19:00']) assert.throws(() => cancelOrder(db, kept.id, { now: at(MONDAY, time) }), refused, time);
  assert.throws(() => cancelOrder(db, kept.id, { now: at(TUESDAY, '06:00') }), refused, 'the prices of Monday are still awaited');
  addBar(db, 'A.PA', MONDAY, { close: 60 });
  processPortfolio(db, { now: at(TUESDAY, '06:00') });
  assert.equal(db.prepare('SELECT status FROM paper_orders WHERE id = ?').get(kept.id).status, 'filled');
});

test('The opening is that of the exchange of the stock', () => {
  const db = open('A.PA', 'AAA');
  const [paris, newYork] = [send(db), send(db, { ticker: 'AAA' })];
  assert.equal(newYork.status, 'accepted');
  assert.throws(() => cancelOrder(db, paris.id, { now: at(MONDAY, '14:29') }), refused);
  assert.equal(cancelOrder(db, newYork.id, { now: at(MONDAY, '14:29') }).status, 'cancelled');
  assert.throws(() => cancelOrder(db, send(db, { ticker: 'AAA' }).id, { now: at(MONDAY, '14:30') }), refused);
});

test('An order that waits for several sessions can be cancelled between two of them', () => {
  const db = open('A.PA');
  const waiting = send(db, { type: 'limit', limit_price: 1, time_in_force: 'gtc' });
  addBar(db, 'A.PA', MONDAY, { close: 60 });
  processPortfolio(db, { now: at(MONDAY, '20:00') });
  const shown = (now) => paperOrders(db, { limit: 1, now }).orders[0].opened_session;
  assert.deepEqual([shown(at(MONDAY, '20:00')), shown(at(TUESDAY, '09:00'))], [null, TUESDAY]);
  assert.throws(() => cancelOrder(db, waiting.id, { now: at(TUESDAY, '09:00') }), refused);
  assert.equal(cancelOrder(db, waiting.id, { now: at(TUESDAY, '07:00') }).status, 'cancelled');
  assert.equal(shown(at(TUESDAY, '09:00')), null, 'an order that is over belongs to no session');
});

test('The limit of liquidity counts the purchases that wait for the same stock, like one order of the same size', () => {
  const db = open('A.PA', 'B.PA');
  updatePolicy(db, { max_adv_participation_pct: 0.1 }, { actor: 'test', reason: 'limit of the test' });
  const some = 40; // 100,000 shares a day: 0.04 % each
  const results = [1, 2, 3].map(() => send(db, { quantity: some }));
  assert.deepEqual(results.map((order) => order.status), ['accepted', 'accepted', 'rejected']);
  const rules = (order) => JSON.parse(order.risk_json).breaches.map((breach) => breach.rule);
  assert.deepEqual(results.map((order) => rules(order).includes('liquidity')), [false, false, true]);
  assert.ok(rules(send(db, { quantity: some * 3 })).includes('liquidity'));
  assert.ok(!rules(send(db, { ticker: 'B.PA', quantity: some })).includes('liquidity'), 'another stock has its own volume');
});

test('The limit of liquidity does not add up the orders of two sessions', () => {
  const during = at(MONDAY, '12:00');
  const liquid = (order) => !JSON.parse(order.risk_json).breaches.some((breach) => breach.rule === 'liquidity');
  for (const [name, first, together] of [['an order of the day runs on Monday only', {}, false], ['one that lasts can also run on Tuesday', { type: 'limit', limit_price: 40, time_in_force: 'gtc' }, true]]) {
    const db = open('A.PA');
    updatePolicy(db, { max_adv_participation_pct: 0.1 }, { actor: 'test', reason: 'limit of the test' });
    assert.equal(send(db, { quantity: 60, ...first }).status, 'accepted');
    assert.equal(liquid(send(db, { quantity: 60 }, during)), !together, name);
    assert.equal(liquid(send(db, { quantity: 60 }, at(FRIDAY, '21:00'))), false, 'two orders for Monday');
  }
});

test('In the demonstration, whose day never moves, a waiting order can always be cancelled; elsewhere the API names its refusal', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-orders-'));
  const context = async (name, overrides) => createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true,
    configOverrides: { dbPath: path.join(dir, `${name}.sqlite`), vaultPath: path.join(dir, name), vaultBackupDir: path.join(dir, `${name}-b`), ...overrides } });
  const demo = await context('demo', { seedDemoData: true, demoShowcase: true });
  const waiting = paperOrders(demo.db, { limit: 50 }).orders.filter((order) => order.status === 'accepted');
  assert.ok(waiting.length > 0, 'the demonstration shows a waiting order');
  assert.deepEqual(waiting.map((order) => order.opened_session), waiting.map(() => null));
  assert.equal(cancelOrder(demo.db, waiting[0].id).status, 'cancelled');
  demo.close();

  const real = await context('real', { seedDemoData: false });
  const server = createHttpServer(real);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); real.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  addCompany(real.db, 'A.PA');
  addSeries(real.db, 'A.PA', DAYS, { seed: 3 });
  createPortfolio(real.db, { initialCash: 100_000, now: at(FRIDAY, '19:00') });
  const { id } = send(real.db);
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/paper/orders/${id}/cancel`, { method: 'POST', headers: { 'X-API-Key': real.security.createApiKey({ name: 'test', role: 'owner' }).key, 'Content-Type': 'application/json' }, body: '{}' });
  assert.deepEqual([answer.status, await answer.json()], [409, { error: `Session already open, the order can no longer be cancelled: ${MONDAY}`, code: 'PAPER_SESSION_OPENED' }]);
});
