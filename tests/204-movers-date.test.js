import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMovers } from '../src/engine/movers.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

/** A market of `size` stocks with prices on the 21st and the 22nd, each one 1 % higher. */
function market(size, { country } = {}) {
  const db = freshDb();
  for (let i = 0; i < size; i += 1) {
    const ticker = `S${String(i).padStart(3, '0')}.PA`;
    addCompany(db, ticker, country ? { country } : {});
    addBar(db, ticker, '2026-12-21', { close: 100 });
    addBar(db, ticker, '2026-12-22', { close: 101 + i / 100 });
  }
  return db;
}

test('Movers: one stock ahead of the others does not empty the page', () => {
  // 24 December 2026, real installation: 1 stock out of 527 had its price of the 23rd, and the page said "0 comparable".
  const db = market(50);
  addBar(db, 'S007.PA', '2026-12-23', { close: 150 });
  const r = computeMovers(db, { date: '2026-12-24', limit: 100 });
  assert.deepEqual([r.as_of, r.coverage.comparable, r.more_recent], ['2026-12-22', 50, 1]);
  assert.equal(r.gainers.find((g) => g.ticker === 'S007.PA').change_pct.toFixed(6), '1.070000', 'compared at the common date');
  assert.equal(r.gainers[0].ticker, 'S049.PA');
});

test('Movers: during the day, the price of the followed stocks does not hide the rest of the market', () => {
  const db = market(50);
  for (let i = 0; i < 8; i += 1) addBar(db, `S00${i}.PA`, '2026-12-23', { close: 90 });
  assert.deepEqual([computeMovers(db, { date: '2026-12-23' }).coverage.comparable, computeMovers(db, { date: '2026-12-23' }).losers.length], [50, 0]);
});

test('Movers: the new session is taken as soon as half of the stocks have it; a stock that stopped long ago changes nothing', () => {
  const db = market(10);
  addCompany(db, 'OLD.PA');
  addBar(db, 'OLD.PA', '2020-01-06', { close: 5 });
  for (let i = 0; i < 5; i += 1) addBar(db, `S00${i}.PA`, '2026-12-23', { close: 90 });
  assert.equal(computeMovers(db, { date: '2026-12-23' }).as_of, '2026-12-22');
  addBar(db, 'S005.PA', '2026-12-23', { close: 90 });
  const r = computeMovers(db, { date: '2026-12-23' });
  assert.deepEqual([r.as_of, r.coverage.comparable, r.more_recent], ['2026-12-23', 6, 0]);
  assert.deepEqual([computeMovers(freshDb(), { date: '2026-12-23' }).as_of, computeMovers(freshDb(), { date: '2026-12-23' }).more_recent], [null, 0]);
});
