#!/usr/bin/env node
/**
 * Serveur MCP stdio (JSON-RPC 2.0) pour Méridien.
 * Exige MERIDIEN_API_KEY dans l'environnement afin d'appliquer les scopes et le journal d'audit.
 */
import fs from 'node:fs';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { createAppContext } from '../app.js';
import { loadConfig } from '../config.js';
import { SecurityManager } from '../security/auth.js';
import { MCP_TOOL_DEFINITIONS, invokeMcpTool } from './tools.js';

// `MERIDIEN_API_KEY` est OBLIGATOIRE (MCP.md) : aucun repli silencieux sur la clé admin par défaut,
// qui possède tous les scopes (dont write:vault) — un serveur MCP mal configuré ne doit pas tourner en admin.
const rawKey = (process.env.MERIDIEN_API_KEY || '').trim();
if (!rawKey) {
  console.error('MERIDIEN_API_KEY manquant : définissez la clé API (scopes restreints) avant de lancer le serveur MCP.');
  process.exit(2);
}

/**
 * Authentification AVANT le bootstrap lourd : une clé absente, inconnue ou
 * révoquée ne doit ni créer la base, ni seeder, ni écrire le vault.
 * Le magasin est ouvert en lecture seule ; seule la première initialisation
 * légitime de la clé admin configurée est déléguée à `createAppContext`.
 */
function authenticateBeforeBootstrap(raw) {
  const cfg = loadConfig();
  const dbExists = cfg.dbPath === ':memory:' || fs.existsSync(cfg.dbPath);
  let db = null;
  let principal = null;
  let storeEmpty = !dbExists;
  try {
    if (dbExists) {
      db = cfg.dbPath === ':memory:' ? new DatabaseSync(':memory:') : new DatabaseSync(cfg.dbPath, { readOnly: true });
      const hasKeysTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='api_keys'").get();
      if (hasKeysTable) {
        const count = db.prepare('SELECT COUNT(*) AS c FROM api_keys').get().c;
        storeEmpty = count === 0;
        if (count > 0) {
          const security = new SecurityManager({
            db,
            sessionSecret: cfg.sessionSecret,
            sessionTtlMs: cfg.sessionTtlMs,
            cookieSecure: cfg.cookieSecure,
          });
          principal = security.verifyApiKey(raw);
        }
      }
      if (!principal && storeEmpty && raw === cfg.defaultAdminApiKey) {
        // Reproduire la condition d'initialisation de createAppContext sans écrire.
        const hasCompanies = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='companies'").get();
        const companyCount = hasCompanies ? db.prepare('SELECT COUNT(*) AS c FROM companies').get().c : 0;
        if (cfg.appEnv === 'production' || companyCount === 0) principal = { bootstrap: true };
      }
    } else if (storeEmpty && raw === cfg.defaultAdminApiKey) {
      // Base absente : le premier démarrage initialise la clé admin configurée.
      principal = { bootstrap: true };
    }
  } catch {
    principal = null;
  } finally {
    db?.close();
  }
  return { cfg, principal };
}

const { cfg, principal: preAuth } = authenticateBeforeBootstrap(rawKey);
if (!preAuth) {
  console.error('MERIDIEN_API_KEY invalide ou révoquée (aucune clé active ne correspond).');
  process.exit(2);
}

const ctx = await createAppContext({ startScheduler: false, silentLogs: true });
const principal = ctx.security.verifyApiKey(rawKey);
if (!principal) {
  console.error('MERIDIEN_API_KEY invalide ou révoquée (aucune clé active ne correspond).');
  ctx.close();
  process.exit(2);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }

  // Notification JSON-RPC (sans `id`, ex. `notifications/initialized`) : ne JAMAIS répondre
  if (!req || typeof req !== 'object' || req.id === undefined || req.method === undefined) return;

  try {
    if (req.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'meridien-mcp', version: ctx.config.version },
          capabilities: { tools: {} },
        },
      });
      return;
    }

    if (req.method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: MCP_TOOL_DEFINITIONS },
      });
      return;
    }

    if (req.method === 'tools/call') {
      try {
        const out = await invokeMcpTool({
          toolName: req.params?.name,
          args: req.params?.arguments || {},
          principal,
          ctx,
        });
        send({
          jsonrpc: '2.0',
          id: req.id,
          result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] },
        });
      } catch (err) {
        // Erreur métier (outil inconnu, scope insuffisant, chemin hors vault…) → erreur JSON-RPC, pas un crash
        const rpcCode = err.statusCode === 403 ? -32002 : (err.statusCode === 400 ? -32602 : -32000);
        send({ jsonrpc: '2.0', id: req.id, error: { code: rpcCode, message: err.statusCode >= 400 && err.statusCode < 500 ? err.message : 'Erreur interne du serveur.', data: { status: err.statusCode || 500, code: err.code || null } } });
      }
      return;
    }

    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `Méthode non supportée : ${req.method}` } });
  } catch (err) {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32000, message: 'Erreur interne du serveur.' } });
  }
});
