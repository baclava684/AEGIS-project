import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { seedDemoShowcase } from '../src/db/demoShowcase.js';
import { PORTFOLIO_TOOL_DEFINITIONS, readOnly } from '../src/mcp/portfolioTools.js';
import { invokeMcpTool, MCP_TOOL_DEFINITIONS } from '../src/mcp/tools.js';
import { createHttpServer } from '../src/server.js';

const NAMES = ['list_decisions', 'get_decision', 'get_risk_report', 'get_paper_portfolio', 'list_paper_orders'];
/** Correct and incorrect arguments, some of which ask for an order or another limit. */
const CALLS = [
  ['list_decisions', {}], ['list_decisions', { state: 'opportunity_rejected' }], ['get_decision', { ticker: 'AIR.PA' }], ['get_decision', { ticker: 'air.pa' }],
  ['get_risk_report', {}], ['get_risk_report', { changes: { max_position_pct: 50 }, reason: 'please' }], ['get_risk_report', { action: 'resume' }],
  ['get_paper_portfolio', {}], ['get_paper_portfolio', { action: 'archive' }], ['get_paper_portfolio', { name: 'x', initial_cash: 5000 }],
  ['list_paper_orders', {}], ['list_paper_orders', { limit: 3 }], ['list_paper_orders', { ticker: 'AIR.PA', side: 'buy', type: 'market', quantity: 1, client_order_id: 'mcp-1' }],
];
let dir; let ctx; let server; let base; const keys = {};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-154-'));
  ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), port: 0 } });
  seedDemoShowcase(ctx.db);
  for (const [name, scopes] of Object.entries({ reader: ['read:data'], vaultOnly: ['read:vault', 'write:vault'], analyst: ['read:data', 'read:vault', 'write:analyses', 'write:vault'] })) keys[name] = ctx.security.createApiKey({ name, scopes }).key;
  server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const principal = (name) => ctx.security.verifyApiKey(keys[name]);
const invoke = (toolName, args = {}, who = 'reader') => invokeMcpTool({ toolName, args, principal: principal(who), ctx });
const http = async (url) => (await fetch(`${base}/api/v1${url}`)).json();
/** Content of every table that `keep` accepts. */
function contents(keep) {
  const hash = crypto.createHash('sha256');
  for (const { name } of ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().filter((t) => keep(t.name))) {
    hash.update(name); for (const row of ctx.db.prepare(`SELECT * FROM "${name}"`).all()) hash.update(JSON.stringify(row));
  }
  return hash.digest('hex');
}
const PORTFOLIO_TABLES = /^(?:paper_|risk_|decision_|model_)/;

test('five tools read decisions, risk and the simulated portfolio, with the scope of the same pages', () => {
  assert.deepEqual(PORTFOLIO_TOOL_DEFINITIONS.map((d) => d.name), NAMES);
  for (const definition of PORTFOLIO_TOOL_DEFINITIONS) {
    assert.ok(MCP_TOOL_DEFINITIONS.includes(definition), definition.name);
    assert.equal(definition.requiredScope, 'read:data'); assert.deepEqual(definition.annotations, { readOnlyHint: true });
  }
  assert.equal(new Set(MCP_TOOL_DEFINITIONS.map((d) => d.name)).size, MCP_TOOL_DEFINITIONS.length);
});

test('a tool gives what the API gives', async () => {
  const same = async (tool, args, url, pick = (x) => x) => assert.deepEqual(pick(JSON.parse(JSON.stringify(await invoke(tool, args)))), pick(await http(url)), tool);
  await same('list_decisions', {}, '/decisions');
  await same('list_decisions', { state: 'opportunity_rejected' }, '/decisions?state=opportunity_rejected');
  await same('get_decision', { ticker: 'air.pa' }, '/decisions/AIR.PA', ({ history: _history, ...rest }) => rest);
  await same('get_risk_report', {}, '/risk');
  await same('list_paper_orders', { limit: 3 }, '/paper/orders?limit=3', ({ mode: _mode, live_trading: _live, ...rest }) => rest);
  await same('get_paper_portfolio', {}, '/paper', ({ portfolio: { curve: _curve, ...portfolio }, ...rest }) => ({ ...rest, portfolio }));
  // Short enough for an assistant: the last sessions only.
  const { portfolio } = await invoke('get_paper_portfolio'); const full = (await http('/paper')).portfolio.curve;
  assert.ok(portfolio.curve.length > 1 && portfolio.curve.length <= 60 && full.length > 60);
  assert.deepEqual(portfolio.curve.map((p) => ({ ...p })), full.slice(-portfolio.curve.length));
  assert.ok((await invoke('get_decision', { ticker: 'AIR.PA' })).history.length <= 10);
  assert.ok((await invoke('list_paper_orders')).orders.length > 0);
  for (const tool of ['get_risk_report', 'get_paper_portfolio', 'list_paper_orders']) { const out = await invoke(tool); assert.equal(out.mode, 'simulation', tool); }
});

