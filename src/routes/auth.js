import { PUBLIC_ADMIN_KEY } from '../config.js';
import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';

/** Authentification du terminal web : session par cookie HttpOnly, sessions multi-appareils, identité courante. */
export async function handle(c) {
  const { req, res, method, pathname, ip, security, requireAuth } = c;
  // ---- Authentification du terminal web (session par cookie HttpOnly) ----
  if (method === 'POST' && pathname === '/api/v1/auth/login') {
    const rl = security.checkRateLimit(`login:${ip}`, { maxRequests: 10, windowMs: 5 * 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'Too many sign-in attempts.' }, { 'Retry-After': String(rl.retryAfterSec) });
    const body = await readJsonBody(req);
    const session = security.createSessionForKey(typeof body.api_key === 'string' ? body.api_key.trim() : '', { userAgent: req.headers['user-agent'] ?? null, ip });
    if (!session) {
      security.audit({ actor: `ip:${ip}`, action: 'auth_login_failed', resource: 'session' });
      return sendJson(res, 401, { error: body.api_key === PUBLIC_ADMIN_KEY
        ? 'This key was published with earlier versions: it no longer opens AEGIS and was replaced at startup. Lost the new one? Run npm run admin:key.'
        : 'API key invalid or revoked.' });
    }
    security.audit({ actor: session.principal.actor, action: 'auth_login', resource: `session:${session.payload.jti.slice(0, 8)}`, details: { via: 'cookie' } });
    return sendJson(res, 200, {
      authenticated: true,
      principal: { id: session.principal.id, name: session.principal.name, scopes: session.principal.scopes },
      expires_at: new Date(session.payload.exp).toISOString(),
    }, { 'Set-Cookie': security.sessionCookieHeader(session.token) });
  }
  if (method === 'POST' && pathname === '/api/v1/auth/logout') {
    const principal = security.authenticateRequest(req);
    // Déconnexion effective côté serveur : le cookie, même copié ailleurs, ne vaut plus rien.
    if (principal?.session_id) security.revokeSession(principal.id, principal.session_id, 'logout');
    if (principal) security.audit({ actor: principal.actor, action: 'auth_logout', resource: principal.session_id ? `session:${principal.session_id.slice(0, 8)}` : 'session' });
    return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': security.sessionCookieHeader('', { clear: true }) });
  }
  // ---- Sessions de la clé connectée (multi-appareils) : liste, révocation ciblée, « déconnecter les autres » ----
  if (pathname === '/api/v1/auth/sessions' || pathname.startsWith('/api/v1/auth/sessions/')) {
    const principal = security.authenticateRequest(req);
    if (!principal) return sendJson(res, 401, { error: 'Authentication required.' });
    if (method === 'GET' && pathname === '/api/v1/auth/sessions') {
      return sendJson(res, 200, { sessions: security.listSessions(principal.id, { currentSessionId: principal.session_id ?? null }), current_session_id: principal.session_id ?? null });
    }
    if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' });
    // Écriture par cookie : en-tête anti-CSRF exigé, comme pour toute écriture du terminal.
    if (principal.via === 'session' && !security.csrfOk(req)) return sendJson(res, 403, { error: 'Anti-CSRF header required.' });
    const rl = security.checkRateLimit(`sessions:${principal.id}`, { maxRequests: 30, windowMs: 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'Too many requests.' }, { 'Retry-After': String(rl.retryAfterSec) });
    if (pathname === '/api/v1/auth/sessions/revoke-others') {
      const out = security.revokeOtherSessions(principal.id, principal.session_id ?? null);
      security.audit({ actor: principal.actor, action: 'auth_sessions_revoke_others', resource: 'session', details: { revoked: out.revoked } });
      return sendJson(res, 200, out);
    }
    const revokeMatch = pathname.match(/^\/api\/v1\/auth\/sessions\/([a-f0-9]{32})\/revoke$/);
    if (!revokeMatch) return sendJson(res, 404, { error: 'Unknown route.' });
    const out = security.revokeSession(principal.id, revokeMatch[1], 'user_revoked');
    security.audit({ actor: principal.actor, action: 'auth_session_revoke', resource: `session:${revokeMatch[1].slice(0, 8)}` });
    const self = revokeMatch[1] === principal.session_id;
    return sendJson(res, 200, { ...out, current: self }, self ? { 'Set-Cookie': security.sessionCookieHeader('', { clear: true }) } : {});
  }
  if (method === 'GET' && pathname === '/api/v1/auth/me') {
    const principal = security.authenticateRequest(req);
    return sendJson(res, 200, principal
      ? { authenticated: true, principal: { id: principal.id, name: principal.name, scopes: principal.scopes, role: principal.role ?? null, via: principal.via } }
      : { authenticated: false, principal: null, demo_writes: !requireAuth() });
  }
  return false;
}
