import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { commandCenter } from '../src/routes/command.js';
import { buildHealthPayload } from '../src/routes/system.js';
import { createHttpServer, startDeferredBootstrap } from '../src/server.js';

const listen = (server, port = 0) => new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve(server.address().port)); });

/** The "Local REST API" module of Obsidian: files in memory. */
function obsidian() {
  const files = new Map();
  return http.createServer(async (req, res) => {
    const rel = decodeURIComponent(req.url.replace('/vault/', ''));
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    if (req.method === 'PUT') { files.set(rel, Buffer.concat(chunks)); res.writeHead(204).end(); return; }
    if (req.method === 'DELETE') { res.writeHead(files.delete(rel) ? 204 : 404).end(); return; }
    if (rel === '' || rel.endsWith('/')) {
      const names = new Set([...files.keys()].filter((name) => name.startsWith(rel)).map((name) => { const [first, ...rest] = name.slice(rel.length).split('/'); return rest.length ? `${first}/` : first; }));
      res.writeHead(names.size || rel === '' ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ files: [...names] })); return;
    }
    if (files.has(rel)) res.writeHead(200).end(files.get(rel)); else res.writeHead(404).end();
  });
}

async function app(t, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-no-notes-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, skipBootstrapSync: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'),
    vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true, ...config } });
  const server = createHttpServer(ctx);
  const base = `http://127.0.0.1:${await listen(server)}`;
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const key = ctx.security.createApiKey({ name: 'k', role: 'analyst' }).key;
  const call = async (url, method = 'GET') => { const res = await fetch(base + url, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) }); return { status: res.status, body: await res.json() }; };
  return { ctx, dir, call, alerts: () => commandCenter(ctx).alerts.map((alert) => alert.code).filter((code) => code.startsWith('vault_')) };
}

test('Obsidian closed, REST mode of the server: AEGIS starts, says it, and goes on with the notes once it is open', async (t) => {
  const free = http.createServer(); const port = await listen(free); await new Promise((resolve) => { free.close(resolve); });
  const { ctx, call, alerts } = await app(t, { vaultMode: 'rest', obsidianRestUrl: `http://127.0.0.1:${port}`, obsidianRestKey: 'k'.repeat(24) });
  await startDeferredBootstrap(ctx);
  assert.deepEqual([ctx.bootstrapStatus, ctx.vaultProblem, buildHealthPayload(ctx).status, alerts()], ['ready', 'VAULT_UNAVAILABLE', 'degraded', ['vault_unreachable']]);
  const page = await call('/api/v1/companies/AIR.PA');
  assert.deepEqual([page.status, page.body.company.ticker, page.body.vault_context], [200, 'AIR.PA', null]);
  assert.ok(page.body.quotes.length > 0);
  const analysis = await call('/api/v1/companies/AIR.PA/analyze', 'POST');
  assert.equal(analysis.status, 503, 'the notes are read before any forecast: none without them');
  assert.match(analysis.body.error, /Obsidian closed/);

  const open = obsidian();
  await listen(open, port);
  t.after(() => { open.closeAllConnections(); open.close(); });
  assert.equal((await ctx.scheduler.runJob('vault_sync')).status, 'ok');
  assert.deepEqual(alerts(), []);
  assert.ok((await call('/api/v1/companies/AIR.PA')).body.vault_context.total_related_notes > 0);
});

test('Notes folder gone: the page of a company still shows its prices and forecasts', async (t) => {
  const { ctx, dir, call, alerts } = await app(t);
  await startDeferredBootstrap(ctx);
  assert.ok((await call('/api/v1/companies/AIR.PA')).body.vault_context.total_related_notes > 0);
  fs.rmSync(path.join(dir, 'v'), { recursive: true, force: true });
  const page = await call('/api/v1/companies/AIR.PA');
  assert.deepEqual([page.status, page.body.vault_context, alerts()], [200, null, ['vault_missing']]);
  assert.equal((await call('/api/v1/companies/AIR.PA/analyze', 'POST')).status, 503);
});
