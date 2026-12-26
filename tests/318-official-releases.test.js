/** What a company published through the regulator is news of it: the decision said "no recent news" of a company that had announced an acquisition four days before. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { AMF_SOURCE, latestReleases, officialReleases } from '../src/ingestion/amf.js';
import { createDefaultRegistry } from '../src/engine/intelligence/modules.js';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { runTask } from '../src/engine/intelligence/tasks.js';
import { addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const modules = createDefaultRegistry().list(); const run = (id, ctx) => modules.find((module) => module.id === id).analyse({ asOf: '2026-12-24', news: [], releases: [], ...ctx });
const release = (date, title) => ({ date, title, source: AMF_SOURCE, url: null });

test('Releases about the business only, once each, between two days', (t) => {
  const db = openDatabase(':memory:'); migrateUp(db); t.after(() => db.close()); const insert = db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, published_date, published_at_raw, language, licence, retrieved_at, created, updated) VALUES (?, ?, ?, 'X', ?, ?, ?, ?, ?, 'L', '2026-12-24', '2026-12-24', '2026-12-24')`);
  let n = 0; for (const [date, code, title, language, ticker = 'SAF.PA'] of [['2026-12-22', '001002', 'Safran se porte acquéreur', 'Français'], ['2026-12-22', '001002', 'Safran to acquire', 'Anglais'], ['2026-12-20', '013001', 'Rachat d’actions', 'Français'], ['2026-12-18', '006000', 'Droits de vote', 'Français'], ['2026-12-15', '005002', 'Third quarter', 'Anglais'], ['2026-11-01', '001006', 'Trop ancien', 'Français'], ['2026-12-23', '001006', 'Une autre société', 'Français', 'SU.PA'], ['2026-12-25', '001006', 'Demain', 'Français']]) insert.run(`p${n += 1}`, AMF_SOURCE, ticker, title, code, date, date, language);
  assert.deepEqual(officialReleases(db, 'SAF.PA', { from: '2026-11-24', to: '2026-12-24' }), [release('2026-12-22', 'Safran se porte acquéreur'), release('2026-12-15', 'Third quarter')]); assert.deepEqual(officialReleases(db, 'SAF.PA', { from: '2026-11-24', to: '2026-12-24', english: true }).map((row) => row.title), ['Safran to acquire', 'Third quarter']); assert.deepEqual(officialReleases(db, 'NONE.PA', { from: '2026-11-24', to: '2026-12-24' }), []);
});

test('Several companies together, in each language, three releases each at most', (t) => {
  const db = openDatabase(':memory:'); migrateUp(db); t.after(() => db.close()); const insert = db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, published_date, published_at_raw, language, document_url, licence, retrieved_at, created, updated) VALUES (?, ?, ?, 'X', ?, '001002', ?, ?, ?, 'https://fr.ftp.opendatasoft.com/a.pdf', 'L', '2026-12-24', '2026-12-24', '2026-12-24')`);
  for (let day = 10; day < 20; day += 1) for (const [language, word] of [['Français', 'fr'], ['Anglais', 'en']]) insert.run(`A${day}${word}`, AMF_SOURCE, 'A.PA', `A ${word} ${day}`, `2026-12-${day}`, `2026-12-${day}`, language); insert.run('B', AMF_SOURCE, 'B.PA', 'B fr', '2026-12-11', '2026-12-11', 'Français');
  const both = latestReleases(db, ['A.PA', 'B.PA', 'C.PA'], { from: '2026-12-10', to: '2026-12-24' }); assert.deepEqual(both['fr-FR'].map((r) => r.title), ['A fr 19', 'A fr 18', 'A fr 17', 'B fr']); assert.deepEqual(both.en.map((r) => r.title), ['A en 19', 'A en 18', 'A en 17', 'B fr'], 'the only language there is'); assert.equal(both.en[0].ticker, 'A.PA'); assert.match(both.en[0].url, /^https:/);
});

test('A release is lost to no other one, and a count of votes is not news', (t) => {
  const db = openDatabase(':memory:'); migrateUp(db); t.after(() => db.close()); const insert = db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, published_date, published_at_raw, language, licence, retrieved_at, created, updated) VALUES (?, ?, 'T.PA', 'X', ?, ?, '2026-12-22', ?, ?, 'L', '2026-12-24', ?, '2026-12-24')`);
  const add = (id, title, hour, language, { code = '015000', created = '2026-12-22T20:00:00Z' } = {}) => insert.run(id, AMF_SOURCE, title, code, `2026-12-22T${hour}:00+00:00 (timezone_uin_dat_amf=01:00)`, language, created); const list = (options) => officialReleases(db, 'T.PA', { from: '2026-12-01', to: '2026-12-24', ...options }).map((row) => row.title);
  add('1', 'Résultats', '06:00', 'Français'); add('2', 'Acquisition (fr)', '16:00', 'Français'); add('3', 'Acquisition (en)', '15:58', 'Anglais');
  assert.deepEqual(list(), ['Acquisition (fr)', 'Résultats']); assert.deepEqual(list({ english: true }), ['Acquisition (en)', 'Résultats'], 'the one filed in French only stays in the English list');
  add('4', 'Déclaration du nombre total de droits de vote et du nombre d’actions composant le capital', '17:00', 'Français', { code: '001006' }); add('5', 'Disclosure of total number of voting rights and number of shares in the capital', '17:00', 'Anglais', { code: '001006' }); assert.equal(list().length, 2);
  for (let n = 0; n < 6; n += 1) { add(`f${n}`, `F${n}`, `0${n}:00`, 'Français', { code: '001002' }); add(`e${n}`, `E${n}`, `0${n}:01`, 'Anglais', { code: '001002' }); } assert.equal(list({ limit: 3 }).length, 3); assert.equal(list().length, 8);
  add('6', 'Later', '18:00', 'Français', { created: '2026-12-23T08:00:00Z' }); assert.ok(list().includes('Later')); assert.ok(!list({ knownAt: '2026-12-22T23:00:00Z' }).includes('Later'), 'not collected yet');
});

test('The decisions receive the releases', () => {
  const db = freshDb(); db.exec('DELETE FROM companies'); addCompany(db, 'T.PA'); addSeries(db, 'T.PA', sessions(300, '2026-12-22'));
  db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, published_date, published_at_raw, language, licence, retrieved_at, created, updated) VALUES ('1', ?, 'T.PA', 'X', 'Une acquisition', '001002', '2026-12-21', '2026-12-21', 'Français', 'L', '2026-12-21', '2026-12-21', '2026-12-21')`).run(AMF_SOURCE);
  const decision = runTask(db, 'decisions', { tickers: ['T.PA'], now: '2026-12-22T19:00:00Z' }).decisions[0]; const module = (id) => decision.modules.find((item) => item.id === id); assert.equal(module('news').status, 'ok'); assert.equal(module('news').evidence[0].value, 'Une acquisition'); assert.equal(module('sentiment').status, 'unavailable'); db.close();
});

test('A release is news, never a feeling: a company speaks well of itself', () => {
  const releases = [release('2026-12-22', 'Excellent growth, record profit'), release('2026-12-10', 'Strong success'), release('2026-12-02', 'Remarkable performance')]; const news = run('news', { releases }); assert.equal(news.status, 'ok'); assert.deepEqual(news.metrics, { items_30d: 3, high_impact: 0, sources: 1, regulatory: 3 }); assert.equal(news.evidence[0].value, 'Excellent growth, record profit'); assert.deepEqual(news.warnings, []);
  assert.equal(run('sentiment', { releases }).status, 'unavailable'); assert.equal(run('news', {}).status, 'unavailable');
  const press = { date: '2026-12-15T10:00:00Z', title: 'Press', source: 'gdelt', sentiment: 0.2, impact: 'fort', regulation: 1 }; const both = run('news', { news: [press], releases }); assert.deepEqual(both.evidence.map((item) => item.observed_at), ['2026-12-22', '2026-12-15', '2026-12-10', '2026-12-02'], 'by date, whatever the source'); assert.deepEqual(both.metrics, { items_30d: 4, high_impact: 1, sources: 2, regulatory: 4 }); assert.deepEqual(run('news', { releases: [release('2026-12-01', 'Old')] }).warnings, ['news_not_recent']);
});

test('The weekly report gives the releases of the week, in English, and says when a stock has none', async (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); for (const ticker of ['A.PA', 'B.PA']) addCompany(db, ticker);
  const insert = db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, published_date, published_at_raw, language, licence, retrieved_at, created, updated) VALUES (?, ?, 'A.PA', 'X', ?, '001002', ?, ?, ?, 'L', '2026-12-22', '2026-12-22', '2026-12-22')`);
  insert.run('1', AMF_SOURCE, 'A achète B', '2026-12-22', '2026-12-22', 'Français'); insert.run('2', AMF_SOURCE, 'A buys\n B', '2026-12-22', '2026-12-22', 'Anglais'); insert.run('4', AMF_SOURCE, 'A <img src=x> [[Nope]] at a risk-free rate', '2026-12-20', '2026-12-20', 'Anglais'); insert.run('3', AMF_SOURCE, 'Older', '2026-12-01', '2026-12-01', 'Anglais');
  const text = JSON.stringify(await generateWeeklyReport(db, null, { now: new Date('2026-12-23T10:00:00Z'), sourcesHealth: { mode: 'local', sourcesDown: [] } }));
  assert.match(text, /Official releases of the followed companies, filed with the AMF between 2026-12-16 and 2026-12-23:\\n- 2026-12-22 — \*\*A\.PA\*\*: A buys B\\n/); assert.match(text, /Official releases of the week: “A buys B”, on 2026-12-22; “A ‹img[^”]+”, on 2026-12-20 \(source: AMF\)\./); assert.match(text, /B\.PA[\s\S]*No news related to this stock/); assert.doesNotMatch(text, /Older|achète|No news recorded over|No news collected/); assert.match(text, /A ‹img src=x› \(\(Nope\)\) at a risk-free rate/, 'the words of others, as text, and they do not refuse the report');
});
