import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolio, openPortfolio, portfolioReport, processPortfolio, reconcile, submitOrder } from '../src/paper/engine.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/** Every amount of this file was worked out by hand: opening price ± 0.08 % of slippage, 0.10 % of fee, each amount rounded to the cent, at most 5 % of the volume of the day. */
const DAYS = sessions(312, '2026-11-27');
const HISTORY = DAYS.slice(0, 300);
const DECIDED = HISTORY.at(-1);
const SESSION = DAYS.slice(300);
const evening = (date) => new Date(`${date}T20:00:00Z`);

function start(t, stocks) {
  const db = freshDb(); t.after(() => db.close());
  for (const [ticker, last, step, period] of stocks) {
    addCompany(db, ticker, { sector: ticker });
    HISTORY.forEach((date, i) => addBar(db, ticker, date, { close: i === HISTORY.length - 1 ? last : last * (1 + (((i * step) % period) - (period - 1) / 2) / 1_000) }));
  }
  createPortfolio(db, { initialCash: 100_000, now: evening(DECIDED) });
  return db;
}
let sent = 0;
const send = (db, date, ticker, side, quantity, more = {}) => { sent += 1; const { order } = submitOrder(db, { ticker, side, quantity, client_order_id: `o${sent}`, ...more }, { actor: 'test', now: evening(date) }); assert.equal(order.status, 'accepted', order.reason); return order.id; };
/** One session: `{ 'A.PA': [open, close, volume] }`. */
function play(db, date, bars) {
  for (const [ticker, [open, close, volume = 1e6]] of Object.entries(bars)) addBar(db, ticker, date, { open, close, volume });
  const done = processPortfolio(db, { now: evening(date) });
  assert.deepEqual([done.sessions, done.reconciliation.ok], [1, true], date);
  return db.prepare('SELECT cash, equity, gross_exposure, drawdown_pct FROM paper_equity WHERE date = ?').get(date);
}
const order = (db, id) => { const { status, filled_quantity: filled, reason } = db.prepare('SELECT * FROM paper_orders WHERE id = ?').get(id); return [status, filled, reason]; };
const position = (db, ticker) => { const row = db.prepare('SELECT quantity, cost_basis FROM paper_positions WHERE ticker = ?').get(ticker); return row ? [row.quantity, Number(row.cost_basis.toFixed(2))] : null; };
const fills = (db) => db.prepare('SELECT ticker, side, quantity, price, fee, slippage FROM paper_fills ORDER BY rowid').all().map((f) => [f.ticker, f.side, f.quantity, Number(f.price.toFixed(6)), f.fee, f.slippage]);

