import test from 'node:test';
import assert from 'node:assert/strict';
import { computeIntelligence } from '../src/engine/intelligence/engine.js';
import { recordSplit } from '../src/engine/stockSplits.js';
import { addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const DAYS = sessions(300, '2026-11-27');
const NOW = new Date(`${DAYS.at(-1)}T20:00:00Z`);
const decision = (db) => computeIntelligence(db, { now: NOW }).decisions[0];

test('Decision center: the traded volume carries the currency of the stock', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'ACME', { currency: 'USD' });
  addSeries(db, 'ACME', DAYS);
  const evidence = decision(db).modules.flatMap((module) => module.evidence);
  assert.equal(evidence.find((item) => item.id === 'median_turnover').unit, 'USD');
});

test('Decision center: a forecast made before a split is compared in the shares of today', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'SPLIT.PA');
  const price = addSeries(db, 'SPLIT.PA', DAYS);
  // Made ten sessions ago, when one share was worth ten of today.
  db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, target_date, horizon, p10, p50, p90, reference_price, expected_return_pct, confidence, scenarios_json, drivers_json,
    invalidation_json, epistemic_json, sources_json, status, source, created, updated)
    VALUES ('f', 'SPLIT.PA', ?, '2027-02-10', '3M', ?, ?, ?, ?, 5, 50, '[]', '[]', '[]', '{}', '[]', 'open', 'fixture:forecast', 'x', 'x')`).run(`${DAYS.at(-11)}T18:05:00Z`, price * 9, price * 10.5, price * 12, price * 10);
  const central = () => decision(db).scenarios.find((scenario) => scenario.id === 'central').gross_pct;
  assert.equal(Math.round(central()), 950, 'without a recorded split, nothing says that the shares changed');
  recordSplit(db, { ticker: 'SPLIT.PA', date: DAYS.at(-5), ratio: 10, source: 'fixture:split', at: NOW.toISOString() });
  assert.equal(central(), 5);
  assert.equal(db.prepare("SELECT p50 FROM forecasts WHERE id = 'f'").get().p50, price * 10.5, 'the published forecast is not rewritten');
});
