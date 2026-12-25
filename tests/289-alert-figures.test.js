import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAlerts, recordJobHealthEvents } from '../src/engine/alerts.js';
import { formatWebhookPayload } from '../src/engine/alertNotify.js';
import { alertFacts } from '../src/engine/alertText.js';
import { detachedDividend } from '../src/engine/dividends.js';
import { computeMarketSignals } from '../src/engine/marketSignals.js';
import { computeMovers } from '../src/engine/movers.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/**
 * The message of a price alert said "Market observation, not an explanation: no cause is attributed", without a figure. And a stock that goes ex-dividend falls by that much: Bolloré, 23 June
 * 2026, 26.6 % lower, was the first of the falls of the day, with nothing to say that 1.56 euro of 5.46 had been paid.
 */
const T = 'BOL.PA'; const DAY = '2026-06-23'; const days = sessions(30, DAY); const EVE = days.at(-2); const now = new Date(`${DAY}T20:00:00Z`);
function setup(t, { dividends = [[1.56, 'EUR', 'live:yahoo-dividends']], close = 4.01 } = {}) {
  const db = freshDb(); t.after(() => db.close()); db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, role, active, created) VALUES ('k', 'x', 'h', '[\"read:private\"]', 'owner', 1, 'x')").run(); addCompany(db, T);
  for (const d of days) { const c = d === DAY ? close : 5.46; addBar(db, T, d, { open: c, high: c * 1.01, low: c * 0.99, close: c, volume: d === DAY ? 3e6 : 1e6, source: 'quotes_history:yahoo-chart' }); }
  db.exec("UPDATE quotes_daily SET close_verified_at = date || 'T19:00:00.000Z', close_verification = 'Daily bar'");
  const add = db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, ?, 2026, ?, ?, ?, ?, ?, ?, 'x', '2026-06-23')");
  dividends.forEach(([amount, currency, source, exDate = DAY, status = 'unknown'], i) => add.run(`d${i}`, T, `l${i}`, amount, currency, exDate, status, source));
  const rule = (kind, params) => db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES (?, 'k', ?, ?, ?, ?, 1, 'x', 'x')").run(kind, kind, kind, T, JSON.stringify(params));
  const told = () => Object.fromEntries(evaluateAlerts(db, { asOf: DAY, now }).new_events.map((e) => [e.kind, formatWebhookPayload('discord', e).embeds[0]]));
  return { db, rule, told };
}
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 0.01, `${value} ≠ ${expected}`);

test('A message says what was measured, against what, and that a dividend explains the fall', (t) => {
  const s = setup(t); s.rule('price_change_pct', { threshold_pct: 5, direction: 'down' }); s.rule('price_cross', { level: 5, direction: 'below' }); s.rule('volume_ratio', { min_ratio: 2, lookback: 20 }); const told = s.told();
  assert.equal(told.price_change_pct.title, 'BOL.PA — Price change'); assert.equal(told.price_change_pct.description, '−26.56 %: 4.01 on 2026-06-23, after 5.46 on 2026-06-22. It went ex-dividend (1.56 EUR): +2.01 % without it. Threshold: 5 %.');
  assert.equal(told.price_cross.description, '4.01 on 2026-06-23, after 5.46 on 2026-06-22. It went ex-dividend (1.56 EUR): +2.01 % without it. Level: 5.');
  assert.equal(told.volume_ratio.description, 'Volume of 2026-06-23: 3 times the recent average, at a price of 4.01. Threshold: 2.');
});

test('Without a dividend, or when the sources do not agree, nothing is said about one', (t) => {
  const cases = { none: [], 'two amounts': [[1.56, 'EUR', 'live:yahoo-dividends'], [1.2, 'EUR', 'eodhd:dividends']], 'other currency': [[1.56, 'USD', 'live:yahoo-dividends']], cancelled: [[1.56, 'EUR', 'live:yahoo-dividends', DAY, 'cancelled']],
    estimated: [[1.56, 'EUR', 'live:yahoo-dividends', DAY, 'estimated']], 'the day before': [[1.56, 'EUR', 'live:yahoo-dividends', EVE]], demo: [[1.56, 'EUR', 'seed:demo']] };
  for (const [name, dividends] of Object.entries(cases)) { const s = setup(t, { dividends }); s.rule('price_change_pct', { threshold_pct: 5, direction: 'down' }); assert.equal(s.told().price_change_pct.description, '−26.56 %: 4.01 on 2026-06-23, after 5.46 on 2026-06-22. Threshold: 5 %.', name); }
});

