import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, updatePolicy } from '../src/risk/policy.js';
import { archivePortfolio, cancelOrder, createPortfolio, openPortfolio, portfolioReport, processPortfolio, reconcile, setProtection, submitOrder } from '../src/paper/engine.js';
import { TRANSITIONS, isTerminal, transition } from '../src/paper/orders.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const at = (date, hour = 20) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
const ALL = sessions(320, '2024-06-28');
const HISTORY = ALL.slice(0, 300);
const NEXT = ALL.slice(300);
const D0 = HISTORY.at(-1);

function setup({ cash = 100_000, tickers = ['A.PA'], volume = 1_000_000 } = {}) {
  const db = freshDb();
  const last = {};
  tickers.forEach((t, i) => { addCompany(db, t, { sector: `S${i}` }); last[t] = addSeries(db, t, HISTORY, { seed: i + 3, volume }); });
  createPortfolio(db, { initialCash: cash, now: at(D0) });
  return { db, last };
}
let n = 0;
const order = (o = {}) => ({ ticker: 'A.PA', side: 'buy', quantity: 50, client_order_id: `c${n += 1}`, ...o });
const send = (db, o, date = D0) => submitOrder(db, order(o), { actor: 'test', now: at(date) }).order;
const get = (db, id) => db.prepare('SELECT * FROM paper_orders WHERE id = ?').get(id);
const states = (db, id) => db.prepare('SELECT to_status FROM paper_order_events WHERE order_id = ? ORDER BY seq').all(id).map((e) => e.to_status);

test('Cycle nominal : exécuté à l’ouverture de la séance SUIVANTE, frais et glissement comptés, réconcilié', () => {
  const { db } = setup();
  const o = send(db);
  assert.deepEqual(states(db, o.id), ['created', 'validated', 'submitted', 'accepted']);
  assert.equal(processPortfolio(db, { now: at(D0) }).sessions, 0, 'rien le jour de la décision, même après clôture');
  assert.equal(get(db, o.id).status, 'accepted');
  addBar(db, 'A.PA', NEXT[0], { open: 60, close: 61 });
  const r = processPortfolio(db, { now: at(NEXT[0]) });
  assert.deepEqual([r.sessions, r.status, r.reconciliation.ok], [1, 'up_to_date', true]);
  assert.equal(get(db, o.id).status, 'filled');
  const f = db.prepare('SELECT * FROM paper_fills').get();
  assert.equal(f.session_date, NEXT[0]);
  assert.ok(Math.abs(f.price - 60 * 1.0008) < 1e-9, 'ouverture + 8 pb');
  assert.ok(Math.abs(f.fee - f.price * 50 * 0.001) < 0.01);
  const rep = portfolioReport(db, { now: at(NEXT[0]) });
  assert.ok(Math.abs(rep.equity - (100_000 - f.price * 50 - f.fee + 61 * 50)) < 0.02);
  assert.equal(rep.mode, 'simulation');
  db.close();
});

test('Séance en cours : aucune exécution avant la clôture définitive', () => {
  const { db } = setup();
  const o = send(db);
  addBar(db, 'A.PA', NEXT[0], { close: 60 });
  assert.equal(processPortfolio(db, { now: at(NEXT[0], 12) }).sessions, 0);
  assert.equal(get(db, o.id).status, 'accepted');
  db.close();
});

