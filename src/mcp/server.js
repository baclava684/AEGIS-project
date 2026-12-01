#!/usr/bin/env node
/**
 * Serveur MCP stdio (JSON-RPC 2.0) pour Méridien.
 * Exige MERIDIEN_API_KEY dans l'environnement afin d'appliquer les scopes et le journal d'audit.
 */
import readline from 'node:readline';
import { createAppContext } from '../app.js';
import { MCP_TOOL_DEFINITIONS, invokeMcpTool } from './tools.js';

const ctx = await createAppContext({ startScheduler: false, silentLogs: true });

// `MERIDIEN_API_KEY` est OBLIGATOIRE (MCP.md) : aucun repli silencieux sur la clé admin par défaut,
// qui possède tous les scopes (dont write:vault) — un serveur MCP mal configuré ne doit pas tourner en admin.
const rawKey = (process.env.MERIDIEN_API_KEY || '').trim();
if (!rawKey) {
  console.error('MERIDIEN_API_KEY manquant : définissez la clé API (scopes restreints) avant de lancer le serveur MCP.');
  process.exit(2);
}
const principal = ctx.security.verifyApiKey(rawKey);
if (!principal) {
  console.error('MERIDIEN_API_KEY invalide ou révoquée (aucune clé active ne correspond).');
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
      if (!principal) {
        send({ jsonrpc: '2.0', id: req.id, error: { code: -32001, message: 'Clé API invalide ou révoquée' } });
        return;
      }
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
        send({ jsonrpc: '2.0', id: req.id, error: { code: err.statusCode === 403 ? -32002 : -32000, message: err.message, data: { status: err.statusCode || 500, code: err.code || null } } });
      }
      return;
    }

    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `Méthode non supportée : ${req.method}` } });
  } catch (err) {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32000, message: err.message } });
  }
});
