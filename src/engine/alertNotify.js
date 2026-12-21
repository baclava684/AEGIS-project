import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { SecretBox } from '../security/secretBox.js';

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
 * - Signature HMAC-SHA256 `X-Meridien-Signature` pour les webhooks génériques.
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
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) FORBIDDEN.addSubnet(network, prefix, 'ipv6');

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
    return FORBIDDEN.check(ip, 'ipv6');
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
      const blocked = Object.assign(new Error('Cible webhook interdite : le nom résout vers une adresse non publique.'), { code: 'WEBHOOK_FORBIDDEN_ADDRESS' });
      return callback(blocked);
    }
    if (opts.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

/**
 * POST HTTPS sans redirection, avec résolution filtrée et corps de réponse ignoré (borné).
 * Interface minimale compatible avec l'usage de `fetch` dans ce module : `{ ok, status }`.
 */
export function guardedPost(url, { headers = {}, body = '', timeoutMs = 6_000, lookup = guardedLookup } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:') return reject(new Error('HTTPS requis.'));
    const req = https.request(target, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      lookup,
      timeout: timeoutMs,
    }, (res) => {
      let received = 0;
      res.on('data', (chunk) => { received += chunk.length; if (received > 64 * 1024) res.destroy(); });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode }));
      res.on('close', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Délai webhook dépassé.')));
    req.on('error', reject);
    req.end(body);
  });
}

/** Envoi effectif : implémentation injectée (tests) ou POST HTTPS protégé par défaut. */
async function postWebhook(fetchImpl, url, { headers, body, timeoutMs }) {
  if (typeof fetchImpl === 'function' && fetchImpl !== globalThis.fetch) {
    return fetchImpl(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers, body });
  }
  return guardedPost(url, { headers, body, timeoutMs });
}

export function validateWebhookUrl(rawUrl, kind = 'generic') {
  if (!WEBHOOK_KINDS.includes(kind)) {
    throw Object.assign(new Error('Type de webhook invalide (discord, slack ou generic).'), { statusCode: 400 });
  }
  let parsed;
  try { parsed = new URL(String(rawUrl || '').trim()); }
  catch { throw Object.assign(new Error('URL webhook invalide.'), { statusCode: 400 }); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw Object.assign(new Error('Le webhook doit utiliser HTTPS sans identifiants dans l’URL.'), { statusCode: 400 });
  }
  if (isForbiddenHost(parsed.hostname)) {
    throw Object.assign(new Error('Cible webhook interdite (adresse locale ou privée).'), { statusCode: 400 });
  }
  if (kind === 'discord' && !/(^|\.)discord(app)?\.com$/i.test(parsed.hostname)) {
    throw Object.assign(new Error('Un webhook Discord doit pointer vers discord.com.'), { statusCode: 400 });
  }
  if (kind === 'slack' && !/^hooks\.slack\.com$/i.test(parsed.hostname)) {
    throw Object.assign(new Error('Un webhook Slack doit pointer vers hooks.slack.com.'), { statusCode: 400 });
  }
  return parsed.toString();
}

export function formatWebhookPayload(kind, event) {
  const title = event.ticker ? `[Méridien] ${event.ticker} — ${event.kind}` : `[Méridien] Alerte — ${event.kind}`;
  const text = `${title}\n${event.summary || 'Événement détecté.'}${event.date ? ` (${event.date})` : ''}`;
  if (kind === 'discord') {
    return {
      username: 'Méridien',
      embeds: [{
        title: title.slice(0, 240),
        description: String(event.summary || 'Événement détecté.').slice(0, 1000),
        timestamp: new Date().toISOString(),
        color: 0x3b82f6,
      }],
    };
  }
  if (kind === 'slack') {
    return { text: text.slice(0, 2000) };
  }
  return {
    source: 'meridien',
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
    throw Object.assign(new Error('Stockage chiffré indisponible : définissez PROVIDER_SECRETS_KEY côté serveur.'), { statusCode: 503 });
  }
  return new SecretBox({ masterKey: config.providerSecretsKey, keyVersion: config.providerSecretsKeyVersion || 1 });
}

