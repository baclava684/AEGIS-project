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
        sendJson(res, 403, { error: 'En-tête X-Requested-With: meridien-spa requis pour une écriture par session.' });
        return null;
      }
      if (!security.hasScope(principal, scope)) {
        sendJson(res, 403, { error: `Scope ${scope} requis.` });
        return null;
      }
      const rl = security.checkRateLimit(`write:${principal.id}`, { maxRequests: rateLimit, windowMs });
      if (!rl.allowed) {
        sendJson(res, 429, { error: 'Rate limit dépassé pour cette clé.' }, { 'Retry-After': String(rl.retryAfterSec) });
        return null;
      }
      return principal;
    }
    if (requireAuth()) {
      sendJson(res, 401, { error: 'Authentification requise (Authorization: Bearer <clé API> ou session).' });
      return null;
    }
    const ip = getClientIp(req, config.trustProxy);
    const rl = security.checkRateLimit(`write-demo:${ip}`, { maxRequests: rateLimit, windowMs });
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Rate limit dépassé.' }, { 'Retry-After': String(rl.retryAfterSec) });
      return null;
    }
    return { id: 'local-demo', actor: `local-demo:${ip}`, scopes: [], via: 'demo', anonymous: true };
  }

  /** Autorisation stricte (admin) : aucune exception de démonstration. */
  function authorizeAdmin(req, res, scope = 'admin:jobs') {
    const principal = security.authenticateRequest(req);
    if (!principal) {
      sendJson(res, 401, { error: 'Clé API requise.' });
      return null;
    }
    if (!security.isSafeMethod(req) && principal.via === 'session' && !security.csrfOk(req)) {
      sendJson(res, 403, { error: 'En-tête X-Requested-With: meridien-spa requis pour une écriture par session.' });
      return null;
    }
    if (!security.hasScope(principal, scope)) {
      sendJson(res, 403, { error: `Scope ${scope} requis.` });
      return null;
    }
    const rl = security.checkRateLimit(`admin:${principal.id}`, { maxRequests: 120, windowMs: 60_000 });
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Rate limit clé API dépassé.' }, { 'Retry-After': String(rl.retryAfterSec) });
      return null;
    }
    return principal;
  }

  return { requireAuth, authorizeWrite, authorizeAdmin };
}
