import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { KnowledgeIndexer } from '../src/knowledge/indexer.js';
import { readableText, toPassages } from '../src/knowledge/passages.js';
import { matchExpression, Retriever } from '../src/knowledge/retriever.js';
import { KnowledgeStore } from '../src/knowledge/store.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { fakeVector, localAiSettings, startFakeModelServer } from './helpers/fake-model-server.js';
import { freshDb } from './helpers/market-fixture.js';

const KEY = process.env.DEFAULT_ADMIN_API_KEY;
const today = new Date().toISOString().slice(0, 10);
const noModel = { refresh: async () => [], can: () => false };

function addNews(db, id, title, { summary = title, date = today, tickers = ['AIR.PA'], source = 'Test Press', url = `https://news.example/${id}` } = {}) {
  db.prepare(`INSERT OR REPLACE INTO news (id, date, title, source, url, summary, sentiment, tickers_json, sectors_json, impact, regulation, created, updated) VALUES (?, ?, ?, ?, ?, ?, 0, ?, '[]', 'faible', 0, ?, ?)`)
    .run(id, date, title, source, url, summary, JSON.stringify(tickers), date, date);
}
function addCompany(db, ticker, name) {
  db.prepare("INSERT OR IGNORE INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'Industrie', 'FR', 'EUR', 1, 'user:watchlist', ?, ?)").run(`co_${ticker}`, ticker, name, today, today);
}
async function workspace(work) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-knowledge-')); const db = freshDb();
  const vaultPath = path.join(dir, 'vault'); const vault = new ObsidianVaultClient({ vaultPath, db }); await vault.ensureStructure();
  const store = new KnowledgeStore(path.join(dir, 'knowledge-index.sqlite'));
  const parts = { dir, db, vault, vaultPath, store, indexer: new KnowledgeIndexer({ db, vault, store }), retriever: new Retriever({ store, runtime: noModel }),
    write: (rel, text) => { fs.mkdirSync(path.dirname(path.join(vaultPath, rel)), { recursive: true }); fs.writeFileSync(path.join(vaultPath, rel), text); } };
  try { await work(parts); } finally { parts.store.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const titles = ({ results }) => results.map((r) => r.title);

test('Passages: cut by title and paragraph, without comments or link addresses, never too long', () => {
  const text = `# A\nintro [here](https://x.y) and [[note|label]]\n<!-- AUTO:START:x -->\n## B\n${'A sentence of some length. '.repeat(120)}\n\n\`\`\`base\nfilters: x\n\`\`\`\nend`;
  const passages = toPassages(text);
  assert.deepEqual(passages[0], { heading: 'A', text: 'intro here and label' });
  assert.ok(passages.length > 2 && passages.every((p) => p.text.length <= 1400)); assert.equal(passages.at(-1).heading, 'B');
  assert.doesNotMatch(readableText(text), /AUTO|https|filters/);
  assert.equal(passages.slice(1).map((p) => p.text).join(' ').replace(/\s+/g, ' '), `${'A sentence of some length. '.repeat(120)}end`.replace(/\s+/g, ' '), 'no word is lost');
  assert.deepEqual(toPassages(''), []);
  assert.ok(toPassages('x'.repeat(5000)).every((p) => p.text.length <= 1400), 'a text without a space either');
});

test('Index: only what changed is written, what disappeared is removed', () => workspace(async ({ db, indexer, retriever, store }) => {
  addNews(db, 'n1', 'Airbus delivers more aircraft'); addNews(db, 'n2', 'Interest rates unchanged', { tickers: [] });
  addNews(db, 'demo', 'Airbus demo item', { source: 'seed:demo' });
  assert.deepEqual((await indexer.run()).origins.news, { added: 2, updated: 0, unchanged: 0, removed: 0 });
  assert.equal((await indexer.run()).changed, 0, 'a second pass writes nothing');
  assert.deepEqual(titles(await retriever.search('aircraft')), ['Airbus delivers more aircraft']);
  addNews(db, 'n1', 'Airbus delivers fewer helicopters'); db.exec("DELETE FROM news WHERE id = 'n2'");
  assert.deepEqual((await indexer.run()).origins.news, { added: 0, updated: 1, unchanged: 0, removed: 1 });
  assert.deepEqual(titles(await retriever.search('aircraft')), [], 'the old words are gone');
  assert.deepEqual(titles(await retriever.search('interest rates')), []);
  assert.equal(store.stats().documents, 1); assert.ok(store.stats().last_pass_at);
}));

test('Index: a pass cut short removes nothing and is finished by the next one', () => workspace(async ({ db, vault, store }) => {
  for (let i = 0; i < 30; i += 1) addNews(db, `n${i}`, `Title number${i}`);
  let clock = 0;
  const slow = new KnowledgeIndexer({ db, vault, store, now: () => { clock += 1; return clock; } });
  const first = await slow.run({ budgetMs: 10 });
  assert.equal(first.complete, false); assert.ok(first.origins.news.added > 0 && first.origins.news.added < 30); assert.equal(store.stats().last_pass_at, null);
  const second = await new KnowledgeIndexer({ db, vault, store }).run();
  assert.equal(second.complete, true); assert.equal(second.origins.news.unchanged, first.origins.news.added); assert.equal(store.stats().by_kind.news, 30);
}));

test('Index: notes are private, the part of the user is apart, and a text written by a model is never read', () => workspace(async ({ vault, write, indexer, retriever }) => {
  await vault.upsertNote({ id: 'lesson_1', type: 'lesson', filename: 'L1.md', ticker: 'AIR.PA', autoBody: '# Lesson one\nBeware of volatility' });
  await vault.upsertNote({ id: 'fc_1', type: 'forecast', filename: 'F1.md', ticker: 'AIR.PA', autoBody: '# Forecast one\nquantile' });
  await vault.upsertNote({ id: 'ai_1', type: 'ai_brief', folder: '01_Entreprises', filename: 'AI.md', ticker: 'AIR.PA', autoBody: '# Generated\nhallucination' });
  const forecast = '05_Previsions/F1.md';
  write(forecast, (await vault.storage.read(forecast)).replace('<!-- HUMAN:START -->\n', '<!-- HUMAN:START -->\nI doubt the backlog\n'));
  write('Ideas/mine.md', '# My idea\nturbines everywhere');
  await indexer.run();
  const find = (q, more = { includePrivate: true }) => retriever.search(q, more);
  for (const q of ['volatility', 'backlog', 'turbines']) assert.deepEqual((await find(q, {})).results, [], `${q}: not without the right to read the notes`);
  assert.deepEqual((await find('volatility')).results.map((r) => [r.title, r.trust]), [['Lesson one', 'aegis']]);
  assert.deepEqual((await find('backlog')).results.map((r) => [r.title, r.trust, r.document_id]), [['Forecast one', 'personal', `note:${forecast}#personal`]]);
  assert.deepEqual((await find('turbines')).results.map((r) => r.trust), ['personal']);
  for (const q of ['quantile', 'hallucination']) assert.deepEqual((await find(q)).results, [], q);
  const context = await vault.getCompanyContext('AIR.PA');
  assert.equal(context.total_related_notes, 2, 'an analysis does not see the generated note either');
}));

test('Index: a missing notes folder or a closed Obsidian removes nothing', () => workspace(async ({ db, vault, store, write, indexer }) => {
  addNews(db, 'n1', 'Airbus'); write('Ideas/mine.md', '# My idea\nturbines'); await indexer.run();
  const before = store.stats().by_kind.note; assert.ok(before >= 1);
  const gone = { getStatus: () => ({ missing: true }), storage: vault.storage };
  assert.deepEqual((await new KnowledgeIndexer({ db, vault: gone, store }).run()).origins.notes, { skipped: 'folder_missing' });
  const closed = { getStatus: () => ({ missing: false }), storage: { kind: 'rest', list: async () => { throw Object.assign(new Error('x'), { code: 'VAULT_UNAVAILABLE' }); } } };
  const pass = await new KnowledgeIndexer({ db, vault: closed, store }).run();
  assert.deepEqual(pass.origins.notes, { skipped: 'unavailable' }); assert.equal(pass.complete, true);
  assert.equal(store.stats().by_kind.note, before);
}));

test('Index: a damaged file is replaced and filled again', () => workspace(async (w) => {
  addNews(w.db, 'n1', 'Airbus delivers'); await w.indexer.run(); w.store.close();
  fs.writeFileSync(w.store.file, 'this is not a database'.repeat(500)); for (const end of ['-wal', '-shm']) fs.rmSync(w.store.file + end, { force: true });
  w.store = new KnowledgeStore(w.store.file); // closed at the end by `workspace`
  assert.equal(w.store.rebuilt, true); assert.equal(w.store.stats().documents, 0);
  assert.equal((await new KnowledgeIndexer({ db: w.db, vault: w.vault, store: w.store }).run()).origins.news.added, 1);
}));

test('Index: opened by several processes at once, it is made once; locked, it is never erased; of another version, it is made again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-index-')); const file = path.join(dir, 'index.sqlite');
  try {
    const code = `const { KnowledgeStore } = await import(${JSON.stringify(new URL('../src/knowledge/store.js', import.meta.url).href)}); const s = new KnowledgeStore(${JSON.stringify(file)}); process.stdout.write(String(s.rebuilt)); s.close();`;
    return Promise.all([1, 2, 3, 4].map(() => promisify(execFile)(process.execPath, ['--input-type=module', '-e', code]))).then((runs) => {
      assert.deepEqual(runs.map((r) => r.stdout), ['false', 'false', 'false', 'false']);
      const store = new KnowledgeStore(file); store.put({ id: 'd', origin: 'news', kind: 'news', trust: 'press', title: 't', hash: 'h' }, [{ heading: '', text: 'x' }]);
      store.db.exec("UPDATE meta SET value = '0' WHERE key = 'version'"); store.close();
      const other = new KnowledgeStore(file); assert.equal(other.rebuilt, true); assert.equal(other.stats().documents, 0); other.close();
      fs.rmSync(file); fs.mkdirSync(file);
      assert.throws(() => new KnowledgeStore(file)); assert.ok(fs.existsSync(file), 'what cannot be opened is left alone');
    }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
  } catch (err) { fs.rmSync(dir, { recursive: true, force: true }); throw err; }
});

