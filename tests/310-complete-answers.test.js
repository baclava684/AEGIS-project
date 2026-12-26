import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { fundamentalTrend } from '../src/engine/diagnostics.js';
import { listDividendEvents } from '../src/engine/dividends.js';
import { KnowledgeIndexer } from '../src/knowledge/indexer.js';
import { matchExpression, Retriever } from '../src/knowledge/retriever.js';
import { KnowledgeStore } from '../src/knowledge/store.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/** Answers that were cut, old or mixed without a word: findings of an audit of 26 December 2026, each reproduced before being corrected. */
const NO_MODEL = { refresh: async () => [], can: () => false };

test('One note that cannot be read does not stop the index: the others are up to date, its own text stays', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-index-')); const db = freshDb(); t.after(() => db.close()); const root = path.join(dir, 'vault'); const vault = new ObsidianVaultClient({ vaultPath: root, db }); await vault.ensureStructure();
  const store = new KnowledgeStore(path.join(dir, 'k.sqlite')); t.after(() => store.close()); const indexer = new KnowledgeIndexer({ db, vault, store }); const write = (name, text) => fs.writeFileSync(path.join(root, name), `# ${name}\n${text}`); const found = async (word) => (await new Retriever({ store, runtime: NO_MODEL }).search(word, { includePrivate: true })).results.map((r) => r.title);
  write('a.md', 'turbines'); write('b.md', 'reactors'); write('c.md', 'gliders'); await indexer.run();
  const { storage } = vault; const [read, signature] = [storage.read.bind(storage), storage.signature.bind(storage)]; const refuse = (method) => async (rel) => { if (rel === 'b.md') throw Object.assign(new Error('refused'), { code: 'VAULT_PATH_ESCAPE' }); return method(rel); }; storage.read = refuse(read); storage.signature = refuse(signature);
  fs.rmSync(path.join(root, 'c.md')); write('d.md', 'balloons'); const { origins, complete } = await indexer.run(); assert.equal(complete, true); assert.equal(origins.notes.unread, 1); assert.equal(origins.notes.removed, 1); assert.equal(origins.notes.added, 1);
  assert.deepEqual([await found('balloons'), await found('gliders'), await found('reactors')], [['d.md'], [], ['b.md']]);
  storage.read = async () => { throw Object.assign(new Error('closed'), { code: 'VAULT_UNAVAILABLE' }); }; storage.signature = async () => null; assert.deepEqual((await indexer.run()).origins.notes, { skipped: 'unavailable' }, 'Obsidian closed: nothing is taken for a deletion'); assert.deepEqual(await found('balloons'), ['d.md']);
});

test('Starting the index again reads the notes again at once, through Obsidian too', async (t) => {
  const db = freshDb(); t.after(() => db.close()); const store = new KnowledgeStore(':memory:'); t.after(() => store.close()); const vault = { getStatus: () => ({ missing: false }), storage: { kind: 'rest', list: async () => ['mine.md'], read: async () => '# Idea\nturbines' } }; const indexer = new KnowledgeIndexer({ db, vault, store });
  assert.equal((await indexer.run()).origins.notes.added, 1); assert.deepEqual((await indexer.run()).origins.notes, { skipped: 'read_recently' }); indexer.reset(); assert.equal((await indexer.run()).origins.notes.added, 1);
});

test('Search: short words in both forms, gold and computing when they are meant', () => {
  const words = (query) => matchExpression(query); assert.equal(words('bank'), '"bank" OR "banks"'); assert.equal(words('rate'), '"rate" OR "rates"'); assert.equal(words('banks'), '"bank"*'); assert.equal(words('taux'), '"taux" OR "tau"'); assert.equal(words('gaz'), '"gaz" OR "gazs"'); assert.equal(words('q3'), '"q3"');
  assert.equal(words('or'), '"or"'); assert.equal(words("cours de l'or"), '"cour"* OR "or"'); assert.equal(words('gold or silver'), '"gold" OR "golds" OR "silver"*'); assert.equal(words('IT services'), '"it" OR "service"*'); assert.equal(words('is it good'), '"good" OR "goods"'); assert.equal(words('IS IT GOOD'), '"good" OR "goods"'); assert.equal(words('the of'), null); assert.equal(words(''), null);
});

test('Dividends: the past starts with the latest, the future with the nearest', (t) => {
  const db = freshDb(); t.after(() => db.close()); addCompany(db, 'A.PA'); const add = db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, 'A.PA', 2026, ?, 1, 'EUR', ?, 'announced', 'live:x', '2020-01-01', 'x')");
  for (const day of ['2025-04-01', '2026-04-01', '2024-04-01', '2027-04-01', '2027-02-01']) add.run(day, day, day); const days = (timing) => listDividendEvents(db, { asOf: '2026-12-01', timing }).data.map((d) => d.ex_date);
  assert.deepEqual(days('past'), ['2026-04-01', '2025-04-01', '2024-04-01']); assert.deepEqual(days('upcoming'), ['2027-02-01', '2027-04-01']); assert.deepEqual(days(null), ['2027-04-01', '2027-02-01', '2026-04-01', '2025-04-01', '2024-04-01']);
});

