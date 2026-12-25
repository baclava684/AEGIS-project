import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

/** Operations of openapi.yaml, read with its indentation: the project has no reader of YAML. */
function operations() {
  const found = []; let address = ''; let op = null;
  for (const line of fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8').split('\n')) {
    const p = line.match(/^ {2}(\/\S*):$/); const m = line.match(/^ {4}(get|post|put|patch|delete):$/); const code = line.match(/^ {8}["']?([1-5]\d\d)["']?:/); const name = line.match(/^ {8}- (?:\{ )?name: ["']?([\w-]+)/);
    if (p) { address = p[1]; op = null; } else if (/^\S/.test(line)) address = ''; else if (m && address) { op = { method: m[1].toUpperCase(), path: address, codes: [], names: [], body: false }; found.push(op); } else if (op && code) op.codes.push(Number(code[1])); else if (op && name) op.names.push(name[1]); else if (op && /^ {6}requestBody:/.test(line)) op.body = true;
  }
  return found;
}

/**
 * Found by sending 16,800 odd requests on 25 December 2026: 52 internal errors, from four causes. A number beyond the safe integers, `null` as a body, a name that every object has (`constructor`),
 * and U+0000 in a text. An internal error hides the reason from the caller, and counts as a fault of AEGIS in the journal.
 */
test('No operation of the API answers an internal error to an odd request, and its refusals are documented', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-odd-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: ':memory:', vaultPath: `${dir}/v`, vaultBackupDir: `${dir}/b`, enableLiveFetch: false, enableLlm: false } });
  ctx.security.checkRateLimit = () => ({ allowed: true, remaining: 99, retryAfterSec: 0 }); const server = createHttpServer(ctx); await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => { server.closeAllConnections(); server.close(); ctx.close(); }); const base = `http://127.0.0.1:${server.address().port}`; const authorization = `Bearer ${ctx.security.createApiKey({ name: 'odd', role: 'owner' }).key}`;
  const list = operations(); assert.ok(list.length > 140, `${list.length} operations read`); const wrong = []; let sent = 0; const anywhere = [401, 403, 404, 405, 413, 415, 429];
  const send = async (op, query, body) => {
    const url = op.path.replace(/\{[^}]+\}/g, query.includes('constructor') ? 'constructor' : 'AIR.PA') + query; sent += 1;
    const res = await fetch(base + url, { method: op.method, headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body }); const text = await res.text();
    if ((res.status >= 500 && res.status !== 503) || !(op.codes.includes(res.status) || anywhere.includes(res.status))) wrong.push(`${res.status} ${op.method} ${url} ${body ?? ''} → ${text.slice(0, 90)}`);
  };
  for (const op of list) {
    if (op.method === 'GET') { await send(op, '?limit=1&offset=1e308'); await send(op, '?limit=9&offset=99999999999999999999'); for (const name of op.names) await send(op, `?${name}=constructor`); }
    // Without a body to read, the operation would be done.
    else if (op.body) for (const body of ['null', '"x"', '{"name":"\\u0000","kind":"insider_filing","params":{}}']) await send(op, '', body);
  }
  // The tools of the MCP bridge read the same data by another door: `cross_reference_sources` failed on a ticker that is not one.
  const { tools } = await fetch(`${base}/api/v1/mcp/tools`, { headers: { authorization } }).then((r) => r.json()); assert.ok(tools.length > 20, `${tools.length} tools`);
  for (const tool of tools) for (const odd of ['💶', 'constructor', 1e308]) {
    const args = Object.fromEntries((tool.inputSchema.required ?? []).map((name) => [name, odd])); const res = await fetch(`${base}/api/v1/mcp/call`, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ tool: tool.name, arguments: args }) });
    if (res.status >= 500 && res.status !== 503) wrong.push(`${res.status} ${tool.name} ${JSON.stringify(args)}`);
  }
  assert.deepEqual(wrong, []); assert.ok(sent > 400, `${sent} requests`);
  const reset = await fetch(`${base}/api/v1/data/breakers/reset`, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: '{"name":"constructor"}' }); assert.equal(reset.status, 404);
});
