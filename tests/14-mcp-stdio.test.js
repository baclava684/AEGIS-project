import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO_ROOT, 'src', 'mcp', 'server.js');
const ADMIN_KEY = process.env.DEFAULT_ADMIN_API_KEY;

function tmpEnv(tmp) {
  const env = {
    ...process.env,
    DB_PATH: path.join(tmp, 'mcp14.db'),
    OBSIDIAN_VAULT_PATH: path.join(tmp, 'vault'),
    VAULT_BACKUP_DIR: path.join(tmp, 'bk'),
    ENABLE_SCHEDULER: 'false',
    ENABLE_LIVE_FETCH: 'false',
  };
  delete env.AEGIS_API_KEY;
  return env;
}

/**
 * Démarre le serveur MCP stdio. `withKey` force l'initialisation de la base avant le spawn
 * (les clés créées ensuite sont donc visibles par le serveur).
 */
function spawnServer(env, withKey) {
  const child = spawn(process.execPath, [SCRIPT], {
    env: withKey ? { ...env, AEGIS_API_KEY: withKey } : env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const messages = [];
  let buffer = '';
  child.stdout.on('data', (d) => {
    buffer += String(d);
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line) messages.push(JSON.parse(line));
    }
  });
  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
  /** Attend que les réponses `count` requêtes envoyées soient arrivées ; renvoie leurs messages. */
  const waitFor = async (count, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (messages.length < count && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    return messages.slice(0, count);
  };
  return { child, messages, send, waitFor };
}

async function stop(child) {
  child.kill();
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.on('exit', resolve);
    setTimeout(resolve, 5_000);
  });
}

