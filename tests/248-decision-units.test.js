import test from 'node:test';
import assert from 'node:assert/strict';
import { computeIntelligence } from '../src/engine/intelligence/engine.js';
import { priceInSharesOfForecast, recordSplit } from '../src/engine/stockSplits.js';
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

const forecastOf = (db, price, issuedAt) => db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, target_date, horizon, p10, p50, p90, reference_price, expected_return_pct, confidence,
    scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, status, source, created, updated)
    VALUES ('f', 'SPLIT.PA', ?, '2027-02-10', '3M', ?, ?, ?, ?, 5, 50, '[]', '[]', '[]', '{}', '[]', 'open', 'fixture:forecast', 'x', 'x')`).run(issuedAt, price * 0.9, price * 1.05, price * 1.2, price);
const central = (db) => decision(db).scenarios.find((scenario) => scenario.id === 'central').gross_pct;

test('Decision center: a forecast made before a split was recorded is compared in the shares of today', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'SPLIT.PA');
  const price = addSeries(db, 'SPLIT.PA', DAYS);
  forecastOf(db, price * 10, `${DAYS.at(-2)}T18:05:00Z`);
  assert.equal(central(db), 950, 'without a recorded split, nothing says that the shares changed');
  // Recording a split rewrites every past price: the day it takes effect may come before the forecast, or after the last price.
  for (const [exDate, issued, why] of [[DAYS.at(-1), DAYS.at(-2), 'the day before'], [DAYS.at(-3), DAYS.at(-2), 'announced late'], ['2026-11-30', DAYS.at(-1), 'the last price is older than the split']]) {
    db.exec("DELETE FROM stock_splits; DELETE FROM forecasts");
    forecastOf(db, price * 10, `${issued}T18:05:00Z`);
    recordSplit(db, { ticker: 'SPLIT.PA', date: exDate, ratio: 10, source: 'fixture:split', at: NOW.toISOString() });
    assert.equal(central(db), 5, why);
  }
  assert.equal(db.prepare("SELECT p50 FROM forecasts WHERE id = 'f'").get().p50, price * 10.5, 'the published forecast is not rewritten');
  db.exec('DELETE FROM forecasts');
  forecastOf(db, price, new Date(NOW.getTime() + 60_000).toISOString());
  assert.equal(central(db), 5, 'made after the record: already in the shares of today');
  // The same rule judges a forecast at its term: the split took effect the day before it was made, and was recorded the day after.
  const judged = (issued) => priceInSharesOfForecast(db, { ticker: 'SPLIT.PA', issued_at: issued }, 12);
  assert.deepEqual([judged(`${DAYS.at(-1)}T18:05:00Z`), judged(new Date(NOW.getTime() + 60_000).toISOString())], [120, 12]);
});
