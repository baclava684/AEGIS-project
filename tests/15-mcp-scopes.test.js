import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO_ROOT, 'src', 'mcp', 'server.js');
const ADMIN_KEY = process.env.DEFAULT_ADMIN_API_KEY;

function baseEnv(tmp) {
  return {
    ...process.env,
    DB_PATH: path.join(tmp, 'mcp15.db'),
    OBSIDIAN_VAULT_PATH: path.join(tmp, 'vault'),
    VAULT_BACKUP_DIR: path.join(tmp, 'bk'),
    ENABLE_SCHEDULER: 'false',
    ENABLE_LIVE_FETCH: 'false',
  };
}

/** Exécute une séquence de requêtes JSON-RPC dans un processus serveur neuf et renvoie les réponses. */
async function runSession(env, apiKey, requests, timeoutMs = 30_000) {
  const child = spawn(process.execPath, [SCRIPT], {
    env: { ...env, AEGIS_API_KEY: apiKey },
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
  for (const req of requests) child.stdin.write(`${JSON.stringify(req)}\n`);
  const deadline = Date.now() + timeoutMs;
  while (messages.length < requests.length && Date.now() < deadline && child.exitCode === null) {
    await new Promise((r) => setTimeout(r, 25));
  }
  child.kill();
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.on('exit', resolve);
    setTimeout(resolve, 5_000);
  });
  const byId = (id) => messages.find((m) => m.id === id);
  return { messages, byId };
}

test('MCP scopes : une clé lecture seule ne peut pas écrire, une clé absente des scopes est refusée', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp15-'));
  const env = baseEnv(tmp);
  try {
    // Initialise la base (migrations + seed) puis crée deux clés restreintes.
    const { createAppContext } = await import('../src/app.js');
    const ctx = await createAppContext({
      startScheduler: false,
      silentLogs: true,
      skipBootstrapSync: true,
      skipRecovery: true,
      configOverrides: {
        dbPath: env.DB_PATH,
        vaultPath: env.OBSIDIAN_VAULT_PATH,
        vaultBackupDir: env.VAULT_BACKUP_DIR,
        sessionSecret: 'test-secret',
      },
    });
    const reader = ctx.security.createApiKey({ name: 'lecture', scopes: ['read:data'] });
    const analyst = ctx.security.createApiKey({ name: 'analyste', scopes: ['read:data', 'write:analyses'] });
    ctx.close();

    // 1) Clé `read:data` : lecture OK, écriture refusée (403)
    const read = await runSession(env, reader.key, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_open_forecasts', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'write_vault_note', arguments: { id: 'n1', type: 'news', filename: 'NEWS--test.md', autoBody: 'x' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_company_context', arguments: { ticker: 'AIR.PA' } } },
    ]);
    assert.equal(read.byId(2).result.content.length, 1, 'liste des prévisions ouvertes autorisée'); assert.equal(read.byId(2).result.isError, undefined);
    assert.equal(read.byId(3).result._meta.status, 403, 'écriture refusée pour une clé read:data');
    assert.match(read.byId(3).result.content[0].text, /write:vault/);
    assert.equal(read.byId(4).result._meta.status, 403, 'contexte vault refusé sans read:vault');
    assert.match(read.byId(4).result.content[0].text, /read:vault/);

    // 2) Clé `write:analyses` : résolution d'une prévision ensuite (404 = scope accordé, métier refusé)
    const analystSession = await runSession(env, analyst.key, [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'resolve_forecast', arguments: { forecast_id: 'fc_inexistant', outcome_price: 10 } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'write_vault_note', arguments: { id: 'n2', type: 'news', filename: 'NEWS--test2.md', autoBody: 'x' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'resolve_forecast', arguments: { forecast_id: 'fc_inexistant', outcome_price: -3 } } },
    ]);
    assert.equal(analystSession.byId(1).result._meta.status, 404, 'scope write:analyses accordé : le refus vient du métier');
    assert.equal(analystSession.byId(2).result._meta.status, 403, 'write:vault toujours requis pour écrire une note');
    assert.equal(analystSession.byId(3).result._meta.status, 400, 'prix négatif refusé avant toute écriture');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('MCP scopes : le serveur refuse de démarrer sans clé, la clé par défaut fonctionne (scripts), une clé révoquée est rejetée', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp15b-'));
  const env = baseEnv(tmp);
  try {
    const noKey = { ...env };
    delete noKey.AEGIS_API_KEY;
    const refused = spawnSync(process.execPath, [SCRIPT], { env: noKey, input: '', encoding: 'utf8', timeout: 30_000 });
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /AEGIS_API_KEY missing/);

    // Initialise la base, crée puis révoque une clé
    const { createAppContext } = await import('../src/app.js');
    const ctx = await createAppContext({
      startScheduler: false,
      silentLogs: true,
      skipBootstrapSync: true,
      skipRecovery: true,
      configOverrides: { dbPath: env.DB_PATH, vaultPath: env.OBSIDIAN_VAULT_PATH, vaultBackupDir: env.VAULT_BACKUP_DIR, sessionSecret: 'test-secret' },
    });
    const doomed = ctx.security.createApiKey({ name: 'éphémère', scopes: ['read:data'] });
    ctx.security.revokeApiKey(ctx.security.listApiKeys().find((k) => k.id === doomed.id).id);
    ctx.close();

    const revoked = spawnSync(process.execPath, [SCRIPT], { env: { ...env, AEGIS_API_KEY: doomed.key }, input: '', encoding: 'utf8', timeout: 30_000 });
    assert.equal(revoked.status, 2);
    assert.match(revoked.stderr, /invalid or revoked/);

    // La clé admin de démonstration reste utilisable (compatibilité des scripts documentés)
    const admin = await runSession(env, ADMIN_KEY, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]);
    assert.equal(admin.byId(1).result.serverInfo.name, 'aegis-mcp');
    assert.equal(admin.byId(2).result.tools.length, 27);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
