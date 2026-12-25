import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAlerts, createAlertRule, listAlertEvents, validateRuleInput } from '../src/engine/alerts.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const DAY = '2026-12-10';
const OWNER = 'local-demo';
function setup(t, rule) {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'AIR.PA');
  createAlertRule(db, OWNER, { name: 'x', ticker: 'AIR.PA', ...rule });
  return { db, evaluate: () => evaluateAlerts(db, { asOf: DAY, now: new Date(`${DAY}T19:00:00Z`), allowDemoOwner: true }), events: () => listAlertEvents(db, OWNER).data };
}
const form4 = (db, { filing, index = 0, transaction, filed = DAY, owner = '1' }) => db.prepare(`INSERT INTO insider_transactions
  (transaction_index, instrument_type, cik, ticker, issuer_name, reporting_owner_cik, reporting_owner_name, transaction_date, filing_date, transaction_code, accession_number, filing_url, source, form_type)
  VALUES (?, 'non_derivative', '1', 'AIR.PA', 'Airbus', ?, 'Someone', ?, ?, 'P', ?, 'https://www.sec.gov/a', 'sec_edgar', '4')`).run(`n:${index}`, owner, transaction, filed, filing);

test('Late filing: the longest delay of a filing with several transactions, whatever their order', (t) => {
  for (const order of [['2026-10-31', '2026-11-30'], ['2026-11-30', '2026-10-31']]) {
    const { db, evaluate, events } = setup(t, { kind: 'disclosure_delay', params: { max_days: 5, scope: 'insider', window_days: 7 } });
    order.forEach((transaction, index) => form4(db, { filing: 'one', index, transaction }));
    evaluate();
    const [event] = events();
    assert.deepEqual([event.measured_value, event.details.count, event.details.late.map((l) => l.delay_days)], [40, 1, [40]], order.join(' then '));
  }
});

test('Rules: the smallest and the largest value of each parameter are accepted, the next ones are not', () => {
  const accepted = (kind, params, more = {}) => { try { return validateRuleInput({ name: 'x', kind, params, ...more }).params; } catch (err) { assert.equal(err.statusCode, 400); return null; } };
  const limits = [['price_change_pct', 'threshold_pct', 0.1, 100, { direction: 'up' }], ['volume_ratio', 'min_ratio', 1, 100, {}], ['volume_ratio', 'lookback', 5, 60, { min_ratio: 2 }], ['insider_filing', 'window_days', 1, 30, {}],
    ['political_transaction', 'window_days', 1, 60, {}], ['disclosure_delay', 'max_days', 1, 365, { scope: 'both' }], ['disclosure_delay', 'window_days', 1, 60, { max_days: 5, scope: 'both' }], ['dividend_event', 'horizon_days', 1, 90, {}],
    ['regulatory_publication', 'window_days', 1, 30, {}], ['insider_cluster', 'min_owners', 2, 20, {}], ['insider_cluster', 'window_days', 1, 90, { min_owners: 2 }], ['price_cross', 'level', 1e-6, 1e9, { direction: 'above' }]]; // a price level is that of one stock
  for (const [kind, name, least, most, more] of limits) {
    const whole = Number.isInteger(least) && name !== 'min_ratio';
    const seen = [whole ? least - 1 : least * 0.99, least, most, whole ? most + 1 : most * 1.001, String(least), null, NaN].map((value) => accepted(kind, { ...more, [name]: value }, kind === 'price_cross' ? { ticker: 'AIR.PA' } : {})?.[name] ?? 'refused');
    assert.deepEqual(seen, ['refused', least, most, 'refused', 'refused', 'refused', 'refused'], `${kind} ${name}`);
  }
  const usual = { volume_ratio: [{ min_ratio: 2 }, 'lookback', 20], insider_filing: [{}, 'window_days', 3], political_transaction: [{}, 'window_days', 7], disclosure_delay: [{ max_days: 5, scope: 'both' }, 'window_days', 7], dividend_event: [{}, 'horizon_days', 14], regulatory_publication: [{}, 'window_days', 3], insider_cluster: [{ min_owners: 2 }, 'window_days', 30] };
  for (const [kind, [params, name, value]] of Object.entries(usual)) assert.equal(accepted(kind, params)[name], value, `${kind} without ${name}`);
  assert.deepEqual([accepted('insider_filing', { codes: ['S', 'P', 'S'] }).codes, accepted('insider_filing', { codes: [] }), accepted('insider_filing', { codes: ['P', 'Z'] }), accepted('insider_filing', { codes: 'P' }), accepted('insider_filing', { codes: null }).codes], [['P', 'S'], null, null, null, null]);
  const codes = (count, code = 'X') => accepted('regulatory_publication', { type_codes: Array.from({ length: count }, (_, i) => `${code}${i}`) })?.type_codes.length ?? 'refused';
  assert.deepEqual([codes(0), codes(1), codes(20), codes(21), codes(1, 'X'.repeat(11)), codes(1, 'X'.repeat(12)), codes(1, 'é')], ['refused', 1, 20, 'refused', 1, 'refused', 'refused']);
  assert.deepEqual([1, 120, 121].map((length) => accepted('insider_filing', {}, { name: 'n'.repeat(length) }) !== null), [true, true, false]);
  for (const input of [null, [], 'x', { name: '  ', kind: 'insider_filing', params: {} }, { name: 'x', kind: 'other', params: {} }, { name: 'x', kind: 'insider_filing' }, { name: 'x', kind: 'insider_filing', params: [] }, { name: 'x', kind: 'insider_filing', params: {}, ticker: 'a b' }]) assert.throws(() => validateRuleInput(input), { statusCode: 400 });
  assert.throws(() => validateRuleInput({ name: 'x', kind: 'insider_filing', params: { codes: ['Z'] } }), /^Error: codes: non-empty subset of P, S, A, M, F, G\.$/);
});

