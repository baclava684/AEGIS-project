import crypto from 'node:crypto';
import { hashApiKey } from '../db/seed.js';

export const VALID_SCOPES = ['read:data', 'read:vault', 'write:vault', 'write:analyses', 'admin:jobs'];

/** Scopes accordés par défaut à une demande d'accès approuvée (moindre privilège). */
export const DEFAULT_GRANTED_SCOPES = ['read:data', 'read:vault'];

/** En-tête anti-CSRF exigé pour toute écriture authentifiée par cookie de session. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'meridien-spa';
export const SESSION_COOKIE = 'mrd_session';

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
  createApiKey({ name, scopes }) {
    const cleanName = String(name || '').trim().slice(0, 120);
    if (!cleanName) throw httpError(400, 'Nom de clé requis.');
    if (!Array.isArray(scopes)) throw httpError(400, 'Liste de scopes requise.');
    const invalid = scopes.filter((s) => !VALID_SCOPES.includes(s));
    if (invalid.length > 0) throw httpError(400, `Scopes invalides : ${invalid.join(', ')}.`);
    const cleanScopes = [...new Set(scopes)];
    if (cleanScopes.length === 0) throw httpError(400, 'Au moins un scope valide requis.');

    const rawKey = `mrd_${crypto.randomBytes(24).toString('hex')}`;
    const id = `key_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created)
      VALUES (?, ?, ?, ?, 1, ?)
    `).run(id, cleanName, hashApiKey(rawKey), JSON.stringify(cleanScopes), now);
    return { id, name: cleanName, key: rawKey, scopes: cleanScopes, created: now };
  }

  listApiKeys() {
    return this.db.prepare('SELECT id, name, scopes_json, active, created, revoked_at FROM api_keys ORDER BY created DESC').all().map((r) => ({
      id: r.id,
      name: r.name,
      scopes: JSON.parse(r.scopes_json || '[]'),
      active: r.active === 1,
      created: r.created,
      revoked_at: r.revoked_at ?? null,
    }));
  }

  revokeApiKey(id) {
    const now = new Date().toISOString();
    const res = this.db.prepare('UPDATE api_keys SET active = 0, revoked_at = ? WHERE id = ? AND active = 1').run(now, id);
    return res.changes > 0;
  }

  verifyApiKey(rawKey) {
    if (!rawKey) return null;
    const h = hashApiKey(rawKey);
    const row = this.db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1').get(h);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      actor: `apikey:${row.id}`,
      scopes: JSON.parse(row.scopes_json || '[]'),
      via: 'api-key',
    };
  }

  hasScope(principal, requiredScope) {
    if (!principal) return false;
    return principal.scopes.includes(requiredScope) || principal.scopes.includes('admin:jobs');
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

  /** Ouvre une session pour une clé API valide ; la clé reste révoquable à tout instant. */
  createSessionForKey(rawKey) {
    const principal = this.verifyApiKey(rawKey);
    if (!principal) return null;
    const now = Date.now();
    const payload = {
      sub: principal.id,
      actor: principal.actor,
      scopes: principal.scopes,
      iat: now,
      exp: now + this.sessionTtlMs,
      jti: crypto.randomBytes(8).toString('hex'),
    };
    return { token: this.signSession(payload), principal, payload };
  }

  /**
   * Résout le principal d'une requête : en-tête `Authorization: Bearer` / `X-API-Key`, sinon cookie de session.
   * Une session révoquée (clé désactivée) est refusée ; les scopes sont relus depuis la base à chaque appel.
   */
  authenticateRequest(req) {
    const key = extractApiKey(req);
    if (key) return this.verifyApiKey(key);

    const token = parseCookies(req.headers?.cookie)[SESSION_COOKIE];
    const session = this.verifySession(token);
    if (!session) return null;
    const row = this.db.prepare('SELECT * FROM api_keys WHERE id = ? AND active = 1').get(session.sub);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      actor: `session:${row.id}`,
      scopes: JSON.parse(row.scopes_json || '[]'),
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

  sessionCookieHeader(token, { clear = false } = {}) {
    const maxAge = clear ? 0 : Math.floor(this.sessionTtlMs / 1000);
    const parts = [
      `${SESSION_COOKIE}=${clear ? '' : encodeURIComponent(token)}`,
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
