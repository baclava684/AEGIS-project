import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSplit } from '../src/engine/stockSplits.js';
import { createPortfolio, submitOrder, processPortfolio } from '../src/paper/engine.js';
import { dueDividends } from '../src/paper/dividends.js';
import { applySplitToPortfolio, priceToday, sharesFrom } from '../src/paper/splits.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

/** The days that a split shares with something else: a purchase, a dividend, or the correction of an amount. Errors put on purpose at these limits were noticed by no test. */
const SPLIT = { ex_date: '2026-06-10', ratio: 4, applied_at: '2026-06-10T19:30:00.000Z' };
const buy = (session_date, created, quantity = 10) => ({ side: 'buy', quantity, session_date, created });

test('Only a fill of an earlier session, priced before the split was known, is in old shares', () => {
  const cases = [['2026-06-09', '2026-06-09T19:30:00.000Z', 40, 25], ['2026-06-10', '2026-06-10T19:30:00.000Z', 10, 100], ['2026-06-10', '2026-06-10T19:00:00.000Z', 10, 100], ['2026-06-11', '2026-06-11T19:30:00.000Z', 10, 100],
    // The evening of the 9th, processed late: its prices had already been divided.
    ['2026-06-09', '2026-06-10T19:30:00.000Z', 10, 100], ['2026-06-09', '2026-06-12T19:30:00.000Z', 10, 100]];
  for (const [day, created, shares, price] of cases) { const fill = buy(day, created); assert.equal(sharesFrom([fill], [SPLIT]), shares, `${day} ${created}`); assert.equal(priceToday(100, fill, [SPLIT]), price, `${day} ${created}`); }
});

test('Fractions of a share are lost at each split, never invented by the arithmetic', () => {
  const old = (quantity) => [buy('2026-01-05', '2026-01-05T19:30:00.000Z', quantity)];
  assert.equal(sharesFrom(old(3), [{ ...SPLIT, ratio: 1.1 }]), 3); assert.equal(sharesFrom(old(10), [{ ...SPLIT, ratio: 1.1 }]), 11, '10 × 1.1 is 11.000000000000002'); assert.equal(sharesFrom(old(100), [{ ...SPLIT, ratio: 1.15 }]), 115, '100 × 1.15 is 114.99999999999999');
  assert.equal(sharesFrom(old(5), [{ ...SPLIT, ratio: 1.5 }, { ex_date: '2026-09-10', ratio: 2, applied_at: '2026-09-10T19:30:00.000Z' }]), 14, '7.5 becomes 7 before the second one'); assert.equal(sharesFrom(old(5), []), 5);
});

function holding(t) {
  const days = sessions(300, '2026-06-08'); const later = ['2026-06-09', '2026-06-10', '2026-06-11']; const at = (day) => new Date(`${day}T19:30:00Z`); const db = freshDb(); t.after(() => db.close()); addCompany(db, 'A.PA'); addSeries(db, 'A.PA', days, { price: 100, vol: 0.001, seed: 4 });
  createPortfolio(db, { initialCash: 100_000, now: at(days.at(-1)) }); submitOrder(db, { ticker: 'A.PA', side: 'buy', type: 'market', quantity: 10, client_order_id: 'b' }, { actor: 'test', now: at(days.at(-1)) });
  addBar(db, 'A.PA', later[0], { close: 100 }); processPortfolio(db, { now: at(later[0]) }); const pf = db.prepare('SELECT * FROM paper_portfolios').get(); assert.equal(db.prepare('SELECT quantity FROM paper_positions').get().quantity, 10);
  const split = (exDate) => { applySplitToPortfolio(db, { ticker: 'A.PA', exDate, ratio: 4, price: 25, at: at(exDate).toISOString() }); recordSplit(db, { ticker: 'A.PA', date: exDate, ratio: 4, source: 'live:yahoo-splits', at: at(exDate).toISOString() }); };
  const pay = (exDate, updated, source = 'live:yahoo-dividends') => db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES ('d', 'A.PA', 2026, 'x', 0.5, 'EUR', ?, 'unknown', ?, ?, ?)").run(exDate, source, updated, updated);
  return { db, split, pay, due: () => dueDividends(db, pf, '2026-06-30').map((d) => [d.quantity, d.payments[0].amount]) };
}

test('A dividend of the day of the split is paid on the new shares; the day before it, on the old ones, with the amount of that day', (t) => {
  const same = holding(t); same.split('2026-06-10'); same.pay('2026-06-10', '2026-06-10T19:00:00Z'); assert.deepEqual(same.due(), [[40, 0.5]]);
  const eve = holding(t); eve.split('2026-06-11'); eve.pay('2026-06-10', '2026-06-11T19:00:00Z'); assert.deepEqual(eve.due(), [[10, 2]], 'Yahoo had already divided 2 by 4, on the very day of the split');
  const before = holding(t); before.split('2026-06-11'); before.pay('2026-06-10', '2026-06-10T19:00:00Z'); assert.deepEqual(before.due(), [[10, 0.5]], 'read before the split: not divided yet');
});

test('Shares sold before the ex-dividend day, or bought on that day, receive nothing', (t) => {
  const x = holding(t); x.pay('2026-06-09', '2026-06-09T19:00:00Z'); assert.deepEqual(x.due(), [], 'bought on the ex-dividend day'); x.db.prepare("UPDATE dividends SET ex_date = '2026-06-11'").run(); assert.deepEqual(x.due(), [[10, 0.5]]);
  const columns = x.db.prepare('PRAGMA table_info(paper_fills)').all().map((c) => c.name); const fill = x.db.prepare('SELECT * FROM paper_fills').get();
  x.db.prepare('PRAGMA foreign_keys = OFF').run(); x.db.prepare(`INSERT INTO paper_fills (${columns.join()}) VALUES (${columns.map(() => '?').join()})`).run(...columns.map((c) => ({ ...fill, id: 'sold', order_id: 'sold', side: 'sell', session_date: '2026-06-10' })[c])); assert.deepEqual(x.due(), []);
});

test('One share is paid too, and a dividend already credited says nothing of the next one', (t) => {
  const x = holding(t); x.pay('2026-06-10', '2026-06-10T19:00:00Z'); const add = x.db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, 'A.PA', 2026, ?, ?, 'EUR', '2026-06-11', 'unknown', ?, 'x', 'x')");
  addBar(x.db, 'A.PA', '2026-06-10', { close: 100 }); processPortfolio(x.db, { now: new Date('2026-06-10T19:30:00Z') }); assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM paper_dividends').get().n, 1); assert.deepEqual(x.due(), []);
  add.run('n1', 'x', 1, 'live:yahoo-dividends'); add.run('n2', 'y', 2, 'eodhd:dividends'); const [held] = dueDividends(x.db, x.db.prepare('SELECT * FROM paper_portfolios').get(), '2026-06-30'); assert.deepEqual([held.ex_date, held.reason, held.payments], ['2026-06-11', 'sources_disagree', []]);
  x.db.prepare("DELETE FROM dividends WHERE id = 'n2'").run(); x.db.prepare('UPDATE paper_fills SET quantity = 1').run(); assert.deepEqual(x.due(), [[1, 1]]);
});