test('Idempotence : même clé → même ordre ; contenu différent → 409 ; rejouer le traitement ne change rien', () => {
  const { db } = setup();
  const body = order({ client_order_id: 'fixe' });
  const a = submitOrder(db, body, { actor: 't', now: at(D0) });
  const b = submitOrder(db, body, { actor: 't', now: at(D0) });
  assert.deepEqual([a.duplicate, b.duplicate, a.order.id === b.order.id], [false, true, true]);
  assert.throws(() => submitOrder(db, { ...body, quantity: 51 }, { actor: 't', now: at(D0) }), { statusCode: 409 });
  addBar(db, 'A.PA', NEXT[0], { close: 60 });
  processPortfolio(db, { now: at(NEXT[0]) });
  const before = JSON.stringify(portfolioReport(db, { now: at(NEXT[0]) }));
  processPortfolio(db, { now: at(NEXT[0]) });
  assert.equal(JSON.stringify(portfolioReport(db, { now: at(NEXT[0]) })), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM paper_fills').get().c, 1);
  db.close();
});

test('Interruption avant validation : tout est annulé puis repris, une seule exécution', () => {
  const { db } = setup();
  const o = send(db);
  addBar(db, 'A.PA', NEXT[0], { close: 60 });
  assert.throws(() => processPortfolio(db, { now: at(NEXT[0]), beforeCommit: () => { throw new Error('coupure simulée'); } }), /coupure/);
  assert.deepEqual([get(db, o.id).status, openPortfolio(db).cash, db.prepare('SELECT COUNT(*) AS c FROM paper_fills').get().c], ['accepted', 100_000, 0]);
  processPortfolio(db, { now: at(NEXT[0]) });
  assert.equal(get(db, o.id).status, 'filled');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM paper_fills').get().c, 1);
  assert.equal(reconcile(db).ok, true);
  db.close();
});

test('Volume limité : exécutions partielles, puis complétées (GTC)', () => {
  const { db } = setup();
  const o = send(db, { quantity: 60, time_in_force: 'gtc' });
  addBar(db, 'A.PA', NEXT[0], { close: 60, volume: 1_000 });
  addBar(db, 'A.PA', NEXT[1], { close: 60, volume: 1_000 });
  processPortfolio(db, { now: at(NEXT[0]) });
  assert.deepEqual([get(db, o.id).status, get(db, o.id).filled_quantity], ['partially_filled', 50]);
  processPortfolio(db, { now: at(NEXT[1]) });
  assert.deepEqual([get(db, o.id).status, get(db, o.id).filled_quantity], ['filled', 60]);
  assert.equal(reconcile(db).ok, true);
  db.close();
});

test('Limite non atteinte : ordre du jour expiré ; annulation impossible ensuite', () => {
  const { db } = setup();
  const o = send(db, { type: 'limit', limit_price: 10 });
  addBar(db, 'A.PA', NEXT[0], { close: 60 });
  processPortfolio(db, { now: at(NEXT[0]) });
  assert.equal(get(db, o.id).status, 'expired');
  assert.throws(() => cancelOrder(db, o.id), { statusCode: 409 });
  const c = send(db, {}, NEXT[0]);
  assert.equal(cancelOrder(db, c.id, { now: at(NEXT[0]) }).status, 'cancelled');
  assert.equal(cancelOrder(db, c.id).status, 'cancelled', 'annuler deux fois est sans effet');
  assert.throws(() => cancelOrder(db, 'absent'), { statusCode: 404 });
  db.close();
});

test('Barre pas encore collectée : attente ; trop vieille : l’ordre expire au lieu de bloquer', () => {
  const { db } = setup();
  const o = send(db);
  const w = processPortfolio(db, { now: at(NEXT[0]) });
  assert.deepEqual([w.status, w.waiting_for, get(db, o.id).status], ['waiting_for_data', ['A.PA'], 'accepted']);
  processPortfolio(db, { now: at(NEXT[6]) });
  assert.equal(get(db, o.id).status, 'expired');
  assert.match(get(db, o.id).reason, /no_market_bar/);
  db.close();
});

test('Cadence : une boucle d’achats est arrêtée le jour même et repart le lendemain', () => {
  const { db } = setup();
  updatePolicy(db, { max_orders_per_day: 2 }, { actor: 'test', reason: 'test de cadence' });
  const results = [1, 2, 3].map(() => send(db, { quantity: 1 }));
  assert.deepEqual(results.map((o) => o.status), ['accepted', 'accepted', 'rejected']);
  assert.match(results[2].reason, /order_rate/);
  assert.equal(send(db, { quantity: 1 }, NEXT[0]).status, 'accepted');
  db.close();
});

test('Refus : risque enregistré et non exécuté, devise étrangère, entrées invalides', () => {
  const { db } = setup();
  const big = send(db, { quantity: 100_000 });
  assert.equal(big.status, 'rejected');
  assert.match(big.reason, /order_size/);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM risk_events WHERE kind = 'order_blocked'").get().c, 1);
  addCompany(db, 'US', { currency: 'USD' }); addSeries(db, 'US', HISTORY, { seed: 8 });
  assert.match(send(db, { ticker: 'US' }).reason, /currency/);
  for (const bad of [{ quantity: 0 }, { quantity: 1.5 }, { quantity: '5' }, { side: 'short' }, { type: 'limit' }, { limit_price: 5 }, { type: 'stop', stop_price: -1 }, { client_order_id: '' }, { time_in_force: 'ioc' }, { ticker: '../x' }]) assert.throws(() => submitOrder(db, order(bad), { actor: 't', now: at(D0) }), { statusCode: 400 }, JSON.stringify(bad));
  assert.throws(() => submitOrder(db, order({ ticker: 'NOPE.PA' }), { actor: 't', now: at(D0) }), { statusCode: 404 });
  db.close();
});

test('Vente : jamais à découvert, réduction de position et prix de revient', () => {
  const { db } = setup();
  assert.match(send(db, { side: 'sell' }).reason, /no_short_selling/);
  send(db, { quantity: 40 });
  addBar(db, 'A.PA', NEXT[0], { close: 60 }); processPortfolio(db, { now: at(NEXT[0]) });
  send(db, { side: 'sell', quantity: 15 }, NEXT[0]);
  addBar(db, 'A.PA', NEXT[1], { close: 62 }); processPortfolio(db, { now: at(NEXT[1]) });
  const p = db.prepare('SELECT quantity, cost_basis FROM paper_positions').get();
  assert.equal(p.quantity, 25);
  assert.ok(Math.abs(p.cost_basis / 25 - 60 * 1.0008 * 1.001) < 0.01);
  assert.equal(reconcile(db).ok, true);
  db.close();
});

test('Krach : le drawdown suspend, annule les achats, laisse vendre ; reprise humaine seulement', () => {
  const { db } = setup();
  updatePolicy(db, { max_drawdown_pct: 2, max_order_pct: 10, max_daily_move_pct: 50 }, { actor: 't', reason: 'essai krach' });
  send(db, { quantity: 160 });
  addBar(db, 'A.PA', NEXT[0], { close: 50 }); processPortfolio(db, { now: at(NEXT[0]) });
  const pending = send(db, { quantity: 1, type: 'limit', limit_price: 5, time_in_force: 'gtc' }, NEXT[0]);
  addBar(db, 'A.PA', NEXT[1], { open: 30, close: 30 }); processPortfolio(db, { now: at(NEXT[1]) });
  assert.equal(openPortfolio(db).protection, 'suspended');
  assert.equal(get(db, pending.id).status, 'cancelled');
  assert.match(send(db, { quantity: 1 }, NEXT[1]).reason, /simulation_suspended/);
  assert.equal(send(db, { side: 'sell', quantity: 10 }, NEXT[1]).status, 'accepted');
  assert.throws(() => setProtection(db, 'active', { actor: 't', reason: '' }), { statusCode: 400 });
  setProtection(db, 'active', { actor: 't', reason: 'reprise vérifiée', now: at(NEXT[1]) });
  addBar(db, 'A.PA', NEXT[2], { open: 30, close: 30 }); processPortfolio(db, { now: at(NEXT[2]) });
  assert.equal(openPortfolio(db).protection, 'active', 'le sommet repart de la valeur courante');
  db.close();
});

test('Arrêt d’urgence : tous les ordres annulés, plus aucun ordre, non rétrogradable en suspension', () => {
  const { db } = setup();
  const o = send(db);
  setProtection(db, 'shutdown', { actor: 't', reason: 'arrêt de test', now: at(D0) });
  assert.equal(get(db, o.id).status, 'cancelled');
  assert.match(send(db).reason, /emergency_shutdown/);
  assert.throws(() => setProtection(db, 'suspended', { actor: 't', reason: 'contournement' }), { statusCode: 409 });
  db.close();
});

test('Réconciliation : trésorerie altérée ou historique révisé → suspension', () => {
  for (const tamper of ["UPDATE paper_portfolios SET cash = cash + 100", "UPDATE paper_positions SET quantity = quantity + 1", "UPDATE quotes_daily SET close = close / 2 WHERE date = '" + NEXT[0] + "'"]) {
    const { db } = setup();
    send(db); addBar(db, 'A.PA', NEXT[0], { close: 60 }); processPortfolio(db, { now: at(NEXT[0]) });
    db.exec(tamper);
    const r = reconcile(db);
    assert.equal(r.ok, false, tamper);
    assert.equal(openPortfolio(db).protection, 'suspended');
    db.close();
  }
});

test('Dividende : crédité sur la quantité détenue avant le détachement, une seule fois', () => {
  const { db } = setup();
  send(db); addBar(db, 'A.PA', NEXT[0], { close: 60 }); processPortfolio(db, { now: at(NEXT[0]) });
  db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, ex_date, amount, currency, source, created, updated) VALUES ('d1', 'A.PA', 2024, ?, 2, 'EUR', 'fixture:dividende', 'x', 'x')").run(NEXT[1]);
  const cash = openPortfolio(db).cash;
  addBar(db, 'A.PA', NEXT[1], { close: 58 }); addBar(db, 'A.PA', NEXT[2], { close: 58 });
  processPortfolio(db, { now: at(NEXT[2]) });
  assert.equal(openPortfolio(db).cash, cash + 100);
  assert.equal(reconcile(db).ok, true);
  db.close();
});

