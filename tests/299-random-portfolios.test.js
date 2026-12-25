import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cancelOrder, createPortfolio, openPortfolio, portfolioView, processPortfolio, reconcile, setProtection, submitOrder } from '../src/paper/engine.js';
import { applySplitToPortfolio } from '../src/paper/splits.js';
import { updatePolicy } from '../src/risk/policy.js';
import { openDatabase } from '../src/db/database.js';
import { addCompany, freshDb, rng, sessions } from './helpers/market-fixture.js';

/**
 * Three months of a simulated portfolio driven at random: orders of every kind, cancellations, protections, splits, dividends, prices that arrive late, evenings with the computer off, a cut in the
 * middle of a session. After each evening, a ledger kept here, from the fills alone, must hold the same cash and the same shares. First run on real prices on 25 December 2026: 32 portfolios,
 * 5,000 days, 2,300 fills, nothing wrong.
 */
const TICKERS = ['AAA.PA', 'BBB.PA', 'CCC.PA', 'DDD.PA']; const DAYS = sessions(340, '2026-12-22'); const START = 262; const LAST = 320;
/** Listed in config/purchase-taxes.json: 0.4 % on what is bought in the day beyond what is sold. */
const TAXED = 'AAA.PA';
const cents = (value) => Math.round((value + Number.EPSILON) * 100) / 100; const evening = (day) => new Date(`${day}T19:30:00Z`);

