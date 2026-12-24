import { createConversation, deleteConversation, listConversations, getConversation, postMessage, decideAction, importDiscordMessage, conversationToMarkdown } from '../engine/assistant.js';
import { proposeStrategy } from '../engine/strategies.js';
import { readJsonBody } from '../http/request.js';
import { sendJson, sendText } from '../http/responses.js';

/** A person confirms or rejects a proposed action: only a confirmed one runs. */
async function decideActionRoute({ req, res, ctx, db, config, security, authorizeWrite }, actionMatch) {
  const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
  if (!principal) return true;
  const [, actionId, decision] = actionMatch;
  const executors = {
    saveStrategy: (payload) => proposeStrategy(db, ctx.vault, payload, { timezone: config.timezone, benchmarkTicker: config.backtestBenchmarkTicker })
      .then((created) => ({ strategy_slug: created.slug, name: created.name ?? null })),
    runExperiment: async (payload) => {
      // Même frontière que le laboratoire : scope research:run et quota de 4 lancements par heure.
      if (!security.hasScope(principal, 'research:run')) throw Object.assign(new Error('Scope research:run required to launch an experiment.'), { statusCode: 403 });
      const rl = security.checkRateLimit(`research:${principal.id}`, { maxRequests: 4, windowMs: 60 * 60 * 1000 });
      if (!rl.allowed) throw Object.assign(new Error('Research limit reached: 4 launches per hour.'), { statusCode: 429 });
      const result = ctx.research.run({
        ticker: payload.ticker, horizon: payload.horizon, candidateLimit: payload.candidate_limit, costsBps: payload.costs_bps,
        seed: 20261203, windows: payload.windows, hypothesis: payload.hypothesis, allowUnverified: false,
        actor: principal.actor, production: config.appEnv === 'production',
      });
      return { experiment_id: result.experiment_id, decision: result.decision, candidates_generated: result.candidates_generated, ticker: result.ticker };
    },
  };
  const outcome = await decideAction(db, principal.id, actionId, decision, { actor: principal.actor, executors });
  security.audit({ actor: principal.actor, action: `assistant_action_${decision}`, resource: actionId, details: { status: outcome.status } });
  return sendJson(res, 200, { action: outcome });
}

/** Assistant de stratégie : conversations par clé, imports Discord et actions exécutées après confirmation. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, db, security, requireAuth, authorizeWrite } = c;
  // ---- Assistant de stratégie : conversations par clé, actions exécutées après confirmation ----
  if (pathname.startsWith('/api/v1/assistant/')) {
    const reader = () => {
      const principal = security.authenticateRequest(req);
      if (principal) {
        if (!security.hasScope(principal, 'read:data')) { sendJson(res, 403, { error: 'Scope read:data required.' }); return null; }
        return principal;
      }
      if (!requireAuth()) return { id: 'local-demo', actor: 'local-demo', scopes: [], via: 'demo' };
      sendJson(res, 401, { error: 'Authentication required: conversations belong to each key.' });
      return null;
    };
    const readObject = async () => {
      const body = await readJsonBody(req, 8192);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('JSON object expected.'), { statusCode: 400 });
      return body;
    };
    if (method === 'GET' && pathname === '/api/v1/assistant/conversations') {
      const principal = reader();
      if (!principal) return true;
      return sendJson(res, 200, { conversations: listConversations(db, principal.id) });
    }
    if (method === 'POST' && pathname === '/api/v1/assistant/imports/discord') {
      const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
      if (!principal) return true;
      // 4 000 caractères accentués peuvent dépasser 8 Kio une fois encodés en JSON.
      const body = await readJsonBody(req, 32_768);
      const conversation = importDiscordMessage(db, principal.id, body, { actor: principal.actor });
      security.audit({ actor: principal.actor, action: 'assistant_discord_import', resource: conversation.id,
        details: { origin_id: conversation.origin.id, has_message_url: Boolean(conversation.origin.message_url) } });
      return sendJson(res, 201, { conversation });
    }
    if (method === 'POST' && pathname === '/api/v1/assistant/conversations') {
      const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
      if (!principal) return true;
      const conversation = createConversation(db, principal.id, await readObject());
      security.audit({ actor: principal.actor, action: 'assistant_conversation_create', resource: conversation.id });
      return sendJson(res, 201, { conversation });
    }
    const exportMatch = pathname.match(/^\/api\/v1\/assistant\/conversations\/(cnv_[a-f0-9]{16})\/export$/);
    if (method === 'GET' && exportMatch) {
      const principal = reader();
      if (!principal) return true;
      const format = urlObj.searchParams.get('format') || 'md';
      if (!['md', 'json'].includes(format)) return sendJson(res, 400, { error: 'format: md or json.' });
      const conversation = getConversation(db, principal.id, exportMatch[1]);
      const filename = `ASSISTANT--${conversation.id}.${format}`;
      if (format === 'json') {
        return sendText(res, 200, `${JSON.stringify({ exported_at: new Date().toISOString(), conversation }, null, 2)}\n`, 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="${filename}"` });
      }
      return sendText(res, 200, conversationToMarkdown(conversation), 'text/markdown; charset=utf-8', { 'Content-Disposition': `attachment; filename="${filename}"` });
    }
    const convMatch = pathname.match(/^\/api\/v1\/assistant\/conversations\/(cnv_[a-f0-9]{16})(\/messages)?$/);
    const ownPage = Boolean(convMatch) && !convMatch[2];
    if (method === 'GET' && ownPage) {
      const principal = reader();
      if (!principal) return true;
      return sendJson(res, 200, { conversation: getConversation(db, principal.id, convMatch[1]) });
    }
    if (method === 'DELETE' && ownPage) {
      const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
      if (!principal) return true;
      deleteConversation(db, principal.id, convMatch[1]);
      security.audit({ actor: principal.actor, action: 'assistant_conversation_delete', resource: convMatch[1] });
      return sendJson(res, 200, { deleted: convMatch[1] });
    }
    if (method === 'POST' && convMatch && convMatch[2]) {
      const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
      if (!principal) return true;
      const body = await readObject();
      const conversation = postMessage(db, principal.id, convMatch[1], body.text);
      security.audit({ actor: principal.actor, action: 'assistant_message', resource: convMatch[1] });
      return sendJson(res, 201, { conversation });
    }
    const actionMatch = pathname.match(/^\/api\/v1\/assistant\/actions\/(act_[a-f0-9]{16})\/(confirm|reject)$/);
    if (method === 'POST' && actionMatch) return decideActionRoute(c, actionMatch);
    return sendJson(res, 404, { error: 'Unknown assistant route.' });
  }
  return false;
}