test('Four sessions, to the cent: partial purchase, shared volume, sale before purchase, dividend, everything sold', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23], ['B.PA', 20, 11, 29]]);
  const large = send(db, DECIDED, 'A.PA', 'buy', 100, { time_in_force: 'gtc' });
  const small = send(db, DECIDED, 'A.PA', 'buy', 20);
  send(db, DECIDED, 'B.PA', 'buy', 200);

  // 5 % of 1,000 shares: 50 for the first order, nothing left for the second. 50 × 50.5404 = 2,527.02 + 2.53; 200 × 20.11608 = 4,023.22 + 4.02.
  const first = play(db, SESSION[0], { 'A.PA': [50.5, 51, 1_000], 'B.PA': [20.1, 20.2] });
  assert.deepEqual([order(db, large).slice(0, 2), order(db, small)], [['partially_filled', 50], ['expired', 0, 'capacity']]);
  assert.deepEqual({ ...first }, { cash: 93_443.21, equity: 100_033.21, gross_exposure: 6_590, drawdown_pct: 0 });

  // 50 × 52.0416 = 2,602.08 + 2.60.
  const second = play(db, SESSION[1], { 'A.PA': [52, 52], 'B.PA': [20, 19.9] });
  assert.deepEqual([order(db, large).slice(0, 2), position(db, 'A.PA'), position(db, 'B.PA')], [['filled', 100], [100, 5_134.23], [200, 4_027.24]]);
  assert.deepEqual([second.cash, second.equity, second.gross_exposure, second.drawdown_pct.toFixed(6)], [90_838.53, 100_018.53, 9_180, (14.68 / 100_033.21 * 100).toFixed(6)]);

  // The sale first: 30 × 52.9576 = 1,588.73 − 1.59; it leaves 70 % of the cost. Then 50 × 19.81584 = 990.79 + 0.99.
  send(db, SESSION[1], 'B.PA', 'buy', 50);
  send(db, SESSION[1], 'A.PA', 'sell', 30);
  const third = play(db, SESSION[2], { 'A.PA': [53, 40], 'B.PA': [19.8, 19.8] });
  assert.deepEqual([position(db, 'A.PA'), position(db, 'B.PA')], [[70, 3_593.96], [250, 5_019.02]]);
  assert.deepEqual([third.cash, third.equity, third.gross_exposure], [91_433.89, 99_183.89, 7_750]);
  assert.deepEqual(fills(db), [['A.PA', 'buy', 50, 50.5404, 2.53, 2.02], ['B.PA', 'buy', 200, 20.11608, 4.02, 3.22], ['A.PA', 'buy', 50, 52.0416, 2.6, 2.08], ['A.PA', 'sell', 30, 52.9576, 1.59, 1.27], ['B.PA', 'buy', 50, 19.81584, 0.99, 0.79]]);

  // The dividend goes to the 250 shares held the day before, although they are sold on its day. 70 × 40.9672 = 2,867.70 − 2.87; 250 × 18.9848 = 4,746.20 − 4.75.
  db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated) VALUES ('d', 'B.PA', 2026, 'D', 0.5, ?, 'EUR', 'paid', 'live:x', 'x', 'x')").run(SESSION[3]);
  send(db, SESSION[2], 'A.PA', 'sell', 70);
  send(db, SESSION[2], 'B.PA', 'sell', 250);
  const last = play(db, SESSION[3], { 'A.PA': [41, 41], 'B.PA': [19, 19] });
  assert.deepEqual([last.cash, last.equity, last.gross_exposure, position(db, 'A.PA'), position(db, 'B.PA')], [99_165.17, 99_165.17, 0, null, null]);
  const report = portfolioReport(db, { now: evening(SESSION[3]) });
  assert.deepEqual([report.cash, report.equity, report.peak_equity, Number(report.return_pct.toFixed(5)), Number(report.drawdown_pct.toFixed(5))], [99_165.17, 99_165.17, 100_033.21, -0.83483, Number((868.04 / 100_033.21 * 100).toFixed(5))]);
  assert.deepEqual(reconcile(db, { now: evening(SESSION[3]) }), { ok: true, issues: [] });
});

test('A limit order pays its limit at most, a stop order starts at its threshold', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23]]);
  const bar = (date, prices) => { addBar(db, 'A.PA', date, { ...prices, volume: 1e6 }); processPortfolio(db, { now: evening(date) }); return fills(db).at(-1)?.slice(1, 4); };
  send(db, DECIDED, 'A.PA', 'buy', 10, { type: 'limit', limit_price: 49 });
  assert.deepEqual(bar(SESSION[0], { open: 50, high: 50.5, low: 48.9, close: 49.5 }), ['buy', 10, 49], 'reached during the day: the limit, without slippage above it');
  send(db, SESSION[0], 'A.PA', 'buy', 11, { type: 'limit', limit_price: 49 });
  assert.deepEqual(bar(SESSION[1], { open: 48, high: 49.5, low: 47.5, close: 49 }), ['buy', 11, 48.0384], 'opened below: the opening price');
  send(db, SESSION[1], 'A.PA', 'sell', 12, { type: 'stop', stop_price: 47 });
  assert.deepEqual(bar(SESSION[2], { open: 48, high: 48.5, low: 46.5, close: 46.8 }), ['sell', 12, 46.9624], 'crossed during the day: the threshold, minus the slippage');
  send(db, SESSION[2], 'A.PA', 'sell', 5, { type: 'stop', stop_price: 46 });
  assert.deepEqual(bar(SESSION[3], { open: 45, high: 45.5, low: 44, close: 45 }), ['sell', 5, 44.964], 'opened below: the opening price, worse than the threshold');
  const waiting = send(db, SESSION[3], 'A.PA', 'sell', 1, { type: 'limit', limit_price: 45.6 });
  bar(SESSION[4], { open: 45, high: 45.59, low: 44, close: 45 });
  assert.deepEqual(order(db, waiting), ['expired', 0, 'not_triggered']);
});

test('An order that lasts is tried twenty times, not one more', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23]]);
  const id = send(db, DECIDED, 'A.PA', 'buy', 10, { type: 'limit', limit_price: 30, time_in_force: 'gtc' });
  const days = sessions(400, '2027-06-30').filter((date) => date > DECIDED).slice(0, 20);
  const attempts = () => db.prepare('SELECT status, attempts FROM paper_orders WHERE id = ?').get(id);
  days.forEach((date, i) => { play(db, date, { 'A.PA': [50, 50] }); assert.deepEqual({ ...attempts() }, { status: i === 19 ? 'expired' : 'accepted', attempts: i + 1 }, date); });
  assert.equal(openPortfolio(db).cash, 100_000);
});