export function createAlertWebhook(db, config, { ownerId, label, kind = 'generic', url }) {
  const cleanUrl = validateWebhookUrl(url, kind);
  const cleanLabel = String(label || '').trim().slice(0, 80);
  if (!cleanLabel) throw Object.assign(new Error('Libellé webhook requis.'), { statusCode: 400 });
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
    SELECT id, owner_key_id AS owner_id, label, kind, enabled, fingerprint, created_at, last_sent_at, last_status, last_error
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
  if (!hook) throw Object.assign(new Error('Webhook introuvable.'), { statusCode: 404 });
  if (!config?.enableAlertWebhooks) {
    return { id, status: 'webhooks_disabled', message: 'ENABLE_ALERT_WEBHOOKS=false : aucun envoi réseau effectué.' };
  }
  const box = makeBox(config);
  const now = new Date().toISOString();
  const key = signingSecret || config.sessionSecret || 'meridien';
  try {
    const url = box.open(hook, { providerId: 'alert_webhook', credentialId: hook.id });
    validateWebhookUrl(url, hook.kind);
    const body = JSON.stringify(formatWebhookPayload(hook.kind, {
      id: `test_${Date.now()}`,
      alert_id: null,
      kind: 'connectivity_test',
      ticker: null,
      date: now.slice(0, 10),
      summary: 'Test de connectivité Méridien (aucune alerte de marché réelle).',
      payload: { test: true },
    }));
    const sig = crypto.createHmac('sha256', key).update(body).digest('hex');
    const res = await postWebhook(fetchImpl, url, {
      timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Meridien/1.0 alert-webhook-test',
        ...(hook.kind === 'generic' ? { 'X-Meridien-Signature': `sha256=${sig}` } : {}),
      },
      body,
    });
    db.prepare('UPDATE alert_webhooks SET last_sent_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .run(now, res.ok ? 'ok' : 'failed', res.ok ? null : `HTTP ${res.status}`, now, hook.id);
    return { id, status: res.ok ? 'ok' : 'failed', http_status: res.status, sent_at: now };
  } catch {
    db.prepare('UPDATE alert_webhooks SET last_sent_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .run(now, 'failed', 'Connexion impossible', now, hook.id);
    return { id, status: 'failed', http_status: null, sent_at: now };
  }
}

/**
 * Envoie les événements d'alerte nouvellement créés aux webhooks actifs du propriétaire.
 * Ne lève jamais d'erreur globale et masque les URL dans les journaux.
 */
export async function dispatchAlertWebhooks({ db, config, events = [], fetchImpl = null, timeoutMs = 6_000, signingSecret = null }) {
  if (!config?.enableAlertWebhooks || !events.length || !config?.providerSecretsKey) {
    return { sent: 0, failed: 0, skipped: events.length };
  }
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alert_webhooks'").get();
  if (!hasTable) return { sent: 0, failed: 0, skipped: events.length };
  let box;
  try { box = makeBox(config); } catch { return { sent: 0, failed: 0, skipped: events.length }; }

  const key = signingSecret || config.sessionSecret || 'meridien';
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  const updateStmt = db.prepare('UPDATE alert_webhooks SET last_sent_at = ?, last_status = ?, last_error = ?, updated_at = ? WHERE id = ?');

  for (const event of events) {
    if (!event?.owner_id) { skipped += 1; continue; }
    const hooks = db.prepare('SELECT * FROM alert_webhooks WHERE owner_key_id = ? AND enabled = 1').all(event.owner_id);
    if (!hooks.length) { skipped += 1; continue; }
    for (const hook of hooks) {
      const now = new Date().toISOString();
      try {
        const url = box.open(hook, { providerId: 'alert_webhook', credentialId: hook.id });
        validateWebhookUrl(url, hook.kind);
        const body = JSON.stringify(formatWebhookPayload(hook.kind, event));
        const sig = crypto.createHmac('sha256', key).update(body).digest('hex');
        const res = await postWebhook(fetchImpl, url, {
          timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Meridien/1.0 alert-webhook',
            ...(hook.kind === 'generic' ? { 'X-Meridien-Signature': `sha256=${sig}` } : {}),
          },
          body,
        });
        updateStmt.run(now, res.ok ? 'ok' : 'failed', res.ok ? null : `HTTP ${res.status}`, now, hook.id);
        if (res.ok) sent += 1; else failed += 1;
      } catch {
        updateStmt.run(now, 'failed', 'Connexion impossible', now, hook.id);
        failed += 1;
      }
    }
  }
  return { sent, failed, skipped };
}
