import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { SecretBox } from '../security/secretBox.js';
import { inTransaction } from '../db/transaction.js';
import { I18N_CATALOG } from '../web/i18n.js';
import { alertFacts } from './alertText.js';

/**
 * Diffusion sortante des alertes par webhooks HTTPS (Discord, Slack ou webhook générique).
 *
 * Sécurité :
 * - URL webhook chiffrée au repos en SQLite via `SecretBox` (AES-256-GCM, AAD lié à l'ID).
 * - Protection SSRF : HTTPS obligatoire, pas d'identifiants dans l'URL, rejet des adresses
 *   localhost / privées / link-local / métadonnées cloud (`169.254.169.254`, `::1`, `fc00::/7`, etc.).
 * - Résolution DNS filtrée à la connexion (`guardedLookup`) : un nom public qui résout vers une
 *   adresse interne est refusé, sans fenêtre de rebinding entre validation et envoi.
 * - Aucune redirection suivie : aucune redirection vers une cible interne.
 * - Signature HMAC-SHA256 `X-Aegis-Signature` pour les webhooks génériques.
 * - Jamais d'URL en clair exposée dans l'API, l'UI ou les journaux (empreinte uniquement).
 */
export const WEBHOOK_KINDS = Object.freeze(['discord', 'slack', 'generic']);

// Plages non publiques (RFC 6890 et suivantes) : boucle locale, privé, CGNAT, lien local
// (dont métadonnées cloud 169.254.169.254), multicast, réservé, documentation, bancs d'essai.
const FORBIDDEN = new net.BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) FORBIDDEN.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23],
  ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) FORBIDDEN.addSubnet(network, prefix, 'ipv6');
/**
 * The only IPv6 addresses given out for the public network (IANA, global unicast). All the others are refused, whatever they are: `::7f00:1` and `::ffff:0:7f00:1` are other ways to write
 * 127.0.0.1, that a list of what is forbidden had missed.
 */
const PUBLIC_IPV6 = new net.BlockList(); PUBLIC_IPV6.addSubnet('2000::', 3, 'ipv6');

/** Adresse IPv4 embarquée dans une IPv6 mappée (`::ffff:a.b.c.d` ou `::ffff:7f00:1`), sinon null. */
function embeddedIpv4(ipv6) {
  const m = /^(?:0{0,4}:){0,5}:?ffff:(.+)$/i.exec(ipv6) || /^::(\d+\.\d+\.\d+\.\d+)$/.exec(ipv6);
  if (!m) return null;
  const tail = m[1];
  if (net.isIPv4(tail)) return tail;
  const parts = tail.split(':');
  if (parts.length !== 2 || !parts.every((p) => /^[0-9a-f]{1,4}$/i.test(p))) return null;
  const [hi, lo] = parts.map((p) => parseInt(p, 16));
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** Vrai si l'adresse IP littérale n'est pas joignable publiquement (ou n'est pas une IP valide). */
export function isForbiddenAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIPv4(ip)) return FORBIDDEN.check(ip, 'ipv4');
  if (net.isIPv6(ip)) {
    const v4 = embeddedIpv4(ip);
    if (v4) return FORBIDDEN.check(v4, 'ipv4');
    return !PUBLIC_IPV6.check(ip, 'ipv6') || FORBIDDEN.check(ip, 'ipv6');
  }
  return true;
}

function isForbiddenHost(hostname) {
  // Point final DNS (`localhost.`) et casse neutralisés avant toute comparaison.
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (net.isIP(host)) return isForbiddenAddress(host);
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa|intranet|corp)$/.test(host)) return true;
  // Noms sans point (hôte du réseau local) refusés : un webhook public a un nom pleinement qualifié.
  return !host.includes('.');
}

/**
 * Résolution DNS filtrée, utilisée par la connexion elle-même : chaque adresse obtenue est
 * contrôlée au moment de la connexion, ce qui ferme la fenêtre de rebinding DNS entre
 * validation et envoi (une validation lexicale seule laisse passer `127.0.0.1.nip.io`).
 */
