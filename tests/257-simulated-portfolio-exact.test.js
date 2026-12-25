import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolio, openPortfolio, portfolioReport, portfolioView, processPortfolio, reconcile, setProtection, submitOrder } from '../src/paper/engine.js';
import { updatePolicy } from '../src/risk/policy.js';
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

  const open = portfolioReport(db, { now: evening(SESSION[2]) });
  assert.deepEqual(open.positions.map((p) => [p.ticker, p.price, p.price_date, p.value, p.weight_pct.toFixed(6), p.unrealized_pnl]), [['A.PA', 40, SESSION[2], 2_800, (2_800 / 99_183.89 * 100).toFixed(6), -793.96], ['B.PA', 19.8, SESSION[2], 4_950, (4_950 / 99_183.89 * 100).toFixed(6), -69.02]]);
  assert.deepEqual([open.return_pct.toFixed(5), open.costs.fees, open.costs.slippage, open.costs.taxes, open.costs.fills], ['-0.81611', 11.73, 9.38, 0, 5]);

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

test('Orders sent at the same instant are served in the order of their arrival, never at random', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23]]);
  const ids = Array.from({ length: 8 }, () => send(db, DECIDED, 'A.PA', 'buy', 10));
  play(db, SESSION[0], { 'A.PA': [50, 50, 1_000] });
  assert.deepEqual(ids.map((id) => order(db, id)[1]), [10, 10, 10, 10, 10, 0, 0, 0], 'fifty shares for eighty');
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

test('A purchase shrinks to what the cash can pay when the opening is dearer than expected', (t) => {
  const stocks = [[7, 23], [11, 29], [13, 31], [5, 37], [17, 41], [9, 43], [15, 47]].map(([step, period], i) => [`${'ABCDEFG'[i]}.PA`, 100, step, period]);
  const db = freshDb(); t.after(() => db.close());
  for (const [ticker, last, step, period] of stocks) { addCompany(db, ticker, { sector: ticker }); HISTORY.forEach((date, i) => addBar(db, ticker, date, { close: i === HISTORY.length - 1 ? last : last * (1 + (((i * step) % period) - (period - 1) / 2) / 1_000) })); }
  createPortfolio(db, { initialCash: 10_000, now: evening(DECIDED) });
  updatePolicy(db, { max_order_pct: 15, max_position_pct: 25, max_gross_exposure_pct: 100 }, { actor: 'test', reason: 'nearly all of the cash' });
  const ids = stocks.map(([ticker], i) => send(db, DECIDED, ticker, 'buy', i === 6 ? 9 : 15));
  // Six times 15 × 100.08 + 1.50 leave 983.80. A share of the seventh costs 120.096 + 0.10 %: eight, not nine. 8 × 120.096 = 960.77 + 0.96.
  const day = play(db, SESSION[0], Object.fromEntries(stocks.map(([ticker], i) => [ticker, i === 6 ? [120, 120] : [100, 100]])));
  assert.deepEqual([order(db, ids[6]).slice(0, 2), day.cash, day.equity], [['expired', 8], 22.07, 9_982.07]);
});

test('Waiting orders: what is left to buy, at the dearest price known, and the sector only when there is one', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23], ['B.PA', 20, 11, 29]]);
  db.exec("UPDATE companies SET sector = 'Non classé' WHERE ticker = 'B.PA'");
  send(db, DECIDED, 'A.PA', 'buy', 90, { time_in_force: 'gtc' });
  play(db, SESSION[0], { 'A.PA': [50, 51, 1_000], 'B.PA': [20, 20] });
  send(db, SESSION[0], 'B.PA', 'buy', 10, { type: 'limit', limit_price: 22 });
  send(db, SESSION[0], 'A.PA', 'sell', 5, { type: 'stop', stop_price: 45 });
  const { pending, positions, buys_today: today } = portfolioView(db, openPortfolio(db), { now: evening(SESSION[0]) });
  assert.deepEqual(pending.map((o) => [o.ticker, o.side, o.quantity, o.value, o.sector, o.session, o.purchase_tax_bps]), [['A.PA', 'buy', 40, 2_040, 'A.PA', null, 0], ['B.PA', 'buy', 10, 220, null, SESSION[1], 0], ['A.PA', 'sell', 5, 255, 'A.PA', SESSION[1], 0]]);
  assert.deepEqual([positions.map((p) => [p.ticker, p.quantity, p.value, p.sector]), today], [[['A.PA', 50, 2_550, 'A.PA']], 1]);
});

