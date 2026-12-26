/** The answers of the MCP server, for the assistant that reads them: short enough to be read, on an installation that knows many stocks, and a stock named as a person names it. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { stockGiven } from '../src/engine/ideaStocks.js';
import { invokeMcpTool, MCP_TOOL_DEFINITIONS } from '../src/mcp/tools.js';
import { readable } from '../src/mcp/readings.js';
import { daysAgo } from './helpers/days.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-315-')); let ctx;
const call = (toolName, args = {}) => invokeMcpTool({ toolName, args, principal: { id: 'k', actor: 'test', scopes: ['read:data', 'read:vault'] }, ctx });
before(async () => {
  ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), seedDemoData: true, port: 0 } });
  const company = ctx.db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'X', 'FR', 'EUR', 0, 'test', ?, ?)"); const quote = ctx.db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, 1000, 'live:test', ?, ?)");
  const dividend = ctx.db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, amount, currency, ex_date, status, label, source, created, updated) VALUES (?, ?, 2026, 0.123456789012, 'EUR', ?, 'paid', 'Dividend', 'live:test', ?, ?)"); const now = new Date().toISOString(); ctx.db.exec('BEGIN');
  for (let i = 0; i < 300; i += 1) { const ticker = `T${i}X.PA`; company.run(`c_${i}`, ticker, `Company number ${i} SA`, now, now); for (const back of [1, 2]) { const close = 10 + i / 7 + back / 3; quote.run(`q_${i}_${back}`, ticker, daysAgo(back), close, close, close, close, now, now); } for (const back of [30, 200]) dividend.run(`d_${i}_${back}`, ticker, daysAgo(back), now, now); }
  company.run('c_twin1', 'TWA.PA', 'Twin SA', now, now); company.run('c_twin2', 'TWB.AS', 'Twin NV', now, now); ctx.db.exec('COMMIT');
});
after(async () => { await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Every reading is short enough to be read, with three hundred stocks', async () => {
  for (const { name, requiredScope, inputSchema } of MCP_TOOL_DEFINITIONS) {
    if (!requiredScope.startsWith('read:') || name === 'search_knowledge') continue;
    const answer = await call(name, inputSchema.required?.includes('ticker') ? { ticker: 'AIR.PA' } : {}).catch((err) => { assert.equal(err.statusCode, 404, `${name}: ${err.message}`); return null; }); const { length } = readable(answer); assert.ok(length < 45_000, `${name}: ${length} characters`);
  }
  const yields = await call('get_dividend_yields'); assert.equal(yields.data.length, 25); assert.ok(yields.data[0].yield_pct >= yields.data[24].yield_pct && yields.data[0].trailing_sum > 0); assert.ok(yields.pagination.total >= 300 && yields.pagination.has_more, 'what is left out is counted'); assert.ok(!('calculation' in yields.data[0]));
  const one = await call('get_dividend_yields', { ticker: 'T5X.PA' }); assert.equal(one.data.length, 1); assert.equal(one.data[0].calculation.payments_in_window.length, 2, 'the whole calculation for one stock');
  assert.equal((await call('list_dividend_events')).data.length, 40); assert.equal((await call('list_dividend_events', { limit: 100 })).data.length, 100); assert.equal((await call('get_market_movers', { limit: 3 })).gainers.length <= 3, true);
  for (const [tool, limit] of [['get_market_movers', 21], ['get_dividend_yields', 0], ['list_dividend_events', 2.5]]) await assert.rejects(call(tool, { limit }), { statusCode: 400 });
});

test('Numbers lose only the digits that come from the computer', () => {
  assert.equal(readable({ a: 196.940002441406, b: 0.30000001192092896, c: 1206847, d: 179260330.86416626, e: null, f: 1e-7, g: '1.123456789' }), '{"a":196.94,"b":0.30000001,"c":1206847,"d":179260330,"e":null,"f":1e-7,"g":"1.123456789"}');
});

test('A stock is known by its symbol, its usual name or its symbol without the exchange', async () => {
  const companies = ctx.db.prepare('SELECT ticker, name, aliases_json FROM companies').all(); for (const [given, expected] of [['air.pa', ['AIR.PA']], [' Airbus ', ['AIR.PA']], ['AIRBUS SE', ['AIR.PA']], ['AIR', ['AIR.PA']], ['l’oréal', ['OR.PA']], ['Twin', ['TWA.PA', 'TWB.AS']], ['Twin NV', ['TWB.AS']], ['AAPL', []], ['', []]]) assert.deepEqual(stockGiven(given, companies).sort(), expected, given);
  assert.equal((await call('get_chart_series', { ticker: 'airbus' })).ticker, 'AIR.PA'); await assert.rejects(call('get_dividend_yields', { ticker: 'twin' }), /several stocks answer to "twin": TWA\.PA, TWB\.AS/); assert.deepEqual((await call('list_insider_transactions', { ticker: 'aapl' })), [], 'not known here: asked as it is');
  await assert.rejects(call('list_dividend_events', { ticker: 'airb' }), { statusCode: 404, code: 'MCP_UNKNOWN_STOCK', message: 'No stock here answers to "airb". Close names: Airbus SE (AIR.PA).' });
  await assert.rejects(call('get_dividend_yields', { ticker: 'Nowhere Inc' }), /No stock here answers to "Nowhere Inc"\. Give its symbol/); await assert.rejects(call('get_decision', { ticker: 'twin nv' }), /No decision recorded for TWB\.AS: one is made/);
});

test('What only reads says so', () => {
  for (const { name, annotations, requiredScope } of MCP_TOOL_DEFINITIONS) assert.equal(annotations.readOnlyHint, requiredScope.startsWith('read:'), name);
});
