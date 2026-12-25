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

test('Decision center: a forecast is compared in the shares of today, whatever the moment of the split', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'SPLIT.PA');
  const price = addSeries(db, 'SPLIT.PA', DAYS);
  const [evening, live] = ['T18:05:00Z', 'T10:00:00Z'];
  forecastOf(db, price * 10, `${DAYS.at(-2)}${evening}`);
  assert.equal(central(db), 950, 'without a recorded split, nothing says that the shares changed');
  // [ratio, day of the split, moment of the forecast, its reference price in shares of today, what happened]
  for (const [ratio, exDate, issuedAt, shares, why] of [
    [10, DAYS.at(-1), DAYS.at(-2) + evening, 10, 'the evening before'],
    [10, '2026-11-30', DAYS.at(-1) + evening, 10, 'the last price is older than the split'],
    [10, DAYS.at(-3), DAYS.at(-2) + evening, 10, 'made on stored prices, before the provider announced the split'],
    [10, DAYS.at(-1), DAYS.at(-1) + live, 1, 'made on a live price, on the day of the split'],
    [0.1, DAYS.at(-1), DAYS.at(-1) + live, 1, 'the same for a reverse split'],
    [0.1, DAYS.at(-1), DAYS.at(-2) + evening, 0.1, 'a reverse split, the evening before'],
    [1.1, DAYS.at(-1), DAYS.at(-1) + live, 1, 'one free share for ten, live price'],
    [1.1, DAYS.at(-3), DAYS.at(-2) + evening, 1.1, 'one free share for ten, stored prices'],
    [100, DAYS.at(-1), DAYS.at(-1) + live, 100, 'a history that moved from pence to pounds'],
  ]) {
    db.exec('DELETE FROM stock_splits; DELETE FROM forecasts');
    forecastOf(db, price * shares, issuedAt);
    recordSplit(db, { ticker: 'SPLIT.PA', date: exDate, ratio, source: 'fixture:split', at: `${DAYS.at(-1)}T17:45:00Z` });
    // The evening forecast of the last day comes after the record: the split of the 30th is recorded later.
    if (exDate === '2026-11-30') db.prepare('UPDATE stock_splits SET detected_at = ?').run(NOW.toISOString());
    assert.equal(Math.round(central(db) * 100) / 100, 5, why);
    assert.equal(db.prepare('SELECT p50 FROM forecasts').get().p50, price * shares * 1.05, 'the published forecast is not rewritten');
  }
  db.exec('DELETE FROM forecasts');
  forecastOf(db, price, new Date(NOW.getTime() + 60_000).toISOString());
  assert.equal(central(db), 5, 'made after the record: already in the shares of today');
});

test('Judgement: the price of the term is brought into the shares of the forecast by the same rule', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'SPLIT.PA');
  const price = addSeries(db, 'SPLIT.PA', DAYS);
  recordSplit(db, { ticker: 'SPLIT.PA', date: DAYS.at(-1), ratio: 10, source: 'fixture:split', at: `${DAYS.at(-1)}T17:45:00Z` });
  recordSplit(db, { ticker: 'SPLIT.PA', date: DAYS.at(-9), ratio: 3, source: 'fixture:split', at: `${DAYS.at(-9)}T17:45:00Z` });
  const judged = (issued, reference) => priceInSharesOfForecast(db, { ticker: 'SPLIT.PA', issued_at: issued, reference_price: reference }, 12);
  assert.equal(judged(`${DAYS.at(-1)}T10:00:00Z`, price), 12, 'live price on the day of the split');
  assert.equal(judged(`${DAYS.at(-1)}T10:00:00Z`, price * 10), 120, 'stored price on the day of the split');
  assert.equal(judged(`${DAYS.at(-2)}T18:05:00Z`, price * 10), 120, 'between the two splits');
  assert.equal(judged(`${DAYS.at(-12)}T18:05:00Z`, price * 30), 360, 'before both');
  assert.equal(judged(`${DAYS.at(-1)}T18:05:00Z`, price), 12, 'after both');
});