test('A session whose prices contradict each other executes nothing', (t) => {
  const good = { open: 50, high: 51, low: 49, close: 50.5 };
  const result = (change, source) => {
    const db = start(t, [['A.PA', 50, 7, 23]]);
    const id = send(db, DECIDED, 'A.PA', 'buy', 10);
    addBar(db, 'A.PA', SESSION[0], { ...good, volume: 1e6, source });
    if (Object.keys(change).length) db.prepare(`UPDATE quotes_daily SET ${Object.keys(change).map((column) => `${column} = ?`).join(', ')} WHERE date = ?`).run(...Object.values(change), SESSION[0]);
    processPortfolio(db, { now: evening(SESSION[0]) });
    return order(db, id);
  };
  for (const change of [{}, { high: 50.5 }, { low: 50 }, { open: 50.5, high: 50.5, low: 50.5 }]) assert.deepEqual(result(change).slice(0, 2), ['filled', 10], JSON.stringify(change));
  for (const change of [{ high: 50.4 }, { high: 49.9, close: 49.5 }, { low: 50.1 }, { low: 50.55, open: 50.6 }, { open: null }, { high: null }, { low: null }, { low: 0 }, { low: -1 }]) assert.deepEqual(result(change), ['expired', 0, 'bar_incomplete'], JSON.stringify(change));
  assert.deepEqual(result({}, 'seed:demo'), ['expired', 0, 'bar_incomplete'], 'a demonstration price');
});

test('An order whose execution fails three times stops there, and the cash does not move', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23]]);
  const id = send(db, DECIDED, 'A.PA', 'buy', 10, { time_in_force: 'gtc' });
  db.exec("CREATE TRIGGER broken BEFORE INSERT ON paper_fills BEGIN SELECT RAISE(ABORT, 'broken on purpose'); END");
  const seen = [0, 1, 2].map((i) => { const day = play(db, SESSION[i], { 'A.PA': [50, 50] }); return [order(db, id)[0], day.cash]; });
  assert.deepEqual(seen, [['accepted', 100_000], ['accepted', 100_000], ['error', 100_000]]);
  assert.match(order(db, id)[2], /^execution_error:/);
});

test('A price that did not arrive is counted as old, and the value keeps the last one known', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23], ['B.PA', 20, 11, 29]]);
  send(db, DECIDED, 'A.PA', 'buy', 10);
  send(db, DECIDED, 'B.PA', 'buy', 10);
  play(db, SESSION[0], { 'A.PA': [50, 50], 'B.PA': [20, 21] });
  addBar(db, 'A.PA', SESSION[1], { close: 50 });
  addBar(db, 'A.PA', SESSION[2], { close: 50 });
  addBar(db, 'B.PA', SESSION[2], { close: 25 });
  processPortfolio(db, { now: evening(SESSION[2]) });
  assert.deepEqual(db.prepare('SELECT stale_marks, gross_exposure FROM paper_equity ORDER BY date').all().slice(-3).map((row) => Object.values(row)), [[0, 710], [1, 710], [0, 750]]);
});

