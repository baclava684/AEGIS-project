import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

/** Every route of openapi.yaml, which tests/78 keeps complete. */
function documentedRoutes() {
  const routes = []; let inPaths = false; let current = null;
  for (const line of fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8').split('\n')) {
    if (/^\S/.test(line)) inPaths = line.startsWith('paths:');
    if (!inPaths) continue;
    current = /^ {2}(\/[^:]*):\s*$/.exec(line)?.[1] ?? current;
    const method = /^ {4}(get|post|put|patch|delete):/.exec(line)?.[1]; if (method) routes.push([method.toUpperCase(), current]);
  }
  return routes;
}
/** An identifier of the right shape: with another one, the route would answer 404 before looking at the key. */
const IDS = [['/local-ai/queue/', '1'], ['/paper/orders/', `pord_${'0'.repeat(18)}`], ['/alerts/rules/', `alr_${'0'.repeat(16)}`], ['/alerts/webhooks/', `wh_${'0'.repeat(16)}`], ['/assistant/conversations/', `cnv_${'0'.repeat(16)}`], ['/assistant/actions/', `act_${'0'.repeat(16)}`], ['/admin/providers/', 'fred'], ['/admin/operations/', 'db_backup']];
const WORDS = { decision: 'confirm', action: 'approve', ticker: 'MC.PA' };
const address = (route) => route.replace(/\{(\w+)\}/g, (_, name) => WORDS[name] ?? IDS.find(([part]) => route.includes(part))?.[1] ?? 'demo-model');
/** Open on purpose: leave one's own session, ask for an access. */
const OPEN = ['POST /api/v1/auth/logout', 'POST /api/v1/access-requests'];

test('No route that writes answers without a key, or with a key that can only read', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-rights-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true } });
  ctx.security.checkRateLimit = () => ({ allowed: true, retryAfterSec: 0 });
  const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const tables = ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT IN ('audit_log', 'errors')").all().map((row) => row.name);
  const content = () => Object.fromEntries(tables.map((name) => [name, JSON.stringify(ctx.db.prepare(`SELECT * FROM "${name}"`).all()).replace(/"last_used_at":[^,}]*/g, '')]));
  const writes = documentedRoutes().filter(([method, route]) => method !== 'GET' && !OPEN.includes(`${method} ${route}`)); assert.ok(writes.length > 55, `${writes.length} routes read in openapi.yaml`);
  const reader = ctx.security.createApiKey({ name: 'reader', scopes: ['read:data'] });

  // A reader may close their own sessions and sign in; the MCP bridge checks the right of each tool (tests/15).
  const forReader = new Set(['POST /api/v1/auth/login', 'POST /api/v1/auth/sessions/revoke-others', 'POST /api/v1/auth/sessions/{id}/revoke', 'POST /api/v1/mcp/call', 'POST /api/v1/auth/session']);
  for (const [who, headers, expected, skip] of [['nobody', {}, 401, new Set()], ['reader', { 'X-API-Key': reader.key }, 403, forReader]]) {
    const before = content(); const wrong = [];
    for (const [method, route] of writes) {
      if (skip.has(`${method} ${route}`)) continue;
      const answer = await fetch(`http://127.0.0.1:${server.address().port}${address(route)}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' }); await answer.arrayBuffer();
      if (answer.status !== expected) wrong.push(`${method} ${route} → ${answer.status}`);
    }
    assert.deepEqual(wrong, [], who); assert.deepEqual(content(), before, `${who}: nothing written`);
  }
});
