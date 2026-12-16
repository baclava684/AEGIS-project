import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

async function makeCtx(extraConfig = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-api-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    skipRecovery: true,
    configOverrides: {
      dbPath: path.join(tmp, 'api.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
      sessionSecret: 'test-secret-hardening',
      enableLiveFetch: false,
      enableLlm: false,
      enableScheduler: false,
      ...extraConfig,
    },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { ctx, tmp, server, base: `http://127.0.0.1:${server.address().port}` };
}

function call(base, url, { method = 'GET', body, headers = {} } = {}) {
  return fetch(`${base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}


async function teardown({ ctx, tmp, server }) {
  await new Promise((resolve) => server.close(resolve));
  ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

const CSRF = { 'X-Requested-With': 'meridien-spa' };
async function login(base, apiKey, userAgent) {
  const res = await call(base, '/api/v1/auth/login', { method: 'POST', body: { api_key: apiKey }, headers: { 'User-Agent': userAgent } });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}
const me = async (base, cookie) => (await (await call(base, '/api/v1/auth/me', { headers: { Cookie: cookie } })).json()).authenticated;

test('Sessions multi-appareils : liste, révocation ciblée, « autres appareils », déconnexion serveur, isolation', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    const key = ctx.security.createApiKey({ name: 'Analyste', role: 'analyst' }).key;
    const other = ctx.security.createApiKey({ name: 'Autre', role: 'analyst' }).key;
    const pcA = await login(base, key, 'Mozilla/5.0 (PC-A)');
    const pcB = await login(base, key, 'Mozilla/5.0 (PC-B)');
    const pcC = await login(base, key, 'Mozilla/5.0 (PC-C)');
    assert.ok(await me(base, pcA) && await me(base, pcB) && await me(base, pcC));

    // Liste vue depuis B : trois sessions actives, B marquée courante, aucun identifiant réseau exposé.
    const list = await (await call(base, '/api/v1/auth/sessions', { headers: { Cookie: pcB } })).json();
    assert.equal(list.sessions.filter((s) => s.status === 'active').length, 3);
    assert.equal(list.sessions.find((s) => s.current).user_agent, 'Mozilla/5.0 (PC-B)');
    assert.ok(list.sessions.every((s) => !('ip_hash' in s) && !('key_id' in s)));
    const idA = list.sessions.find((s) => s.user_agent.includes('PC-A')).id;

    // Écriture par cookie sans en-tête anti-CSRF : refusée.
    assert.equal((await call(base, `/api/v1/auth/sessions/${idA}/revoke`, { method: 'POST', headers: { Cookie: pcB } })).status, 403);
    // Une autre clé ne peut ni voir ni révoquer ces sessions.
    assert.equal((await call(base, `/api/v1/auth/sessions/${idA}/revoke`, { method: 'POST', headers: { Authorization: `Bearer ${other}` } })).status, 404);
    assert.equal((await (await call(base, '/api/v1/auth/sessions', { headers: { Authorization: `Bearer ${other}` } })).json()).sessions.length, 0);

    // B déconnecte A : le cookie de A, pourtant correctement signé et non expiré, ne vaut plus rien.
    const revoked = await call(base, `/api/v1/auth/sessions/${idA}/revoke`, { method: 'POST', headers: { Cookie: pcB, ...CSRF } });
    assert.equal(revoked.status, 200);
    assert.equal(await me(base, pcA), false);
    assert.equal((await call(base, '/api/v1/journal', { method: 'POST', headers: { Cookie: pcA, ...CSRF }, body: { title: 'Après révocation', body_md: 'x'.repeat(120) } })).status, 401);
    assert.equal(await me(base, pcB), true, 'les autres appareils restent connectés');

    // « Déconnecter les autres appareils » depuis B : C tombe, B reste.
    const others = await (await call(base, '/api/v1/auth/sessions/revoke-others', { method: 'POST', headers: { Cookie: pcB, ...CSRF } })).json();
    assert.equal(others.revoked, 1);
    assert.equal(await me(base, pcC), false);
    assert.equal(await me(base, pcB), true);

    // Déconnexion de B : effective côté serveur — une copie du cookie (autre PC) est refusée ensuite.
    const copiedCookie = pcB;
    await call(base, '/api/v1/auth/logout', { method: 'POST', headers: { Cookie: pcB } });
    assert.equal(await me(base, copiedCookie), false, 'avant ce registre, un cookie copié restait valide jusqu’à expiration');

    const reasons = ctx.db.prepare("SELECT revoked_reason FROM web_sessions WHERE key_id = (SELECT id FROM api_keys WHERE name = 'Analyste') ORDER BY created_at").all().map((r) => r.revoked_reason);
    assert.deepEqual(reasons, ['user_revoked', 'logout', 'revoke_others']);
    assert.ok(ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action IN (\'auth_session_revoke\', \'auth_sessions_revoke_others\')').get().n >= 2);
  } finally {
    await teardown(h);
  }
});

test('Sessions : un cookie signé sans session enregistrée est refusé ; la révocation de la clé marque ses sessions', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    const keyRow = ctx.security.createApiKey({ name: 'Temporaire', role: 'viewer' });
    // Cookie forgé avec le bon secret mais jamais délivré par /auth/login (ou émis avant la migration 022).
    const forged = ctx.security.signSession({ sub: keyRow.id, exp: Date.now() + 60_000, jti: 'a'.repeat(32) });
    assert.equal(await me(base, `mrd_session=${encodeURIComponent(forged)}`), false);
    const cookie = await login(base, keyRow.key, 'Mozilla/5.0 (PC-D)');
    assert.equal(await me(base, cookie), true);
    ctx.security.revokeApiKey(keyRow.id);
    assert.equal(await me(base, cookie), false);
    assert.equal(ctx.db.prepare('SELECT revoked_reason FROM web_sessions WHERE key_id = ?').get(keyRow.id).revoked_reason, 'key_revoked');
    // Identifiant de session mal formé : 404, jamais d'erreur interne.
    assert.equal((await call(base, '/api/v1/auth/sessions/../../x/revoke', { method: 'POST', headers: { Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` } })).status, 404);
    assert.equal((await call(base, '/api/v1/auth/sessions')).status, 401);
  } finally {
    await teardown(h);
  }
});
