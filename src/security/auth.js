import crypto from 'node:crypto';
import { hashApiKey } from '../db/seed.js';

export const VALID_SCOPES = ['read:data', 'read:vault', 'write:vault', 'write:analyses', 'admin:jobs'];

export class SecurityManager {
  constructor({ db, sessionSecret }) {
    this.db = db;
    this.sessionSecret = sessionSecret;
    this.rateBuckets = new Map();
  }

  createApiKey({ name, scopes }) {
    const cleanScopes = scopes.filter((s) => VALID_SCOPES.includes(s));
    if (cleanScopes.length === 0) throw new Error('Au moins un scope valide requis.');
    const rawKey = `mrd_${crypto.randomBytes(24).toString('hex')}`;
    const id = `key_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created)
      VALUES (?, ?, ?, ?, 1, ?)
    `).run(id, name, hashApiKey(rawKey), JSON.stringify(cleanScopes), now);
    return { id, name, key: rawKey, scopes: cleanScopes, created: now };
  }

  revokeApiKey(id) {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE api_keys SET active = 0, revoked_at = ? WHERE id = ?').run(now, id);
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
    };
  }

  hasScope(principal, requiredScope) {
    if (!principal) return false;
    return principal.scopes.includes(requiredScope) || principal.scopes.includes('admin:jobs');
  }

  signSession(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(data).digest('base64url');
    return `${data}.${sig}`;
  }

  verifySession(cookieVal) {
    if (!cookieVal || !cookieVal.includes('.')) return null;
    const [data, sig] = cookieVal.split('.');
    const expected = crypto.createHmac('sha256', this.sessionSecret).update(data).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    try {
      return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
  }

  checkRateLimit(bucketKey, { maxRequests = 60, windowMs = 60_000 } = {}) {
    const now = Date.now();
    // Éviction des seaux périmés : sinon chaque IP (ou X-Forwarded-For forgé) laisse une entrée vivante pour toujours
    if (this.rateBuckets.size > 512) {
      for (const [key, stamps] of this.rateBuckets) {
        if (stamps.length === 0 || now - stamps[stamps.length - 1] >= windowMs) this.rateBuckets.delete(key);
      }
    }
    const history = (this.rateBuckets.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      this.rateBuckets.set(bucketKey, history);
      return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((windowMs - (now - history[0])) / 1000) };
    }
    history.push(now);
    this.rateBuckets.set(bucketKey, history);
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
