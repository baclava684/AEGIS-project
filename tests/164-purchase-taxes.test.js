// Taxes on share purchases (docs/PURCHASE-TAXES.md): official lists, simulated portfolio, risk check, decision costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { purchaseTax, purchaseTaxListOutdated } from '../src/engine/purchaseTax.js';
import { decide, roundTripCostPct } from '../src/engine/intelligence/decision.js';
import { evaluateOrder } from '../src/risk/engine.js';
import { DEFAULT_POLICY } from '../src/risk/policy.js';
import { createPortfolio, portfolioReport, processPortfolio, reconcile, submitOrder } from '../src/paper/engine.js';
import { marketFacts } from '../src/risk/marketFacts.js';
import { migrateDown, migrateUp } from '../src/db/migrator.js';
import { downFrom } from './helpers/migrations.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const reference = JSON.parse(fs.readFileSync(new URL('../config/purchase-taxes.json', import.meta.url), 'utf8'));
const DAY = '2026-12-23';
const of = (ticker, isin = null, date = DAY) => { const { bps, status } = purchaseTax({ ticker, isin }, date); return [bps, status]; };

// ─── Rule ───

test('French list: 121 companies each year, valid and unique ISIN codes and symbols', () => {
  const { companies, list_years: years } = reference.FR;
  for (const year of years) assert.equal(companies.filter((c) => c.years.includes(year)).length, 121, String(year));
  const codes = companies.flatMap((c) => c.isin);
  assert.equal(new Set(codes).size, codes.length);
  assert.equal(new Set(companies.map((c) => c.symbol)).size, companies.length);
  for (const code of codes) {
    const digits = [...code].map((c) => parseInt(c, 36)).join('');
    const sum = [...digits].reverse().reduce((s, d, i) => { const v = Number(d) * (i % 2 ? 2 : 1); return s + (v > 9 ? v - 9 : v); }, 0);
    assert.ok(/^FR/.test(code) && sum % 10 === 0, code);
  }
});

test('France: the official list decides, by ISIN (current or earlier) or by Paris symbol', () => {
  assert.deepEqual(of('MC.PA', 'FR0000121014'), [40, 'listed']);
  assert.deepEqual(of('MC.PA'), [40, 'listed']);
  assert.deepEqual(of('MICHELIN', 'FR0000121261'), [40, 'listed'], 'code used before the share split');
  assert.deepEqual(of('AAA.PA', 'FR0000062465'), [0, 'exempt'], 'French, not on the list');
  assert.deepEqual(of('AIR.PA', 'NL0000235190'), [0, 'none'], 'Airbus: registered office outside France');
  assert.deepEqual(of('NEW.PA'), [40, 'assumed'], 'nothing proves the exemption: the cost is not understated');
});

test('France: each list applies to its own year; the last known list stays in use, and is reported as outdated', () => {
  assert.deepEqual([of('SOI.PA', 'FR0013227113', '2026-12-31'), of('SOI.PA', 'FR0013227113', '2027-01-04')], [[0, 'exempt'], [40, 'listed']]);
  assert.deepEqual([of('ERA.PA', 'FR0000131757', '2026-12-31'), of('ERA.PA', 'FR0000131757', '2027-01-04')], [[40, 'listed'], [0, 'exempt']]);
  assert.deepEqual(of('SOI.PA', 'FR0013227113', '2031-01-06'), [40, 'listed']);
  const last = Math.max(...reference.FR.list_years);
  assert.deepEqual([purchaseTaxListOutdated(`${last}-12-31`), purchaseTaxListOutdated(`${last + 1}-01-01`)], [false, true]);
});

test('Italy and United Kingdom: country rule, exemptions not verified; no tax elsewhere', () => {
  assert.deepEqual(of('ENI.MI', 'IT0003132476'), [20, 'assumed']);
  assert.deepEqual(of('STLAM.MI', 'NL00150001Q9'), [0, 'none']);
  assert.deepEqual(of('SHEL.L', 'GB00BP6MXD84'), [50, 'assumed']);
  assert.deepEqual(of('X.L'), [50, 'assumed']);
  for (const [ticker, isin] of [['SAP.DE', 'DE0007164600'], ['ASML.AS', 'NL0010273215'], ['AAPL', 'US0378331005'], ['AAPL', null]]) assert.deepEqual(of(ticker, isin), [0, 'none'], ticker);
});

// ─── Simulated portfolio ───

const at = (date, hour = 20) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
const ALL = sessions(330, '2026-12-22');
const HISTORY = ALL.slice(0, 300);
const [D1, D2] = ALL.slice(300);
const D0 = HISTORY.at(-1);

function setup(ticker, isin, { cash = 100_000 } = {}) {
  const db = freshDb();
  addCompany(db, ticker, { sector: 'S', isin });
  addSeries(db, ticker, HISTORY, { seed: 3, volume: 1_000_000 });
  createPortfolio(db, { initialCash: cash, now: at(D0) });
  let n = 0;
  const send = (side, quantity, date) => submitOrder(db, { ticker, side, quantity, client_order_id: `t${n += 1}` }, { actor: 'test', now: at(date) }).order;
  const session = (date, price) => { addBar(db, ticker, date, { open: price, close: price }); return processPortfolio(db, { now: at(date) }); };
  return { db, send, session, fills: () => db.prepare('SELECT side, quantity, price, fee, tax FROM paper_fills ORDER BY rowid').all() };
}
const cents = (v) => Math.round(v * 100) / 100;

