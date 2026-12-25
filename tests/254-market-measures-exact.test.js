import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseTax } from '../src/engine/purchaseTax.js';
import { annualVolatilityPct, correlation, dataAgeSessions, loadBars, marketFacts, returnsOf } from '../src/risk/marketFacts.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/**
 * The volatility and the correlation can forbid a purchase, and no test noticed a change of their formula. The expected values below were computed apart, with pandas:
 * `returns.tail(60).std() * sqrt(252) * 100` and `a.tail(120).corr(b.tail(120))`, on the same prices.
 */
const DAYS = sessions(130, '2026-11-27');
const prices = (step, period) => DAYS.reduce((out, _, i) => [...out, i === 0 ? 100 : Number((out[i - 1] * (1 + (((i * step) % period) - (period - 1) / 2) / 1_000)).toFixed(4))], []);
const A = prices(7, 23);
const B = prices(11, 29);
const returns = (closes) => returnsOf(closes.map((close, i) => ({ date: DAYS[i], close })));
const near = (seen, expected, why) => assert.ok(Math.abs(seen - expected) < 1e-9, `${why}: ${seen}, expected ${expected}`);

test('Volatility: the sample deviation of the last returns, over a year, in percent', () => {
  near(A.at(-1), 100.3172, 'same prices');
  near(annualVolatilityPct(returns(A)), 10.581328555919425, 'sixty sessions');
  near(annualVolatilityPct(returns(A), 40), 10.663769117367254, 'forty');
  near(annualVolatilityPct(returns(A), 20), 10.78630141048905, 'twenty');
  near(annualVolatilityPct(returns(A).slice(0, 45)), 10.43257058017988, 'forty-five returns are enough for a window of sixty');
  assert.deepEqual([annualVolatilityPct(returns(A).slice(0, 39)), annualVolatilityPct(returns(A).slice(0, 19), 20)], [null, null]);
  assert.ok(annualVolatilityPct(returns(A).slice(0, 40)) > 0 && annualVolatilityPct(returns(A).slice(0, 20), 20) > 0);
});

test('Correlation: on the days that both stocks have, and never on fewer than sixty', () => {
  near(correlation(returns(A).slice(-120), returns(B).slice(-120)), -0.030630548696993293, 'a hundred and twenty sessions');
  near(correlation(returns(A).slice(0, 60), returns(B)), -0.001058162094279775, 'the sixty days in common');
  assert.equal(correlation(returns(A).slice(0, 59), returns(B)), null);
  near(correlation(returns(A), returns(A)), 1, 'itself');
  near(correlation(returns(A), returns(A).map((r) => ({ ...r, value: -2 * r.value + 1 }))), -1, 'its opposite');
  const still = returns(A).map((r) => ({ ...r, value: 0 }));
  assert.deepEqual([correlation(returns(A), still), correlation(still, returns(A))], [null, null], 'a price that does not move resembles nothing');
});

test('Market facts: the last price, its move, the median turnover of twenty sessions, and the windows of each measure', (t) => {
  const db = freshDb(); t.after(() => db.close());
  for (const ticker of ['A.PA', 'B.PA']) addCompany(db, ticker);
  DAYS.forEach((date, i) => { addBar(db, 'A.PA', date, { close: A[i], volume: 1000 + ((i * 37) % 50) * 10 }); addBar(db, 'B.PA', date, { close: B[i] }); });
  const facts = marketFacts(db, 'A.PA', { now: new Date(`${DAYS.at(-1)}T20:00:00Z`), heldTickers: ['B.PA', 'A.PA'] });
  assert.deepEqual([facts.price, facts.price_date, facts.history_sessions, facts.source_ok], [100.3172, DAYS.at(-1), 130, true]);
  near(facts.last_move_pct, -0.499993552949618, 'move');
  near(facts.median_turnover, 123961.26550000001, 'turnover');
  near(facts.annual_volatility_pct, 10.581328555919425, 'volatility');
  assert.deepEqual([facts.max_correlation.ticker, facts.unmeasured_correlations], ['B.PA', []]);
  near(facts.max_correlation.value, -0.030630548696993293, 'correlation');
  assert.deepEqual([loadBars(db, 'A.PA', { asOf: DAYS.at(-1), limit: 3 }).map((bar) => bar.close), loadBars(db, 'A.PA', { asOf: DAYS[1] }).length], [A.slice(-3), 2]);
});

test('Median turnover: fifteen sessions at least, and a session without volume counts for nothing traded', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA');
  const measured = (volumes) => { db.exec('DELETE FROM quotes_daily'); volumes.forEach((volume, i) => addBar(db, 'A.PA', DAYS[i], { close: 10, volume })); return marketFacts(db, 'A.PA', { now: new Date(`${DAYS[volumes.length - 1]}T20:00:00Z`) }).median_turnover; };
  assert.equal(measured(Array(14).fill(100)), null);
  assert.equal(measured(Array(15).fill(100)), 1_000);
  assert.equal(measured([...Array(8).fill(null), ...Array(7).fill(100)]), 0);
  assert.equal(measured([...Array(7).fill(0), ...Array(8).fill(1)]), 10);
});

test('Age of the prices: the session of the day only counts once it is over', () => {
  assert.deepEqual([['2026-11-27', '2026-11-27'], ['2026-11-26', '2026-11-27'], ['2026-11-25', '2026-11-27'], ['2026-11-26', '2026-11-30'], ['2026-11-27', '2026-11-30'], ['2026-11-27', '2026-12-01']].map(([last, today]) => dataAgeSessions('A.PA', last, today)), [0, 0, 1, 1, 0, 1]);
  assert.equal(dataAgeSessions('A.PA', null, '2026-11-27'), null);
});

test('Purchase tax: an earlier day than the first list and rate known takes the oldest ones, never nothing', () => {
  const listed = (date) => purchaseTax({ ticker: 'MC.PA', isin: 'FR0000121014' }, date);
  assert.deepEqual(['2010-01-04', '2025-04-01', '2026-06-01', '2031-01-02'].map((date) => [listed(date).bps, listed(date).status]), [[20, 'listed'], [40, 'listed'], [40, 'listed'], [40, 'listed']]);
  assert.deepEqual(['2025-12-31', '2026-01-01'].map((date) => purchaseTax({ ticker: 'ENI.MI' }, date)), [10, 20].map((bps) => ({ country: 'IT', bps, status: 'assumed' })));
});
