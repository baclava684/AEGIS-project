import { listSnapshots, readLastRestore, readPendingRestore } from '../db/pendingRestore.js';
import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { IMPORT_MAX_BYTES, OPERATIONS } from '../operations/catalogue.js';
import { operationRunner } from '../operations/runner.js';

/**
 * Opérations d'exploitation depuis l'application (scope admin:jobs ; préparation d'une restauration : admin:owner).
 * Remplace les scripts `npm run …` utiles à l'exploitant : catalogue, lancement asynchrone et suivi.
 */
export async function handle(c) {
  const { req, res, method, pathname, ctx, config, security, authorizeAdmin } = c;

  if (method === 'GET' && pathname === '/api/v1/admin/operations') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const runner = operationRunner(ctx);
    return sendJson(res, 200, {
      operations: OPERATIONS.map((op) => ({
        id: op.id,
        group: op.group,
        label_key: `ops.op.${op.id}.title`,
        description_key: `ops.op.${op.id}.desc`,
        destructive: op.destructive === true,
        scope: op.scope || 'admin:jobs',
        allowed: security.hasScope(principal, op.scope || 'admin:jobs'),
        params: op.params,
        last_run: runner.lastRun(op.id),
      })),
      backups: listSnapshots(config),
      pending_restore: readPendingRestore(config),
      last_restore: readLastRestore(config),
    });
  }

  const runStatusMatch = pathname.match(/^\/api\/v1\/admin\/operations\/runs\/([A-Za-z0-9_]{1,64})$/);
  if (method === 'GET' && runStatusMatch) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const run = operationRunner(ctx).get(runStatusMatch[1]);
    if (!run) return sendJson(res, 404, { error: 'Exécution introuvable.' });
    return sendJson(res, 200, { run });
  }

  const runMatch = pathname.match(/^\/api\/v1\/admin\/operations\/([a-z0-9_]{1,48})\/run$/);
  if (method === 'POST' && runMatch) {
    const operation = OPERATIONS.find((op) => op.id === runMatch[1]);
    const principal = authorizeAdmin(req, res, operation?.scope || 'admin:jobs');
    if (!principal) return true;
    if (!operation) return sendJson(res, 404, { error: 'Opération inconnue.' });
    const rl = security.checkRateLimit(`operations:${principal.id}`, { maxRequests: 30, windowMs: 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de lancements : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
    const takesFile = operation.params.some((p) => p.type === 'json_file');
    const body = await readJsonBody(req, takesFile ? IMPORT_MAX_BYTES : 8192);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
    if (operation.destructive && body.confirm !== operation.id) {
      return sendJson(res, 400, { error: `Confirmation requise : champ confirm = « ${operation.id} ».`, code: 'confirmation_required' });
    }
    const { run, params } = operationRunner(ctx).start(operation, body.params, principal);
    security.audit({ actor: principal.actor, action: 'operation_run', resource: operation.id, details: { run_id: run.id, params } });
    return sendJson(res, 202, { run });
  }

  return false;
}