test('Two sources that agree count once, two payments of one source are added', (t) => {
  near(detachedDividend(setup(t, { dividends: [[1.56, 'EUR', 'live:yahoo-dividends'], [1.56, 'EUR', 'eodhd:dividends']] }).db, T, EVE, DAY).amount, 1.56);
  near(detachedDividend(setup(t, { dividends: [[0.06, 'EUR', 'live:yahoo-dividends'], [1.5, 'EUR', 'live:yahoo-dividends']] }).db, T, EVE, DAY).amount, 1.56);
  assert.equal(detachedDividend(setup(t, { dividends: [[1, 'EUR', 'live:yahoo-dividends', days.at(-3)], [1, 'EUR', 'eodhd:dividends', days.at(-4)]] }).db, T, days.at(-6), DAY), null, 'one payment, dated differently by two sources');
  near(detachedDividend(setup(t, { dividends: [[1, 'EUR', 'live:yahoo-dividends', days.at(-3)], [0.5, 'EUR', 'live:yahoo-dividends', days.at(-4)]] }).db, T, days.at(-6), DAY).amount, 1.5);
  // After a later split, the stored prices are divided: only a source that divides its dividends too can be compared with them.
  const { db } = setup(t, { dividends: [[1.56, 'EUR', 'eodhd:dividends']] }); db.prepare("INSERT INTO stock_splits (ticker, ex_date, ratio, source, detected_at) VALUES (?, '2026-09-01', 2, 'x', 'x')").run(T); assert.equal(detachedDividend(db, T, EVE, DAY), null);
});

test('Largest moves and gaps: the same mark, and the ranking stays the one of the prices', (t) => {
  const { db } = setup(t); const [row] = computeMovers(db, { date: DAY }).losers; near(row.change_pct, -26.56); assert.equal(row.dividend.amount, 1.56); near(row.dividend.change_excluding_pct, 2.01);
  const [gap] = computeMarketSignals(db, { date: DAY }).largest_gaps; near(gap.gap_pct, -26.56); near(gap.dividend.change_excluding_pct, 2.01);
  assert.equal(computeMovers(setup(t, { dividends: [] }).db, { date: DAY }).losers[0].dividend, null);
});

test('Alerts on documents and jobs: who, what, when', () => {
  const tell = (kind, payload) => alertFacts({ kind, ticker: T, date: DAY, summary: 'note', payload: { note: 'Note.', ...payload } });
  assert.equal(tell('insider_filing', { owners: [{ name: 'A. Martin', title: 'CFO' }, { name: 'B. Lee', title: null }], owner_count: 2, codes: ['P', 'S'], filing_dates: { from: DAY, to: DAY }, transaction_dates: { from: '2026-06-18', to: '2026-06-19' } }), 'A. Martin (CFO); B. Lee. Filed on 2026-06-23, for transactions of 2026-06-18 to 2026-06-19, codes P, S. Note.');
  assert.match(tell('insider_cluster', { owners: Array.from({ length: 20 }, (_, i) => ({ name: `N${i}` })), owner_count: 30, codes: ['P'], filing_dates: { from: DAY, to: DAY }, transaction_dates: { from: DAY, to: DAY } }), /^N0; N1; N2; and 27 more\./, 'the event keeps twenty names of the thirty');
  assert.equal(tell('political_transaction', { disclosures: [{ person: 'C. Roy', transaction_type: 'purchase', transaction_date: '2026-06-01', amount_range: { min: 1000, max: 15000, currency: 'USD' } }], count: 1 }), 'C. Roy: purchase on 2026-06-01, 1000 to 15000 USD. Published on 2026-06-23. Note.');
  assert.equal(tell('regulatory_publication', { publications: ['a', 'b', 'c', 'd', 'e'].map((title) => ({ title })), count: 25 }), 'a; b; c; and 22 more. Published on 2026-06-23. Note.');
  assert.equal(tell('dividend_event', { amount: 1.56, currency: 'EUR', ex_date: DAY, days_until_ex: 4 }), '1.56 EUR, ex-dividend on 2026-06-23 (in 4 days). Note.');
  assert.equal(tell('dividend_event', { amount: null, sources: [{ source: 'x', amount: 1, currency: 'EUR' }, { source: 'y', amount: 2, currency: 'EUR' }], ex_date: DAY, days_until_ex: 4 }), 'x: 1 EUR; y: 2 EUR, ex-dividend on 2026-06-23 (in 4 days). Note.');
  assert.equal(tell('disclosure_delay', { late: [{ who: 'C. Roy', delay_days: 60 }], count: 1 }), 'C. Roy: 60 days. Filed on 2026-06-23. Note.');
  assert.match(tell('price_cross', { measured: 1.2349, threshold: 1.235, close: 1.2349, previous_close: 1.2361, previous_date: EVE }), /^1\.2349 on .* after 1\.2361 on .* Level: 1\.235\.$/);
  assert.equal(tell('forecast_band_exit', { measured: 4.01, close: 4.01, forecast: { side: 'below', horizon: '3M', p10: 4.5, p90: 6.1 } }), '4.01 on 2026-06-23, below the interval of the 3M forecast (4.5 to 6.1). Note.');
  assert.equal(alertFacts({ kind: 'insider_filing', summary: 'An older event', payload: {} }), 'An older event'); assert.equal(alertFacts({ kind: 'volume_ratio' }), 'Event detected.'); assert.equal(alertFacts({ kind: 'price_cross', payload: { measured: 4.01, threshold: 5 } }), 'Measured 4.01, threshold 5.');
  const db = freshDb(); db.exec("INSERT INTO api_keys (id, name, key_hash, scopes_json, role, active, created) VALUES ('k', 'x', 'h', '[]', 'owner', 1, 'x'); INSERT INTO alert_rules (id, owner_key_id, name, kind, params_json, active, created_at, updated_at) VALUES ('j', 'k', 'j', 'job_health', '{}', 1, 'x', 'x')");
  const [job] = recordJobHealthEvents(db, { job: 'vault_sync', status: 'failed', error: 'The folder cannot be reached' }, { now }).new_events; assert.equal(alertFacts(job), 'Job vault_sync: failed — The folder cannot be reached'); db.close();
});

