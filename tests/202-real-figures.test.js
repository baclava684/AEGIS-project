import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readable } from '../src/engine/readable.js';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-24T07:00:00Z');

function withSignals(signals) {
  const db = freshDb();
  const insert = db.prepare(`INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
    VALUES (?, 'inflation', ?, ?, '%', ?, 0, 30, ?, '[]', 'live:test', 1, '2026-12-24T06:55:00Z', '2026-12-24T06:55:00Z')`);
  signals.forEach(([indicator, value, period, severity], i) => insert.run(`m${i}`, indicator, value, period, severity));
  return db;
}

test('Weekly report: the latest period of each indicator, not the most severe one ever recorded', async () => {
  // As recorded by a real collection on 24 December 2026.
  const db = withSignals([['Euro area HICP', 3.8, '2026-09', 1], ['Euro area HICP', 4, '2026-10', 0.33], ['Euro area HICP', 3.7, '2026-11', 0.5], ['ECB deposit facility rate', 2.75, '2026-12-23', 0.9], ['Sovereign yield 10Y', 3.2798342713, '2026-12-22', 0.85]]);
  const { markdown } = await generateWeeklyReport(db, null, { now: NOW, timezone: 'Europe/Paris' });
  const lines = markdown.split('\n').filter((line) => /; internal severity /.test(line));
  assert.deepEqual(lines.map((line) => line.replace(/; source.*/, '')), ['- ECB deposit facility rate: 2.75 %; period 2026-12-23', '- Sovereign yield 10Y: 3.2798 %; period 2026-12-22', '- Euro area HICP: 3.7 %; period 2026-11']);
});

test('Weekly report: a price without the noise of single precision', async () => {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  addBar(db, 'AIR.PA', '2026-12-22', { close: 207.399994 });
  db.exec("UPDATE quotes_daily SET created = '2026-12-24T06:47:13Z', updated = '2026-12-24T06:47:13Z'");
  const { markdown } = await generateWeeklyReport(db, null, { now: NOW, timezone: 'Europe/Paris' });
  assert.match(markdown, /\*\*207\.4 EUR\*\*/);
  assert.doesNotMatch(markdown, /207\.399994/);
  assert.equal(db.prepare('SELECT close FROM quotes_daily').get().close, 207.399994, 'what is stored does not change');
});

test('A price for a text: without the noise, and never rounded to nothing', () => {
  assert.deepEqual([207.399994, 208.550003, 1254, 24.465, 0.066678, 12345.67, 0.00012, 0, null, undefined, 'N/A', Number.NaN].map(readable), [207.4, 208.55, 1254, 24.465, 0.066678, 12345.67, 0.00012, 0, null, undefined, 'N/A', Number.NaN]);
  for (let cents = 1; cents < 1_000_000; cents += 7) assert.equal(readable(Math.fround(cents / 100)), cents / 100);
});

test('Stock page: the forecast is in the currency of the stock', () => {
  const page = fs.readFileSync(new URL('../src/web/client/20-overview.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /\}\s?€/, 'no currency written in the page itself');
});