function drive(db, seed) {
  const random = rng(seed * 7919); const pick = (n) => Math.floor(random() * n); const chance = (n) => pick(n) === 0; const bars = new Map(); const scale = new Map(TICKERS.map((t) => [t, 1])); const divided = new Map();
  for (const ticker of TICKERS) {
    addCompany(db, ticker, { sector: ticker, ...(ticker === TAXED ? { isin: 'FR0000121014' } : {}) }); let close = 5 + random() * 200;
    bars.set(ticker, DAYS.map((date) => { const open = close * (1 + (random() - 0.5) * 0.01); close = Math.max(1, open * (1 + (random() - 0.5) * 0.05)); return { date, open, close, high: Math.max(open, close) * (1 + random() * 0.01), low: Math.min(open, close) * (1 - random() * 0.01), volume: 1_000 + pick(40_000) }; }));
  }
  const insert = db.prepare("INSERT OR IGNORE INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'quotes_history:yahoo-chart', ?, ?)");
  const put = (ticker, b, at = evening(b.date).toISOString()) => { const f = scale.get(ticker); insert.run(`q_${ticker}_${b.date}`, ticker, b.date, b.open / f, b.high / f, b.low / f, b.close / f, Math.round(b.volume * f), at, at); };
  for (const ticker of TICKERS) for (const b of bars.get(ticker).slice(0, START)) put(ticker, b);
  const opening = evening(DAYS[START - 1]); const initialCash = 20_000 + pick(600_000); createPortfolio(db, { initialCash, now: opening });
  const policy = { max_position_pct: 25, max_order_pct: 15, max_sector_pct: 60, max_gross_exposure_pct: 100, max_adv_participation_pct: 10, max_annual_volatility_pct: 120, max_correlation: 0.99, max_drawdown_pct: 30, max_orders_per_day: 200, max_volume_share_pct: [0.5, 1, 2, 5, 10][pick(5)], gtc_sessions: 1 + pick(12), fee_bps: pick(50), slippage_bps: pick(50) };
  updatePolicy(db, policy, { actor: 'test', reason: 'random portfolio', now: opening });

  const ledger = { cash: initialCash, shares: new Map(TICKERS.map((t) => [t, 0])), fills: new Set(), paid: new Set() }; let late = []; let orders = 0; const counted = { fills: 0, splits: 0, dividends: 0 };
  const lastClose = (ticker) => db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 1').get(ticker).close;
  const check = (now, where) => {
    const before = new Map(ledger.shares);
    for (const f of db.prepare('SELECT f.*, o.type, o.limit_price, o.stop_price, o.decision_date FROM paper_fills f JOIN paper_orders o ON o.id = f.order_id ORDER BY f.rowid').all()) {
      if (ledger.fills.has(f.id)) continue; ledger.fills.add(f.id); counted.fills += 1; const label = `${where} ${JSON.stringify(f)}`; const buy = f.side === 'buy'; const b = db.prepare('SELECT * FROM quotes_daily WHERE ticker = ? AND date = ?').get(f.ticker, f.session_date);
      assert.ok(f.session_date > f.decision_date, `after the decision: ${label}`); assert.ok(f.price <= b.high * (1 + policy.slippage_bps / 1e4) + 1e-6 && f.price >= b.low * (1 - policy.slippage_bps / 1e4) - 1e-6, `within the session: ${label}`); assert.ok(f.quantity <= b.volume * policy.max_volume_share_pct / 100 + 1, `share of the volume: ${label}`);
      if (f.type === 'limit') assert.ok(buy ? f.price <= f.limit_price + 1e-9 : f.price >= f.limit_price - 1e-9, `limit: ${label}`); if (f.type === 'stop') assert.ok(buy ? f.price >= f.stop_price - 1e-9 : f.price <= f.stop_price + 1e-9, `stop: ${label}`);
      const amount = cents(f.quantity * f.price); ledger.cash = cents(ledger.cash + (buy ? -amount - f.fee - f.tax : amount - f.fee)); ledger.shares.set(f.ticker, ledger.shares.get(f.ticker) + (buy ? f.quantity : -f.quantity)); assert.ok(ledger.shares.get(f.ticker) >= 0, `never short: ${label}`);
    }
    for (const d of db.prepare('SELECT p.*, d.amount AS each_share FROM paper_dividends p JOIN dividends d ON d.id = p.dividend_id').all()) {
      if (ledger.paid.has(d.dividend_id)) continue; ledger.paid.add(d.dividend_id); counted.dividends += 1; ledger.cash = cents(ledger.cash + d.amount); assert.ok(Math.abs(d.amount - d.quantity * d.each_share) < 0.006, `${where} dividend`);
      if (where === 'one session') assert.equal(d.quantity, before.get(d.ticker), `${d.ticker}: the shares held before the session`);
    }
    for (const day of db.prepare("SELECT ticker, session_date, SUM(quantity) AS filled, SUM(CASE side WHEN 'buy' THEN quantity ELSE -quantity END) AS net, MIN(price) AS low, SUM(tax) AS tax FROM paper_fills GROUP BY ticker, session_date").all()) {
      const label = `${where} ${JSON.stringify(day)}`; assert.equal(day.tax > 0, day.ticker === TAXED && day.net > 0 && day.net * day.low * 0.004 >= 0.005, `tax: ${label}`); if (divided.get(day.ticker) >= day.session_date) continue; // its volume has been multiplied since
      assert.ok(day.filled <= db.prepare('SELECT volume FROM quotes_daily WHERE ticker = ? AND date = ?').get(day.ticker, day.session_date).volume * policy.max_volume_share_pct / 100 + 1, `all the orders of the day together: ${label}`);
    }
    const pf = openPortfolio(db); assert.ok(Math.abs(pf.cash - ledger.cash) < 0.011, `${where}: cash ${pf.cash}, ledger ${ledger.cash}`); assert.ok(pf.cash >= 0);
    const stored = new Map(db.prepare('SELECT ticker, quantity FROM paper_positions').all().map((p) => [p.ticker, p.quantity])); for (const [ticker, n] of ledger.shares) assert.equal(stored.get(ticker) ?? 0, n, `${where}: shares of ${ticker}`);
    assert.deepEqual(reconcile(db, { now, enforce: false }).issues, [], where); assert.equal(db.prepare("SELECT COUNT(*) AS n FROM paper_orders WHERE reason LIKE '%no_market_bar%'").get().n, 0, 'a price three sessions late is waited for');
  };

  for (let i = START; i < LAST; i += 1) {
    const day = DAYS[i]; const now = evening(day); const morning = new Date(`${day}T06:00:00Z`);
    for (let k = pick(4); k > 0; k -= 1) {
      const ticker = TICKERS[pick(4)]; const close = lastClose(ticker); const own = ledger.shares.get(ticker); const side = own && chance(2) ? 'sell' : 'buy'; const type = ['market', 'limit', 'stop'][pick(3)]; const equity = portfolioView(db, openPortfolio(db), { now: morning }).equity;
      const order = { ticker, side, type, quantity: side === 'sell' ? 1 + pick(own) : Math.max(1, Math.floor(equity * (1 + pick(14)) / 100 / close)), time_in_force: chance(2) ? 'gtc' : 'day', client_order_id: `o${orders += 1}` }; if (type !== 'market') order[`${type}_price`] = Number((close * (0.97 + random() * 0.06)).toFixed(3)); submitOrder(db, order, { actor: 'test', now: morning });
    }
    if (chance(8)) { const open = db.prepare("SELECT id FROM paper_orders WHERE status IN ('accepted', 'partially_filled') ORDER BY rowid LIMIT 1").get(); try { if (open) cancelOrder(db, open.id, { now: morning }); } catch (err) { assert.equal(err.code, 'PAPER_SESSION_OPENED'); } }
    if (openPortfolio(db).protection !== 'active') setProtection(db, 'active', { actor: 'test', reason: 'random resume', now: morning }); else if (chance(25)) setProtection(db, chance(2) ? 'shutdown' : 'suspended', { actor: 'test', reason: 'random stop', now: morning });
    if (chance(18)) {
      const ticker = TICKERS[pick(4)]; const ratio = [2, 5, 1.5, 0.1][pick(4)]; const price = lastClose(ticker) / ratio; const held = ledger.shares.get(ticker);
      if (!divided.has(ticker)) {
        db.exec('BEGIN'); db.prepare('UPDATE quotes_daily SET open = open / ?, high = high / ?, low = low / ?, close = close / ?, volume = CAST(volume * ? AS INTEGER) WHERE ticker = ?').run(ratio, ratio, ratio, ratio, ratio, ticker); applySplitToPortfolio(db, { ticker, exDate: day, ratio, price, at: now.toISOString() }); db.exec('COMMIT');
        scale.set(ticker, ratio); divided.set(ticker, day); counted.splits += 1; const after = Math.floor(held * ratio + 1e-9); ledger.shares.set(ticker, after); ledger.cash = cents(ledger.cash + cents(Math.max(0, held * ratio - after) * price));
      }
    }
    if (chance(10)) { const ticker = TICKERS[pick(4)]; db.prepare("INSERT OR IGNORE INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated) VALUES (?, ?, 2026, 'x', ?, ?, 'EUR', 'paid', 'yahoo:chart-events', ?, ?)").run(`d${i}`, ticker, Number((lastClose(ticker) * 0.02).toFixed(4)), DAYS[i + pick(3)], now.toISOString(), now.toISOString()); }
    late = late.filter(({ ticker, b, on }) => { if (on > i) return true; put(ticker, b, now.toISOString()); return false; }); for (const ticker of TICKERS) { const b = bars.get(ticker)[i]; const waiting = late.find((x) => x.ticker === ticker); if (waiting || chance(25)) late.push({ ticker, b, on: waiting?.on ?? i + 1 + pick(3) }); else put(ticker, b); } // a source that is late on a stock gives nothing after that day either
    if (chance(12)) continue; // the computer is off that evening
    if (chance(10)) { const state = JSON.stringify(db.prepare('SELECT * FROM paper_portfolios').all()); try { processPortfolio(db, { now, beforeCommit: () => { throw new Error('cut'); } }); } catch (err) { assert.equal(err.message, 'cut'); assert.equal(JSON.stringify(db.prepare('SELECT * FROM paper_portfolios').all()), state, 'a session cut in the middle leaves nothing'); } }
    const done = processPortfolio(db, { now }); check(now, done.sessions === 1 ? 'one session' : 'several sessions');
  }
  for (const { ticker, b } of late) put(ticker, b, evening(DAYS[LAST - 1]).toISOString());
  for (const ticker of TICKERS) for (const b of bars.get(ticker).slice(LAST, LAST + 12)) put(ticker, b);
  return { counted, check };
}