test('Slack: a title that comes from a document cannot call a whole channel', () => {
  const { text } = formatWebhookPayload('slack', { kind: 'regulatory_publication', ticker: T, date: DAY, payload: { publications: [{ title: '<!channel> R&D <https://x.y|here>' }], note: 'Note.' } });
  assert.equal(text, '*[AEGIS] BOL.PA — AMF publication*\n&lt;!channel&gt; R&amp;D &lt;https://x.y|here&gt;. Published on 2026-06-23. Note.');
});

test('Discord: a title cannot hide where a link leads', () => {
  const { embeds: [{ description }] } = formatWebhookPayload('discord', { kind: 'regulatory_publication', ticker: T, date: DAY, payload: { publications: [{ title: 'Read [the notice](https://x.y)' }], note: 'Note.' } }); assert.equal(description, 'Read [the notice] (https://x.y). Published on 2026-06-23. Note.');
});

test('Numbers of the messages: four decimals below 100, two from 100 on, a sign, a dash of doubt, and three names at most', () => {
  const move = (change, close) => alertFacts({ kind: 'price_change_pct', date: DAY, payload: { change_pct: change, close, previous_close: 99.98765, previous_date: EVE, threshold: 5 } });
  assert.match(move(1.234, 100.456), /^\+1\.23 %: 100\.46 on .*after 99\.9877 on/); assert.match(move(-1.5, 100), /^−1\.50 %: 100 on/); assert.match(move(0, 1.23456), /^0\.00 %: 1\.2346 on/); assert.equal(move(NaN, null), 'Event detected.', 'a figure that is not one is not written');
  assert.match(move(0.5, -100.456), /-100\.46 on/);
  const filing = (n, count) => alertFacts({ kind: 'insider_filing', date: DAY, payload: { owners: Array.from({ length: n }, (_, i) => ({ name: `N${i}`, title: i ? null : 'CEO' })), owner_count: count, filing_dates: { from: EVE, to: DAY }, transaction_dates: { from: EVE, to: EVE }, codes: ['P'], note: 'x' } });
  assert.match(filing(3), /^N0 \(CEO\); N1; N2\. Filed on 2026-06-22 to 2026-06-23, for transactions of 2026-06-22, codes P/); assert.match(filing(4), /^N0 \(CEO\); N1; N2; and 1 more\./); assert.match(filing(3, 25), /N2; and 22 more\./);
  const range = (amount) => alertFacts({ kind: 'political_transaction', date: DAY, payload: { disclosures: [{ person: 'P', amount_range: amount }], count: 1, note: 'x' } });
  assert.match(range({}), /amount not given/); assert.match(range(undefined), /amount not given/); assert.match(range({ min: 1000, currency: 'USD' }), /1000 to \? USD/); assert.match(range({ max: 15000 }), /\? to 15000\./); assert.match(range({ min: 1, max: 2 }), /1 to 2\./);
});
