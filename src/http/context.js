import { sendJson } from './responses.js';
import { getClientIp } from './request.js';

/**
 * Autorisations d'écriture et d'administration, liées à `security`/`config` du serveur.
 * Aucun état par requête n'est capturé : `req` et `res` sont passés à chaque appel.
 */
export function createAuthorizers({ security, config }) {
  const requireAuth = () => config.requireAuthForWrites !== false;

  /**
   * Autorisation d'écriture. Trois issues :
   * - clé/session valide avec le scope requis → OK ;
   * - clé/session valide sans le scope → 403 ;
   * - aucun principal → 401 si `REQUIRE_AUTH_FOR_WRITES=true`, sinon principal de démonstration locale.
   */
  function authorizeWrite(req, res, scope, { rateLimit = 60, windowMs = 60_000 } = {}) {
    const principal = security.authenticateRequest(req);
    if (principal) {
      if (!security.isSafeMethod(req) && principal.via === 'session' && !security.csrfOk(req)) {
        sendJson(res, 403, { error: 'Header X-Requested-With: aegis-spa required for a session write.' });
        return null;
      }
      if (!security.hasScope(principal, scope)) {
        sendJson(res, 403, { error: `Scope ${scope} required.` });
        return null;
      }
      const rl = security.checkRateLimit(`write:${principal.id}`, { maxRequests: rateLimit, windowMs });
      if (!rl.allowed) {
        sendJson(res, 429, { error: 'Rate limit exceeded for this key.' }, { 'Retry-After': String(rl.retryAfterSec) });
        return null;
      }
      return principal;
    }
    if (requireAuth()) {
      sendJson(res, 401, { error: 'Authentication required (Authorization: Bearer <API key> or session).' });
      return null;
    }
    const ip = getClientIp(req, config.trustProxy);
    const rl = security.checkRateLimit(`write-demo:${ip}`, { maxRequests: rateLimit, windowMs });
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Rate limit exceeded.' }, { 'Retry-After': String(rl.retryAfterSec) });
      return null;
    }
    return { id: 'local-demo', actor: `local-demo:${ip}`, scopes: [], via: 'demo', anonymous: true };
  }

  /** Autorisation stricte (admin) : aucune exception de démonstration. */
  function authorizeAdmin(req, res, scope = 'admin:jobs') {
    const principal = security.authenticateRequest(req);
    if (!principal) {
      sendJson(res, 401, { error: 'API key required.' });
      return null;
    }
    if (!security.isSafeMethod(req) && principal.via === 'session' && !security.csrfOk(req)) {
      sendJson(res, 403, { error: 'Header X-Requested-With: aegis-spa required for a session write.' });
      return null;
    }
    if (!security.hasScope(principal, scope)) {
      sendJson(res, 403, { error: `Scope ${scope} required.` });
      return null;
    }
    const rl = security.checkRateLimit(`admin:${principal.id}`, { maxRequests: 120, windowMs: 60_000 });
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'API key rate limit exceeded.' }, { 'Retry-After': String(rl.retryAfterSec) });
      return null;
    }
    return principal;
  }

  /** Portfolio, journal (`read:data`) and HUMAN notes (`read:vault`): public unless REQUIRE_AUTH_FOR_PRIVATE_READS=true. */
  const canReadPrivate = (req, scope = 'read:data') => !config.requireAuthForPrivateReads || security.hasScope(security.authenticateRequest(req), scope);
  function authorizePrivateRead(req, res) {
    if (canReadPrivate(req)) return true;
    if (security.authenticateRequest(req)) sendJson(res, 403, { error: 'Scope read:data required.' });
    else sendJson(res, 401, { error: 'Sign in to read this page: private data is protected on this installation.' });
    return false;
  }

  return { requireAuth, authorizeWrite, authorizeAdmin, canReadPrivate, authorizePrivateRead };
}
