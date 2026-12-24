import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolio, portfolioReport, processPortfolio, submitOrder } from '../src/paper/engine.js';
import { recordSplit } from '../src/engine/stockSplits.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const DAYS = sessions(310, '2026-11-30');
const [START, BOUGHT, EX, LATER, LAST] = DAYS.slice(299, 304);
const at = (day) => new Date(`${day}T20:00:00Z`);

/** 50 shares bought the day before the ex-dividend day; `dividends` are known that evening. */
function holding(dividends) {
  const db = freshDb();
  addCompany(db, 'A.PA');
  addSeries(db, 'A.PA', DAYS.slice(0, 300), { seed: 3 });
  createPortfolio(db, { initialCash: 100_000, now: at(START) });
  submitOrder(db, { ticker: 'A.PA', side: 'buy', type: 'market', quantity: 50, client_order_id: 'k1' }, { actor: 'test', now: at(START) });
  addBar(db, 'A.PA', BOUGHT, { close: 60 });
  processPortfolio(db, { now: at(BOUGHT) });
  let n = 0;
  const know = ({ amount = 2, currency = 'EUR', status = 'unknown', source = 'live:yahoo-dividends', updated = `${EX}T17:00:00Z` }) => db.prepare(`INSERT INTO dividends
    (id, ticker, fiscal_year, label, ex_date, amount, currency, status, source, created, updated) VALUES (?, 'A.PA', 2026, ?, ?, ?, ?, ?, ?, ?, ?)`).run(`d${n += 1}`, `label ${n}`, EX, amount, currency, status, source, updated, updated);
  dividends.forEach(know);
  const evening = (day) => { addBar(db, 'A.PA', day, { close: 60 }); assert.equal(processPortfolio(db, { now: at(day) }).reconciliation.ok, true); const report = portfolioReport(db, { now: at(day) }); return [report.dividends, report.dividends_held_back]; };
  return { db, know, evening };
}
const twelve = { source: 'live:twelve-data' };

test('Simulated dividends: two sources that agree pay once, also when the second one arrives later', () => {
  assert.deepEqual(holding([{}, twelve]).evening(EX), [100, []]);
  const { know, evening } = holding([{}]);
  assert.deepEqual(evening(EX), [100, []]);
  know(twelve);
  know({ ...twelve, amount: 3 });
  assert.deepEqual(evening(LATER), [100, []]);
});

test('Simulated dividends: payments of one source add up, even when the exceptional one comes later', () => {
  assert.deepEqual(holding([{}, { amount: 1 }]).evening(EX), [150, []]);
  const { know, evening } = holding([{}]);
  evening(EX);
  know({ amount: 1 });
  assert.deepEqual(evening(LATER), [150, []]);
});

test('Simulated dividends: sources that disagree pay nothing, the report says so, and the payment comes once they agree', () => {
  const { db, evening } = holding([{}, { ...twelve, amount: 2.5 }]);
  const [paid, [held]] = evening(EX);
  assert.deepEqual([paid, held.reason, held.ex_date, held.sources.map((s) => s.amount)], [0, 'sources_disagree', EX, [2, 2.5]]);
  db.prepare("UPDATE dividends SET amount = 2 WHERE source = 'live:twelve-data'").run();
  assert.deepEqual(evening(LATER), [100, []]);
});

test('Simulated dividends: cancelled, estimated and unverified rows pay nothing; another currency is said', () => {
  assert.deepEqual(holding([{ status: 'cancelled' }, { status: 'estimated' }, { source: 'unverified:mail' }]).evening(EX), [0, []]);
  const [paid, [held]] = holding([{ currency: 'USD' }]).evening(EX);
  assert.deepEqual([paid, held.reason, held.sources], [0, 'other_currency', [{ source: 'live:yahoo-dividends', amount: 2, currency: 'USD' }]]);
});

test('Simulated dividends: an amount restated by Yahoo after a split is that of the shares of the day', () => {
  const paid = (row) => {
    const { db, evening } = holding([row]);
    recordSplit(db, { ticker: 'A.PA', date: LATER, ratio: 4, source: 'yahoo', at: `${LATER}T17:45:00Z` });
    return evening(EX)[0];
  };
  assert.equal(paid({ amount: 0.5, updated: `${LAST}T17:00:00Z` }), 100, 'read after the split: 0.5 is 2');
  assert.equal(paid({ amount: 2, updated: `${EX}T17:00:00Z` }), 100, 'read before the split');
  assert.equal(paid({ ...twelve, amount: 2, updated: `${LAST}T17:00:00Z` }), 100, 'another source: as it is');
});
