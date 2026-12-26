import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { MCP_TOOL_DEFINITIONS, invokeMcpTool } from '../mcp/tools.js';

/** Exploitation : jobs planifiés, vault, pont MCP HTTP et lancement manuel d’un job. */
export async function handle(c) {
  const { req, res, method, pathname, ctx, db, security, authorizeAdmin, checkAgain } = c;
  if (method === 'GET' && pathname === '/api/v1/admin/jobs') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const locks = db.prepare('SELECT * FROM job_locks ORDER BY job ASC').all();
    const runs = db.prepare('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 100').all().map((r) => ({
      ...r,
      details: (() => { try { return JSON.parse(r.details_json || '{}'); } catch { return {}; } })(),
    }));
    return sendJson(res, 200, { specs: ctx.scheduler.specs, status: ctx.scheduler.getJobsStatus(), next_runs: ctx.scheduler.nextRuns, locks, runs });
  }

  if (method === 'POST' && pathname === '/api/v1/admin/vault/replay-queue') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const out = await ctx.vault.replayQueue();
    security.audit({ actor: principal.actor, action: 'vault_replay_queue', resource: 'vault_queue', details: out });
    return sendJson(res, 200, out);
  }
  if (method === 'POST' && pathname === '/api/v1/admin/vault/integrity') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const out = await ctx.vault.integrityCheck();
    security.audit({ actor: principal.actor, action: 'vault_integrity_check', resource: 'vault', details: { ok: out.ok } });
    return sendJson(res, 200, out);
  }
  if (method === 'POST' && pathname === '/api/v1/admin/vault/snapshot') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const out = await ctx.vault.createSnapshot();
    security.audit({ actor: principal.actor, action: 'vault_snapshot', resource: 'vault', details: { created: Boolean(out.created) } });
    return sendJson(res, 200, out);
  }

  // ---- MCP (ADR-006) : mêmes outils que le serveur stdio ----
  if (method === 'GET' && pathname === '/api/v1/mcp/tools') {
    return sendJson(res, 200, { tools: MCP_TOOL_DEFINITIONS });
  }
  if (method === 'POST' && pathname === '/api/v1/mcp/call') {
    const principal = security.authenticateRequest(req);
    if (!principal) return sendJson(res, 401, { error: 'API key missing or invalid.' });
    if (principal.via === 'session') return sendJson(res, 403, { error: 'The HTTP MCP bridge requires an API key (not a session cookie).' });
    const rl = security.checkRateLimit(`key:${principal.id}`, { maxRequests: 120, windowMs: 60_000 });
    if (!rl.allowed) return sendJson(res, 429, { error: 'API key rate limit exceeded.' });
    checkAgain(req, principal); // each tool asks for its own right
    const body = await readJsonBody(req);
    const out = await invokeMcpTool({ toolName: body.tool, args: body.arguments || {}, principal, ctx });
    return sendJson(res, 200, { tool: body.tool, result: out });
  }

  const jobRunMatch = pathname.match(/^\/api\/v1\/jobs\/([^/]+)\/run$/);
  if (method === 'POST' && jobRunMatch) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    const jobName = decodeURIComponent(jobRunMatch[1]);
    if (!ctx.scheduler.specs.some((s) => s.name === jobName)) return sendJson(res, 404, { error: `Unknown job: ${jobName}` });
    const out = await ctx.scheduler.runJob(jobName);
    security.audit({ actor: principal.actor, action: 'job_run', resource: jobName, correlationId: out.correlation_id, details: { status: out.status } });
    // Un job en échec après épuisement des retries n'est pas un succès HTTP
    return sendJson(res, out.status === 'failed' ? 500 : 200, out);
  }

  return false;
}
