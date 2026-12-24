import test from 'node:test';
import assert from 'node:assert/strict';
import { archivePortfolio, createPortfolio, openPortfolio, portfolioReport, processPortfolio, reconcile, submitOrder } from '../src/paper/engine.js';
import { measureRestatement, persistRestatedHistory } from '../src/ingestion/restatement.js';
import { hasMissingSessions, persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { priceInSharesOf, splitsBehind } from '../src/engine/stockSplits.js';
import { resolveForecast } from '../src/engine/learning.js';
import { migrateDown, migrateUp } from '../src/db/migrator.js';
import { addCompany, freshDb, sessions } from './helpers/market-fixture.js';
import { downFrom } from './helpers/migrations.js';

const T = 'A.PA'; const DAYS = sessions(420, '2026-12-22'); const START = DAYS.at(-40); const at = (date) => new Date(`${date}T19:30:00Z`); const next = (date, n = 1) => DAYS[DAYS.indexOf(date) + n];
/** 100 on every day, in the shares of the start, with a few cents of movement. */
const value = (date) => 100 + (DAYS.indexOf(date) % 7) / 10;
/** What the provider answers on `today`: the prices before each split already passed are divided. */
function history(today, splits, { announce = true } = {}) {
  const passed = splits.filter((split) => split.date <= today);
  return { provider: 'yahoo', splits: announce ? passed : [], bars: DAYS.filter((date) => date <= today).map((date) => { const close = value(date) / passed.reduce((product, split) => product * split.ratio, 1);
    return { ticker: T, date, open: close, high: close * 1.001, low: close * 0.999, close, volume: 1e7, adj_close: close, source: 'quotes_history:yahoo-chart' }; }) };
}
/** One evening of AEGIS: prices, then simulation. */
function evening(db, today, splits, options) {
  const answer = history(today, splits, options); const restatement = measureRestatement(db, T, hasMissingSessions(db, T, today) ? answer.bars : answer.bars.slice(-22)); // as fetchQuoteHistory() asks
  const result = restatement ? persistRestatedHistory(db, T, answer, restatement, { now: at(today) }) : persistQuoteHistory(db, answer.bars, { now: at(today) });
  return { ...result, paper: processPortfolio(db, { now: at(today) }) };
}
function setup({ quantity = 10, cash = 100_000 } = {}) {
  const db = freshDb(); addCompany(db, T);
  persistQuoteHistory(db, history(START, []).bars, { now: at(START) }); createPortfolio(db, { initialCash: cash, now: at(START) });
  if (quantity) order(db, START, { side: 'buy', quantity }); return db;
}
let n = 0; const order = (db, today, spec) => { n += 1; const out = submitOrder(db, { client_order_id: `o${n}`, ticker: T, type: 'market', time_in_force: 'gtc', ...spec }, { actor: 'test', now: at(today) }); assert.equal(out.order.status, 'accepted', out.order.reason); return out.order; };
const shares = (db) => portfolioReport(db, { now: at(DAYS.at(-1)) }).positions[0]?.quantity ?? 0;
const equity = (db, date) => db.prepare('SELECT equity FROM paper_equity WHERE date = ?').get(date).equity;
const run = (db, from, to, splits, options) => { let last; for (const date of DAYS.filter((d) => d > from && d <= to)) last = evening(db, date, splits, options); return last; };

test('A split changes the number of shares, not the value of the portfolio', () => {
  const split = next(START, 15);
  for (const [ratio, quantity, after, cash] of [[4, 10, 40, 0], [1.5, 5, 7, 0.5], [0.1, 15, 1, 0.5], [1.1, 10, 11, 0], [0.1, 5, 0, 0.5]]) {
    const db = setup({ quantity }); run(db, START, DAYS.at(-1), [{ date: split, ratio }]); const report = portfolioReport(db, { now: at(DAYS.at(-1)) }); const label = `${ratio} with ${quantity} shares`;
    assert.equal(shares(db), after, label); assert.deepEqual(reconcile(db, { now: at(DAYS.at(-1)) }), { ok: true, issues: [] }, label); assert.equal(report.protection.state, 'active', label);
    assert.ok(Math.abs(equity(db, split) - equity(db, next(split, -1))) < quantity * 0.7 + 0.02, `${label}: ${equity(db, next(split, -1))} then ${equity(db, split)}`);
    assert.deepEqual(report.splits.map((s) => [s.ratio, s.quantity_before, s.quantity_after, Math.round(s.cash * 100) / 100]), [[ratio, quantity, after, Math.round(cash * value(split) / ratio * 100) / 100]], label);
    // What was paid does not change; the part paid back in cash leaves with its share.
    if (after) { const paid = db.prepare('SELECT quantity * price + fee + COALESCE(tax, 0) AS paid FROM paper_fills').get().paid; assert.ok(Math.abs(report.positions[0].cost_basis - paid * after / (after + cash)) < 0.02, label); }
  }
});

test('After a split: a second one, a purchase, a sale and a dividend count the new shares', () => {
  const [first, second] = [next(START, 8), next(START, 20)]; const splits = [{ date: first, ratio: 2 }, { date: second, ratio: 3 }]; const db = setup();
  run(db, START, next(first, 2), splits); assert.equal(shares(db), 20); order(db, next(first, 2), { side: 'buy', quantity: 5 });
  db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, schema_version, created, updated) VALUES ('d', ?, 2026, 'x', 1, ?, 'EUR', 'paid', 'live:x', 1, 'x', 'x')").run(T, next(first, 5));
  run(db, next(first, 2), next(second, 2), splits); assert.equal(shares(db), 75); assert.deepEqual({ ...db.prepare('SELECT quantity, amount FROM paper_dividends').get() }, { quantity: 25, amount: 25 });
  order(db, next(second, 2), { side: 'sell', quantity: 70 }); run(db, next(second, 2), DAYS.at(-1), splits); assert.equal(shares(db), 5); assert.equal(reconcile(db, { now: at(DAYS.at(-1)) }).ok, true);
});

