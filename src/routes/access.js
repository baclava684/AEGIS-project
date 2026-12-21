import crypto from 'node:crypto';
import { readJsonBody, parsePagination, pageEnvelope, countRows } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { DEFAULT_GRANTED_SCOPES, VALID_SCOPES } from '../security/auth.js';
import { PRIVILEGED_SCOPES, isPrivileged } from '../security/roles.js';

/** Référence de demande d'accès lisible (ACC-AAAA-NNNNNN) avec rejet en cas de collision UNIQUE. */
function insertAccessRequest(ctx, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = `ACC-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
    const now = new Date().toISOString();
    try {
      ctx.db.prepare(`
        INSERT INTO access_requests (id, reference, prenom, nom, email, telephone, profil, objectif, rgpd_consent, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(`acc_${crypto.randomBytes(6).toString('hex')}`, ref, String(body.prenom).slice(0, 120), String(body.nom).slice(0, 120), String(body.email).slice(0, 254), body.telephone ? String(body.telephone).slice(0, 40) : null, String(body.profil).slice(0, 80), String(body.objectif).slice(0, 240), now);
      return ref;
    } catch (err) {
      if (!/UNIQUE/.test(String(err.message))) throw err;
    }
  }
  throw new Error('Impossible de générer une référence unique, réessayez.');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Demandes d’accès publiques (honeypot + rate-limit) et leur traitement administrateur. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ip, ctx, db, security, authorizeAdmin } = c;
  // ---- Access requests (§8.1 — honeypot + rate-limit 5 / 10 min / IP) ----
  if (method === 'POST' && pathname === '/api/v1/access-requests') {
    const rl = security.checkRateLimit(`access:${ip}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Trop de tentatives. Réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
    }
    const body = await readJsonBody(req);
    if (body._company && String(body._company).trim() !== '') {
      return sendJson(res, 400, { error: 'Requête rejetée (anti-spam).' });
    }
    if (!body.prenom || !body.nom || !body.email || !body.profil || !body.objectif || !body.rgpd) {
      return sendJson(res, 400, { error: 'Champs obligatoires manquants ou consentement RGPD non coché.' });
    }
    if (!EMAIL_RE.test(String(body.email).trim())) {
      return sendJson(res, 400, { error: 'Adresse e-mail invalide.' });
    }
    const ref = insertAccessRequest(ctx, { ...body, email: String(body.email).trim() });
    security.audit({ actor: `ip:${ip}`, action: 'access_request', resource: ref });
    return sendJson(res, 201, { reference: ref, status: 'pending' });
  }

  // ---- Administration (scope admin:jobs) ----
  if (method === 'GET' && pathname === '/api/v1/admin/access-requests') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const pg = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    const status = urlObj.searchParams.get('status') || 'pending';
    if (!['pending', 'approved', 'rejected', 'all'].includes(status)) return sendJson(res, 400, { error: 'status invalide (pending, approved, rejected, all).' });
    const clause = status === 'all' ? '' : 'WHERE status = ?';
    const params = status === 'all' ? [] : [status];
    const total = countRows(db, `SELECT COUNT(*) AS c FROM access_requests ${clause}`, ...params);
    const requests = db.prepare(`SELECT * FROM access_requests ${clause} ORDER BY created DESC LIMIT ? OFFSET ?`).all(...params, pg.limit, pg.offset);
    return sendJson(res, 200, { requests, pagination: pageEnvelope(pg, total) });
  }
  const approveMatch = pathname.match(/^\/api\/v1\/admin\/access-requests\/([^/]+)\/(approve|reject)$/);
  if (method === 'POST' && approveMatch) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const reference = decodeURIComponent(approveMatch[1]);
    const decision = approveMatch[2];
    const body = await readJsonBody(req);
    const row = db.prepare('SELECT * FROM access_requests WHERE reference = ?').get(reference);
    if (!row) return sendJson(res, 404, { error: `Demande introuvable : ${reference}` });
    if (row.status !== 'pending') return sendJson(res, 409, { error: `Demande déjà traitée (${row.status}).` });
    const now = new Date().toISOString();
    const note = body.note ? String(body.note).slice(0, 400) : null;

    if (decision === 'reject') {
      db.prepare('UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?, decision_note = ? WHERE reference = ?')
        .run('rejected', now, principal.actor, note, reference);
      security.audit({ actor: principal.actor, action: 'access_request_reject', resource: reference, details: { note } });
      return sendJson(res, 200, { reference, status: 'rejected', decided_at: now });
    }

    const scopes = body.scopes === undefined ? DEFAULT_GRANTED_SCOPES : body.scopes;
    // Une demande d'accès publique n'obtient jamais de scope administratif (admin:jobs, admin:owner).
    if (!Array.isArray(scopes) || scopes.some((s) => !VALID_SCOPES.includes(s)) || isPrivileged(scopes)) {
      return sendJson(res, 400, { error: `Scopes invalides : ${VALID_SCOPES.filter((s) => !PRIVILEGED_SCOPES.includes(s)).join(', ')} uniquement.` });
    }
    const created = security.createApiKey({ name: `Accès ${row.prenom} ${row.nom} (${reference})`.slice(0, 120), scopes }, { actor: principal });
    db.prepare('UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?, decision_note = ?, api_key_id = ? WHERE reference = ?')
      .run('approved', now, principal.actor, note, created.id, reference);
    security.audit({ actor: principal.actor, action: 'access_request_approve', resource: reference, details: { api_key_id: created.id, scopes: created.scopes } });
    // La clé en clair n'est renvoyée qu'une seule fois : elle n'est stockée que hachée (SHA-256)
    return sendJson(res, 200, {
      reference,
      status: 'approved',
      decided_at: now,
      api_key: { id: created.id, name: created.name, key: created.key, scopes: created.scopes },
      delivery: 'one_time',
    });
  }
  return false;
}