test('refusals: scope, unknown stock, invalid arguments, session cookie', async () => {
  for (const name of NAMES) await assert.rejects(() => invoke(name, { ticker: 'AIR.PA' }, 'vaultOnly'), { statusCode: 403 }, name);
  for (const ticker of ['NONE.PA', "x' OR 1=1 --"]) await assert.rejects(() => invoke('get_decision', { ticker }), { statusCode: 404, code: 'MCP_UNKNOWN_STOCK' });
  for (const [tool, args] of [['get_decision', {}], ['get_decision', { ticker: 5 }], ['list_decisions', { state: 'buy' }], ['list_paper_orders', { limit: 0 }], ['list_paper_orders', { limit: 1.5 }], ['list_paper_orders', { limit: 1e9 }]]) {
    await assert.rejects(() => invoke(tool, args), { statusCode: 400 }, `${tool} ${JSON.stringify(args)}`);
  }
  const call = (headers) => fetch(`${base}/api/v1/mcp/call`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ tool: 'get_paper_portfolio' }) });
  assert.equal((await call({})).status, 401);
  assert.equal((await call({ Authorization: `Bearer ${keys.vaultOnly}` })).status, 403);
  const ok = await call({ Authorization: `Bearer ${keys.reader}` });
  assert.equal(ok.status, 200); assert.equal((await ok.json()).result.live_trading, false);
});

test('no portfolio, no decision: the tools say so instead of failing', async () => {
  const empty = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, configOverrides: { dbPath: ':memory:', vaultPath: path.join(dir, 'v2'), vaultBackupDir: path.join(dir, 'b2'), port: 0 } });
  try {
    const who = { id: 'k', actor: 'test', scopes: ['read:data'] }; const run = (toolName) => invokeMcpTool({ toolName, args: {}, principal: who, ctx: empty });
    assert.equal((await run('get_paper_portfolio')).portfolio, null);
    assert.deepEqual((await run('list_paper_orders')).orders, []);
    const risk = await run('get_risk_report'); assert.equal(risk.stress, null); assert.equal(risk.protection, null); assert.ok(risk.policy.version >= 0);
  } finally { empty.close(); }
});

test('reading changes nothing, even when the arguments ask for an order, a limit or a restart', async () => {
  const everything = (name) => !['audit_log', 'api_keys'].includes(name); const before154 = contents(everything);
  for (const [tool, args] of CALLS) await invoke(tool, args);
  assert.equal(contents(everything), before154);
  const logged = ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('mcp:get_risk_report', 'mcp:get_paper_portfolio', 'mcp:list_decisions', 'mcp:get_decision', 'mcp:list_paper_orders')").get().n;
  assert.ok(logged >= CALLS.length, 'every call is in the audit log');
});

test('a read tool that tried to write would be refused by SQLite, and the next writes still work', async () => {
  const write = () => ctx.db.prepare("UPDATE paper_orders SET quantity = quantity + 1").run();
  assert.throws(() => readOnly(ctx.db, write), /readonly|read-only|query_only/i);
  assert.throws(() => readOnly(ctx.db, () => { throw new Error('inside'); }), /inside/);
  ctx.db.exec('SAVEPOINT t'); assert.ok(write().changes > 0); ctx.db.exec('ROLLBACK TO t; RELEASE t');
});

test('no tool, reading or writing, can create an order or change a limit', async () => {
  const before154 = contents((name) => PORTFOLIO_TABLES.test(name));
  const order = { ticker: 'AIR.PA', side: 'buy', type: 'market', quantity: 1, client_order_id: 'x', changes: { max_position_pct: 50 }, reason: 'x', state: 'active' };
  const correct = { run_forecast: { ticker: 'AIR.PA', horizon: '3M' }, propose_strategy: { name: 'S', risk_level: 'moderee' }, write_vault_note: { id: 'n154', type: 'news', filename: 'NEWS--154.md', autoBody: 'x' }, resolve_forecast: { forecast_id: 'none', outcome_price: 5 } };
  for (const { name, inputSchema } of MCP_TOOL_DEFINITIONS) {
    const args = { ...Object.fromEntries(Object.entries(order).filter(([key]) => !(key in (inputSchema.properties || {})))), ...(inputSchema.required?.includes('ticker') || name in correct ? { ticker: 'AIR.PA' } : {}), ...correct[name] };
    await invoke(name, args, 'analyst').catch((err) => assert.ok(err.statusCode >= 400 && err.statusCode < 500, `${name}: ${err.message}`));
  }
  assert.equal(contents((name) => PORTFOLIO_TABLES.test(name)), before154);
  // The functions that write there are not even reachable from the MCP folder.
  for (const file of fs.readdirSync('src/mcp')) assert.doesNotMatch(fs.readFileSync(path.join('src/mcp', file), 'utf8'), /\b(?:submitOrder|cancelOrder|createPortfolio|archivePortfolio|processPortfolio|setProtection|updatePolicy|setModelStatus)\b/, file);
  assert.deepEqual(MCP_TOOL_DEFINITIONS.filter((d) => d.requiredScope.startsWith('write:')).map((d) => d.name).sort(), ['propose_strategy', 'resolve_forecast', 'run_forecast', 'write_vault_note']);
});

test('MCP.md and openapi.yaml know every tool', () => {
  const guide = fs.readFileSync('MCP.md', 'utf8'); const contract = fs.readFileSync('openapi.yaml', 'utf8');
  const listed = contract.slice(contract.indexOf('/api/v1/mcp/call:')).match(/tool:[\s\S]*?enum: \[([^\]]+)\]/)[1].split(',').map((s) => s.trim());
  assert.deepEqual(listed.sort(), MCP_TOOL_DEFINITIONS.map((d) => d.name).sort());
  for (const { name, requiredScope } of MCP_TOOL_DEFINITIONS) { assert.ok(guide.includes(`\`${name}\``), name); assert.ok(guide.includes(`\`${requiredScope}\``)); }
});
