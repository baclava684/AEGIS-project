import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { SecretBox, parseMasterKey, masterKeyStatus } from '../src/security/secretBox.js';
import { classifyTestResponse, validateSecretInput, PROVIDER_CATALOG } from '../src/ingestion/providerRegistry.js';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { productionConfigErrors } from '../src/config.js';

const MASTER = crypto.randomBytes(32).toString('base64');
const SECRET = 'fmpSECRET_value_1234567890';

function jsonResponse(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function startApp({ masterKey = MASTER, enableLiveFetch = false, fetchImpl, fmpApiKey = '' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-providers-'));
  const ctx = await createAppContext({
    startScheduler: false, skipSeed: true, skipBootstrapSync: true, silentLogs: true,
    fetchImpl: fetchImpl || (async () => jsonResponse(404, {})),
    configOverrides: {
      dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'),
      enableLiveFetch, enableLlm: false, enablePoliticalFetch: false, providerSecretsKey: masterKey, fmpApiKey,
    },
  });
  ctx.bootstrapStatus = 'ready';
  // Base non seedée : clé administrateur dédiée au test, jamais la clé de démonstration.
  const admin = ctx.security.createApiKey({ name: 'admin test fournisseurs', scopes: ['admin:jobs'] });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, { body, token = admin.key } = {}) => fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    ctx, call, tmp,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      ctx.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

test('SecretBox : aller-retour, falsification, substitution de ligne et mauvaise clé maîtresse rejetés', () => {
  assert.equal(parseMasterKey(''), null);
  assert.equal(parseMasterKey('trop-court'), null);
  assert.equal(masterKeyStatus(''), 'missing');
  assert.equal(masterKeyStatus('abc'), 'invalid');
  assert.equal(masterKeyStatus(MASTER), 'ok');
  assert.equal(masterKeyStatus(crypto.randomBytes(32).toString('hex')), 'ok');
  assert.throws(() => new SecretBox({ masterKey: 'abc' }), /Clé maîtresse/);

  const box = new SecretBox({ masterKey: MASTER });
  const ref = { providerId: 'fmp', credentialId: 'pcred_a' };
  const sealed = box.seal(SECRET, ref);
  assert.ok(!JSON.stringify(sealed).includes(SECRET), 'aucun clair dans le chiffré');
  assert.equal(box.open(sealed, ref), SECRET);
  assert.notEqual(box.seal(SECRET, ref).iv, sealed.iv, 'IV aléatoire à chaque chiffrement');

  assert.throws(() => box.open(sealed, { providerId: 'finnhub', credentialId: 'pcred_a' }), (e) => e.code === 'secret_unreadable', 'AAD fournisseur');
  assert.throws(() => box.open(sealed, { providerId: 'fmp', credentialId: 'pcred_b' }), (e) => e.code === 'secret_unreadable', 'AAD ligne');
  const tampered = { ...sealed, ciphertext: Buffer.from(Buffer.from(sealed.ciphertext, 'base64').map((b, i) => (i === 0 ? b ^ 1 : b))).toString('base64') };
  assert.throws(() => box.open(tampered, ref), (e) => e.code === 'secret_unreadable', 'chiffré altéré');
  // Étiquette GCM tronquée (semgrep gcm-no-tag-length) : sans authTagLength, Node accepte 4 à 16 octets.
  // Une étiquette de 4 octets ramène une contrefaçon à ~2^32 essais : seule une étiquette de 16 octets est acceptée.
  const tag = Buffer.from(sealed.auth_tag, 'base64');
  for (const len of [4, 8, 12, 15]) {
    assert.throws(() => box.open({ ...sealed, auth_tag: tag.subarray(0, len).toString('base64') }, ref), (e) => e.code === 'secret_unreadable', `étiquette ${len} octets`);
  }
  const other = new SecretBox({ masterKey: crypto.randomBytes(32).toString('base64') });
  assert.throws(() => other.open(sealed, ref), (e) => e.code === 'secret_unreadable' && !e.message.includes(SECRET));
  assert.throws(() => new SecretBox({ masterKey: MASTER, keyVersion: 2 }).open(sealed, ref), (e) => e.code === 'secret_key_version');

  assert.equal(box.fingerprint(SECRET), box.fingerprint(SECRET));
  assert.notEqual(box.fingerprint(SECRET), other.fingerprint(SECRET), 'empreinte liée à la clé maîtresse');
  assert.ok(!SECRET.includes(box.fingerprint(SECRET)));
  assert.equal(Object.keys(box).includes('encKey'), false, 'sous-clés non énumérables');
});

test('Validation et classification des tests fournisseurs sans divulgation', () => {
  assert.throws(() => validateSecretInput(undefined), /requis/);
  assert.throws(() => validateSecretInput('court'), /entre 8/);
  assert.throws(() => validateSecretInput('avec espace interne'), /ASCII/);
  assert.throws(() => validateSecretInput('é'.repeat(10)), /ASCII/);
  assert.equal(validateSecretInput(`  ${SECRET}\n`), SECRET);

  assert.equal(classifyTestResponse('fmp', { status: 401, text: '' }), 'auth_failed');
  assert.equal(classifyTestResponse('fmp', { status: 429, text: '' }), 'quota_exceeded');
  assert.equal(classifyTestResponse('fmp', { status: 200, text: '[{"symbol":"AAPL"}]' }), 'ok');
  assert.equal(classifyTestResponse('fmp', { status: 200, text: '{"Error Message":"Invalid API KEY."}' }), 'auth_failed');
  assert.equal(classifyTestResponse('fmp', { status: 200, text: '<html>' }), 'unexpected_response');
  assert.equal(classifyTestResponse('alpha_vantage', { status: 200, text: '{"Global Quote":{"01. symbol":"IBM"}}' }), 'ok');
  assert.equal(classifyTestResponse('alpha_vantage', { status: 200, text: '{"Error Message":"the parameter apikey is invalid or missing."}' }), 'auth_failed');
  assert.equal(classifyTestResponse('alpha_vantage', { status: 200, text: '{"Note":"Thank you for using Alpha Vantage! Our standard API call frequency is 5 calls per minute"}' }), 'quota_exceeded');
  assert.equal(classifyTestResponse('finnhub', { status: 200, text: '{"c":1.5,"h":2}' }), 'ok');
  assert.equal(classifyTestResponse('finnhub', { status: 200, text: '{"error":"API limit reached."}' }), 'quota_exceeded');
  assert.equal(classifyTestResponse('twelve_data', { status: 200, text: '{"code":401,"status":"error"}' }), 'auth_failed');
  assert.equal(classifyTestResponse('twelve_data', { status: 200, text: '{"symbol":"AAPL"}' }), 'ok');
  assert.equal(classifyTestResponse('frankfurter', { status: 200, text: '{"date":"2026-12-14","base":"EUR","rates":{"USD":1.1}}' }), 'ok');
  assert.equal(classifyTestResponse('frankfurter', { status: 200, text: '{"rates":{"USD":1.1}}' }), 'unexpected_response', 'contrat du parseur de production');
  assert.equal(classifyTestResponse('frankfurter', { status: 200, text: '[{"rates":{}}]' }), 'unexpected_response');
  assert.equal(classifyTestResponse('frankfurter', { status: 500, text: '' }), 'unexpected_response');

  for (const entry of PROVIDER_CATALOG) {
    assert.equal(entry.last_verified_at, null, `${entry.id} : aucun quota déclaré vérifié sans date réelle`);
    assert.ok(['integrated', 'registry_only'].includes(entry.integration_status));
    if (entry.signup_url) assert.match(entry.signup_url, /^https:\/\//);
  }
});

test('Admin fournisseurs : 401/403, clé maîtresse absente → 503 sans stockage', async (t) => {
  const app = await startApp({ masterKey: '' });
  t.after(() => app.close());
  assert.equal((await app.call('GET', '/api/v1/admin/providers', { token: null })).status, 401);
  const reader = app.ctx.security.createApiKey({ name: 'lecteur', scopes: ['read:data', 'write:analyses'] });
  assert.equal((await app.call('GET', '/api/v1/admin/providers', { token: reader.key })).status, 403);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/credential', { token: reader.key, body: { secret: SECRET } })).status, 403);

  const list = await (await app.call('GET', '/api/v1/admin/providers')).json();
  assert.equal(list.storage.secrets_key, 'missing');
  assert.equal(list.providers.length, PROVIDER_CATALOG.length);
  const res = await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: SECRET } });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /PROVIDER_SECRETS_KEY/);
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM provider_credentials').get().n, 0);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/inconnu/credential', { body: { secret: SECRET } })).status, 404);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/FMP;drop/credential', { body: { secret: SECRET } })).status, 404, 'identifiant hors motif');
});