test('Trend of the results: a year is compared with years, a quarter with quarters, from the same provider', () => {
  const row = (period, date, eps, source = 'live:esef:EUR:x') => ({ period, date_publication: date, eps, source }); const years = [row('FY2023', '2024-03-01', 5), row('FY2024', '2025-03-01', 6), row('FY2025', '2026-03-01', 6.9)]; const quarters = [row('2025-Q1', '2025-05-01', 1.6), row('2025-Q2', '2025-08-01', 1.7), row('2025-Q3', '2025-11-01', 1.8)];
  const { change_pct: change, n, latest_period: latest } = fundamentalTrend([...years, ...quarters]); assert.deepEqual([change, n, latest], [25.45, 3, 'FY2025']); assert.equal(fundamentalTrend([...years.slice(1), ...quarters]).applicable, false, 'two years only'); assert.equal(fundamentalTrend(quarters).n, 3);
  assert.equal(fundamentalTrend([...years.slice(0, 2).map((r) => ({ ...r, source: 'sec_edgar:companyfacts:USD' })), years[2]]).applicable, false, 'dollars, then euros'); assert.equal(fundamentalTrend([]).applicable, false);
});

test('Export and pages: whole sessions, the history of a stock, and prices in the shares of today after a split', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-export-')); const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: ':memory:', vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, enableLlm: false, seedDemoData: false } });
  const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); t.after(async () => { server.closeAllConnections(); server.close(); await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }); const get = async (route) => (await fetch(`http://127.0.0.1:${server.address().port}${route}`)).json(); const { db } = ctx;
  const days = sessions(500, '2026-12-22'); const stocks = Array.from({ length: 45 }, (_, i) => `S${String(i).padStart(2, '0')}.PA`); db.exec('BEGIN'); for (const ticker of stocks) { addCompany(db, ticker, { watchlist: ticker === 'S00.PA' ? 1 : 0 }); for (const day of days) addBar(db, ticker, day, { close: 600 }); } db.exec('COMMIT');
  const { rows } = await get('/api/v1/data/export?dataset=quotes&format=json'); assert.equal(rows.length, 444 * 45); assert.ok([...Map.groupBy(rows, (r) => r.date).values()].every((list) => list.length === 45), 'no day cut in the middle'); assert.equal(rows[0].date, days.at(-1));
  const one = await get('/api/v1/data/export?dataset=quotes&format=json&ticker=S00.PA'); assert.equal(one.count, 500); assert.equal((await get('/api/v1/data/export?dataset=nothing')).error, 'invalid dataset (quotes, dividends, earnings, macro, news).');
  const columns = db.prepare('PRAGMA table_info(forecasts)').all().filter((c) => c.notnull && c.dflt_value === null).map((c) => c.name); const forecast = { id: 'f', ticker: 'S00.PA', issued_at: '2026-12-20T08:00:00.000Z', horizon: '3M', target_date: '2027-03-20', reference_price: 2400, p10: 2000, p50: 2500, p90: 3000, expected_return_pct: 4, confidence: 0.5 }; const names = [...new Set([...columns, ...Object.keys(forecast)])];
  db.prepare(`INSERT INTO forecasts (${names.join()}) VALUES (${names.map(() => '?').join()})`).run(...names.map((name) => forecast[name] ?? (name.endsWith('_json') ? '[]' : '2026-12-20T08:00:00.000Z'))); db.prepare("INSERT INTO stock_splits (ticker, ex_date, ratio, source, detected_at) VALUES ('S00.PA', '2026-12-21', 4, 'live:x', '2026-12-21T19:00:00.000Z')").run();
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); db.prepare("INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, published_date, published_at_raw, language, retrieved_at, created, updated) VALUES ('r', 'amf_info_financiere', 'S00.PA', 'X', 'Une acquisition', '001002', ?, ?, 'Français', ?, ?, ?)").run(...Array(5).fill(yesterday));
  const home = await get('/api/v1/overview'); assert.deepEqual(home.releases.en.map((r) => [r.ticker, r.title]), [['S00.PA', 'Une acquisition']]); assert.equal(home.releases['fr-FR'].length, 1);
  const stock = home.companies.find((c) => c.ticker === 'S00.PA'); assert.deepEqual([stock.latest_close, stock.latest_p50], [600, 625]); const [shown] = (await get('/api/v1/companies/S00.PA')).forecasts; assert.deepEqual([shown.p50, shown.shares_since], [2500, 4], 'the published forecast is never rewritten; the page is told how to read it');
});