test('Suspension and resumption: who, why, since when, and the peak that starts again from the value of the day', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23]]);
  send(db, DECIDED, 'A.PA', 'buy', 100);
  play(db, SESSION[0], { 'A.PA': [50, 60] });
  play(db, SESSION[1], { 'A.PA': [60, 40] });
  const protection = () => portfolioReport(db, { now: evening(SESSION[1]) }).protection;
  assert.deepEqual(protection(), { state: 'active', reason: null, since: null });
  setProtection(db, 'suspended', { actor: 'me', reason: ' five! ', now: evening(SESSION[1]) });
  assert.deepEqual(protection(), { state: 'suspended', reason: 'five!', since: evening(SESSION[1]).toISOString() });
  const { equity, peak_equity: peak } = portfolioReport(db, { now: evening(SESSION[1]) });
  // 100 × 50.04 + 5.00 = 5,009: 94,991 in cash, 6,000 then 4,000 in shares.
  assert.deepEqual([equity, peak], [98_991, 100_991]);
  setProtection(db, 'active', { actor: 'me', reason: 'again', now: evening(SESSION[1]) });
  assert.deepEqual([protection(), openPortfolio(db).peak_equity], [{ state: 'active', reason: null, since: null }, 98_991]);
  setProtection(db, 'active', { actor: 'me', reason: 'nothing to resume', now: evening(SESSION[0]) });
  assert.equal(openPortfolio(db).peak_equity, 98_991);
  for (const reason of ['four', '    four    ', 'x'.repeat(501), 5, undefined]) assert.throws(() => setProtection(db, 'suspended', { actor: 'me', reason }), { statusCode: 400 });
  setProtection(db, 'suspended', { actor: 'me', reason: 'x'.repeat(500) });
});

test('A portfolio opens with 1,000 to 100,000,000 euros and a name', (t) => {
  const open = (options) => { const db = freshDb(); t.after(() => db.close()); return createPortfolio(db, { initialCash: 1_000, ...options }); };
  for (const initialCash of [1_000, 100_000_000]) assert.equal(open({ initialCash }).cash, initialCash);
  assert.equal(open({ name: 'n'.repeat(80) }).name.length, 80);
  for (const options of [{ initialCash: 999.99 }, { initialCash: 100_000_001 }, { initialCash: '5000' }, { initialCash: NaN }, { name: '  ' }, { name: 'n'.repeat(81) }, { name: 5 }]) assert.throws(() => open(options), { statusCode: 400 }, JSON.stringify(options));
});

test('The tax of a waiting purchase is counted in the cash it needs, never that of a sale', (t) => {
  const db = start(t, [['MC.PA', 50, 7, 23]]);
  db.exec("UPDATE companies SET isin = 'FR0000121014'");
  send(db, DECIDED, 'MC.PA', 'buy', 100);
  // 100 × 50.04 = 5,004 + 5.00 of fee + 0.40 % of tax, 20.02.
  const day = play(db, SESSION[0], { 'MC.PA': [50, 50] });
  assert.equal(day.cash, 94_970.98);
  send(db, SESSION[0], 'MC.PA', 'buy', 10);
  send(db, SESSION[0], 'MC.PA', 'sell', 60);
  assert.deepEqual(portfolioView(db, openPortfolio(db), { now: evening(SESSION[0]) }).pending.map((o) => [o.side, o.purchase_tax_bps]), [['buy', 40], ['sell', 0]]);
  // Sixty sold and ten bought in the same session: nothing was bought in the end, and no tax is due.
  play(db, SESSION[1], { 'MC.PA': [50, 50] });
  assert.deepEqual(db.prepare('SELECT side, quantity, tax FROM paper_fills ORDER BY rowid').all().map((row) => Object.values(row)), [['buy', 100, 20.02], ['sell', 60, 0], ['buy', 10, 0]]);
});

test('Reading the report shows a difference in the accounts, and suspends nothing: only the evening does', (t) => {
  const db = start(t, [['A.PA', 50, 7, 23]]);
  send(db, DECIDED, 'A.PA', 'buy', 10);
  play(db, SESSION[0], { 'A.PA': [50, 50] });
  db.exec('UPDATE paper_portfolios SET cash = cash + 1');
  const report = portfolioReport(db, { now: evening(SESSION[0]) });
  assert.deepEqual([report.reconciliation.ok, report.reconciliation.issues.map((issue) => issue.kind), openPortfolio(db).protection], [false, ['cash'], 'active']);
  assert.equal(reconcile(db, { now: evening(SESSION[0]) }).ok, false);
  assert.equal(openPortfolio(db).protection, 'suspended');
});