test('Admin fournisseurs : clé écrite jamais relue, remplacement, audit sans secret, révocation et repli .env', async (t) => {
  const app = await startApp({ fmpApiKey: 'env_fmp_key_123456' });
  t.after(() => app.close());
  const before = (await (await app.call('GET', '/api/v1/admin/providers')).json()).providers.find((p) => p.id === 'fmp');
  assert.equal(before.credential.origin, 'env');
  assert.equal(before.connection_state, 'untested');

  assert.equal((await app.call('POST', '/api/v1/admin/providers/sec_edgar/credential', { body: { secret: SECRET } })).status, 400, 'fournisseur sans clé stockable');
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: 'x' } })).status, 400);

  const created = await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: SECRET } });
  assert.equal(created.status, 201);
  const createdText = await created.text();
  assert.ok(!createdText.includes(SECRET), 'réponse sans secret');
  const createdBody = JSON.parse(createdText);
  assert.equal(createdBody.delivery, 'write_only');
  assert.equal(createdBody.provider.credential.origin, 'stored');
  assert.match(createdBody.provider.credential.fingerprint, /^[0-9a-f]{12}$/);

  const listText = await (await app.call('GET', '/api/v1/admin/providers')).text();
  assert.ok(!listText.includes(SECRET) && !listText.includes('env_fmp_key_123456'), 'liste sans secret stocké ni .env');
  const dbDump = JSON.stringify(app.ctx.db.prepare('SELECT * FROM provider_credentials').all());
  assert.ok(!dbDump.includes(SECRET), 'aucun clair en base');
  const auditDump = JSON.stringify(app.ctx.db.prepare("SELECT * FROM audit_log WHERE action LIKE 'provider_%'").all());
  assert.ok(auditDump.includes('provider_credential_set') && !auditDump.includes(SECRET), 'audit présent, sans secret');

  assert.equal(app.ctx.providers.resolveSecret('fmp').value, SECRET);
  assert.equal(app.ctx.providers.resolveSecret('fmp').origin, 'stored');

  const replaced = await (await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: `${SECRET}_v2` } })).json();
  assert.equal(replaced.replaced, createdBody.provider.credential.id);
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM provider_credentials WHERE provider_id = ? AND revoked_at IS NULL').get('fmp').n, 1);
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM provider_credentials WHERE provider_id = ?').get('fmp').n, 2, 'historique révoqué conservé');
  assert.equal(app.ctx.providers.resolveSecret('fmp').value, `${SECRET}_v2`);

  const revoked = await app.call('POST', '/api/v1/admin/providers/fmp/credential/revoke');
  assert.equal(revoked.status, 200);
  assert.equal((await revoked.json()).provider.credential.origin, 'env');
  assert.equal(app.ctx.providers.resolveSecret('fmp').origin, 'env');
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/credential/revoke')).status, 404);

  // Désactivation effective : la source n'est plus considérée configurée.
  assert.equal(app.ctx.ingestion.configuredSources.quotes_fmp, true);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/enabled', { body: { enabled: 'non' } })).status, 400);
  const disabled = await (await app.call('POST', '/api/v1/admin/providers/fmp/enabled', { body: { enabled: false } })).json();
  assert.equal(disabled.provider.connection_state, 'disabled');
  assert.equal(app.ctx.providers.resolveSecret('fmp'), null);
  assert.equal(app.ctx.ingestion.configuredSources.quotes_fmp, false);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/test')).status, 409, 'test refusé si désactivé');
  await app.call('POST', '/api/v1/admin/providers/stooq/enabled', { body: { enabled: false } });
  assert.equal(app.ctx.ingestion.configuredSources.quotes_primary, false);
  assert.equal(app.ctx.ingestion.configuredSources.quotes_fallback, true, 'les autres sources restent actives');
  assert.equal(app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'provider_disable'").get().n, 2);
});