test('Prices: a threshold reached is an alert, a hair under is not; crossing a level needs both sides', (t) => {
  const fires = (kind, params, previous, current, { volumes = [100, 100], date = DAY } = {}) => {
    const { db, evaluate, events } = setup(t, { kind, params });
    const bar = (day, close, volume) => { addBar(db, 'AIR.PA', day, { close, volume }); db.prepare("UPDATE quotes_daily SET close_verified_at = ?, close_verification = 'x' WHERE date = ?").run(`${day}T18:50:00.000Z`, day); };
    if (kind === 'volume_ratio') for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) bar(day, 10, volumes[0]);
    bar(kind === 'volume_ratio' ? '2026-12-07' : '2026-12-03', previous, volumes[0]); bar(date, current, volumes[1]);
    const report = evaluate();
    return report.skipped.stale_observation ? 'stale' : events().length === 1;
  };
  const change = (direction, ...prices) => fires('price_change_pct', { threshold_pct: 5, direction }, 100, ...prices);
  assert.deepEqual([change('up', 105), change('up', 104.99), change('up', 95), change('down', 95), change('down', 95.01), change('down', 105), change('either', 105), change('either', 95), change('either', 104.99), change('either', 95.01)], [true, false, false, true, false, false, true, true, false, false]);
  assert.equal(fires('price_change_pct', { threshold_pct: 1.1, direction: 'up' }, 100, 101.1), true, 'the rounding of a computer does not hide a threshold reached');
  const cross = (direction, previous, current) => fires('price_cross', { level: 50, direction }, previous, current);
  assert.deepEqual([cross('above', 49.99, 50), cross('above', 50, 51), cross('above', 49, 49.99), cross('below', 50, 49.99), cross('below', 49.99, 49), cross('below', 51, 50)], [true, false, false, true, false, false]);
  const volume = (usual, today) => fires('volume_ratio', { min_ratio: 2, lookback: 5 }, 10, 10, { volumes: [usual, today] });
  assert.deepEqual([volume(100, 200), volume(100, 199), volume(0, 200), volume(null, 200), volume(100, null)], [true, false, false, false, false]);
  assert.deepEqual([change('up', 105, { date: '2026-12-07' }), change('up', 105, { date: '2026-12-04' })], [true, 'stale'], 'three days old, then six');
});
