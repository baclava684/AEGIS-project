import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { ensureAdminKey, resetAdminKey } from '../src/security/adminKey.js';
import { SecurityManager } from '../src/security/auth.js';
import { freshDb } from './helpers/market-fixture.js';

/**
 * The rights were checked on the headers of a request, before its body. A body can take five minutes to arrive: a key revoked in the meantime could still create an owner key, which nobody had
 * revoked.
 */
async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-rights-')); const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: ':memory:', vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, enableLlm: false } });
  const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); t.after(async () => { server.closeAllConnections(); server.close(); await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { security } = ctx; const owner = security.createApiKey({ name: 'owner', role: 'owner' }); const actor = security.verifyApiKey(owner.key); const { port } = server.address();
  /** Sends the headers and one byte, runs `meanwhile`, then sends the rest. */
  const send = (route, body, headers, meanwhile) => new Promise((resolve, reject) => {
    const text = JSON.stringify(body); const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: route, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), ...headers } }, (res) => {
      let out = ''; res.on('data', (chunk) => { out += chunk; }); res.on('end', () => resolve([res.statusCode, JSON.parse(out)])); });
    req.on('error', reject); req.write(text.slice(0, 1)); setTimeout(() => { meanwhile(); req.end(text.slice(1)); }, 120);
  });
  return { ctx, security, owner, actor, send, keys: () => security.listApiKeys().filter((key) => key.active).length };
}

test('A key revoked, demoted or signed out while its request arrives does nothing more', async (t) => {
  const { security, actor, send, keys } = await setup(t); const other = (role = 'owner') => { const key = security.createApiKey({ name: role, role }); return { ...key, headers: { Authorization: `Bearer ${key.key}` } }; };
  const kept = other(); const [created] = await send('/api/v1/admin/api-keys', { name: 'n', role: 'viewer' }, kept.headers, () => {}); assert.equal(created, 201, 'nothing happened meanwhile');
  const revoked = other(); let before = keys(); const [status] = await send('/api/v1/admin/api-keys', { name: 'n', role: 'owner' }, revoked.headers, () => security.revokeApiKey(revoked.id, { actor })); assert.equal(status, 401); assert.equal(keys(), before - 1);
  const demoted = other(); before = keys(); const [refused, why] = await send('/api/v1/admin/api-keys', { name: 'n', role: 'owner' }, demoted.headers, () => security.setApiKeyRole(demoted.id, 'admin', { actor })); assert.equal(refused, 403, why.error); assert.equal(keys(), before, 'the rights of the moment, not those of the headers');
  const reader = other(); const [route] = await send(`/api/v1/admin/api-keys/${kept.id}/role`, { role: 'viewer' }, reader.headers, () => security.setApiKeyRole(reader.id, 'viewer', { actor })); assert.equal(route, 403); assert.equal(security.verifyApiKey(kept.key).role, 'owner');
  const session = other(); const { token, payload } = security.createSessionForKey(session.key); const cookie = { Cookie: `${security.sessionCookieName}=${token}`, 'X-Requested-With': 'aegis-spa' };
  const [open] = await send('/api/v1/admin/api-keys', { name: 'n', role: 'viewer' }, cookie, () => {}); assert.equal(open, 201); before = keys(); const [closed] = await send('/api/v1/admin/api-keys', { name: 'n', role: 'owner' }, cookie, () => security.revokeOtherSessions(payload.sub, 'none')); assert.equal(closed, 401); assert.equal(keys(), before);
});

test('The command for a lost key gives back the rights of an owner, whatever was done to the key', (t) => {
  const db = freshDb(); t.after(() => db.close()); const security = new SecurityManager({ db, sessionSecret: 's'.repeat(40) }); let key; const deliver = (given) => { key = given; return { file: null }; };
  ensureAdminKey(db, { deliver }); const first = security.verifyApiKey(key); const second = security.createApiKey({ name: 'second', role: 'owner' }); security.setApiKeyRole(first.id, 'viewer', { actor: security.verifyApiKey(second.key) }); assert.equal(security.verifyApiKey(key).role, 'viewer');
  const lost = key; resetAdminKey(db, { deliver }); const found = security.verifyApiKey(key); assert.deepEqual([found.id, found.role, security.hasScope(found, 'admin:owner'), security.hasScope(found, 'admin:jobs')], [first.id, 'owner', true, true]); assert.equal(security.verifyApiKey(lost), null); assert.equal(security.createApiKey({ name: 'z', role: 'admin' }, { actor: found }).role, 'admin');
});
