import { readJsonBody, parsePagination, pageEnvelope, countRows } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { BACKFILL_SECTIONS, runLiveBackfill } from '../ingestion/backfill.js';
import { getProviderUsageSummary } from '../ingestion/providerQuota.js';
import { getSecDiagnostics } from '../ingestion/secDiagnostics.js';
import { listSecQueue, retrySecQueueEntry } from '../ingestion/secQueueAdmin.js';
import { PERMISSION_MATRIX, ROLES, SCOPE_DESCRIPTIONS } from '../security/roles.js';

/** Administration (scope admin:jobs) : clés API, rôles, registre fournisseurs, backfill, files SEC, audit. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, db, config, security, authorizeAdmin } = c;
  if (method === 'GET' && pathname === '/api/v1/admin/api-keys') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    return sendJson(res, 200, { api_keys: security.listApiKeys() });
  }
  if (method === 'POST' && pathname === '/api/v1/admin/api-keys') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const body = (await readJsonBody(req, 4096)) ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
    let created;
    try {
      created = security.createApiKey({ name: body.name, scopes: body.scopes, role: body.role }, { actor: principal });
    } catch (err) {
      if (err.statusCode === 403) security.audit({ actor: principal.actor, action: 'api_key_create_denied', resource: 'api_keys', details: { role: typeof body.role === 'string' ? body.role.slice(0, 20) : null } });
      throw err;
    }
    security.audit({ actor: principal.actor, action: 'api_key_create', resource: created.id, details: { role: created.role, scopes: created.scopes } });
    return sendJson(res, 201, { api_key: created, delivery: 'one_time' });
  }
  const revokeMatch = pathname.match(/^\/api\/v1\/admin\/api-keys\/([^/]+)\/revoke$/);
  if (method === 'POST' && revokeMatch) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const id = decodeURIComponent(revokeMatch[1]);
    if (id === principal.id) return sendJson(res, 400, { error: 'Impossible de révoquer la clé utilisée pour cette requête.' });
    const revoked = security.revokeApiKey(id, { actor: principal });
    if (!revoked) return sendJson(res, 404, { error: `Clé introuvable ou déjà révoquée : ${id}` });
    security.audit({ actor: principal.actor, action: 'api_key_revoke', resource: id });
    return sendJson(res, 200, { id, active: false });
  }
  const roleMatch = pathname.match(/^\/api\/v1\/admin\/api-keys\/([^/]+)\/role$/);
  if (method === 'POST' && roleMatch) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const id = decodeURIComponent(roleMatch[1]);
    const body = (await readJsonBody(req, 1024)) ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
    if (id === principal.id) return sendJson(res, 400, { error: 'Impossible de modifier le rôle de la clé utilisée pour cette requête.' });
    let updated;
    try {
      updated = security.setApiKeyRole(id, body.role, { actor: principal });
    } catch (err) {
      if (err.statusCode === 403 || err.statusCode === 409) security.audit({ actor: principal.actor, action: 'api_key_role_change_denied', resource: id, details: { status: err.statusCode, role: typeof body.role === 'string' ? body.role.slice(0, 20) : null } });
      throw err;
    }
    security.audit({ actor: principal.actor, action: 'api_key_role_change', resource: id, details: { role: updated.role, scopes: updated.scopes } });
    return sendJson(res, 200, { api_key: updated });
  }
  if (method === 'GET' && pathname === '/api/v1/admin/permissions') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    return sendJson(res, 200, {
      roles: Object.entries(ROLES).map(([id, role]) => ({ id, label: role.label, description: role.description, scopes: role.scopes })),
      scopes: Object.entries(SCOPE_DESCRIPTIONS).map(([id, description]) => ({ id, description })),
      matrix: PERMISSION_MATRIX,
      notes: [
        'Les scopes sont contrôlés côté serveur sur chaque route ; masquer un bouton n’est pas une frontière.',
        'admin:jobs couvre tous les scopes métier ; seul admin:owner permet de gérer les clés administrateur.',
        'Le rôle est un libellé d’administration ; une clé « custom » porte une combinaison libre de scopes.',
      ],
    });
  }

  // Registre fournisseurs et coffre de clés (migration 015). Le secret n'est jamais renvoyé ni journalisé.
  if (method === 'GET' && pathname === '/api/v1/admin/providers') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    return sendJson(res, 200, { providers: ctx.providers.list(), storage: ctx.providers.storageStatus(), usage: getProviderUsageSummary(db) });
  }
  if (method === 'GET' && pathname === '/api/v1/admin/providers/usage') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    return sendJson(res, 200, { usage: getProviderUsageSummary(db) });
  }
  if (method === 'POST' && pathname === '/api/v1/admin/backfill') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const rl = security.checkRateLimit(`admin-backfill:${principal.id}`, { maxRequests: 2, windowMs: 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de lancements de backfill : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
    const body = await readJsonBody(req, 8192);
    if (body && (typeof body !== 'object' || Array.isArray(body))) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
    const sections = Array.isArray(body?.sections) ? body.sections.filter((s) => BACKFILL_SECTIONS.includes(s)) : BACKFILL_SECTIONS;
    const tickers = Array.isArray(body?.tickers) ? body.tickers.filter((t) => typeof t === 'string' && /^[A-Za-z0-9.^_-]{1,32}$/.test(t.trim())) : null;
    const range = ['1mo', '3mo', '6mo', '1y', '2y', '5y', 'max'].includes(body?.range) ? body.range : '5y';
    const report = await runLiveBackfill({
      db,
      ingestion: ctx.ingestion,
      config,
      tickers,
      sections,
      range,
      incremental: body?.incremental === true,
      dryRun: body?.dry_run === true,
      logger: ctx.logger,
    });
    security.audit({ actor: principal.actor, action: 'admin_backfill', resource: 'backfill', details: { status: report.status, written: report.totals?.written || 0, errors: report.totals?.errors || 0 } });
    return sendJson(res, 200, report);
  }
  const providerAction = pathname.match(/^\/api\/v1\/admin\/providers\/([a-z0-9_]{1,64})\/(credential|credential\/revoke|enabled|test)$/);
  if (method === 'POST' && providerAction) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const [, providerId, action] = providerAction;
    try {
      const readObject = async (max) => {
        const body = await readJsonBody(req, max);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Objet JSON attendu.'), { statusCode: 400 });
        return body;
      };
      if (action === 'credential') {
        const body = await readObject(4096);
        let result;
        try {
          result = ctx.providers.setCredential(providerId, body.secret, principal.actor);
        } catch (err) {
          // Tentative refusée tracée sans aucune donnée soumise (ni secret, ni longueur).
          security.audit({ actor: principal.actor, action: 'provider_credential_rejected', resource: providerId, details: { status: err.statusCode || 500, code: err.code || null } });
          throw err;
        }
        // Audit : empreinte et identifiants uniquement, jamais la valeur.
        security.audit({ actor: principal.actor, action: 'provider_credential_set', resource: providerId,
          details: { credential_id: result.provider.credential.id, fingerprint: result.provider.credential.fingerprint, replaced: result.replaced } });
        return sendJson(res, 201, { provider: result.provider, replaced: result.replaced, delivery: 'write_only' });
      }
      if (action === 'credential/revoke') {
        const before = ctx.providers.describe(providerId).credential;
        const provider = ctx.providers.revokeCredential(providerId, principal.actor);
        security.audit({ actor: principal.actor, action: 'provider_credential_revoke', resource: providerId, details: { credential_id: before.id } });
        return sendJson(res, 200, { provider });
      }
      if (action === 'enabled') {
        const body = await readObject(1024);
        const provider = ctx.providers.setEnabled(providerId, body.enabled, principal.actor);
        security.audit({ actor: principal.actor, action: body.enabled ? 'provider_enable' : 'provider_disable', resource: providerId });
        return sendJson(res, 200, { provider });
      }
      const rl = security.checkRateLimit(`provider-test:${principal.id}`, { maxRequests: 6, windowMs: 60_000 });
      if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de tests fournisseurs : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
      const result = await ctx.providers.test(providerId);
      security.audit({ actor: principal.actor, action: 'provider_test', resource: providerId, details: { status: result.status, http_status: result.http_status } });
      return sendJson(res, 200, { result, provider: ctx.providers.describe(providerId) });
    } catch (err) {
      // 503 explicite (clé maîtresse absente) : message d'exploitation sûr, sans détail interne.
      if (err.code === 'secrets_storage_unavailable') return sendJson(res, 503, { error: err.message, code: err.code });
      throw err;
    }
  }

  if (method === 'GET' && pathname === '/api/v1/admin/insider/queue') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const keys = [...urlObj.searchParams.keys()];
    if (new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Filtres SEC répétés interdits.' });
    return sendJson(res, 200, listSecQueue(db, Object.fromEntries(urlObj.searchParams)));
  }

  if (method === 'POST' && pathname === '/api/v1/admin/insider/queue/retry') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const body = await readJsonBody(req, 4096);
    return sendJson(res, 200, retrySecQueueEntry(db, body, principal.actor));
  }

  if (method === 'GET' && pathname === '/api/v1/admin/insider/observations') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const keys = [...urlObj.searchParams.keys()];
    if (new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Filtres SEC répétés interdits.' });
    return sendJson(res, 200, getSecDiagnostics(db, Object.fromEntries(urlObj.searchParams)));
  }

  if (method === 'GET' && pathname === '/api/v1/admin/audit') {
    const principal = authorizeAdmin(req, res, 'read:audit');
    if (!principal) return true;
    const pg = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 500 });
    const total = countRows(db, 'SELECT COUNT(*) AS c FROM audit_log');
    const entries = db.prepare('SELECT * FROM audit_log ORDER BY ts DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
    return sendJson(res, 200, { entries, pagination: pageEnvelope(pg, total) });
  }

  return false;
}