test('AEGIS off during the split: the late sessions are counted once', () => {
  const split = next(START, 12); const splits = [{ date: split, ratio: 4 }]; const db = setup(); run(db, START, next(START, 4), splits);
  const waiting = order(db, next(START, 4), { side: 'buy', quantity: 3 }); // decided before the split, and not carried out yet
  evening(db, DAYS.at(-1), splits); assert.equal(shares(db), 40); assert.equal(reconcile(db, { now: at(DAYS.at(-1)) }).ok, true);
  assert.deepEqual({ ...db.prepare('SELECT status, reason FROM paper_orders WHERE id = ?').get(waiting.id) }, { status: 'cancelled', reason: 'stock_split' });
  assert.ok(Math.abs(equity(db, split) - equity(db, next(split, -1))) < 10);
});

test('A stock bought after the split, or before AEGIS notices it, is not multiplied', () => {
  const split = next(START, 6); const splits = [{ date: split, ratio: 4 }]; const db = setup({ quantity: 0 }); run(db, START, next(split, 1), splits);
  order(db, next(split, 1), { side: 'buy', quantity: 8 }); run(db, next(split, 1), DAYS.at(-1), splits); assert.equal(shares(db), 8); assert.equal(portfolioReport(db, { now: at(DAYS.at(-1)) }).splits.length, 0);
});

test('Prices changed without an announced split: the portfolio is not touched, and the existing protection stops it', () => {
  const split = next(START, 12); const db = setup(); run(db, START, split, [{ date: split, ratio: 4 }], { announce: false });
  assert.equal(shares(db), 10); const report = portfolioReport(db, { now: at(split) }); assert.equal(report.protection.state, 'suspended'); assert.equal(report.reconciliation.issues[0].kind, 'history_revised');
});