export function guardedLookup(hostname, options, callback) {
  const opts = typeof options === 'object' && options !== null ? options : { family: options };
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [];
    if (!list.length || list.some((a) => isForbiddenAddress(a.address))) {
      const blocked = Object.assign(new Error('Forbidden webhook target: the name resolves to a non-public address.'), { code: 'WEBHOOK_FORBIDDEN_ADDRESS' });
      return callback(blocked);
    }
    if (opts.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

/**
 * POST HTTPS sans redirection, avec résolution filtrée. Only the status and the headers are read: the body is not waited for. `timeoutMs` is the limit of the whole call: a service that
 * answers, then sends its body one byte at a time, held the evaluation of the alerts for as long as it wanted.
 * Interface minimale compatible avec l'usage de `fetch` dans ce module : `{ ok, status, headers }`.
 */
export function guardedPost(url, { headers = {}, body = '', timeoutMs = 6_000, lookup = guardedLookup } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:') return reject(new Error('HTTPS required.'));
    const req = https.request(target, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      lookup,
    }, (res) => {
      resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, headers: { get: (/** @type {string} */ name) => res.headers[name.toLowerCase()] ?? null } });
      res.destroy();
    });
    const limit = setTimeout(() => req.destroy(new Error('Webhook timed out.')), timeoutMs);
    req.on('close', () => clearTimeout(limit));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * The name, looked at before anything leaves. The connection checks it too, but not behind a proxy, which resolves the name itself; Node has several ways to turn one on, so this does not ask
 * whether there is one. A name that this computer cannot resolve is left to the proxy: many networks only give it that right.
 */
const checkName = (hostname, timeoutMs) => new Promise((resolve, reject) => {
  const limit = setTimeout(() => reject(new Error('Webhook timed out.')), timeoutMs);
  guardedLookup(hostname.replace(/^\[|\]$/g, ''), {}, (err) => { clearTimeout(limit); if (err?.code === 'WEBHOOK_FORBIDDEN_ADDRESS') reject(err); else resolve(); });
});

/** Envoi effectif : implémentation injectée (tests) ou POST HTTPS protégé par défaut. */
async function postWebhook(fetchImpl, url, { headers, body, timeoutMs }) {
  if (typeof fetchImpl === 'function' && fetchImpl !== globalThis.fetch) {
    return fetchImpl(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers, body });
  }
  const start = performance.now(); await checkName(new URL(url).hostname, timeoutMs);
  return guardedPost(url, { headers, body, timeoutMs: Math.max(1, timeoutMs - (performance.now() - start)) });
}

export function validateWebhookUrl(rawUrl, kind = 'generic') {
  if (!WEBHOOK_KINDS.includes(kind)) {
    throw Object.assign(new Error('Invalid webhook type (discord, slack or generic).'), { statusCode: 400 });
  }
  let parsed;
  try { parsed = new URL(String(rawUrl || '').trim()); }
  catch { throw Object.assign(new Error('Invalid webhook URL.'), { statusCode: 400 }); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw Object.assign(new Error('The webhook must use HTTPS with no credentials in the URL.'), { statusCode: 400 });
  }
  if (isForbiddenHost(parsed.hostname)) {
    throw Object.assign(new Error('Forbidden webhook target (local or private address).'), { statusCode: 400 });
  }
  if (kind === 'discord' && !/(^|\.)discord(app)?\.com$/i.test(parsed.hostname)) {
    throw Object.assign(new Error('A Discord webhook must point to discord.com.'), { statusCode: 400 });
  }
  if (kind === 'slack' && !/^hooks\.slack\.com$/i.test(parsed.hostname)) {
    throw Object.assign(new Error('A Slack webhook must point to hooks.slack.com.'), { statusCode: 400 });
  }
  return parsed.toString();
}

