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

  assert.ok((await call('get_market_movers')).result, 'an active key');
  db.prepare('UPDATE api_keys SET scopes_json = ? WHERE id = ?').run(JSON.stringify(['read:vault']), id);
  assert.equal((await call('get_market_movers')).error.data.status, 403, 'restricted in the meantime');
  db.prepare('UPDATE api_keys SET active = 0, revoked_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  const { error } = await call('get_market_movers');
  assert.deepEqual([error.code, error.data.status], [-32001, 401]);
  assert.match(error.message, /revoked/);
});