test('Barre incohérente ou de démonstration : pas d’exécution', () => {
  for (const bar of [{ open: 60, high: 50, low: 49, close: 60 }, { close: 60, source: 'seed:demo' }]) {
    const { db } = setup();
    const o = send(db);
    addBar(db, 'A.PA', NEXT[0], bar);
    processPortfolio(db, { now: at(NEXT[0]) });
    assert.deepEqual([get(db, o.id).status, get(db, o.id).reason], ['expired', 'bar_incomplete']);
    db.close();
  }
});

test('Un seul portefeuille ouvert, capital borné, archivage conservant l’historique', () => {
  const { db } = setup();
  assert.throws(() => createPortfolio(db, { initialCash: 5_000 }), { statusCode: 409 });
  const o = send(db);
  archivePortfolio(db, { now: at(D0) });
  assert.equal(get(db, o.id).status, 'cancelled');
  assert.equal(openPortfolio(db), null);
  for (const initialCash of [undefined, 10, NaN, '5000', 1e12]) assert.throws(() => createPortfolio(db, { initialCash }), { statusCode: 400 });
  assert.equal(processPortfolio(db).status, 'no_portfolio');
  db.close();
});

test('Garde-fous en base : mode réel impossible, journal en ajout seul, transitions interdites', () => {
  const { db } = setup();
  const o = send(db);
  assert.throws(() => db.exec("UPDATE paper_portfolios SET mode = 'live'"), /CHECK/);
  assert.throws(() => db.exec("UPDATE paper_order_events SET to_status = 'filled'"), /ajout seul/);
  assert.throws(() => db.exec('DELETE FROM paper_order_events'), /ajout seul/);
  assert.throws(() => transition(db, { ...o, status: 'filled' }, 'cancelled', { at: 'x' }), { code: 'PAPER_ILLEGAL_TRANSITION' });
  assert.throws(() => transition(db, { ...o, filled_quantity: 3 }, 'cancelled', { at: 'x' }), { code: 'PAPER_CONFLICT' });
  for (const [from, to] of Object.entries(TRANSITIONS)) if (['filled', 'rejected', 'cancelled', 'expired', 'error'].includes(from)) assert.ok(isTerminal(from) && to.length === 0);
  assert.equal(DEFAULT_POLICY.max_gross_exposure_pct < 100, true, 'aucun levier par défaut');
  db.close();
});
