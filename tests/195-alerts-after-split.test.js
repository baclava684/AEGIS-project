import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertRule, evaluateAlerts, listAlertRules } from '../src/engine/alerts.js';
import { measureRestatement, persistRestatedHistory } from '../src/ingestion/restatement.js';
import { persistQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { addCompany, freshDb, sessions } from './helpers/market-fixture.js';

const T = 'A.PA'; const DAYS = sessions(60, '2026-12-22'); const SPLIT = DAYS.at(-20); const at = (date) => new Date(`${date}T19:30:00Z`);
/** In the shares of the start: 360, then a real fall below 300 ten sessions after the split. */
const value = (date) => (DAYS.indexOf(date) >= DAYS.length - 10 ? 290 : 360) + (DAYS.indexOf(date) % 5) / 10;
const history = (today, ratio) => ({ provider: 'yahoo', splits: today >= SPLIT ? [{ date: SPLIT, ratio }] : [], bars: DAYS.filter((date) => date <= today).map((date) => { const close = value(date) / (today >= SPLIT ? ratio : 1); return { ticker: T, date, open: close, high: close * 1.01, low: close * 0.99, close, volume: 1e6, adj_close: close, source: 'quotes_history:yahoo-chart' }; }) });
const collect = (db, today, ratio = 4) => { const answer = history(today, ratio); const change = measureRestatement(db, T, answer.bars.slice(-22)); return change ? persistRestatedHistory(db, T, answer, change, { now: at(today) }) : persistQuoteHistory(db, answer.bars, { now: at(today) }); };
function setup() { const db = freshDb(); addCompany(db, T); addCompany(db, 'B.PA'); db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES ('k', 'k', 'h', '[]', 1, 'x')").run(); return db; }
const rule = (db, level, direction, when, ticker = T) => createAlertRule(db, 'k', { name: `${direction} ${level}`, kind: 'price_cross', ticker, params: { level, direction } }, { now: at(when) });
const params = (db) => Object.fromEntries(listAlertRules(db, 'k').map((r) => [r.name, r.params]));

test('"Below 300" still rings after a split of 4 for 1, and only when the stock really falls', () => {
  const db = setup(); const start = DAYS.at(-30); collect(db, start); rule(db, 300, 'below', start); rule(db, 400, 'above', start); const rung = [];
  for (const today of DAYS.filter((date) => date > start)) { for (const event of evaluateAlerts(db, { asOf: today, now: new Date(`${today}T08:05:00Z`) }).new_events) rung.push([event.date, event.payload.measured, event.payload.threshold]); collect(db, today); }
  assert.deepEqual(rung, [[DAYS.at(-10), value(DAYS.at(-10)) / 4, 75]]);
  assert.deepEqual(params(db), { 'below 300': { level: 75, direction: 'below', typed_level: 300, split_date: SPLIT }, 'above 400': { level: 100, direction: 'above', typed_level: 400, split_date: SPLIT } });
});

test('A rule typed after the split, or on another stock, is not changed; a second split keeps what the user typed', () => {
  const db = setup(); const before = DAYS.at(-21); collect(db, before); rule(db, 300, 'below', before); rule(db, 80, 'above', SPLIT); rule(db, 300, 'above', before, 'B.PA'); collect(db, SPLIT);
  const now = params(db); assert.equal(now['below 300'].level, 75); assert.deepEqual([now['above 80'], now['above 300']], [{ level: 80, direction: 'above' }, { level: 300, direction: 'above' }]);
  const next = history(DAYS.at(-19), 4); const second = { ...next, splits: [{ date: SPLIT, ratio: 4 }, { date: DAYS.at(-19), ratio: 3 }], bars: next.bars.map((bar) => ({ ...bar, close: bar.close / 3 })) }; persistRestatedHistory(db, T, second, measureRestatement(db, T, second.bars), { now: at(DAYS.at(-19)) });
  assert.deepEqual(params(db)['below 300'], { level: 25, direction: 'below', typed_level: 300, split_date: DAYS.at(-19) }); assert.ok(Math.abs(params(db)['above 80'].level - 26.666667) < 1e-9);
});

test('The band of a forecast made before the split is compared in its own shares', () => {
  const db = setup(); const start = DAYS.at(-30); collect(db, start); createAlertRule(db, 'k', { name: 'band', kind: 'forecast_band_exit', ticker: T, params: { side: 'either' } }, { now: at(start) });
  const row = { id: 'f', ticker: T, issued_at: `${start}T18:00:00.000Z`, horizon: '3M', target_date: '2027-03-01', reference_price: 360, p10: 320, p50: 361, p90: 410, expected_return_pct: 1, confidence: 0.6, scenarios_json: '[]', drivers_json: '[]', invalidation_json: '[]', epistemic_json: '{}', sources_json: '[]', source: 'test', created: 'x', updated: 'x' };
  db.prepare(`INSERT INTO forecasts (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)); const rung = [];
  for (const today of DAYS.filter((date) => date > start)) { for (const event of evaluateAlerts(db, { asOf: today, now: new Date(`${today}T08:05:00Z`) }).new_events) rung.push([event.date, Math.round(event.payload.measured), event.payload.threshold]); collect(db, today); }
  assert.deepEqual(rung, [[DAYS.at(-10), 290, 320]], 'on the day of the real fall, not on the day of the split');
});