test('A simulated portfolio driven at random holds the cash and the shares of a ledger kept apart', (t) => {
  const total = { fills: 0, splits: 0, dividends: 0 }; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-random-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (let seed = 1; seed <= 5; seed += 1) {
    const db = freshDb(); const { counted, check } = drive(db, seed); const file = path.join(dir, `${seed}.db`); db.exec(`VACUUM INTO '${file}'`); const once = openDatabase(file);
    // Twelve more sessions, one evening after the other or all in one evening: the same portfolio.
    const more = DAYS.slice(LAST - 1, LAST + 12); for (const day of more) processPortfolio(db, { now: evening(day) }); processPortfolio(once, { now: evening(more.at(-1)) });
    const look = (x) => [x.prepare('SELECT order_id, session_date, quantity, price, fee, tax FROM paper_fills ORDER BY order_id, session_date').all(), x.prepare('SELECT date, cash, equity FROM paper_equity ORDER BY date').all(), x.prepare('SELECT id, status, reason FROM paper_orders ORDER BY id').all()];
    assert.deepEqual(look(once), look(db), `seed ${seed}: in one go`); check(evening(more.at(-1)), 'the end'); once.close(); db.close(); for (const k of Object.keys(total)) total[k] += counted[k];
  }
  assert.ok(total.fills > 100 && total.splits > 3 && total.dividends > 5, JSON.stringify(total));
});