test('Test fournisseur : ENABLE_LIVE_FETCH=false n’émet aucune requête ; réponses simulées classées et enregistrées', async (t) => {
  let calls = 0;
  const offline = await startApp({ fetchImpl: async () => { calls += 1; return jsonResponse(200, []); } });
  t.after(() => offline.close());
  await offline.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: SECRET } });
  const off = await (await offline.call('POST', '/api/v1/admin/providers/fmp/test')).json();
  assert.equal(off.result.status, 'live_disabled');
  assert.equal(calls, 0, 'aucun appel réseau');
  assert.equal(off.provider.connection_state, 'test_failed', 'jamais « vérifié » sans test réel');
  const unsupported = await (await offline.call('POST', '/api/v1/admin/providers/sec_edgar/test')).json();
  assert.equal(unsupported.result.status, 'not_supported');

  const seen = [];
  let mode = 'unauthorized';
  const live = await startApp({
    enableLiveFetch: true,
    fetchImpl: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers, redirect: init.redirect });
      if (mode === 'unauthorized') return jsonResponse(401, { 'Error Message': `Invalid key ${SECRET}` });
      if (mode === 'throw') throw new Error(`socket hang up ${url}`);
      return jsonResponse(200, [{ symbol: 'AAPL', price: 1 }]);
    },
  });
  t.after(() => live.close());
  assert.equal((await live.call('POST', '/api/v1/admin/providers/fmp/test')).status, 409, 'aucune clé configurée');
  await live.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: SECRET } });
  const failedText = await (await live.call('POST', '/api/v1/admin/providers/fmp/test')).text();
  assert.ok(!failedText.includes(SECRET), 'le corps réfléchi par le fournisseur n’est jamais renvoyé');
  const failed = JSON.parse(failedText);
  assert.equal(failed.result.status, 'auth_failed');
  assert.equal(failed.result.http_status, 401);
  assert.equal(seen[0].headers.apikey, SECRET, 'clé envoyée au fournisseur côté serveur uniquement');
  assert.equal(seen[0].redirect, 'error');
  mode = 'throw';
  const unreachable = await (await live.call('POST', '/api/v1/admin/providers/fmp/test')).json();
  assert.equal(unreachable.result.status, 'unreachable');
  assert.ok(!JSON.stringify(unreachable).includes('socket hang up'));
  mode = 'ok';
  const ok = await (await live.call('POST', '/api/v1/admin/providers/fmp/test')).json();
  assert.equal(ok.result.status, 'ok');
  assert.equal(ok.provider.connection_state, 'verified');
  assert.equal(ok.provider.credential.last_test.status, 'ok');
  // Limite de débit : 6 tests par minute et par principal (3 déjà consommés + 1 refusé plus haut).
  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await live.call('POST', '/api/v1/admin/providers/frankfurter/test')).status);
  assert.deepEqual(statuses.slice(-1), [429]);
});

