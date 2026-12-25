import test from 'node:test';
import assert from 'node:assert/strict';
import { epsOfTwelveMonths } from '../src/engine/dividends.js';
import { sharesSince } from '../src/engine/stockSplits.js';
import { persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { persistWholeHistory } from '../src/ingestion/restatement.js';
import { addCompany, freshDb, sessions } from './helpers/market-fixture.js';

const DAYS = sessions(300, '2026-11-27');
const bars = (days) => days.map((date) => ({ ticker: 'NVDA', date, open: 10, high: 10.1, low: 9.9, close: 10, volume: 1e6, source: 'quotes_history:yahoo-chart' }));
const whole = { provider: 'yahoo', bars: bars(DAYS), splits: [{ date: '2021-07-20', ratio: 4 }, { date: '2026-06-10', ratio: 10 }] };
const evening = (day) => new Date(`${day}T18:00:00Z`);
const recorded = (db) => db.prepare('SELECT ex_date, ratio, source FROM stock_splits ORDER BY ex_date').all().map((row) => Object.values(row));

function followed(t) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'NVDA', { currency: 'USD' });
  return db;
}

test('First history: earnings published before a split are brought into the shares of the prices', (t) => {
  const db = followed(t);
  db.prepare("INSERT INTO earnings (id, ticker, period, date_publication, eps, source, created, updated) VALUES ('e', 'NVDA', '2026-FY', '2026-02-21', 11.93, 'sec_edgar:companyfacts:USD', 'x', 'x')").run();
  assert.equal(epsOfTwelveMonths(db, 'NVDA', '2026-11-27').value, 11.93);
  persistWholeHistory(db, 'NVDA', whole, { now: evening(DAYS.at(-1)) });
  assert.deepEqual(recorded(db), [['2021-07-20', 4, 'earlier:yahoo'], ['2026-06-10', 10, 'earlier:yahoo']]);
  assert.equal(Number(epsOfTwelveMonths(db, 'NVDA', '2026-11-27').value.toFixed(6)), 1.193);
  persistWholeHistory(db, 'NVDA', whole, { now: evening(DAYS.at(-1)) });
  assert.equal(recorded(db).length, 2, 'once');
});

test('A stock already followed: only the splits that came before its first stored price', (t) => {
  const db = followed(t);
  const day = DAYS.find((date) => date >= '2026-03-02');
  persistQuoteHistory(db, bars(DAYS.filter((date) => date <= day)), { now: evening(day) });
  const forecast = { ticker: 'NVDA', issued_at: `${day}T18:05:00Z`, reference_price: 100 };
  persistWholeHistory(db, 'NVDA', whole, { now: evening(DAYS.at(-1)) });
  assert.deepEqual(recorded(db), [['2021-07-20', 4, 'earlier:yahoo']], 'the split of June belongs to the restatement, which also corrects the portfolio');
  assert.equal(sharesSince(db, forecast), 1, 'a forecast is not touched by it');
});
