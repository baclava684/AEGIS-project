import test from 'node:test';
import assert from 'node:assert/strict';
import { measureRestatement, persistRestatedHistory } from '../src/ingestion/restatement.js';
import { persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { createPortfolio, openPortfolio, portfolioReport, processPortfolio, submitOrder } from '../src/paper/engine.js';
import { updatePolicy } from '../src/risk/policy.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const at = (day, hour = 20, minute = 0) => new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
let orders = 0;
const send = (db, order, now) => submitOrder(db, { ticker: 'A.PA', side: 'buy', client_order_id: `k${orders += 1}`, ...order }, { actor: 'test', now }).order;
const state = (db, { id }) => { const row = db.prepare('SELECT status, reason FROM paper_orders WHERE id = ?').get(id); return [row.status, row.reason]; };

test('Simulated portfolio: a bar written during the day is not the session; the evening one is awaited, and the result is the same as in time', () => {
  const days = sessions(302, '2026-11-18');
  const [today, tomorrow] = days.slice(-2);
  const live = (hour, close) => [[{ ticker: 'A.PA', date: today, open: 60, high: 60.5, low: 59.5, close, volume: 400_000, source: 'quotes_fallback:yahoo' }], { now: at(today, hour) }];
  const evening = { ticker: 'A.PA', date: today, open: 60, high: 60.5, low: 55, close: 57, volume: 1_500_000, source: 'quotes_history:yahoo-chart' };
  const next = { ...evening, date: tomorrow, open: 57, high: 58, low: 56.5, close: 57.5 };
  const live24h = (historyInTime) => {
    const db = freshDb();
    addCompany(db, 'A.PA');
    addSeries(db, 'A.PA', days.slice(0, 300), { seed: 3 });
    createPortfolio(db, { initialCash: 100_000, now: at(days[299]) });
    const limit = send(db, { quantity: 20, type: 'limit', limit_price: 56 }, at(days[299]));
    persistQuoteHistory(db, ...live(13, 60));
    if (historyInTime) persistQuoteHistory(db, [evening], { now: at(today, 17, 45) });
    const first = processPortfolio(db, { now: at(today, 18, 20) });
    persistQuoteHistory(db, [evening, next], { now: at(tomorrow, 17, 45) });
    const second = processPortfolio(db, { now: at(tomorrow, 18, 20) });
    return { first: [first.status, first.waiting_for], reconciled: second.reconciliation.ok, limit: state(db, limit), curve: db.prepare('SELECT date, equity FROM paper_equity ORDER BY date').all().map((row) => ({ ...row })) };
  };
  const late = live24h(false);
  const inTime = live24h(true);
  assert.deepEqual([inTime.first, late.first], [['up_to_date', []], ['waiting_for_data', ['A.PA']]]);
  assert.deepEqual([late.limit, late.reconciled], [['filled', '20 @ 56.0000'], true]);
  assert.deepEqual({ ...late, first: null }, { ...inTime, first: null });
});

test('Simulated portfolio: a bar that never becomes final is used in the end, within the limit of the policy', () => {
  const days = sessions(310, '2026-11-30');
  const db = freshDb();
  addCompany(db, 'A.PA');
  addSeries(db, 'A.PA', days.slice(0, 300), { seed: 3 });
  createPortfolio(db, { initialCash: 100_000, now: at(days[299]) });
  const order = send(db, { quantity: 10 }, at(days[299]));
  persistQuoteHistory(db, [{ ticker: 'A.PA', date: days[300], open: 60, high: 60.5, low: 59.5, close: 60, volume: 400_000, source: 'quotes_fallback:yahoo' }], { now: at(days[300], 13) });
  const seen = days.slice(300).map((day) => [processPortfolio(db, { now: at(day) }).status, state(db, order)[0]].join(' '));
  assert.equal(seen[0], 'waiting_for_data accepted');
  assert.ok(seen.at(-1).endsWith('filled'), seen.join(' | '));
});

test('Simulated portfolio: a German share does not stop Paris on 24 December, when Frankfurt is closed', () => {
  const db = freshDb();
  const history = sessions(300, '2026-12-22');
  for (const [ticker, seed] of [['A.PA', 3], ['SAP.DE', 5]]) { addCompany(db, ticker, { sector: ticker }); addSeries(db, ticker, history, { seed }); }
  updatePolicy(db, { max_correlation: 0.99 }, { actor: 'test', reason: 'two random series' });
  createPortfolio(db, { initialCash: 100_000, now: at('2026-12-22') });
  send(db, { ticker: 'SAP.DE', quantity: 20 }, at('2026-12-22'));
  for (const ticker of ['A.PA', 'SAP.DE']) addBar(db, ticker, '2026-12-23', { close: 60 });
  processPortfolio(db, { now: at('2026-12-23') });
  const order = send(db, { quantity: 20 }, at('2026-12-23'));
  addBar(db, 'A.PA', '2026-12-24', { close: 61 });
  const eve = processPortfolio(db, { now: at('2026-12-24') });
  assert.deepEqual([eve.status, eve.waiting_for, state(db, order)[0], openPortfolio(db).last_session], ['up_to_date', [], 'filled', '2026-12-24']);
  assert.deepEqual(processPortfolio(db, { now: at('2026-12-28') }).waiting_for, ['A.PA', 'SAP.DE'], 'an ordinary day is still awaited');
});

test('Simulated portfolio: an order given on the day of a split, on the old price, is cancelled like the others', () => {
  const days = sessions(330, '2026-11-30');
  const [start, exDate, after] = [days[300], days[305], days[306]];
  const history = (today) => ({
    provider: 'yahoo',
    splits: today >= exDate ? [{ date: exDate, ratio: 4 }] : [],
    bars: days.filter((day) => day <= today).map((date) => {
      const close = (100 + (days.indexOf(date) % 7) / 10) / (today >= exDate ? 4 : 1);
      return { ticker: 'A.PA', date, open: close, high: close * 1.001, low: close * 0.999, close, volume: 1e7, source: 'quotes_history:yahoo-chart' };
    }),
  });
  const evening = (db, day) => {
    const known = history(day);
    const restated = measureRestatement(db, 'A.PA', known.bars.slice(-22));
    if (restated) persistRestatedHistory(db, 'A.PA', known, restated, { now: at(day, 17, 45) });
    else persistQuoteHistory(db, known.bars.slice(-22), { now: at(day, 17, 45) });
    processPortfolio(db, { now: at(day, 18, 30) });
  };
  const db = freshDb();
  addCompany(db, 'A.PA');
  persistQuoteHistory(db, history(start).bars, { now: at(start, 17, 45) });
  createPortfolio(db, { initialCash: 100_000, now: at(start) });
  send(db, { quantity: 40 }, at(start));
  for (const day of days.slice(301, 305)) evening(db, day);
  const stop = send(db, { side: 'sell', type: 'stop', stop_price: 80, quantity: 40, time_in_force: 'gtc' }, at(exDate, 9));
  assert.equal(stop.status, 'accepted');
  evening(db, exDate);
  assert.deepEqual(state(db, stop), ['cancelled', 'stock_split']);
  const fresh = send(db, { side: 'sell', type: 'stop', stop_price: 20, quantity: 40, time_in_force: 'gtc' }, at(exDate, 19));
  evening(db, after);
  assert.deepEqual([state(db, fresh)[0], portfolioReport(db, { now: at(after) }).positions[0].quantity], ['accepted', 160], 'given on the new price: kept');
});