test('Adaptateur FMP : clé du registre relue à chaque appel, sans clé → erreur explicite sans réseau', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-fmp-'));
  const { openDatabase } = await import('../src/db/database.js');
  const { migrateUp } = await import('../src/db/migrator.js');
  const db = openDatabase(path.join(tmp, 'db.sqlite'));
  try {
    migrateUp(db);
    let current = null;
    const headers = [];
    const adapters = createLiveAdapters({
      db,
      config: { fmpApiKey: 'ignored_env_key', fmpBaseUrl: 'https://fmp.invalid/stable', newsRssUrls: ['', '', ''], newsRssNames: [], yahooChartUrls: [], frankfurterQuoteCurrencies: [] },
      fetchImpl: async (url, init) => { headers.push(init.headers.apikey); return jsonResponse(200, [{ symbol: 'AAPL', price: 10, timestamp: 1765800000 }]); },
      resolveSecret: () => current,
    });
    await assert.rejects(adapters.quotes_fmp('AAPL'), /Admin › Fournisseurs/);
    assert.equal(headers.length, 0);
    current = { value: 'stored_key_1', origin: 'stored' };
    await adapters.quotes_fmp('AAPL').catch(() => {});
    current = { value: 'stored_key_2', origin: 'stored' };
    await adapters.quotes_fmp('AAPL').catch(() => {});
    assert.deepEqual(headers, ['stored_key_1', 'stored_key_2']);
  } finally {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Production : PROVIDER_SECRETS_KEY invalide ou réutilisée refusée', () => {
  const base = { appEnv: 'production', vaultPath: '/srv/vault', vaultBackupDir: '/srv/backup', sessionSecret: crypto.randomBytes(32).toString('hex'), defaultAdminApiKey: crypto.randomBytes(32).toString('hex'), requireAuthForWrites: true, cookieSecure: true, vaultMode: 'filesystem', newsRssUrls: [], yahooChartUrls: [] };
  assert.ok(!productionConfigErrors({ ...base, providerSecretsKey: MASTER }).some((m) => m.includes('PROVIDER_SECRETS_KEY')));
  assert.ok(productionConfigErrors({ ...base, providerSecretsKey: 'faible' }).some((m) => m.includes('PROVIDER_SECRETS_KEY')));
  assert.ok(productionConfigErrors({ ...base, providerSecretsKey: base.sessionSecret }).some((m) => m.includes('distincte')));
});

