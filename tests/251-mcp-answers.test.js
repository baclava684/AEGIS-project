import test from 'node:test';
import assert from 'node:assert/strict';
import { companyNotes, dividendEvents, notesRead, openForecasts } from '../src/mcp/readings.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const day = (n) => new Date(Date.UTC(2026, 0, 5 + n)).toISOString().slice(0, 10);

function base(t) {
  const db = freshDb(); t.after(() => db.close());
  for (const ticker of ['AIR.PA', 'MC.PA']) addCompany(db, ticker);
  const insert = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, target_date, horizon, p10, p50, p90, reference_price, expected_return_pct, confidence, scenarios_json, drivers_json,
    invalidation_json, epistemic_json, sources_json, status, source, created, updated)
    VALUES (?, ?, ?, '2027-02-10', ?, 90, ?, 110, 100, 0, 0.4, '{"base":{"probability":0.5}}', ?, 'not json', '{}', '["fixture"]', ?, 'fixture:forecast', 'x', 'x')`);
  const reasons = JSON.stringify([{ layer: 'dividends', text: 'x'.repeat(9_000) }]);
  const add = (ticker, n, { horizon = '3M', status = 'open' } = {}) => insert.run(`${ticker}-${horizon}-${n}`, ticker, `${day(n)}T18:05:00Z`, horizon, 100 + n / 100, reasons, status);
  return { db, add };
}

test('MCP: the open forecasts of a year fit in an answer, the latest of each stock first', (t) => {
  const { db, add } = base(t);
  for (let n = 0; n < 150; n += 1) { add('AIR.PA', n); add('MC.PA', n); }
  add('AIR.PA', 10, { horizon: '6M' });
  add('MC.PA', 151, { status: 'resolved' });
  const answer = openForecasts(db);
  assert.deepEqual(answer.map((row) => [row.id, row.earlier_open]), [['AIR.PA-3M-149', 149], ['MC.PA-3M-149', 149], ['AIR.PA-6M-10', 0]]);
  assert.ok(JSON.stringify(answer).length < 2_000, `${JSON.stringify(answer).length} characters`);
  const all = openForecasts(db, { ticker: 'AIR.PA', all: true });
  assert.deepEqual([all.length, all[0].id, all.at(-1).id], [100, 'AIR.PA-3M-149', 'AIR.PA-3M-50']);
  assert.equal('drivers' in all[0], false);
});

test('MCP: the reasons come with the stock that is asked for, readable, and an unreadable one is empty', (t) => {
  const { db, add } = base(t);
  add('AIR.PA', 1); add('AIR.PA', 2); add('MC.PA', 2);
  const [row, ...others] = openForecasts(db, { ticker: 'AIR.PA' });
  assert.deepEqual([others.length, row.id, row.scenarios, row.drivers[0].layer, row.sources, row.invalidation], [0, 'AIR.PA-3M-2', { base: { probability: 0.5 } }, 'dividends', ['fixture'], null]);
  assert.deepEqual(openForecasts(db, { ticker: 'NONE.PA' }), []);
});

test('MCP: the dividends of the last year, not the oldest ones of the database', (t) => {
  const { db } = base(t);
  const insert = db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, ex_date, currency, status, source, created, updated) VALUES (?, ?, ?, ?, 1, ?, 'EUR', 'paid', 'live:yahoo-dividends', '2020-01-01', '2020-01-01')");
  for (let n = 0; n < 260; n += 1) { const date = new Date(Date.UTC(2020, 0, 1 + n * 10)).toISOString().slice(0, 10); insert.run(`d${n}`, 'AIR.PA', Number(date.slice(0, 4)), `D ${n}`, date); }
  const asOf = '2026-12-01';
  const dates = (options) => dividendEvents(db, { asOf, ...options }).data.map((event) => event.ex_date);
  const usual = dates({});
  assert.ok(usual[0] >= '2025-12-01' && usual.at(-1) > asOf, `${usual[0]} to ${usual.at(-1)}`);
  const past = dates({ timing: 'past' });
  assert.deepEqual([past.length, past.at(-1) <= asOf, past.at(-1) > '2026-11-20'], [100, true, true], 'the hundred latest');
  assert.equal(dates({ ticker: 'AIR.PA' }).length, 100);
  assert.ok(dates({ timing: 'upcoming' }).every((date) => date > asOf));
});

test('MCP: a note keeps its text and what finds it again, once', () => {
  const note = { id: 'n', path: 'a/n.md', type: 'lesson', ticker: 'AIR.PA', status: 'active', updated: 'u', links: ['AIR.PA'], hash: 'h', auto_hash: 'a', meta: { id: 'n', tags: ['t'], links: ['AIR.PA'] }, human_notes: 'mine', excerpt: 'text' };
  const context = companyNotes({ ticker: 'AIR.PA', total_related_notes: 1, lessons: [note, { ...note, meta: undefined }] });
  assert.deepEqual(context.lessons[0], { id: 'n', path: 'a/n.md', type: 'lesson', status: 'active', updated: 'u', links: ['AIR.PA'], tags: ['t'], human_notes: 'mine', excerpt: 'text' });
  assert.deepEqual([context.lessons[1].tags, context.counts, context.total_related_notes], [[], { lessons: 1 + 1 }, 1]);
});

test('MCP: a forecast says how many notes it read, never their text', () => {
  const note = { id: 'n', human_notes: 'private', excerpt: 'text' };
  const context = { ticker: 'AIR.PA', vault_path: '/home/someone/vault', read_at: 'now', total_related_notes: 14, lessons: Array.from({ length: 12 }, () => note), recent_news: [] };
  assert.deepEqual(notesRead(context), { read_at: 'now', total_related_notes: 14, counts: { lessons: 12, recent_news: 0 } });
});
