import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertRule, evaluateAlerts, listAlertEvents, markAlertEventsRead, separateFilers } from '../src/engine/alerts.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const OWNER = 'local-demo';
const DAY = '2026-12-10';

function setup(rule) {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  db.prepare('UPDATE companies SET watchlist = 1').run();
  createAlertRule(db, OWNER, { name: 'rule', ticker: 'AIR.PA', ...rule });
  let hour = 8;
  const evaluate = (asOf = DAY) => evaluateAlerts(db, { asOf, now: new Date(`${asOf}T${String(hour++).padStart(2, '0')}:00:00Z`), allowDemoOwner: true });
  const events = () => listAlertEvents(db, OWNER).data;
  return { db, evaluate, events };
}
const publish = (db, id, title) => db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, type_label_fr, published_date, published_at_raw,
  document_url, licence, retrieved_at, created, updated) VALUES (?, 'amf_info_financiere', 'AIR.PA', 'Airbus', ?, 'X', 'Avis', ?, ?, 'https://example.org/a.pdf', 'open', ?, ?, ?)`)
  .run(id, title, DAY, `${DAY}T08:00:00`, DAY, DAY, DAY);
const form4 = (db, { filing, owner, transaction = '2026-12-09', filed = DAY, type = '4', timeliness = null }) => db.prepare(`INSERT INTO insider_transactions
  (transaction_index, instrument_type, cik, ticker, issuer_name, reporting_owner_cik, reporting_owner_name, transaction_date, filing_date, transaction_code, accession_number, filing_url, source,
   form_type, transaction_timeliness) VALUES ('n:0', 'non_derivative', '1', 'AIR.PA', 'Airbus', ?, ?, ?, ?, 'P', ?, 'https://www.sec.gov/a', 'sec_edgar', ?, ?)`)
  .run(owner, `Filer ${owner}`, transaction, filed, filing, type, timeliness);

test('Alerts: a second publication of the same day completes the alert, which is unread and sent again', () => {
  const { db, evaluate, events } = setup({ kind: 'regulatory_publication', params: { window_days: 7 } });
  publish(db, 'morning', 'Voting rights');
  assert.equal(evaluate().new_events.length, 1);
  const [{ id }] = events();
  markAlertEventsRead(db, OWNER, { ids: [id] });
  assert.deepEqual([evaluate().triggered, events()[0].read_at !== null], [0, true], 'nothing new: it stays read');

  publish(db, 'evening', 'Profit warning');
  const report = evaluate();
  assert.deepEqual([report.triggered, report.new_events[0].id, report.new_events[0].payload.count], [1, id, 2]);
  assert.equal(events().length, 1, 'one alert for the day');
  assert.deepEqual([events()[0].read_at, events()[0].measured_value, events()[0].details.publications.map((p) => p.title)], [null, 2, ['Profit warning', 'Voting rights']]);
  assert.equal(evaluate().triggered, 0);
});

test('Alerts: the same for the filings of insiders', () => {
  const { db, evaluate, events } = setup({ kind: 'insider_filing', params: { window_days: 7 } });
  form4(db, { filing: 'a', owner: '1' });
  evaluate();
  form4(db, { filing: 'b', owner: '2' });
  assert.equal(evaluate().triggered, 1);
  assert.deepEqual([events().length, events()[0].details.accession_count], [1, 2]);
});

test('Alerts: a correction does not make a filing late, unless the filer says so', () => {
  const { db, evaluate, events } = setup({ kind: 'disclosure_delay', params: { max_days: 5, scope: 'insider', window_days: 60 } });
  form4(db, { filing: 'first', owner: '1', transaction: '2026-10-20', filed: '2026-10-21' });
  form4(db, { filing: 'correction', owner: '1', transaction: '2026-10-20', type: '4/A' });
  assert.equal(evaluate().triggered, 0);
  form4(db, { filing: 'forgotten', owner: '1', transaction: '2026-10-20', type: '4/A', timeliness: 'L' });
  evaluate();
  assert.deepEqual(events()[0].details.late.map((l) => l.reference), ['forgotten']);
  form4(db, { filing: 'late', owner: '2', transaction: '2026-11-10', filed: '2026-12-01' });
  assert.equal(evaluate().triggered, 1);
});

test('Alerts: the filers of one joint filing count once', () => {
  const { db, evaluate, events } = setup({ kind: 'insider_cluster', params: { window_days: 30, min_owners: 2 } });
  for (const owner of ['fund', 'manager', 'person']) form4(db, { filing: 'joint', owner });
  assert.equal(evaluate().triggered, 0);
  form4(db, { filing: 'other', owner: 'director' });
  assert.equal(evaluate().triggered, 1);
  assert.deepEqual([events()[0].measured_value, events()[0].details.owner_count], [2, 4]);
});

test('Separate filers: groups that share a filer are one', () => {
  const rows = (...pairs) => pairs.map(([accession_number, reporting_owner_cik]) => ({ accession_number, reporting_owner_cik }));
  assert.equal(separateFilers([]), 0);
  assert.equal(separateFilers(rows(['1', 'a'], ['2', 'b'], ['3', 'a'])), 2);
  assert.equal(separateFilers(rows(['1', 'a'], ['1', 'b'], ['2', 'c'], ['2', 'd'], ['3', 'b'], ['3', 'c'])), 1);
});