test('Sources : réassignation à chaud conservée et flux de résultats sous licence indépendant de FMP', async (t) => {
  const app = await startApp({ fmpApiKey: 'env_fmp_key_123456' });
  t.after(() => app.close());
  const sources = app.ctx.ingestion.configuredSources;
  sources.political_hatvp = true;
  assert.equal(sources.political_hatvp, true);
  await app.call('POST', '/api/v1/admin/providers/hatvp/enabled', { body: { enabled: false } });
  assert.equal(sources.political_hatvp, false, 'désactivation admin prioritaire');
  assert.equal(sources.earnings_feed, true, 'repli FMP actif avec clé');
  await app.call('POST', '/api/v1/admin/providers/fmp/enabled', { body: { enabled: false } });
  assert.equal(sources.earnings_feed, false, 'FMP désactivé : plus de repli FMP');
  app.ctx.config.earningsFeedUrl = 'https://licence.invalid/earnings.json';
  assert.equal(sources.earnings_feed, true, 'flux sous licence non coupé par la désactivation FMP');
});

test('Revue sécurité : chaque fournisseur désactivé coupe toutes ses sources, macro comprise, sans requête', async (t) => {
  let calls = 0;
  const app = await startApp({ enableLiveFetch: true, fmpApiKey: 'env_fmp_key_123456', fetchImpl: async () => { calls += 1; return jsonResponse(200, { rates: { USD: 1.1 } }); } });
  t.after(() => app.close());
  const sources = app.ctx.ingestion.configuredSources;
  for (const entry of PROVIDER_CATALOG) {
    await app.call('POST', `/api/v1/admin/providers/${entry.id}/enabled`, { body: { enabled: false } });
    for (const source of entry.sources) assert.equal(sources[source], false, `${entry.id} → ${source}`);
  }
  const macro = await app.ctx.ingestion.fetchMacro();
  assert.equal(macro.disabled, true);
  assert.equal(calls, 0, 'aucun appel Frankfurter une fois désactivé');
});

test('Revue sécurité : clé illisible signalée une seule fois, corps null refusé, refus audité, test .env conservé', async (t) => {
  const app = await startApp({ enableLiveFetch: true, fmpApiKey: 'env_fmp_key_123456', fetchImpl: async () => jsonResponse(200, [{ symbol: 'AAPL' }]) });
  t.after(() => app.close());
  // Test d'une clé .env : enregistré avec son origine, état « vérifié ».
  const envTest = await (await app.call('POST', '/api/v1/admin/providers/fmp/test')).json();
  assert.equal(envTest.result.credential_origin, 'env');
  assert.equal(envTest.provider.connection_state, 'verified');
  // Une clé stockée ensuite n'hérite pas du test .env.
  await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: SECRET } });
  assert.equal(app.ctx.providers.describe('fmp').connection_state, 'untested');
  // Frankfurter sans clé peut aussi être vérifié par un test réel.
  assert.equal((await (await app.call('POST', '/api/v1/admin/providers/frankfurter/test')).json()).provider.connection_state, 'test_failed', 'réponse simulée non conforme → non concluant');

  // Rotation de clé maîtresse simulée : identifiant illisible, une seule ligne d'erreur malgré les lectures répétées.
  app.ctx.providers.box = new SecretBox({ masterKey: crypto.randomBytes(32).toString('base64') });
  const before = app.ctx.db.prepare('SELECT COUNT(*) AS n FROM errors').get().n;
  for (let i = 0; i < 5; i += 1) {
    assert.equal(app.ctx.providers.resolveSecret('fmp'), null, 'pas de repli silencieux sur .env');
    void app.ctx.ingestion.configuredSources.quotes_fmp;
  }
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM errors').get().n - before, 1);
  assert.ok(!JSON.stringify(app.ctx.db.prepare('SELECT * FROM errors').all()).includes(SECRET));
  assert.equal(app.ctx.providers.describe('fmp').connection_state, 'credential_unreadable');

  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: null })).status, 400);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/enabled', { body: [] })).status, 400);
  assert.equal((await app.call('POST', '/api/v1/admin/providers/fmp/credential', { body: { secret: 'trop court' } })).status, 400);
  const rejected = app.ctx.db.prepare("SELECT details_json FROM audit_log WHERE action = 'provider_credential_rejected'").all();
  assert.equal(rejected.length, 1, 'refus de validation audité (corps null rejeté avant)');
  assert.ok(!JSON.stringify(rejected).includes('trop court'));
});

test('Clé maîtresse faible (octet répété) refusée', () => {
  assert.equal(masterKeyStatus(Buffer.alloc(32).toString('base64')), 'invalid');
  assert.equal(masterKeyStatus('a'.repeat(64)), 'invalid');
});