test('Prices and shares change together, or not at all', () => {
  const split = next(START, 12); const splits = [{ date: split, ratio: 4 }]; const db = setup(); run(db, START, next(split, -1), splits); const before = db.prepare('SELECT date, close FROM quotes_daily ORDER BY date').all();
  db.exec("CREATE TRIGGER broken BEFORE UPDATE OF quantity ON paper_positions BEGIN SELECT RAISE(ABORT, 'broken'); END"); assert.throws(() => evening(db, split, splits), /broken/);
  assert.deepEqual(db.prepare('SELECT date, close FROM quotes_daily ORDER BY date').all(), before); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_splits').get().n, 0);
  db.exec('DROP TRIGGER broken'); evening(db, split, splits); assert.equal(shares(db), 40); archivePortfolio(db, { now: at(split) }); assert.equal(openPortfolio(db) ?? null, null);
});

test('A forecast made before the split is judged in its own shares, and never rewritten', async () => {
  const split = next(START, 12); const db = setup({ quantity: 0 }); const row = { id: 'f', ticker: T, issued_at: `${START}T18:00:00.000Z`, horizon: '1M', target_date: next(split, 5), reference_price: 100, p10: 90, p50: 101, p90: 112, expected_return_pct: 1, confidence: 0.6, scenarios_json: '[]', drivers_json: '[]', invalidation_json: '[]', epistemic_json: '{}', sources_json: '[]', source: 'test', created: `${START}T18:00:00.000Z`, updated: `${START}T18:00:00.000Z` };
  db.prepare(`INSERT INTO forecasts (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)); run(db, START, next(split, 5), [{ date: split, ratio: 4 }]);
  const close = db.prepare('SELECT close FROM quotes_daily WHERE date = ?').get(next(split, 5)).close; assert.ok(close < 26);
  const out = await resolveForecast(db, null, 'f', close, { resolvedAt: new Date(Date.now() - 1000).toISOString() }); assert.ok(Math.abs(out.outcome_price - value(next(split, 5))) < 1e-4); assert.equal(out.in_band, true); assert.ok(Math.abs(out.error_pct) < 2);
  assert.deepEqual({ ...db.prepare('SELECT reference_price, p10, p50, p90 FROM forecasts').get() }, { reference_price: 100, p10: 90, p50: 101, p90: 112 });
  assert.equal(priceInSharesOf(db, T, split, 25), 25, 'made on the day of the split: already in the new shares'); assert.equal(priceInSharesOf(db, 'B.PA', START, 25), 25);
});

test('Only an announced split that explains the measured change is accepted', () => {
  const past = { date: '2020-06-01', ratio: 5 }; const a = { date: '2026-11-16', ratio: 4 }; const b = { date: '2026-12-01', ratio: 2 };
  assert.deepEqual(splitsBehind(0.25, [past, a], '2026-10-20'), [a]); assert.deepEqual(splitsBehind(0.125, [b, past, a], '2026-10-20'), [a, b]); assert.deepEqual(splitsBehind(0.25, [past, a], '2019-01-04'), [a], 'an old split was already in the stored prices');
  assert.equal(splitsBehind(0.25, [past], '2026-10-20'), null); assert.equal(splitsBehind(0.3, [a], '2026-10-20'), null); assert.equal(splitsBehind(0.97, [], '2026-10-20'), null, 'a special dividend, for example'); assert.equal(splitsBehind(0.25, undefined, '2026-10-20'), null);
});

test('Migration 041 goes both ways without touching the portfolio', () => {
  const db = setup(); run(db, START, next(START, 3), []); const before = JSON.stringify(portfolioReport(db, { now: at(next(START, 3)) })); migrateDown(db, downFrom('041').length); assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('stock_splits', 'paper_splits')").get().n, 0);
  migrateUp(db); assert.equal(JSON.stringify(portfolioReport(db, { now: at(next(START, 3)) })), before);
});
