import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY } from '../src/risk/policy.js';
import { evaluateOrder } from '../src/risk/engine.js';
import { marketFacts } from '../src/risk/marketFacts.js';
import { createPortfolio, submitOrder } from '../src/paper/engine.js';
import { addBar, addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

const NOW = new Date('2024-06-14T20:00:00Z');
const DAYS = sessions(300, '2024-06-14');
const facts = (o = {}) => ({ price: 50, sector: 'Industrie', history_sessions: 500, data_age_sessions: 0, median_turnover: 50_000_000, annual_volatility_pct: 20, max_correlation: null, unmeasured_correlations: [], last_move_pct: 1, source_ok: true, ...o });
const evaluate = (market) => evaluateOrder({
  policy: DEFAULT_POLICY, order: { ticker: 'A.PA', side: 'buy', quantity: 50 }, market: facts(market),
  portfolio: { protection: 'active', buys_today: 0, equity: 100_000, cash: 100_000, positions: [], pending: [] },
});
const correlationRow = (verdict) => verdict.checks.filter((c) => c.rule === 'correlation');

/** A and B move together, C moves alone, D has too few sessions to be compared with anything. */
function market() {
  const db = freshDb();
  const rand = rng(11); const common = DAYS.map(() => (rand() - 0.5) * 0.02);
  for (const [ticker, sector] of [['A.PA', 'S1'], ['B.PA', 'S2'], ['C.PA', 'S3'], ['D.PA', 'S4']]) addCompany(db, ticker, { sector });
  addSeries(db, 'A.PA', DAYS, { vol: 0.0005, seed: 1, market: common, beta: 1 });
  addSeries(db, 'B.PA', DAYS, { vol: 0.0005, seed: 2, market: common, beta: 1 });
  addSeries(db, 'C.PA', DAYS, { vol: 0.01, seed: 3 });
  for (const date of DAYS.slice(-30)) addBar(db, 'D.PA', date, { close: 50 + Number(date.slice(-2)) / 10 });
  return db;
}
const buy = (ticker, key) => ({ ticker, side: 'buy', quantity: 50, client_order_id: key });

test('Correlation: a holding that cannot be compared blocks the purchase, as every other missing measure', () => {
  const verdict = evaluate({ unmeasured_correlations: ['D.PA'] });
  assert.equal(verdict.allowed, false);
  assert.deepEqual(correlationRow(verdict), [{ rule: 'correlation', observed: null, limit: DEFAULT_POLICY.max_correlation, ok: false, missing: true }]);
});

test('Correlation: a measured excess is reported with its value, even when another holding is not measured', () => {
  const [row, ...others] = correlationRow(evaluate({ max_correlation: { ticker: 'B.PA', value: 0.95 }, unmeasured_correlations: ['D.PA'] }));
  assert.deepEqual([row.observed, row.ok, row.missing, others.length], [0.95, false, false, 0]);
});

test('Correlation: nothing held, nothing to compare, nothing blocked', () => {
  const verdict = evaluate({});
  assert.equal(verdict.allowed, true);
  assert.deepEqual(correlationRow(verdict), []);
});

test('Market facts: the holdings without enough common sessions are named, never dropped', () => {
  const db = market();
  const f = marketFacts(db, 'A.PA', { now: NOW, heldTickers: ['A.PA', 'C.PA', 'D.PA'] });
  assert.equal(f.max_correlation?.ticker, 'C.PA');
  assert.deepEqual(f.unmeasured_correlations, ['D.PA'], 'the stock itself is not compared with itself');
  assert.deepEqual(marketFacts(db, 'A.PA', { now: NOW }).unmeasured_correlations, []);
  db.close();
});

test('Simulated portfolio: a purchase still waiting for its session counts as a holding', () => {
  const db = market();
  createPortfolio(db, { initialCash: 100_000, now: NOW });
  const submit = (ticker) => submitOrder(db, buy(ticker, ticker), { actor: 'test', now: NOW }).order;
  assert.equal(submit('B.PA').status, 'accepted');
  const second = submit('A.PA');
  assert.deepEqual([second.status, second.reason], ['rejected', 'risk:correlation']);
  assert.equal(submit('C.PA').status, 'accepted', 'a stock that moves alone still passes');
  db.close();
});
