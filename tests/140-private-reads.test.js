import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createHttpServer } from '../src/server.js';

const NOTE = 'HUMAN-NOTE-MARKER'; const POST = 'journal-marker'; let dir; let ctx; let base; let server; let order;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-private-'));
  ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true,
    configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backup'), seedDemoData: true, demoShowcase: true } });
  await ctx.vault.syncAllFromDb(ctx.db);
  for (const file of fs.readdirSync(path.join(dir, 'vault'), { recursive: true })) {
    const at = path.join(dir, 'vault', file); if (!/AIR\.PA[^/\\]*\.md$/.test(file)) continue;
    fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replace(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/, `<!-- HUMAN:START -->\n${NOTE}\n<!-- HUMAN:END -->`));
  }
  ctx.db.prepare("INSERT INTO journal_posts (id, slug, title, excerpt, body_md, tags_json, published_at, source, schema_version, created, updated) VALUES ('post_marker', ?, 'T', 'E', 'B', '[]', '2026-12-01', 'user', 1, '2026-12-01', '2026-12-01')").run(POST);
  order = ctx.db.prepare('SELECT id FROM paper_orders LIMIT 1').get().id;
  server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const get = async (route, headers = {}) => { const res = await fetch(base + route, { headers }); return { status: res.status, text: await res.text() }; };
const bearer = (scopes) => ({ Authorization: `Bearer ${ctx.security.createApiKey({ name: scopes.join(), scopes }).key}` });
const PRIVATE = () => ['/api/v1/paper', '/api/v1/paper/orders', `/api/v1/paper/orders/${order}`, '/api/v1/risk', '/api/v1/journal', `/api/v1/journal/${POST}`];
/** Every read route of the API description, with real identifiers. */
const everyRead = () => {
  const lines = fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8').split('\n'); const routes = []; let route = null;
  for (const line of lines) { route = /^ {2}(\/\S*):/.exec(line)?.[1] ?? route; if (/^ {4}get:/.test(line)) routes.push(route); }
  const value = { ticker: 'AIR.PA', slug: POST, id: order, week_iso: '2026-W48', person_id: 'x', series_id: 'x', cik: '1', runId: 'x' };
  return [...routes.map((r) => r.replace(/\{(\w+)\}/g, (_m, name) => value[name] ?? assert.fail(name))), '/sitemap.xml', '/', '/portefeuille', `/journal/${POST}`];
};
const LEAKS = () => new RegExp([NOTE, POST, 'ppf_demo', 'Demo portfolio', 'pord_[0-9a-f]{18}', '"closest_holding":"', dir.replaceAll('\\', '\\\\')].join('|'));

test('Private reads: public by default, as before', async () => {
  assert.equal(loadConfig().requireAuthForPrivateReads, false);
  for (const route of PRIVATE()) assert.equal((await get(route)).status, 200, route);
  assert.match((await get('/api/v1/companies/AIR.PA')).text, new RegExp(NOTE)); assert.match((await get('/api/v1/decisions/AIR.PA')).text, /"closest_holding":"/);
  assert.match((await get('/api/v1/command-center')).text, /ppf_demo/);
});

test('Private reads: with the option, nothing private leaves without a session, on any route', async () => {
  ctx.config.requireAuthForPrivateReads = true;
  try {
    for (const route of PRIVATE()) { const res = await get(route); assert.equal(res.status, 401, route); }
    const routes = everyRead(); assert.ok(routes.length > 60, `${routes.length} routes`);
    for (const route of routes) {
      const { text } = await get(route); const leak = LEAKS().exec(route === `/journal/${POST}` ? text.replaceAll(route, '') : text); assert.equal(leak, null, `${route}: ${leak?.[0]}`);
    }
    for (const route of ['/api/v1/companies/AIR.PA', '/api/v1/command-center', '/api/v1/decisions/AIR.PA', '/api/v1/overview']) assert.equal((await get(route)).status, 200, `${route} stays readable`);
    const center = JSON.parse((await get('/api/v1/command-center')).text); assert.equal(center.portfolio_locked, true, 'locked, which is not the same as no portfolio');
    assert.ok(center.alerts.some((a) => a.code === 'portfolio_locked'), 'hidden alerts must not read as no alert');
  } finally { ctx.config.requireAuthForPrivateReads = false; }
});

test('Private reads: a key or a session with the right scope reads as before; notes need read:vault', async () => {
  ctx.config.requireAuthForPrivateReads = true;
  try {
    const data = bearer(['read:data']); const vault = bearer(['read:data', 'read:vault']); const other = bearer(['write:vault']);
    for (const route of PRIVATE()) { assert.equal((await get(route, data)).status, 200, route); assert.equal((await get(route, other)).status, 403, route); }
    assert.match((await get('/api/v1/command-center', data)).text, /ppf_demo/); assert.doesNotMatch((await get('/api/v1/companies/AIR.PA', data)).text, new RegExp(NOTE)); assert.match((await get('/api/v1/companies/AIR.PA', vault)).text, new RegExp(NOTE));
    const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: vault.Authorization.slice(7) }) });
    const cookie = { cookie: login.headers.get('set-cookie').split(';')[0] };
    assert.equal((await get('/api/v1/paper', cookie)).status, 200); assert.match((await get('/api/v1/companies/AIR.PA', cookie)).text, new RegExp(NOTE));
  } finally { ctx.config.requireAuthForPrivateReads = false; }
});