/** What a person reads: the name of the alert, never its code, and what it measured. */
function eventText(event) {
  const label = I18N_CATALOG.en[`alerts.kind.${event.kind}`] ?? (event.kind === 'connectivity_test' ? 'Connection test' : String(event.kind || 'Alert').replaceAll('_', ' '));
  return { title: `${event.ticker ? `${event.ticker} — ` : ''}${label}`, text: alertFacts(event) };
}
/** Slack reads commands between angle brackets, such as a call to a whole channel: a title or a name that comes from a public document must stay a text. */
/** In Discord, `[text](address)` shows the text alone and hides where it leads: kept as it is written. */
const forDiscord = (text) => text.replaceAll('](', '] (');
const forSlack = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * How many events one message may hold. Discord: ten embeds and 6,000 characters in all (discord.com/developers/docs/resources/message, "Embed Limits").
 * The generic format keeps one event for each request: programs rely on it.
 */
const BATCH = Object.freeze({ discord: 10, slack: 10, generic: 1 });
const [TITLE_MAX, TEXT_MAX] = [100, 480];

/** @param {string} kind @param {Record<string, any> | Record<string, any>[]} events */
export function formatWebhookPayload(kind, events) {
  const list = [events].flat(); const [event] = list;
  if (kind === 'discord') return { username: 'AEGIS', embeds: list.slice(0, BATCH.discord).map((e) => { const { title, text } = eventText(e); return { title: forDiscord(title).slice(0, TITLE_MAX), description: forDiscord(text).slice(0, TEXT_MAX), timestamp: e.triggered_at ?? new Date().toISOString(), color: 0x3b82f6 }; }) };
  if (kind === 'slack') return { text: list.slice(0, BATCH.slack).map((e) => { const { title, text } = eventText(e); return `*[AEGIS] ${forSlack(title.slice(0, TITLE_MAX))}*\n${forSlack(text.slice(0, TEXT_MAX))}`; }).join('\n\n') };
  return {
    source: 'aegis',
    event: {
      id: event.id || null,
      alert_id: event.alert_id || null,
      kind: event.kind,
      ticker: event.ticker || null,
      date: event.date || null,
      summary: event.summary || '',
      payload: event.payload || {},
    },
    sent_at: new Date().toISOString(),
  };
}

function makeBox(config) {
  if (!config?.providerSecretsKey) {
    throw Object.assign(new Error('Encrypted storage unavailable: set PROVIDER_SECRETS_KEY on the server.'), { statusCode: 503 });
  }
  return new SecretBox({ masterKey: config.providerSecretsKey, keyVersion: config.providerSecretsKeyVersion || 1 });
}

export function createAlertWebhook(db, config, { ownerId, label, kind = 'generic', url }) {
  const cleanUrl = validateWebhookUrl(url, kind);
  const cleanLabel = String(label || '').trim().slice(0, 80);
  if (!cleanLabel) throw Object.assign(new Error('Webhook label required.'), { statusCode: 400 });
  const box = makeBox(config);
  const id = `wh_${crypto.randomBytes(8).toString('hex')}`;
  const sealed = box.seal(cleanUrl, { providerId: 'alert_webhook', credentialId: id });
  const fingerprint = box.fingerprint(cleanUrl);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO alert_webhooks (id, owner_key_id, label, kind, enabled, key_version, iv, ciphertext, auth_tag, fingerprint, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, ownerId, cleanLabel, kind, sealed.key_version, sealed.iv, sealed.ciphertext, sealed.auth_tag, fingerprint, now, now);
  return { id, owner_id: ownerId, label: cleanLabel, kind, enabled: true, fingerprint, created_at: now, last_status: null, last_sent_at: null, last_error: null };
}