test('A purchase of a listed French share pays 0.4%, a sale pays nothing; cash, cost and reconciliation agree', () => {
  const { db, send, session, fills } = setup('MC.PA', 'FR0000121014');
  send('buy', 50, D0);
  assert.equal(session(D1, 60).reconciliation.ok, true);
  const [buy] = fills();
  const notional = cents(50 * buy.price);
  assert.equal(buy.tax, cents(notional * 0.004));
  assert.equal(buy.fee, cents(50 * buy.price * 0.001), 'the broker fee is unchanged');
  let report = portfolioReport(db, { now: at(D1) });
  assert.equal(report.cash, cents(100_000 - notional - buy.fee - buy.tax));
  assert.equal(report.positions[0].cost_basis, cents(notional + buy.fee + buy.tax));
  assert.deepEqual([report.costs.taxes, report.costs.purchases_without_tax], [buy.tax, 0]);
  send('sell', 20, D1);
  assert.equal(session(D2, 61).reconciliation.ok, true);
  assert.equal(fills()[1].tax, 0);
  report = portfolioReport(db, { now: at(D2) });
  assert.equal(report.costs.taxes, buy.tax);
  db.close();
});

test('An exempt share pays nothing', () => {
  const { db, send, session, fills } = setup('AIR.PA', 'NL0000235190');
  send('buy', 50, D0);
  session(D1, 60);
  assert.equal(fills()[0].tax, 0);
  db.close();
});

test('The tax is due on the net purchases of the day: shares sold in the same session are deducted', () => {
  const { db, send, session, fills } = setup('MC.PA', 'FR0000121014');
  send('buy', 40, D0);
  session(D1, 60);
  send('sell', 30, D1);
  send('buy', 50, D1);
  assert.equal(session(D2, 60).reconciliation.ok, true);
  const [, sell, buy] = fills();
  assert.deepEqual([sell.side, sell.quantity, buy.quantity], ['sell', 30, 50]);
  assert.equal(buy.tax, cents(20 * buy.price * 0.004));
  db.close();
});

test('Fills recorded before the taxes were counted stay as they were, and are reported', () => {
  const { db, send, session } = setup('MC.PA', 'FR0000121014');
  send('buy', 50, D0);
  session(D1, 60);
  const cash = db.prepare('SELECT cash FROM paper_portfolios').get().cash;
  const tax = db.prepare('SELECT tax FROM paper_fills').get().tax;
  db.prepare('UPDATE paper_fills SET tax = NULL').run();
  db.prepare('UPDATE paper_portfolios SET cash = ?').run(cents(cash + tax));
  assert.equal(reconcile(db, { now: at(D1) }).ok, true);
  const { costs } = portfolioReport(db, { now: at(D1) });
  assert.deepEqual([costs.taxes, costs.purchases_without_tax], [0, 1]);
  db.close();
});

test('Migration 040: the earlier fills survive the change in both directions', () => {
  const { db, send, session } = setup('MC.PA', 'FR0000121014');
  send('buy', 50, D0);
  session(D1, 60);
  const before = db.prepare('SELECT id, quantity, price, fee FROM paper_fills').all();
  migrateDown(db, downFrom('040').length);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM pragma_table_info('paper_fills') WHERE name = 'tax'").get().c, 0);
  assert.deepEqual(db.prepare('SELECT id, quantity, price, fee FROM paper_fills').all(), before);
  migrateUp(db);
  assert.equal(db.prepare('SELECT tax FROM paper_fills').get().tax, null, 'unknown, not zero');
  db.close();
});

// ─── Risk and decisions ───

test('Risk: the tax is part of the cash needed, for the order and for the pending purchases', () => {
  const market = { price: 100, sector: 'S', history_sessions: 1000, data_age_sessions: 0, median_turnover: 1e9, annual_volatility_pct: 20, max_correlation: null, last_move_pct: 0, source_ok: true };
  const check = (cash, bps, pending = []) => evaluateOrder({ policy: DEFAULT_POLICY, market: { ...market, purchase_tax_bps: bps }, order: { ticker: 'A', side: 'buy', quantity: 40 },
    portfolio: { protection: 'active', equity: 1_000_000, cash, buys_today: 0, positions: [], pending } }).checks.find((c) => c.rule === 'cash');
  // 4,000 of shares, 0.18% of fee and slippage, 0.4% of tax.
  assert.deepEqual([check(4007.3, 0).ok, check(4007.3, 40).ok, check(4023.3, 40).ok], [true, false, true]);
  assert.equal(check(4023.3, 40).observed, 4023.2);
  const pending = [{ ticker: 'B', side: 'buy', value: 1000, quantity: 10, sector: null, purchase_tax_bps: 40 }];
  assert.equal(check(1e5, 0, pending).observed, cents(4000 * 1.0018 + 1000 * 1.0058));
});

test('Decisions: the tax counts once in the round trip, and can be enough to reject an opportunity', () => {
  assert.deepEqual(roundTripCostPct({ feeBps: 10, slippageBps: 8, spreadBps: null, taxBps: 40 }), { pct: 0.76, spread_included: false, purchase_tax_pct: 0.4 });
  const edge = (taxBps) => decide({ ticker: 'A', asOf: DAY, modules: [], weights: {}, forecast: { id: 'f', p10: 90, p50: 101, p90: 110 }, facts: { price: 100, source_ok: true }, costs: { feeBps: 10, slippageBps: 8, taxBps }, risk: null, regimeUncertainty: 0 }).net_edge_pct;
  assert.deepEqual([edge(0), edge(40)], [0.64, 0.24], 'the required edge is 0.5%');
});

test('Market facts carry the tax of the share', () => {
  const { db } = setup('MC.PA', 'FR0000121014');
  const facts = marketFacts(db, 'MC.PA', { now: at(D0) });
  assert.deepEqual([facts.purchase_tax_bps, facts.purchase_tax_status], [40, 'listed']);
  db.close();
});
