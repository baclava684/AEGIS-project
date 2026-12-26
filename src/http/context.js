// @ts-check
import { sendJson } from './responses.js';
import { httpError } from '../errors.js';
import { getClientIp, RIGHTS } from './request.js';

/**
 * @typedef {import('node:http').IncomingMessage} Request
 * @typedef {import('./responses.js').Response} Response
 * @typedef {import('../security/auth.js').Principal} Principal
 * @typedef {import('../security/auth.js').SecurityManager} SecurityManager
 * @typedef {{ requireAuthForWrites?: boolean, requireAuthForPrivateReads?: boolean, trustProxy?: number | boolean }} AccessConfig
 */

/**
 * Autorisations d'écriture et d'administration, liées à `security`/`config` du serveur.
 * Aucun état par requête n'est capturé : `req` et `res` sont passés à chaque appel.
 * @param {{ security: SecurityManager, config: AccessConfig }} server
 */
export function createAuthorizers({ security, config }) {
  const requireAuth = () => config.requireAuthForWrites !== false;

  /**
   * Once the body has arrived, the key and the session are read again, and the principal takes the rights of that moment.
   * @param {Request} req @param {Principal} principal @param {string | null} [scope] null: the route checks the rights itself, later
   */
  function checkAgain(req, principal, scope = null) {
    /** @type {{ [RIGHTS]?: () => void }} */ (req)[RIGHTS] = () => {
      const now = security.authenticateRequest(req);
      if (!now) throw httpError(401, 'Authentication required (Authorization: Bearer <API key> or session).');
      if (scope !== null && !security.hasScope(now, scope)) throw httpError(403, `Scope ${scope} required.`);
      Object.assign(principal, now);
    };
    return principal;
  }

  /**
   * Autorisation d'écriture. Trois issues :
   * - clé/session valide avec le scope requis → OK ;
   * - clé/session valide sans le scope → 403 ;
   * - aucun principal → 401 si `REQUIRE_AUTH_FOR_WRITES=true`, sinon principal de démonstration locale.
   * @param {Request} req
   * @param {Response} res
   * @param {string} scope
   * @param {{ rateLimit?: number, windowMs?: number }} [limits]
   * @returns {Principal | null} null : la réponse de refus est déjà envoyée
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
      return checkAgain(req, principal, scope);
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

  /**
   * Autorisation stricte (admin) : aucune exception de démonstration.
   * @param {Request} req
   * @param {Response} res
   * @param {string} [scope]
   * @returns {Principal | null} null : la réponse de refus est déjà envoyée
   */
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
    return checkAgain(req, principal, scope);
  }

  /**
   * Portfolio, journal (`read:data`) and HUMAN notes (`read:vault`): public unless REQUIRE_AUTH_FOR_PRIVATE_READS=true.
   * @param {Request} req
   * @param {string} [scope]
   */
  const canReadPrivate = (req, scope = 'read:data') => !config.requireAuthForPrivateReads || security.hasScope(security.authenticateRequest(req), scope);
  /** @param {Request} req @param {Response} res */
  function authorizePrivateRead(req, res) {
    if (canReadPrivate(req)) return true;
    if (security.authenticateRequest(req)) sendJson(res, 403, { error: 'Scope read:data required.' });
    else sendJson(res, 401, { error: 'Sign in to read this page: private data is protected on this installation.' });
    return false;
  }

  return { requireAuth, checkAgain, authorizeWrite, authorizeAdmin, canReadPrivate, authorizePrivateRead };
}
