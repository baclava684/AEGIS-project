import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { SecurityManager } from '../src/security/auth.js';
import { addCompany } from './helpers/market-fixture.js';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'mcp', 'server.js');

test('MCP: a key revoked or restricted while the server is open stops at the next call', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp-key-'));
  const dbPath = path.join(dir, 'a.db');
  const db = openDatabase(dbPath);
  migrateUp(db);
  addCompany(db, 'MC.PA');
  const security = new SecurityManager({ db, sessionSecret: 's'.repeat(40), sessionTtlMs: 60_000, cookieSecure: false });
  const { key, id } = security.createApiKey({ name: 'mcp', scopes: ['read:data', 'read:vault'] });
  const child = spawn(process.execPath, ['--no-warnings', SCRIPT], { stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, DB_PATH: dbPath, OBSIDIAN_VAULT_PATH: path.join(dir, 'v'), VAULT_BACKUP_DIR: path.join(dir, 'b'), ENABLE_SCHEDULER: 'false', ENABLE_LIVE_FETCH: 'false', SEED_DEMO_DATA: 'false', AEGIS_API_KEY: key } });
  t.after(async () => { child.kill(); await new Promise((resolve) => { child.once('exit', resolve); }); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const answers = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let calls = 0;
  const call = async (name) => { calls += 1; child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: calls, method: 'tools/call', params: { name, arguments: {} } })}\n`); return JSON.parse((await answers.next()).value); };

  const allowed = (await call('get_market_movers')).result; assert.ok(allowed && !allowed.isError, 'an active key');
  db.prepare('UPDATE api_keys SET scopes_json = ? WHERE id = ?').run(JSON.stringify(['read:vault']), id);
  const refused = (await call('get_market_movers')).result; assert.deepEqual([refused.isError, refused._meta.status, refused.content[0].text], [true, 403, 'Insufficient scope: read:data required.'], 'restricted in the meantime');
  db.prepare('UPDATE api_keys SET active = 0, revoked_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  const { error } = await call('get_market_movers');
  assert.deepEqual([error.code, error.data.status], [-32001, 401]);
  assert.match(error.message, /revoked/);
});

test('A key that may start an analysis but not read the notes does not receive them in the answer', async (t) => {
  const { createAppContext } = await import('../src/app.js');
  const { createHttpServer } = await import('../src/server.js');
  const { invokeMcpTool } = await import('../src/mcp/tools.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-notes-scope-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'),
    enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const secret = 'What I really think of this company';
  const file = path.join(dir, 'v', '01_Entreprises', 'AIR.PA.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/, `<!-- HUMAN:START -->\n${secret}\n<!-- HUMAN:END -->`));
  for (const [scopes, seen] of [[['write:analyses'], false], [['write:analyses', 'read:vault'], true]]) {
    const { key } = ctx.security.createApiKey({ name: 'k', scopes });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/companies/AIR.PA/analyze`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 201);
    assert.equal((await res.text()).includes(secret), seen, `HTTP, ${scopes}`);
    const call = (toolName) => invokeMcpTool({ toolName, args: { ticker: 'AIR.PA' }, principal: ctx.security.verifyApiKey(key), ctx });
    const answer = await call('run_forecast');
    assert.equal(JSON.stringify(answer).includes(secret), false, `MCP, ${scopes}: a forecast only says how many notes it read`);
    assert.ok(answer.forecast.p50 > 0 && answer.vaultContext.total_related_notes > 0);
    if (seen) assert.ok(JSON.stringify(await call('get_company_context')).includes(secret), 'the tool of the notes gives them to a key that may read them');
    else await assert.rejects(call('get_company_context'), { statusCode: 403 });
  }
});
