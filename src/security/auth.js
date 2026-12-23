import crypto from 'node:crypto';
import { PUBLIC_ADMIN_KEY } from '../config.js';
import { hashApiKey } from '../db/seed.js';
import { ALL_SCOPES, ROLES, ROLE_NAMES, inferRole, isPrivileged, scopesGrant } from './roles.js';

export const VALID_SCOPES = [...ALL_SCOPES];
/** Intervalle minimal entre deux écritures de last_used_at pour une même clé (limite l'amplification d'écriture). */
const LAST_USED_RESOLUTION_MS = 60_000;
/** Sessions expirées conservées pour l'historique « appareils » avant purge. */
const SESSION_HISTORY_MS = 7 * 24 * 3600 * 1000;
const SESSION_ID_RE = /^[a-f0-9]{32}$/;

/** Scopes accordés par défaut à une demande d'accès approuvée (moindre privilège). */
export const DEFAULT_GRANTED_SCOPES = ['read:data', 'read:vault'];

/** En-tête anti-CSRF exigé pour toute écriture authentifiée par cookie de session. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'aegis-spa';
export const SESSION_COOKIE = 'mrd_session';
/** Behind HTTPS: with this prefix, the browser refuses a cookie set by another subdomain or without `Secure` (OWASP ASVS 5.0, 3.3.1 and 3.3.3). */
export const SECURE_SESSION_COOKIE = `__Host-${SESSION_COOKIE}`;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function extractApiKey(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (typeof req.headers['x-api-key'] === 'string') return req.headers['x-api-key'].trim();
  return null;
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      out[name] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

export class SecurityManager {
  constructor({ db, sessionSecret, sessionTtlMs = 8 * 3600 * 1000, cookieSecure = false }) {
    this.db = db;
    this.sessionSecret = sessionSecret;
    this.sessionTtlMs = sessionTtlMs;
    this.cookieSecure = cookieSecure;
    this.rateBuckets = new Map();
  }

  // ---------------------------------------------------------------------------
  // Clés API (SHA-256, scopes ADR-006)
  // ---------------------------------------------------------------------------
  /** Résout `{ role }` ou `{ scopes }` en liste de scopes validée et rôle enregistré. */
  resolveGrant({ role, scopes }) {
    if (role !== undefined && role !== null) {
      if (typeof role !== 'string' || !ROLE_NAMES.includes(role)) throw httpError(400, `Invalid role: ${ROLE_NAMES.join(', ')} expected.`);
      if (scopes !== undefined && scopes !== null) throw httpError(400, 'Provide a role or a list of scopes, not both.');
      return { role, scopes: [...ROLES[role].scopes] };
    }
    if (!Array.isArray(scopes)) throw httpError(400, 'List of scopes required.');
    const invalid = scopes.filter((s) => !VALID_SCOPES.includes(s));
    if (invalid.length > 0) throw httpError(400, `Invalid scopes: ${invalid.map((s) => String(s).slice(0, 40)).join(', ')}.`);
    const cleanScopes = [...new Set(scopes)];
    if (cleanScopes.length === 0) throw httpError(400, 'At least one valid scope required.');
    // admin:owner n'a de sens qu'avec admin:jobs : sinon une clé « propriétaire » ne pourrait rien administrer.
    if (cleanScopes.includes('admin:owner') && !cleanScopes.includes('admin:jobs')) throw httpError(400, 'admin:owner requires admin:jobs.');
    return { role: inferRole(cleanScopes), scopes: cleanScopes };
  }

  /**
   * Garde-fou d'escalade : on n'accorde que ce que l'on détient, et la gestion d'une clé
   * administrative (admin:jobs / admin:owner) exige admin:owner. `actor` absent = appel interne (seed, tests).
   */
  assertCanGrant(actor, scopes) {
    if (!actor) return;
    if (isPrivileged(scopes) && !this.hasScope(actor, 'admin:owner')) {
      throw httpError(403, 'Scope admin:owner required to manage an administrator key.');
    }
    const missing = scopes.filter((s) => !this.hasScope(actor, s));
    if (missing.length) throw httpError(403, `Cannot grant scopes you do not hold: ${missing.join(', ')}.`);
  }

  createApiKey({ name, scopes, role } = {}, { actor = null } = {}) {
    const cleanName = String(name || '').trim().slice(0, 120);
    if (!cleanName) throw httpError(400, 'Key name required.');
    const grant = this.resolveGrant({ role, scopes });
    this.assertCanGrant(actor, grant.scopes);

    const rawKey = `mrd_${crypto.randomBytes(24).toString('hex')}`;
    const id = `key_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created, role)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(id, cleanName, hashApiKey(rawKey), JSON.stringify(grant.scopes), now, grant.role);
    return { id, name: cleanName, key: rawKey, scopes: grant.scopes, role: grant.role, created: now };
  }

  listApiKeys() {
    return this.db.prepare('SELECT id, name, scopes_json, active, created, revoked_at, role, last_used_at FROM api_keys ORDER BY created DESC').all().map((r) => {
      const scopes = JSON.parse(r.scopes_json || '[]');
      return {
        id: r.id,
        name: r.name,
        scopes,
        role: r.role ?? inferRole(scopes),
        active: r.active === 1,
        created: r.created,
        revoked_at: r.revoked_at ?? null,
        last_used_at: r.last_used_at ?? null,
      };
    });
  }

  #activeOwnerCount(excludingId) {
    return this.db.prepare(`
      SELECT COUNT(*) AS n FROM api_keys
      WHERE active = 1 AND id != ? AND json_valid(scopes_json) AND json_type(scopes_json) = 'array'
        AND EXISTS (SELECT 1 FROM json_each(api_keys.scopes_json) WHERE value = 'admin:owner')
        AND EXISTS (SELECT 1 FROM json_each(api_keys.scopes_json) WHERE value = 'admin:jobs')
    `).get(excludingId).n;
  }

  #keyRow(id) {
    return this.db.prepare('SELECT * FROM api_keys WHERE id = ?').get(String(id)) || null;
  }

  /**
   * Révocation. Avec `actor` (API) : clé administrative ⇒ admin:owner requis ; la dernière clé
   * propriétaire active est protégée. Sans `actor` (exploitation locale, incident) : toujours possible.
   */
  revokeApiKey(id, { actor = null } = {}) {
    const row = this.#keyRow(id);
    if (!row || row.active !== 1) return false;
    const scopes = JSON.parse(row.scopes_json || '[]');
    if (actor && isPrivileged(scopes) && !this.hasScope(actor, 'admin:owner')) {
      throw httpError(403, 'Scope admin:owner required to revoke an administrator key.');
    }
    // Anti-verrouillage via l'API seulement : un exploitant (appel interne, incident) peut toujours révoquer.
    if (actor && scopes.includes('admin:owner') && this.#activeOwnerCount(row.id) === 0) {
      throw httpError(409, 'Cannot revoke the last active owner key.');
    }
    const now = new Date().toISOString();
    const res = this.db.prepare('UPDATE api_keys SET active = 0, revoked_at = ? WHERE id = ? AND active = 1').run(now, row.id);
    // Les sessions de la clé sont déjà refusées (clé inactive) ; on les marque pour que la liste soit exacte.
    if (res.changes > 0) {
      this.db.prepare("UPDATE web_sessions SET revoked_at = ?, revoked_reason = 'key_revoked' WHERE key_id = ? AND revoked_at IS NULL").run(now, row.id);
    }
    return res.changes > 0;
  }

  /** Change le rôle d'une clé active : ses scopes deviennent exactement ceux du rôle. */
  setApiKeyRole(id, role, { actor }) {
    const row = this.#keyRow(id);
    if (!row || row.active !== 1) throw httpError(404, `Key not found or revoked: ${String(id).slice(0, 64)}`);
    const grant = this.resolveGrant({ role });
    const current = JSON.parse(row.scopes_json || '[]');
    // Modifier une clé administrative, ou en créer une, relève du propriétaire.
    this.assertCanGrant(actor, [...new Set([...grant.scopes, ...(isPrivileged(current) ? ['admin:owner'] : [])])]);
    if (current.includes('admin:owner') && !grant.scopes.includes('admin:owner') && this.#activeOwnerCount(row.id) === 0) {
      throw httpError(409, 'Cannot demote the last active owner key.');
    }
    this.db.prepare('UPDATE api_keys SET scopes_json = ?, role = ? WHERE id = ? AND active = 1').run(JSON.stringify(grant.scopes), grant.role, row.id);
    return this.listApiKeys().find((k) => k.id === row.id);
  }

  #touch(row) {
    const last = row.last_used_at ? Date.parse(row.last_used_at) : 0;
    const now = Date.now();
    if (Number.isFinite(last) && now - last < LAST_USED_RESOLUTION_MS) return;
    try {
      this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date(now).toISOString(), row.id);
    } catch {
      // Base en lecture seule ou verrouillée : l'horodatage d'usage est indicatif, jamais bloquant.
    }
  }

  #touchSession(row) {
    const last = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
    const now = Date.now();
    if (Number.isFinite(last) && now - last < LAST_USED_RESOLUTION_MS) return;
    try {
      this.db.prepare('UPDATE web_sessions SET last_seen_at = ? WHERE id = ?').run(new Date(now).toISOString(), row.id);
    } catch {
      // Indicatif seulement, jamais bloquant.
    }
  }

  verifyApiKey(rawKey) {
    if (!rawKey || rawKey === PUBLIC_ADMIN_KEY) return null;
    const h = hashApiKey(rawKey);
    const row = this.db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1').get(h);
    if (!row) return null;
    this.#touch(row);
    return {
      id: row.id,
      name: row.name,
      actor: `apikey:${row.id}`,
      scopes: JSON.parse(row.scopes_json || '[]'),
      role: row.role ?? inferRole(JSON.parse(row.scopes_json || '[]')),
      via: 'api-key',
    };
  }

  hasScope(principal, requiredScope) {
    if (!principal) return false;
    return scopesGrant(principal.scopes, requiredScope);
  }

  // ---------------------------------------------------------------------------
  // Sessions signées (cookie HttpOnly SameSite=Strict) — pour le terminal web
  // ---------------------------------------------------------------------------
  signSession(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(data).digest('base64url');
    return `${data}.${sig}`;
  }

  verifySession(cookieVal) {
    if (!cookieVal || typeof cookieVal !== 'string' || !cookieVal.includes('.')) return null;
    const [data, sig, ...rest] = cookieVal.split('.');
    if (rest.length > 0 || !data || !sig) return null;
    const expected = crypto.createHmac('sha256', this.sessionSecret).update(data).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    let payload;
    try {
      payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!payload || typeof payload !== 'object') return null;
    if (typeof payload.exp !== 'number' || Date.now() >= payload.exp) return null;
    return payload;
  }

  /**
   * Ouvre une session pour une clé API valide. Chaque session est enregistrée côté serveur (`web_sessions`) :
   * elle peut être listée et révoquée individuellement (déconnexion d'un autre appareil) sans révoquer la clé.
   * Ni l'adresse IP ni le cookie ne sont stockés en clair : IP hachée (HMAC, 16 hex), agent utilisateur tronqué.
   */
  createSessionForKey(rawKey, { userAgent = null, ip = null } = {}) {
    const principal = this.verifyApiKey(rawKey);
    if (!principal) return null;
    const now = Date.now();
    const payload = {
      sub: principal.id,
      actor: principal.actor,
      scopes: principal.scopes,
      iat: now,
      exp: now + this.sessionTtlMs,
      jti: crypto.randomBytes(16).toString('hex'),
    };
    this.db.prepare('DELETE FROM web_sessions WHERE expires_at < ?').run(new Date(now - SESSION_HISTORY_MS).toISOString());
    this.db.prepare(`INSERT INTO web_sessions (id, key_id, created_at, expires_at, last_seen_at, user_agent, ip_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(payload.jti, principal.id, new Date(now).toISOString(), new Date(payload.exp).toISOString(),
      new Date(now).toISOString(), userAgent ? String(userAgent).replace(/[\u0000-\u001f]/g, ' ').slice(0, 200) : null, ip ? this.#ipHash(ip) : null);
    return { token: this.signSession(payload), principal, payload };
  }

  #ipHash(ip) {
    return crypto.createHmac('sha256', this.sessionSecret).update(`ip:${ip}`).digest('hex').slice(0, 16);
  }

  /** Session enregistrée, active et non expirée, appartenant à la clé `keyId`. */
  #activeSession(jti, keyId) {
    if (typeof jti !== 'string' || !SESSION_ID_RE.test(jti)) return null;
    return this.db.prepare('SELECT * FROM web_sessions WHERE id = ? AND key_id = ? AND revoked_at IS NULL AND expires_at > ?')
      .get(jti, keyId, new Date().toISOString()) ?? null;
  }

  /** Sessions de la clé (actives d'abord), sans jamais exposer d'identifiant réseau en clair. */
  listSessions(keyId, { currentSessionId = null } = {}) {
    const now = new Date().toISOString();
    return this.db.prepare(`SELECT id, created_at, expires_at, last_seen_at, revoked_at, revoked_reason, user_agent FROM web_sessions
      WHERE key_id = ? ORDER BY (revoked_at IS NULL AND expires_at > ?) DESC, created_at DESC LIMIT 50`).all(keyId, now)
      .map((r) => ({
        ...r,
        status: r.revoked_at ? 'revoked' : r.expires_at <= now ? 'expired' : 'active',
        current: r.id === currentSessionId,
      }));
  }

  /** Révoque une session de la clé (404 si elle n'existe pas pour cette clé : jamais celle d'une autre clé). */
  revokeSession(keyId, sessionId, reason = 'user_revoked') {
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) throw httpError(404, 'Session not found.');
    const row = this.db.prepare('SELECT id, revoked_at FROM web_sessions WHERE id = ? AND key_id = ?').get(sessionId, keyId);
    if (!row) throw httpError(404, 'Session not found.');
    if (row.revoked_at) return { id: row.id, revoked: false, already_revoked: true };
    this.db.prepare('UPDATE web_sessions SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), reason, sessionId);
    return { id: sessionId, revoked: true };
  }

  /** Révoque toutes les sessions actives de la clé sauf `keepSessionId` (« déconnecter les autres appareils »). */
  revokeOtherSessions(keyId, keepSessionId) {
    const res = this.db.prepare(`UPDATE web_sessions SET revoked_at = ?, revoked_reason = 'revoke_others'
      WHERE key_id = ? AND revoked_at IS NULL AND id <> ?`).run(new Date().toISOString(), keyId, String(keepSessionId ?? ''));
    return { revoked: res.changes };
  }

  /**
   * Résout le principal d'une requête : en-tête `Authorization: Bearer` / `X-API-Key`, sinon cookie de session.
   * Une session révoquée (clé désactivée) est refusée ; les scopes sont relus depuis la base à chaque appel.
   */
  authenticateRequest(req) {
    const key = extractApiKey(req);
    if (key) return this.verifyApiKey(key);

    const token = parseCookies(req.headers?.cookie)[this.sessionCookieName];
    const session = this.verifySession(token);
    if (!session) return null;
    const row = this.db.prepare('SELECT * FROM api_keys WHERE id = ? AND active = 1').get(session.sub);
    if (!row) return null;
    // Signature valide ne suffit plus : la session doit exister côté serveur et ne pas être révoquée.
    const registered = this.#activeSession(session.jti, row.id);
    if (!registered) return null;
    this.#touch(row);
    this.#touchSession(registered);
    return {
      session_id: registered.id,
      id: row.id,
      name: row.name,
      actor: `session:${row.id}`,
      scopes: JSON.parse(row.scopes_json || '[]'),
      role: row.role ?? inferRole(JSON.parse(row.scopes_json || '[]')),
      via: 'session',
    };
  }

  /** Une écriture par cookie exige un en-tête personnalisé (non envoyable par un site tiers sans préflight CORS). */
  csrfOk(req) {
    const header = req.headers?.[CSRF_HEADER];
    return typeof header === 'string' && header.toLowerCase() === CSRF_HEADER_VALUE;
  }

  isSafeMethod(req) {
    return SAFE_METHODS.has(String(req.method || 'GET').toUpperCase());
  }

  /** Only one name is accepted: reading the unprefixed cookie behind HTTPS would cancel the protection. */
  get sessionCookieName() {
    return this.cookieSecure ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
  }

  sessionCookieHeader(token, { clear = false } = {}) {
    const maxAge = clear ? 0 : Math.floor(this.sessionTtlMs / 1000);
    const parts = [
      `${this.sessionCookieName}=${clear ? '' : encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAge}`,
    ];
    if (this.cookieSecure) parts.push('Secure');
    return parts.join('; ');
  }

  // ---------------------------------------------------------------------------
  // Rate-limit & audit
  // ---------------------------------------------------------------------------
  checkRateLimit(bucketKey, { maxRequests = 60, windowMs = 60_000 } = {}) {
    const now = Date.now();
    // Éviction des seaux périmés : sinon chaque IP (ou X-Forwarded-For forgé) laisse une entrée vivante pour toujours
    if (this.rateBuckets.size > 512) {
      for (const [key, bucket] of this.rateBuckets) {
        // Anciens tableaux tolérés pour les fixtures ; chaque vrai seau conserve sa propre échéance.
        const expiresAt = Array.isArray(bucket) ? (bucket.at(-1) ?? 0) + windowMs : bucket.expiresAt;
        if (expiresAt <= now) this.rateBuckets.delete(key);
      }
    }
    const bucket = this.rateBuckets.get(bucketKey);
    const history = (Array.isArray(bucket) ? bucket : bucket?.stamps || []).filter((ts) => now - ts < windowMs);
    const save = () => this.rateBuckets.set(bucketKey, { stamps: history, expiresAt: (history.at(-1) ?? now) + windowMs });
    if (history.length >= maxRequests) {
      save();
      return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((windowMs - (now - history[0])) / 1000) };
    }
    history.push(now);
    save();
    return { allowed: true, remaining: maxRequests - history.length, retryAfterSec: 0 };
  }

  audit({ actor, action, resource, correlationId = null, details = {} }) {
    try {
      this.db.prepare(`
        INSERT INTO audit_log (id, ts, actor, action, resource, correlation_id, details_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        `aud_${crypto.randomBytes(6).toString('hex')}`,
        new Date().toISOString(),
        actor || 'system',
        action,
        resource,
        correlationId,
        JSON.stringify(details)
      );
    } catch {
      // ignore if table absent
    }
  }
}