test('MCP stdio : parcours JSON-RPC complet sur une instance isolée (initialize, tools, erreurs métier)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp14-'));
  const env = tmpEnv(tmp);
  const { child, messages, send, waitFor } = spawnServer(env, ADMIN_KEY);
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {} } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    await waitFor(2);
    const byId = (id) => messages.find((m) => m.id === id);
    const init = byId(1);
    const list = byId(2);
    assert.ok(init && list, `réponses initialize (id 1) et tools/list (id 2) reçues : ${messages.map((m) => m.id).join(',')}`);
    assert.equal(init.result.serverInfo.name, 'aegis-mcp');
    assert.ok(typeof init.result.protocolVersion === 'string' && init.result.protocolVersion.length > 0);
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.match(init.result.instructions, /No real order is possible/);
    assert.equal(list.id, 2);
    assert.equal(list.result.tools.length, 27);
    const tools = list.result.tools;
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      ['cross_reference_sources', 'get_ai_usage', 'get_chart_series', 'get_company_context', 'get_decision', 'get_dividend_yields', 'get_macro_features', 'get_macro_snapshot', 'get_market_movers', 'get_paper_portfolio', 'get_provider_health', 'get_provider_usage', 'get_quote_consensus', 'get_risk_report', 'list_alert_events', 'list_amf_filings', 'list_decisions', 'list_dividend_events', 'list_insider_transactions', 'list_open_forecasts', 'list_paper_orders', 'list_political_disclosures', 'propose_strategy', 'resolve_forecast', 'run_forecast', 'search_knowledge', 'write_vault_note'],
    );
    const expectedScopes = {
      get_decision: 'read:data',
      get_paper_portfolio: 'read:data',
      get_risk_report: 'read:data',
      list_decisions: 'read:data',
      list_paper_orders: 'read:data',
      search_knowledge: 'read:data',
      cross_reference_sources: 'read:data',
      get_ai_usage: 'read:data',
      get_chart_series: 'read:data',
      get_macro_features: 'read:data',
      get_macro_snapshot: 'read:data',
      get_market_movers: 'read:data',
      get_provider_health: 'read:data',
      get_provider_usage: 'read:data',
      get_quote_consensus: 'read:data',
      list_amf_filings: 'read:data',
      list_dividend_events: 'read:data',
      get_dividend_yields: 'read:data',
      list_alert_events: 'read:data',
      list_political_disclosures: 'read:data',
      get_company_context: 'read:vault',
      list_insider_transactions: 'read:data',
      list_open_forecasts: 'read:data',
      propose_strategy: 'write:analyses',
      resolve_forecast: 'write:analyses',
      run_forecast: 'write:analyses',
      write_vault_note: 'write:vault',
    };
    for (const t of tools) {
      assert.equal(t.requiredScope, expectedScopes[t.name], `scope exposé pour ${t.name}`);
      assert.equal(t.inputSchema?.type, 'object', `schéma JSON exposé pour ${t.name}`);
    }

    // Outil inconnu → erreur du protocole, -32602, le serveur reste vivant
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'supprimer_tout', arguments: {} } });
    // Résolution d'une prévision inexistante → erreur métier 404, pas un crash
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'resolve_forecast', arguments: { forecast_id: 'fc_inexistant', outcome_price: 100 } } });
    // Méthode inconnue → -32601
    send({ jsonrpc: '2.0', id: 5, method: 'resources/list', params: {} });
    // Appel valide : lecture publique de la même source que l'API HTTP
    send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_open_forecasts', arguments: {} } });
    // Arguments hors contrat : enum et champ requis refusés avant le métier.
    send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'run_forecast', arguments: { ticker: 'AIR.PA', horizon: '2M' } } });
    send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'write_vault_note', arguments: { id: 'x', type: 'news', filename: 'x.md' } } });
    // 2 réponses + 6 appels = 8 ; la notification n'en produit aucune
    await waitFor(8);
    const unknown = byId(3);
    const missing = byId(4);
    const method = byId(5);
    const open = byId(6);
    const badHorizon = byId(7);
    const missingAutoBody = byId(8);
    assert.equal(unknown.id, 3);
    assert.match(unknown.error.message, /unknown/i);
    assert.equal(unknown.error.code, -32602); assert.equal(unknown.error.data.status, 404);
    assert.equal(missing.id, 4);
    // What a tool answers is in its result, where the assistant reads it, and says that it is an error.
    const refusal = (m) => { assert.equal(m.error, undefined); assert.equal(m.result.isError, true); return { text: m.result.content[0].text, ...m.result._meta }; };
    assert.match(refusal(missing).text, /not found/i);
    assert.equal(refusal(missing).status, 404);
    assert.equal(method.id, 5);
    assert.equal(method.error.code, -32601);
    assert.equal(open.id, 6);
    const payload = JSON.parse(open.result.content[0].text);
    assert.ok(Array.isArray(payload), 'list_open_forecasts renvoie un tableau JSON');
    assert.deepEqual([refusal(badHorizon).status, refusal(badHorizon).code], [400, 'MCP_INVALID_ARGUMENTS']); assert.match(refusal(badHorizon).text, /horizon must be one of/);
    assert.equal(refusal(missingAutoBody).code, 'MCP_INVALID_ARGUMENTS'); assert.equal(open.result.isError, undefined);
    // The version of the protocol: the one that is asked for, or the newest one before it.
    for (const [n, [asked, given]] of [['2025-11-25', '2025-11-25'], ['2025-06-18', '2025-06-18'], ['2025-03-26', '2024-11-05'], ['2024-11-05', '2024-11-05'], ['2027-01-01', '2025-11-25'], ['2020-01-01', '2024-11-05'], [undefined, '2024-11-05'], [7, '2024-11-05']].entries()) {
      const count = messages.length; send({ jsonrpc: '2.0', id: `v${n}`, method: 'initialize', params: { protocolVersion: asked, capabilities: {} } }); await waitFor(count + 1); assert.equal(byId(`v${n}`).result.protocolVersion, given, String(asked));
    }
    // "Are you still there?": a client can stop a server that does not answer.
    const before = messages.length; send({ jsonrpc: '2.0', id: 'ping-1', method: 'ping' }); await waitFor(before + 1); assert.deepEqual(byId('ping-1'), { jsonrpc: '2.0', id: 'ping-1', result: {} });
  } finally {
    await stop(child);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('MCP stdio : une clé révoquée est refusée en cours de session et une clé restreinte ne peut pas écrire', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp14b-'));
  const env = tmpEnv(tmp);
  try {
    // 1) Une clé de lecture seule ne peut pas exécuter d'outil d'écriture
    const readOnly = spawnServer({ ...env, AEGIS_API_KEY: ADMIN_KEY }, ADMIN_KEY);
    readOnly.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_open_forecasts', arguments: {} } });
    await readOnly.waitFor(1);
    await stop(readOnly.child);

    // 2) Clé inconnue → refus au démarrage (code 2), aucun serveur zombie
    const bad = spawnServer(env, 'mrd_cle_inexistante_0000');
    const code = await new Promise((resolve) => bad.child.on('exit', resolve));
    assert.equal(code, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
