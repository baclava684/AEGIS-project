import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { searchRequest } from '../knowledge/request.js';

/**
 * Knowledge index and local AI (docs/local-ai-infrastructure/). Always behind a key or a session: the index gathers what is otherwise spread over many pages.
 * Notes and journal are only searched with `read:vault`.
 */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, security, authorizeAdmin, authorizeWrite } = c;
  const service = ctx.localIntelligence;
  const rights = (principal) => ({ includePrivate: security.hasScope(principal, 'read:vault') });

  if (method === 'GET' && pathname === '/api/v1/knowledge/search') {
    const principal = authorizeAdmin(req, res, 'read:data');
    if (!principal) return true;
    return sendJson(res, 200, await service.search(...searchRequest(Object.fromEntries(urlObj.searchParams), rights(principal))));
  }

  if (method === 'POST' && pathname === '/api/v1/knowledge/ask') {
    // Without a key (demo mode), the local model would work for any visitor.
    const principal = authorizeAdmin(req, res, 'write:analyses') && authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req, 8192);
    const [question, filter] = searchRequest({ ...body, q: body?.question, limit: body?.limit ?? 8 }, rights(principal));
    try {
      return sendJson(res, 200, await service.ask(question, filter));
    } catch (err) {
      if (!String(err.code).startsWith('AI_')) throw err;
      return sendJson(res, err.statusCode, { error: err.message, code: err.code });
    }
  }

  if (method === 'GET' && pathname === '/api/v1/admin/local-ai') {
    if (!authorizeAdmin(req, res)) return true;
    return sendJson(res, 200, await service.status());
  }

  const retryMatch = pathname.match(/^\/api\/v1\/admin\/local-ai\/queue\/(\d{1,15})\/retry$/);
  if (method === 'POST' && retryMatch) {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    if (!service.queue.retry(Number(retryMatch[1]))) return sendJson(res, 404, { error: 'No work set aside with this number.' });
    security.audit({ actor: principal.actor, action: 'local_ai_retry', resource: `work_items:${retryMatch[1]}`, details: {} });
    return sendJson(res, 200, { retried: true });
  }

  if (method === 'POST' && pathname === '/api/v1/admin/knowledge/rebuild') {
    const principal = authorizeAdmin(req, res);
    if (!principal) return true;
    service.rebuild();
    security.audit({ actor: principal.actor, action: 'knowledge_rebuild', resource: 'knowledge_index', details: {} });
    return sendJson(res, 202, { rebuilt: false, next_step: 'The index is empty. The job knowledge_index fills it again at its next pass; it can be run now.' });
  }
  return false;
}
