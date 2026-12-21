import { createAlertWebhook, listAlertWebhooks, deleteAlertWebhook, setAlertWebhookEnabled, testAlertWebhook, dispatchAlertWebhooks } from '../engine/alertNotify.js';
import { createAlertRule, listAlertRules, updateAlertRule, listAlertEvents, markAlertEventsRead, evaluateAlerts } from '../engine/alerts.js';
import { marketDate } from '../engine/marketQuotes.js';
import { readJsonBody, parsePagination } from '../http/request.js';
import { sendCsv, sendJson, tabularFormat } from '../http/responses.js';

/** Alertes de marché : règles, déclenchements, évaluation et webhooks propres à chaque clé. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, db, config, security, requireAuth, authorizeWrite } = c;
  // ---- Alertes de marché : règles et déclenchements propres à chaque clé (src/engine/alerts.js) ----
  if (pathname.startsWith('/api/v1/alerts/')) {
    // Lecture : clé ou session avec read:data ; en démonstration locale explicite, propriétaire « local-demo ».
    const owner = () => {
      const principal = security.authenticateRequest(req);
      if (principal) {
        if (!security.hasScope(principal, 'read:data')) { sendJson(res, 403, { error: 'Scope read:data requis.' }); return null; }
        return principal;
      }
      if (!requireAuth()) return { id: 'local-demo', actor: 'local-demo', scopes: [], via: 'demo' };
      sendJson(res, 401, { error: 'Authentification requise : les alertes sont propres à chaque clé.' });
      return null;
    };
    const readObject = async () => {
      const body = await readJsonBody(req, 4096);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Objet JSON attendu.'), { statusCode: 400 });
      return body;
    };
    if (method === 'GET' && pathname === '/api/v1/alerts/rules') {
      const principal = owner();
      if (!principal) return true;
      return sendJson(res, 200, { rules: listAlertRules(db, principal.id) });
    }
    if (method === 'GET' && pathname === '/api/v1/alerts/events') {
      const principal = owner();
      if (!principal) return true;
      const keys = [...urlObj.searchParams.keys()];
      if (keys.some((k) => !['unread', 'limit', 'offset', 'format'].includes(k)) || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Paramètres inconnus ou répétés.' });
      const format = tabularFormat(urlObj);
      if (!format) return sendJson(res, 400, { error: 'format : json, csv ou excel.' });
      const unread = urlObj.searchParams.get('unread');
      if (unread !== null && !['0', '1'].includes(unread)) return sendJson(res, 400, { error: 'unread : 0 ou 1.' });
      const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
      const events = listAlertEvents(db, principal.id, { unreadOnly: unread === '1', limit, offset });
      if (format !== 'json') return sendCsv(res, events.data, { format, filenameParts: ['alertes'] });
      return sendJson(res, 200, events);
    }
    if (method === 'POST' && pathname === '/api/v1/alerts/rules') {
      const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
      if (!principal) return true;
      const input = await readObject();
      // Santé des jobs : informations d'exploitation, réservées à l'administration des jobs.
      if (input?.kind === 'job_health' && !security.hasScope(principal, 'admin:jobs')) {
        return sendJson(res, 403, { error: 'Scope admin:jobs requis pour une alerte de santé des jobs.' });
      }
      const rule = createAlertRule(db, principal.id, input);
      security.audit({ actor: principal.actor, action: 'alert_rule_create', resource: rule.id, details: { kind: rule.kind, ticker: rule.ticker } });
      return sendJson(res, 201, { rule });
    }
    const ruleAction = pathname.match(/^\/api\/v1\/alerts\/rules\/(alr_[a-f0-9]{16})\/(active|delete)$/);
    if (method === 'POST' && ruleAction) {
      const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
      if (!principal) return true;
      const [, id, action] = ruleAction;
      const result = action === 'delete'
        ? updateAlertRule(db, principal.id, id, { remove: true })
        : updateAlertRule(db, principal.id, id, { active: (await readObject()).active });
      security.audit({ actor: principal.actor, action: action === 'delete' ? 'alert_rule_delete' : 'alert_rule_update', resource: id });
      return sendJson(res, 200, action === 'delete' ? result : { rule: result });
    }
    if (method === 'POST' && pathname === '/api/v1/alerts/events/read') {
      const principal = authorizeWrite(req, res, 'write:analyses');
      if (!principal) return true;
      const body = await readObject();
      const result = markAlertEventsRead(db, principal.id, { ids: body.ids ?? null, all: body.all === true });
      security.audit({ actor: principal.actor, action: 'alert_events_read', resource: principal.id, details: { updated: result.updated, all: body.all === true } });
      return sendJson(res, 200, result);
    }
    if (method === 'POST' && pathname === '/api/v1/alerts/evaluate') {
      const principal = authorizeWrite(req, res, 'write:analyses');
      if (!principal) return true;
      // Quota propre à l'évaluation : ne consomme pas celui des autres écritures, et inversement.
      const rl = security.checkRateLimit(`alerts-eval:${principal.id}`, { maxRequests: 6, windowMs: 60_000 });
      if (!rl.allowed) return sendJson(res, 429, { error: 'Trop d’évaluations : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
      const report = evaluateAlerts(db, { asOf: marketDate(new Date(), config.timezone), ownerKeyId: principal.id, allowDemoOwner: !requireAuth() });
      let webhooks = null;
      if (config.enableAlertWebhooks && report.new_events?.length) {
        webhooks = await dispatchAlertWebhooks({ db, config, events: report.new_events });
      }
      const { new_events: _events, ...summary } = report;
      security.audit({ actor: principal.actor, action: 'alert_evaluate', resource: principal.id, details: { triggered: report.triggered, checked: report.checked } });
      return sendJson(res, 200, { report: { ...summary, ...(webhooks ? { webhooks } : {}) } });
    }
    if (method === 'GET' && pathname === '/api/v1/alerts/webhooks') {
      const principal = authorizeWrite(req, res, 'write:analyses');
      if (!principal) return true;
      return sendJson(res, 200, { webhooks: listAlertWebhooks(db, principal.id), enabled_globally: Boolean(config.enableAlertWebhooks), secrets_ready: Boolean(config.providerSecretsKey) });
    }
    if (method === 'POST' && pathname === '/api/v1/alerts/webhooks') {
      const principal = authorizeWrite(req, res, 'write:analyses');
      if (!principal) return true;
      const body = await readObject();
      const webhook = createAlertWebhook(db, config, { ownerId: principal.id, label: body.label, kind: body.kind || 'generic', url: body.url });
      security.audit({ actor: principal.actor, action: 'alert_webhook_create', resource: webhook.id, details: { kind: webhook.kind, fingerprint: webhook.fingerprint } });
      return sendJson(res, 201, { webhook });
    }
    const webhookAction = pathname.match(/^\/api\/v1\/alerts\/webhooks\/(wh_[a-f0-9]{16})\/(enabled|delete|test)$/);
    if (method === 'POST' && webhookAction) {
      const principal = authorizeWrite(req, res, 'write:analyses');
      if (!principal) return true;
      const [, whId, action] = webhookAction;
      if (action === 'test') {
        const rl = security.checkRateLimit(`wh-test:${principal.id}`, { maxRequests: 6, windowMs: 60_000 });
        if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de tests webhook : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
        const result = await testAlertWebhook(db, config, whId, principal.id);
        security.audit({ actor: principal.actor, action: 'alert_webhook_test', resource: whId, details: { status: result.status } });
        return sendJson(res, 200, { result });
      }
      if (action === 'delete') {
        const removed = deleteAlertWebhook(db, whId, principal.id);
        if (!removed) return sendJson(res, 404, { error: 'Webhook introuvable.' });
        security.audit({ actor: principal.actor, action: 'alert_webhook_delete', resource: whId });
        return sendJson(res, 200, { deleted: true, id: whId });
      }
      const body = await readObject();
      if (typeof body.enabled !== 'boolean') return sendJson(res, 400, { error: 'Champ enabled booléen requis.' });
      const updated = setAlertWebhookEnabled(db, whId, principal.id, body.enabled);
      if (!updated) return sendJson(res, 404, { error: 'Webhook introuvable.' });
      security.audit({ actor: principal.actor, action: body.enabled ? 'alert_webhook_enable' : 'alert_webhook_disable', resource: whId });
      return sendJson(res, 200, { id: whId, enabled: body.enabled });
    }
    return sendJson(res, 404, { error: 'Route d’alerte inconnue.' });
  }
  return false;
}
