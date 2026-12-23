// OWASP ASVS 5.0: cookie prefix (3.3.1, 3.3.3) and `base-uri 'none'` (3.4.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

async function serve(cookieSecure, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cookie-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true,
    configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backup'), cookieSecure } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, { cookie = '', body } = {}) => fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'aegis-spa', cookie }, body: JSON.stringify(body ?? {}) });
  const signedIn = async (cookie) => (await fetch(`${base}/api/v1/auth/sessions`, { headers: { cookie } })).status === 200;
  try { await run({ base, post, signedIn, login: () => post('/api/v1/auth/login', { body: { api_key: ctx.config.defaultAdminApiKey } }) }); } finally {
    server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('Behind HTTPS the session cookie is `__Host-`, and the unprefixed name opens nothing', () => serve(true, async ({ login, signedIn, post }) => {
  const header = (await login()).headers.get('set-cookie');
  assert.match(header, /^__Host-mrd_session=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/); // no Domain: required by the prefix
  const cookie = header.split(';')[0];
  assert.equal(await signedIn(cookie), true);
  assert.equal(await signedIn(cookie.replace('__Host-', '')), false, 'a cookie planted by another subdomain cannot have the prefix');
  assert.match((await post('/api/v1/auth/logout', { cookie })).headers.get('set-cookie'), /^__Host-mrd_session=; .*Max-Age=0; Secure$/);
  assert.equal(await signedIn(cookie), false);
}));

test('Without HTTPS (local use) the cookie keeps its name', () => serve(false, async ({ login, signedIn }) => {
  const header = (await login()).headers.get('set-cookie');
  assert.match(header, /^mrd_session=/);
  assert.doesNotMatch(header, /Secure/);
  assert.equal(await signedIn(header.split(';')[0]), true);
}));

test('Every page forbids a `<base>` element', () => serve(false, async ({ base }) => {
  for (const route of ['/', '/aegis.html']) assert.match((await fetch(base + route)).headers.get('content-security-policy'), /base-uri 'none'/, route);
}));