export function listAlertWebhooks(db, ownerId) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alert_webhooks'").get();
  if (!hasTable) return [];
  return db.prepare(`
    SELECT id, owner_key_id AS owner_id, label, kind, enabled, fingerprint, created_at, last_sent_at, last_status, last_error,
      (SELECT COUNT(*) FROM alert_deliveries d WHERE d.webhook_id = alert_webhooks.id) AS waiting
    FROM alert_webhooks
    WHERE owner_key_id = ?
    ORDER BY created_at DESC
  `).all(ownerId).map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
}

export function deleteAlertWebhook(db, id, ownerId) {
  const res = db.prepare('DELETE FROM alert_webhooks WHERE id = ? AND owner_key_id = ?').run(id, ownerId);
  return res.changes > 0;
}

export function setAlertWebhookEnabled(db, id, ownerId, enabled) {
  const now = new Date().toISOString();
  const res = db.prepare('UPDATE alert_webhooks SET enabled = ?, updated_at = ? WHERE id = ? AND owner_key_id = ?').run(enabled ? 1 : 0, now, id, ownerId);
  return res.changes > 0;
}

export async function testAlertWebhook(db, config, id, ownerId, { fetchImpl = null, timeoutMs = 6_000, signingSecret = null } = {}) {
  const hook = db.prepare('SELECT * FROM alert_webhooks WHERE id = ? AND owner_key_id = ?').get(id, ownerId);
  if (!hook) throw Object.assign(new Error('Webhook not found.'), { statusCode: 404 });
  if (!config?.enableAlertWebhooks) {
    return { id, status: 'webhooks_disabled', message: 'ENABLE_ALERT_WEBHOOKS=false: nothing was sent over the network.' };
  }
  const box = makeBox(config);
  const now = new Date().toISOString();
  const key = signingSecret || config.sessionSecret || 'aegis';
  try {
    const url = box.open(hook, { providerId: 'alert_webhook', credentialId: hook.id });
    validateWebhookUrl(url, hook.kind);
    const body = JSON.stringify(formatWebhookPayload(hook.kind, {
      id: `test_${Date.now()}`,
      alert_id: null,
      kind: 'connectivity_test',
      ticker: null,
      date: now.slice(0, 10),
      summary: 'AEGIS connectivity test (no real market alert).',
      payload: { test: true },
    }));
    const sig = crypto.createHmac('sha256', key).update(body).digest('hex');
    const res = await postWebhook(fetchImpl, url, {
      timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AEGIS/1.0 alert-webhook-test',
        ...(hook.kind === 'generic' ? { 'X-Aegis-Signature': `sha256=${sig}` } : {}),
      },
      body,
    });
    db.prepare('UPDATE alert_webhooks SET last_sent_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .run(now, res.ok ? 'ok' : 'failed', res.ok ? null : `HTTP ${res.status}`, now, hook.id);
    return { id, status: res.ok ? 'ok' : 'failed', http_status: res.status, sent_at: now };
  } catch {
    db.prepare('UPDATE alert_webhooks SET last_sent_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .run(now, 'failed', 'Connection failed', now, hook.id);
    return { id, status: 'failed', http_status: null, sent_at: now };
  }
}

/** An alert is kept for a day; after a failure it is tried again after these minutes, the last one then being repeated. */
const KEEP_MS = 86_400_000;
const RETRY_MINUTES = [5, 15, 60, 180];
/** Half a minute early: the evaluation five minutes later must not find them a second too young. */
const retryDelay = (attempts) => RETRY_MINUTES[Math.min(attempts, RETRY_MINUTES.length - 1)] * 60_000 - 30_000;
/** While a message is being sent, nobody else sends the same alerts. Much longer than a call can last (`timeoutMs`): only a program that stopped in the middle leaves a mark behind it. */
const CLAIM_MS = 60_000;
/** The address was removed or refuses these messages: trying again would only be one more invalid request, which Discord counts. */
const REFUSED_FOR_GOOD = new Set([400, 401, 403, 404, 410]);

/** Seconds asked for by the service, between a second and an hour. `null`: nothing asked for. */
function secondsToWait(res) {
  const seconds = Number(res.headers?.get?.('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(3600, Math.max(1, seconds)) : null;
}

/** The owner of a revoked key receives nothing more. The one of an AEGIS without sign-in (`local-demo`) has no key. */
const ACTIVE_HOOK = 'w.enabled = 1 AND NOT EXISTS (SELECT 1 FROM api_keys k WHERE k.id = w.owner_key_id AND k.active = 0)';
function queueAlerts(db, events, now) {
  const hooks = db.prepare(`SELECT w.id FROM alert_webhooks w WHERE w.owner_key_id = ? AND ${ACTIVE_HOOK}`);
  const add = db.prepare('INSERT INTO alert_deliveries (webhook_id, event_json, created_at, next_try_at) VALUES (?, ?, ?, ?)');
  // Asked to slow down: a new alert waits with the others.
  const held = db.prepare("SELECT MIN(d.next_try_at) AS until FROM alert_deliveries d JOIN alert_webhooks w ON w.id = d.webhook_id WHERE w.id = ? AND w.last_error = 'HTTP 429' AND d.next_try_at > ?");
  let skipped = 0; const at = now.toISOString();
  inTransaction(db, () => {
    for (const event of events) {
      const targets = event?.owner_id ? hooks.all(event.owner_id) : [];
      if (!targets.length) skipped += 1;
      for (const { id } of targets) add.run(id, JSON.stringify({ triggered_at: at, ...event }), at, held.get(id, at)?.until ?? at);
    }
  });
  return skipped;
}

/** Sends one message. @returns {Promise<{ ok: boolean, waitMs: number | null, final: boolean, error: string | null }>} `waitMs`: before the next message to this webhook */
async function sendBatch({ hook, rows, box, key, fetchImpl, timeoutMs }) {
  try {
    const url = box.open(hook, { providerId: 'alert_webhook', credentialId: hook.id });
    validateWebhookUrl(url, hook.kind);
    const body = JSON.stringify(formatWebhookPayload(hook.kind, rows.map((row) => JSON.parse(row.event_json))));
    const sig = crypto.createHmac('sha256', key).update(body).digest('hex');
    const res = await postWebhook(fetchImpl, url, { timeoutMs, body, headers: {
      'Content-Type': 'application/json', 'User-Agent': 'AEGIS/1.0 alert-webhook', ...(hook.kind === 'generic' ? { 'X-Aegis-Signature': `sha256=${sig}` } : {}),
    } });
    if (res.ok) return { ok: true, waitMs: null, final: true, error: null };
    const asked = secondsToWait(res);
    return { ok: false, waitMs: asked === null ? null : asked * 1000, final: REFUSED_FOR_GOOD.has(res.status), error: `HTTP ${res.status}` };
  } catch { return { ok: false, waitMs: null, final: false, error: 'Connection failed' }; }
}

/**
 * Sends the new alerts to the webhooks of their owner, with those still waiting. Nothing is lost when the service asks to slow down, is out of order or cannot be reached: the alerts
 * wait in the database, and go with the next evaluation (every five minutes). Never throws, never writes an address in the journals.
 *
 * `ownerId`: only the webhooks of this person, when that person asks. `sent`, `failed` and `lost` count alerts; `waiting` those that will be tried again; `skipped` those that have no webhook.
 */
export async function dispatchAlertWebhooks({ db, config, events = [], fetchImpl = null, timeoutMs = 6_000, signingSecret = null, budgetMs = 20_000, ownerId = null, now = new Date() }) {
  const report = { sent: 0, failed: 0, skipped: events.length, waiting: 0, lost: 0 };
  if (!config?.enableAlertWebhooks || !config?.providerSecretsKey) return report;
  let box; try { box = makeBox(config); } catch { return report; }
  try { report.skipped = events.length ? queueAlerts(db, events, now) : 0; }
  catch { return { ...report, skipped: 0, failed: events.length, lost: events.length }; } // full drive, for example: these alerts stay on the page Alerts

  const started = performance.now(); const clock = () => new Date(now.getTime() + (performance.now() - started)); const at = (ms) => new Date(clock().getTime() + ms).toISOString();
  const inTime = () => performance.now() - started < budgetMs;
  report.lost = Number(db.prepare('DELETE FROM alert_deliveries WHERE created_at < ? AND (? IS NULL OR webhook_id IN (SELECT id FROM alert_webhooks WHERE owner_key_id = ?))').run(at(-KEEP_MS), ownerId, ownerId).changes);
  // Taken and marked in one request: two evaluations at the same time, even in two programs, never take the same alert.
  const claim = db.prepare(`UPDATE alert_deliveries SET claimed_until = ? WHERE id IN (SELECT id FROM alert_deliveries WHERE webhook_id = ? AND next_try_at <= ?
    AND (claimed_until IS NULL OR claimed_until <= ?) ORDER BY id LIMIT ?) RETURNING id, event_json, attempts`);
  const later = db.prepare('UPDATE alert_deliveries SET attempts = attempts + ?, next_try_at = ?, claimed_until = NULL WHERE id = ?'); const done = db.prepare('DELETE FROM alert_deliveries WHERE id = ?');
  const allAt = { hold: db.prepare('UPDATE alert_deliveries SET next_try_at = MAX(next_try_at, ?) WHERE webhook_id = ?'), release: db.prepare('UPDATE alert_deliveries SET next_try_at = MIN(next_try_at, ?) WHERE webhook_id = ?') };
  const state = db.prepare('UPDATE alert_webhooks SET last_sent_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?');
  const key = signingSecret || config.sessionSecret || 'aegis';
  /** One message to one webhook. @returns {Promise<boolean>} whether another one may follow */
  const sendOne = async (hook) => {
    const rows = claim.all(at(CLAIM_MS), hook.id, at(0), at(0), BATCH[hook.kind] ?? 1).sort((a, b) => a.id - b.id); if (!rows.length) return false;
    const { ok, waitMs, final, error } = await sendBatch({ hook, rows, box, key, fetchImpl, timeoutMs });
    state.run(at(0), ok ? 'ok' : 'failed', error, at(0), hook.id);
    if (ok) { for (const row of rows) done.run(row.id); report.sent += rows.length; allAt.release.run(at(0), hook.id); return true; }
    report.failed += rows.length;
    if (final) { for (const row of rows) done.run(row.id); report.lost += rows.length; return false; }
    // Asked to slow down: not a failure of the alerts, and it holds for all those of this webhook.
    for (const row of rows) later.run(waitMs === null ? 1 : 0, at(waitMs ?? retryDelay(row.attempts)), row.id);
    allAt.hold.run(at(waitMs ?? retryDelay(rows[0].attempts)), hook.id);
    return false;
  };

  // One message for each webhook in turn, the one that has waited longest first: a slow service, or a long queue, does not hold up the others.
  let turn = db.prepare(`SELECT w.* FROM alert_webhooks w WHERE ${ACTIVE_HOOK} AND (? IS NULL OR w.owner_key_id = ?)
    AND EXISTS (SELECT 1 FROM alert_deliveries d WHERE d.webhook_id = w.id AND d.next_try_at <= ?) ORDER BY COALESCE(w.last_sent_at, ''), w.id`).all(ownerId, ownerId, at(0));
  while (turn.length && inTime()) {
    const next = [];
    for (const hook of turn) if (inTime() && await sendOne(hook)) next.push(hook);
    turn = next;
  }
  report.waiting = db.prepare('SELECT COUNT(*) AS n FROM alert_deliveries d JOIN alert_webhooks w ON w.id = d.webhook_id WHERE ? IS NULL OR w.owner_key_id = ?').get(ownerId, ownerId).n;
  return report;
}
