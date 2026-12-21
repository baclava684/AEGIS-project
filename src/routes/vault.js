import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';

/**
 * Vault Obsidian piloté depuis l'application (Paramètres → Obsidian) : réglages persistés, test de connexion,
 * synchronisation immédiate et état. Toutes les routes exigent `admin:jobs` (session : en-tête anti-CSRF) ;
 * la clé de l'API REST n'est jamais renvoyée (`has_rest_key` seulement). Chemins littéraux : ils sont
 * comparés à openapi.yaml par tests/78-repo-hygiene.test.js.
 */

/** Détail d'audit sans secret : champs modifiés, jamais leurs valeurs sensibles. */
function auditFields(body) {
  if (!body || typeof body !== 'object') return [];
  return Object.keys(body).filter((k) => k !== 'rest_key').concat(body.rest_key ? ['rest_key (remplacée)'] : []).slice(0, 12);
}

export async function handle(c) {
  const { req, res, method, pathname, ctx, security, authorizeAdmin } = c;
  if (!pathname.startsWith('/api/v1/admin/vault/')) return false;
  const service = ctx.vaultSync;

  if (method === 'GET' && pathname === '/api/v1/admin/vault/status') {
    if (!authorizeAdmin(req, res)) return true;
    return sendJson(res, 200, service.status());
  }

  if (method === 'GET' && pathname === '/api/v1/admin/vault/settings') {
    if (!authorizeAdmin(req, res)) return true;
    return sendJson(res, 200, { ...service.getSettings(), status: service.status() });
  }

  if (method === 'PUT' && pathname === '/api/v1/admin/vault/settings') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const body = await readJsonBody(req, 16 * 1024);
    try {
      const out = await service.apply(body, { actor: principal.actor });
      security.audit({ actor: principal.actor, action: 'vault_settings_update', resource: 'vault', details: { fields: auditFields(body), mode: out.status.mode, sync: out.sync?.status ?? null } });
      return sendJson(res, 200, out);
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 409) {
        security.audit({ actor: principal.actor, action: 'vault_settings_rejected', resource: 'vault', details: { fields: auditFields(body), code: err.statusCode } });
        return sendJson(res, err.statusCode, { error: err.message, errors: err.errors || [err.message] });
      }
      throw err;
    }
  }

  if (method === 'DELETE' && pathname === '/api/v1/admin/vault/settings') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    try {
      const out = await service.reset({ actor: principal.actor });
      security.audit({ actor: principal.actor, action: 'vault_settings_reset', resource: 'vault', details: { mode: out.status.mode } });
      return sendJson(res, 200, out);
    } catch (err) {
      if (err.statusCode === 409) return sendJson(res, 409, { error: err.message, errors: [err.message] });
      throw err;
    }
  }

  if (method === 'POST' && pathname === '/api/v1/admin/vault/settings/test') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const body = await readJsonBody(req, 16 * 1024);
    const out = await service.test(body);
    security.audit({ actor: principal.actor, action: 'vault_settings_test', resource: 'vault', details: { mode: out.mode, ok: out.ok } });
    return sendJson(res, 200, out);
  }

  // « Utiliser ce vault » : rattachement explicite à un vault déclaré dans Obsidian (obsidian.json).
  if (method === 'POST' && pathname === '/api/v1/admin/vault/relocate') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const body = await readJsonBody(req, 4 * 1024);
    const target = body && typeof body === 'object' && !Array.isArray(body) ? body.path : undefined;
    try {
      const out = await service.relocate(target, { actor: principal.actor });
      security.audit({ actor: principal.actor, action: 'vault_relocate', resource: 'vault', details: { to: out.status.path, sync: out.sync?.status ?? null } });
      return sendJson(res, 200, out);
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 409) {
        security.audit({ actor: principal.actor, action: 'vault_relocate_rejected', resource: 'vault', details: { code: err.statusCode } });
        return sendJson(res, err.statusCode, { error: err.message, errors: err.errors || [err.message] });
      }
      throw err;
    }
  }

  if (method === 'POST' && pathname === '/api/v1/admin/vault/sync') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const out = await service.syncNow();
    security.audit({ actor: principal.actor, action: 'vault_sync_now', resource: 'vault', correlationId: null, details: { status: out.status, rows: out.rows ?? 0 } });
    const code = out.status === 'skipped' ? 409 : out.status === 'failed' ? 502 : 200;
    return sendJson(res, code, { sync: out, status: service.status() });
  }

  return false;
}