test('Search: words are never an expression, accents and plurals do not matter, filters are applied', () => workspace(async ({ db, indexer, retriever }) => {
  addNews(db, 'a', 'Résultats trimestriels publiés', { date: '2026-11-02', tickers: ['MC.PA'] });
  addNews(db, 'b', 'Quarterly orders rise', { date: '2026-12-02', tickers: ['AIR.PA', 'SAF.PA'] });
  addNews(db, 'c', 'Orders and results, together', { date: '2026-12-10', tickers: ['SAF.PA'] });
  await indexer.run();
  assert.deepEqual(titles(await retriever.search('resultat trimestriel')), ['Résultats trimestriels publiés']);
  assert.equal((await retriever.search('order', { tickers: ['AIR.PA'] })).results.length, 1);
  assert.equal((await retriever.search('orders', { tickers: ['SAF.PA'], from: '2026-12-05' })).results.length, 1);
  assert.equal((await retriever.search('orders', { to: '2026-12-02' })).results.length, 1, 'the last day is included');
  assert.equal((await retriever.search('orders', { kinds: ['report'] })).results.length, 0);
  for (const q of ['" OR 1=1 --', 'title:orders NEAR(', '***', 'the of and', 'NOT orders']) await assert.doesNotReject(retriever.search(q), q);
  assert.equal(matchExpression('the of'), null);
  const [first] = (await retriever.search('orders')).results;
  assert.ok(first.source && first.url && first.date && first.collected_at && first.trust === 'press', 'each result says where it comes from');
}));

