import test from 'node:test';
import assert from 'node:assert/strict';
import { AnalysisPipeline } from '../src/engine/pipeline.js';
import { declaredFiscalYear } from '../src/engine/dividends.js';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { NOTE_SECTIONS, readVaultSource } from '../src/vault/dbNotes.js';
import { addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

/** Airbus paid 3.20 EUR in April 2026 for its year 2025. Yahoo only gives the day: AEGIS wrote “fiscal year 2026” in its calendar, its notes, its forecasts and its weekly report, as a fact. */
const YAHOO = 'live:yahoo-dividends'; const ISSUER = 'live:issuer'; const NOW = new Date('2026-12-23T10:00:00Z');
function setup(t, rows) {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); addCompany(db, 'AIR.PA');
  const add = db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, 'AIR.PA', ?, ?, ?, 'EUR', ?, 'unknown', ?, '2026-05-01T08:00:00Z', '2026-05-01T08:00:00Z')");
  rows.forEach(([year, exDate, amount, source], i) => add.run(`d${i}`, year, `L${i}`, amount, exDate, source));
  return db;
}
const report = async (db) => JSON.stringify(await generateWeeklyReport(db, null, { now: NOW, sourcesHealth: { mode: 'local', sourcesDown: [] } }));
const notes = (db) => { const source = readVaultSource(db, 'Europe/Paris'); return NOTE_SECTIONS.flatMap((section) => [...section(source)]); };

test('The financial year of a dividend is only said when its source gives it', () => {
  assert.deepEqual([YAHOO, 'twelve_data:dividends', ISSUER, 'seed:demo', null].map((source) => declaredFiscalYear({ source, fiscal_year: 2025 })), [null, null, 2025, 2025, 2025]);
});

test('Weekly report: no financial year for a payment that is only dated, and the last one of the year whatever the order of arrival', async (t) => {
  const dated = await report(setup(t, [[2026, '2026-04-21', 3.2, YAHOO], [2026, '2026-10-20', 1.1, YAHOO], [2026, '2026-07-21', 1, YAHOO], [2026, '2026-12-28', 0.5, YAHOO]]));
  assert.match(dated, /Latest dividend declared in the database: 0\.5 EUR, status unknown, source live:yahoo-dividends\. Ex-dividend date: 2026-12-28; payment date: not provided\./); assert.match(dated, /Ex-dividend date, dividend of AIR\.PA: 0\.5 EUR/); assert.doesNotMatch(dated, /fiscal year|FY2026/);
  const told = await report(setup(t, [[2025, '2026-12-28', 3.2, ISSUER]])); assert.match(told, /in the database: fiscal year 2025, 3\.2 EUR/); assert.match(told, /dividend of AIR\.PA FY2025: 3\.2 EUR/);
});

test('Notes: the year of the day without “FY”, or the financial year of the source; the name of the note does not change', (t) => {
  const written = notes(setup(t, [[2026, '2026-04-21', 3.2, YAHOO], [2024, '2025-04-22', 3, ISSUER]])); const [dated, told] = ['d0', 'd1'].map((id) => written.find((note) => note.id === id));
  assert.equal(dated.autoBody.split('\n')[0], '# Dividend AIR.PA — 2026 (L0)'); assert.equal(dated.filename, 'DIV--AIR.PA--2026-l0-2026-04-21.md'); assert.equal(told.autoBody.split('\n')[0], '# Dividend AIR.PA — FY2024 (L1)');
  const company = written.find((note) => note.type === 'company' && note.ticker === 'AIR.PA').autoBody; assert.match(company, /^- 2026 \(L0\): \*\*3\.2 EUR\*\*/m); assert.match(company, /^- FY2024 \(L1\): \*\*3 EUR\*\*/m);
});

test('Forecast: the recorded fact keeps the day, and the year only when it is given', async (t) => {
  const fact = async (row) => {
    const db = setup(t, [row]); addSeries(db, 'AIR.PA', sessions(300, '2026-12-22'), { price: 180, seed: 5 }); const vault = { getCompanyContext: async () => ({ lessons: [], open_forecasts: [], recent_news: [] }), upsertNote: async () => ({ status: 'created' }) };
    const ingestion = { fetchQuote: async () => ({ data: db.prepare("SELECT * FROM quotes_daily WHERE date = '2026-12-22'").get(), degraded: false, sourcesDown: [] }) };
    await new AnalysisPipeline({ db, vault, ingestion, logger: null }).runForCompany('AIR.PA', { now: NOW }); return JSON.parse(db.prepare('SELECT epistemic_json FROM forecasts').get().epistemic_json).faits.find((text) => text.startsWith('Recorded dividend'));
  };
  assert.equal(await fact([2026, '2026-04-21', 3.2, YAHOO]), 'Recorded dividend: 3.2 EUR (yield missing data), status unknown, ex-dividend 2026-04-21.'); assert.match(await fact([2025, '2026-04-21', 3.2, ISSUER]), /^Recorded dividend FY2025: 3\.2 EUR/);
});