/** Whole application, with a simulated model server. */
async function application(work, { ai = {}, overrides = {}, pressure = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ai-')); const server = await startFakeModelServer();
  const ctx = await createAppContext({
    silentLogs: true, startScheduler: false, skipBootstrapSync: true, backoffMs: [1],
    configOverrides: { dbPath: path.join(dir, 'aegis.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), seedDemoData: false, enableKnowledgeIndex: true, localAi: localAiSettings(server.url, ai), ...overrides },
  });
  ctx.localIntelligence.pressure = async () => pressure?.() ?? { ok: true, reason: null, cpu_percent: 5, free_memory_mb: 8000 };
  const http = createHttpServer(ctx); await new Promise((r) => { http.listen(0, '127.0.0.1', r); });
  const api = async (url, { method = 'GET', body, key = KEY } = {}) => {
    const res = await fetch(`http://127.0.0.1:${http.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
  try { await work({ ctx, server, api, dir, job: (name) => ctx.scheduler.runJob(name) }); }
  finally { await new Promise((r) => { http.close(r); http.closeAllConnections(); }); ctx.close(); await server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const statements = (...claims) => JSON.stringify({ claims, missing: 'The amount of the contract.' });
const threeNews = (db) => { addCompany(db, 'AIR.PA', 'Airbus'); addNews(db, 'n1', 'Airbus wins a contract for 25 aircraft'); addNews(db, 'n2', 'Airbus opens a plant'); addNews(db, 'n3', 'Airbus names a director'); };

test('From the collection to the note: index, vectors, summary with sources, vault', () => application(async ({ ctx, server, api, job }) => {
  threeNews(ctx.db);
  server.answer = () => statements({ text: 'A contract for 25 aircraft <!-- AUTO:END:ai_brief --> was won.', sources: ['S1', 'S2', 'S3'] }, { text: 'It is worth 900 million.', sources: ['S1'] });
  const index = await job('knowledge_index');
  assert.equal(index.status, 'ok'); assert.equal(index.details.briefs.added, 1);
  const worked = await job('local_ai_worker');
  assert.equal(worked.status, 'ok'); assert.equal(worked.details.briefs, 1); assert.ok(worked.details.vectors >= 3);

  const row = ctx.db.prepare('SELECT * FROM ai_outputs').get();
  assert.equal(row.model, 'small:latest'); assert.equal(row.digest, 'd1'); assert.deepEqual(JSON.parse(row.refused_json), [{ reason: 'unknown_figure' }]);
  const note = await ctx.vault.storage.read('01_Entreprises/AI-SUMMARY--AIR.PA.md');
  assert.match(note, /Generated text, not a verified fact/); assert.match(note, /https:\/\/news\.example\/n1/); assert.doesNotMatch(note, /900 million/);
  assert.equal(note.match(/<!-- AUTO:END/g).length, 1, 'the model cannot close the block of the note');

  const again = await job('knowledge_index');
  assert.equal(again.details.briefs.added + again.details.briefs.replaced, 0, 'nothing new: the model does not work again');
  assert.equal((await job('local_ai_worker')).rows, 0);
  const search = await api('/api/v1/knowledge/search?q=airplane%20contracts');
  assert.equal(search.body.mode, 'words_and_meaning'); assert.equal(search.body.results[0].title, 'Airbus wins a contract for 25 aircraft');

  const { body: status } = await api('/api/v1/admin/local-ai');
  assert.equal(status.runtime.state, 'ready'); assert.equal(status.models.find((m) => m.name === 'small:latest').context_length, 32768);
  assert.ok(status.inference.some((m) => m.purpose === 'brief' && m.calls === 1 && m.errors === 0)); assert.equal(status.queue.done, 1);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM forecasts').get().n, 0, 'and nothing else in AEGIS changed');
}));

test('Without its model, the collection and the search go on, and the work waits', () => application(async ({ ctx, server, api, job }) => {
  threeNews(ctx.db); server.behave = () => 500;
  assert.equal((await job('knowledge_index')).status, 'ok');
  const worked = await job('local_ai_worker');
  assert.equal(worked.status, 'ok', 'an absent model is not a failure of AEGIS'); assert.equal(worked.details.skipped, 'unreachable');
  const found = await api('/api/v1/knowledge/search?q=contract'); assert.equal(found.body.mode, 'words'); assert.equal(found.body.results.length, 1);
  const refused = await api('/api/v1/knowledge/ask', { method: 'POST', body: { question: 'Which contract?' } });
  assert.equal(refused.status, 503); assert.equal(refused.body.code, 'AI_UNAVAILABLE');
  const health = await api('/health', { key: null });
  assert.equal(health.body.local_ai.state, 'unreachable'); assert.equal(health.body.jobs_with_issues.length, 0);
  assert.doesNotMatch(JSON.stringify([health.body.local_ai, health.body.knowledge]), /127\.0\.0\.1|small/, 'public: neither address nor model');
  assert.equal(ctx.localIntelligence.queue.stats().pending, 1);
  server.behave = () => null; server.answer = () => statements({ text: 'A plant opened.', sources: ['S2'] });
  assert.equal((await job('local_ai_worker')).details.briefs, 1, 'the model is back: the work that waited is done');
}));

test('A useless model: the summary is set aside, shown, and can be asked again', () => application(async ({ ctx, server, api, job }) => {
  threeNews(ctx.db); server.answer = () => 'I cannot do that.';
  await job('knowledge_index');
  ctx.db.exec('UPDATE work_items SET max_attempts = 1');
  const worked = await job('local_ai_worker');
  assert.equal(worked.status, 'degraded'); assert.equal(worked.details.failed, 1); assert.ok(worked.details.vectors > 0, 'the vectors are done all the same');
  const { body } = await api('/api/v1/admin/local-ai'); const [aside] = body.queue.set_aside;
  assert.equal(aside.last_error, 'AI_INVALID_OUTPUT');
  assert.equal((await api(`/api/v1/admin/local-ai/queue/${aside.id}/retry`, { method: 'POST' })).status, 200);
  assert.equal((await api(`/api/v1/admin/local-ai/queue/${aside.id}/retry`, { method: 'POST' })).status, 404);
  server.answer = () => statements({ text: 'A plant opened.', sources: ['S2'] });
  assert.equal((await job('local_ai_worker')).details.briefs, 1);
}));

test('A busy computer: the background work waits, and is done later', () => {
  let busy = true;
  return application(async ({ ctx, server, job }) => {
    threeNews(ctx.db); server.answer = () => statements({ text: 'A plant opened.', sources: ['S2'] });
    await job('knowledge_index');
    const waited = await job('local_ai_worker');
    assert.equal(waited.details.stopped, 'computer_busy_cpu'); assert.equal(server.calls.some((c) => /chat|embed/.test(c.path)), false);
    busy = false; assert.equal((await job('local_ai_worker')).details.briefs, 1);
  }, { pressure: () => ({ ok: !busy, reason: busy ? 'cpu' : null, cpu_percent: busy ? 95 : 5, free_memory_mb: 8000 }) });
});

test('Question: only statements with a source, a clear answer when there is nothing, notes only with the right', () => application(async ({ ctx, server, api, job }) => {
  threeNews(ctx.db); fs.writeFileSync(path.join(ctx.vault.vaultPath, 'secret.md'), '# Secret\nMy private submarine plan'); await job('knowledge_index');
  server.answer = () => statements({ text: 'Airbus won a contract for 25 aircraft.', sources: ['S1'] }, { text: 'You should buy.', sources: ['S1'] });
  const ask = (question, key) => api('/api/v1/knowledge/ask', { method: 'POST', key, body: { question } });
  const { body } = await ask('Which contract did Airbus win?');
  assert.equal(body.answered, true); assert.equal(body.claims.length, 1); assert.equal(body.refused, 1); assert.equal(body.origin.generated, true);
  assert.equal(body.sources[0].url, 'https://news.example/n1');
  const chats = () => server.calls.filter((c) => c.path === '/api/chat').length; const before = chats();
  const { answered, reason } = (await ask('zzzz qqqq')).body;
  assert.deepEqual({ answered, reason }, { answered: false, reason: 'nothing_found' }); assert.equal(chats(), before, 'nothing to read: the model is not asked');

  const { rawKey: key } = createKey(ctx, ['read:data', 'write:analyses']);
  assert.equal((await api('/api/v1/knowledge/search?q=submarine')).body.results.length, 1);
  assert.equal((await api('/api/v1/knowledge/search?q=submarine', { key })).body.results.some((r) => r.private), false);
  assert.equal((await api('/api/v1/knowledge/search?q=submarine', { key: null })).status, 401);
  assert.equal((await ask('submarine', null)).status, 401);
  await ask('my submarine plan', key);
  assert.doesNotMatch(JSON.stringify(server.calls.filter((c) => c.path === '/api/chat').at(-1).body), /private submarine/);
  for (const bad of ['q=a', 'q=contract&limit=0', 'q=contract&kind=x', 'q=contract&from=yesterday', 'q=contract&ticker=%27']) assert.equal((await api(`/api/v1/knowledge/search?${bad}`)).status, 400, bad);
}));

function createKey(ctx, scopes) {
  const created = ctx.security.createApiKey({ name: 'test', scopes });
  return { rawKey: created.rawKey ?? created.raw_key ?? created.key ?? created.apiKey };
}

test('Another model: the vectors are made again, and are never compared with the old ones', () => application(async ({ ctx, server, api, job }) => {
  threeNews(ctx.db); server.answer = () => statements({ text: 'A plant opened.', sources: ['S2'] });
  await job('knowledge_index'); await job('local_ai_worker');
  const { store, runtime } = ctx.localIntelligence; const old = runtime.embeddingSpace(); const n = store.stats().vectors;
  server.models = server.models.map((m) => (m.name === 'vec:latest' ? { ...m, digest: 'e2' } : m)); await runtime.refresh({ force: true });
  assert.notEqual(runtime.embeddingSpace(), old);
  assert.deepEqual(store.searchVector(Float32Array.from(fakeVector('contract')), runtime.embeddingSpace(), {}, 5), []);
  await job('local_ai_worker'); assert.equal(store.stats().vectors, n);
  assert.equal((await api('/api/v1/admin/knowledge/rebuild', { method: 'POST' })).status, 202); assert.equal(store.stats().documents, 0);
  await job('knowledge_index'); assert.ok(store.stats().documents >= 3);
}));

test('Turned off, the default: no job, no file, no request, and a clear answer', () => application(async ({ ctx, server, api, dir }) => {
  assert.deepEqual(ctx.scheduler.specs.filter((s) => /knowledge|local_ai/.test(s.name)), []);
  assert.equal(fs.existsSync(path.join(dir, 'knowledge-index.sqlite')), false); assert.equal(server.calls.length, 0);
  const search = await api('/api/v1/knowledge/search?q=contract'); assert.equal(search.status, 409); assert.match(search.body.error, /ENABLE_KNOWLEDGE_INDEX/);
  assert.deepEqual((await api('/health')).body.knowledge, { state: 'disabled' });
}, { ai: { enabled: false }, overrides: { enableKnowledgeIndex: false } }));

test('MCP: the search tool returns the passages, without the notes for a key that cannot read them', () => application(async ({ ctx, api, job }) => {
  threeNews(ctx.db); fs.writeFileSync(path.join(ctx.vault.vaultPath, 'secret.md'), '# Secret\nMy submarine contract'); await job('knowledge_index');
  const call = async (key) => (await api('/api/v1/mcp/call', { method: 'POST', key, body: { tool: 'search_knowledge', arguments: { query: 'contract', limit: 5 } } })).body.result.results.length;
  assert.equal(await call(KEY), 2); assert.equal(await call(createKey(ctx, ['read:data']).rawKey), 1);
}, { ai: { enabled: false } }));
