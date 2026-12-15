import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { ROLES, ROLE_NAMES, ALL_SCOPES, PERMISSION_MATRIX, scopesGrant, inferRole, isPrivileged } from '../src/security/roles.js';
import { upFrom, downFrom } from './helpers/migrations.js';

test('Rôles : définitions cohérentes, admin:owner jamais implicite, inférence exacte', () => {
  for (const name of ROLE_NAMES) {
    for (const scope of ROLES[name].scopes) assert.ok(ALL_SCOPES.includes(scope), `${name}:${scope}`);
    assert.equal(inferRole(ROLES[name].scopes), name);
  }
  assert.equal(inferRole(['read:data']), 'custom');
  assert.equal(scopesGrant(['admin:jobs'], 'research:run'), true);
  assert.equal(scopesGrant(['admin:jobs'], 'admin:owner'), false, 'admin:jobs ne couvre pas admin:owner');
  assert.equal(scopesGrant(['research:run'], 'admin:jobs'), false);
  assert.equal(scopesGrant(null, 'read:data'), false);
  assert.ok(isPrivileged(['read:data', 'admin:owner']));
  assert.ok(!isPrivileged(ROLES.researcher.scopes));
  // Les rôles sont strictement croissants : aucun rôle inférieur ne détient un scope absent du rôle supérieur.
  const order = ['viewer', 'analyst', 'researcher', 'admin', 'owner'];
  for (let i = 1; i < order.length; i += 1) {
    for (const scope of ROLES[order[i - 1]].scopes) assert.ok(ROLES[order[i]].scopes.includes(scope), `${order[i]} ⊇ ${order[i - 1]}`);
  }
  // La colonne rôles de la matrice est dérivée des scopes, jamais saisie.
  for (const row of PERMISSION_MATRIX) {
    assert.deepEqual(row.roles, ROLE_NAMES.filter((r) => scopesGrant(ROLES[r].scopes, row.scope)));
  }
  assert.deepEqual(PERMISSION_MATRIX.find((r) => r.scope === 'admin:owner').roles, ['owner']);
});

test('Migration 016 : clés admin existantes conservent leur pouvoir (admin:owner), rollback propre', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-roles-mig-'));
  const db = openDatabase(path.join(tmp, 'db.sqlite'));
  try {
    migrateUp(db);
    migrateDown(db, downFrom('016').length);
    const ins = db.prepare('INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES (?, ?, ?, ?, 1, ?)');
    ins.run('k_admin', 'Ancienne admin', 'h1', JSON.stringify(['read:data', 'admin:jobs']), '2026-01-01T00:00:00Z');
    ins.run('k_reader', 'Ancien lecteur', 'h2', JSON.stringify(['read:data']), '2026-01-01T00:00:00Z');
    ins.run('k_broken', 'JSON invalide', 'h3', 'pas du json', '2026-01-01T00:00:00Z');
    ins.run('k_object', 'Objet', 'h4', JSON.stringify({ k: 'admin:jobs' }), '2026-01-01T00:00:00Z');
    ins.run('k_string', 'Chaîne', 'h5', JSON.stringify('admin:jobs'), '2026-01-01T00:00:00Z');
    assert.deepEqual(migrateUp(db), upFrom('016'));
    const row = (id) => db.prepare('SELECT scopes_json, role, last_used_at FROM api_keys WHERE id = ?').get(id);
    assert.deepEqual(JSON.parse(row('k_admin').scopes_json), ['read:data', 'admin:jobs', 'admin:owner']);
    assert.equal(row('k_admin').role, 'owner');
    assert.deepEqual(JSON.parse(row('k_reader').scopes_json), ['read:data']);
    assert.equal(row('k_reader').role, null, 'rôle inféré à la lecture, pas réécrit');
    assert.equal(row('k_broken').scopes_json, 'pas du json', 'ligne illisible laissée intacte');
    for (const id of ['k_object', 'k_string']) {
      assert.equal(row(id).role, null, `${id} : pas d'étiquette owner sur une ligne non-tableau`);
      assert.ok(!row(id).scopes_json.includes('admin:owner'));
    }
    assert.throws(() => db.prepare("UPDATE api_keys SET role = 'superuser' WHERE id = 'k_reader'").run(), /CHECK/);
    db.prepare("UPDATE api_keys SET scopes_json = ? WHERE id = 'k_reader'").run(JSON.stringify(['read:data', 'research:run', 'read:audit']));
    assert.deepEqual(migrateDown(db, downFrom('016').length), downFrom('016'));
    assert.deepEqual(JSON.parse(db.prepare("SELECT scopes_json FROM api_keys WHERE id = 'k_admin'").get().scopes_json), ['read:data', 'admin:jobs']);
    assert.deepEqual(JSON.parse(db.prepare("SELECT scopes_json FROM api_keys WHERE id = 'k_reader'").get().scopes_json), ['read:data']);
    assert.deepEqual(JSON.parse(db.prepare("SELECT scopes_json FROM api_keys WHERE id = 'k_object'").get().scopes_json), { k: 'admin:jobs' }, 'rollback : objet jamais converti en tableau de scopes');
    assert.equal(JSON.parse(db.prepare("SELECT scopes_json FROM api_keys WHERE id = 'k_string'").get().scopes_json), 'admin:jobs');
    assert.ok(!db.prepare('PRAGMA table_info(api_keys)').all().some((c) => c.name === 'role' || c.name === 'last_used_at'));
    assert.deepEqual(migrateUp(db), upFrom('016'));
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

async function startApp() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-roles-'));
  const ctx = await createAppContext({
    startScheduler: false, skipSeed: true, skipBootstrapSync: true, silentLogs: true,
    configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false },
  });
  ctx.bootstrapStatus = 'ready';
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, token, body) => fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { ctx, call, async close() { await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
}

test('Permissions HTTP par rôle : 401/403/200 appliqués côté serveur', async (t) => {
  const app = await startApp();
  t.after(() => app.close());
  const owner = app.ctx.security.createApiKey({ name: 'propriétaire test', role: 'owner' });
  const keys = {};
  for (const role of ['viewer', 'analyst', 'researcher', 'admin']) {
    const res = await app.call('POST', '/api/v1/admin/api-keys', owner.key, { name: `clé ${role}`, role });
    assert.equal(res.status, 201, role);
    const body = await res.json();
    assert.equal(body.api_key.role, role);
    assert.deepEqual(body.api_key.scopes, [...ROLES[role].scopes]);
    keys[role] = body.api_key.key;
  }
  const expectations = [
    ['GET', '/api/v1/admin/research/experiments', { viewer: 403, analyst: 403, researcher: 200, admin: 200 }],
    ['GET', '/api/v1/admin/research/features', { viewer: 403, analyst: 403, researcher: 200, admin: 200 }],
    ['GET', '/api/v1/admin/audit', { viewer: 403, analyst: 403, researcher: 403, admin: 200 }],
    ['GET', '/api/v1/admin/providers', { viewer: 403, analyst: 403, researcher: 403, admin: 200 }],
    ['GET', '/api/v1/admin/permissions', { viewer: 403, analyst: 403, researcher: 403, admin: 200 }],
    ['GET', '/api/v1/admin/api-keys', { viewer: 403, analyst: 403, researcher: 403, admin: 200 }],
    ['GET', '/api/v1/admin/jobs', { viewer: 403, analyst: 403, researcher: 403, admin: 200 }],
  ];
  for (const [method, url, byRole] of expectations) {
    assert.equal((await app.call(method, url)).status, 401, `${url} sans clé`);
    for (const [role, status] of Object.entries(byRole)) assert.equal((await app.call(method, url, keys[role])).status, status, `${role} ${url}`);
  }
  // Écritures métier : un lecteur ne peut pas lancer d'analyse (403 avant tout traitement).
  assert.equal((await app.call('POST', '/api/v1/companies/AIR.PA/analyze', keys.viewer, {})).status, 403);
  // Pont MCP HTTP : clé API obligatoire et scope propre à chaque outil.
  assert.equal((await app.call('POST', '/api/v1/mcp/call', null, { tool: 'write_vault_note', arguments: {} })).status, 401);
  assert.equal((await app.call('POST', '/api/v1/mcp/call', keys.analyst, { tool: 'write_vault_note', arguments: {} })).status, 403, 'analyste sans write:vault');
  assert.notEqual((await app.call('POST', '/api/v1/mcp/call', keys.researcher, { tool: 'write_vault_note', arguments: {} })).status, 403, 'chercheur autorisé (erreur de validation ensuite)');

  const matrix = await (await app.call('GET', '/api/v1/admin/permissions', keys.admin)).json();
  assert.deepEqual(matrix.roles.map((r) => r.id), ROLE_NAMES);
  assert.ok(matrix.scopes.some((s) => s.id === 'admin:owner'));
});

test('Anti-escalade : un administrateur ne gère pas les clés administrateur ; anti-verrouillage du propriétaire', async (t) => {
  const app = await startApp();
  t.after(() => app.close());
  const sec = app.ctx.security;
  const owner = sec.createApiKey({ name: 'propriétaire', role: 'owner' });
  const admin = await (await app.call('POST', '/api/v1/admin/api-keys', owner.key, { name: 'admin', role: 'admin' })).json();
  const adminKey = admin.api_key.key;

  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', role: 'viewer' })).status, 201, 'admin émet des clés non administratives');
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', role: 'admin' })).status, 403);
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', role: 'owner' })).status, 403);
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', scopes: ['read:data', 'admin:owner'] })).status, 400, 'admin:owner sans admin:jobs refusé');
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', owner.key, { name: 'x', scopes: ['admin:owner'] })).status, 400, 'même pour un propriétaire');
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', scopes: ['admin:jobs', 'admin:owner'] })).status, 403);
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', scopes: ['admin:jobs'] })).status, 403);
  assert.ok(sec.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'api_key_create_denied'").get().n >= 4, 'refus audités');
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', role: 'viewer', scopes: ['read:data'] })).status, 400, 'rôle et scopes exclusifs');
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'x', role: 'superuser' })).status, 400);
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys', adminKey, null)).status, 400);

  // Révocation / changement de rôle d'une clé administrateur : propriétaire seulement.
  assert.equal((await app.call('POST', `/api/v1/admin/api-keys/${owner.id}/revoke`, adminKey)).status, 403);
  assert.equal((await app.call('POST', `/api/v1/admin/api-keys/${owner.id}/role`, adminKey, { role: 'viewer' })).status, 403);
  assert.equal(sec.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'api_key_role_change_denied'").get().n, 1, 'refus de changement de rôle audité');
  const viewer = await (await app.call('POST', '/api/v1/admin/api-keys', adminKey, { name: 'v', role: 'viewer' })).json();
  assert.equal((await app.call('POST', `/api/v1/admin/api-keys/${viewer.api_key.id}/role`, adminKey, { role: 'admin' })).status, 403, 'pas de promotion vers admin');
  const promoted = await app.call('POST', `/api/v1/admin/api-keys/${viewer.api_key.id}/role`, adminKey, { role: 'researcher' });
  assert.equal(promoted.status, 200);
  assert.deepEqual((await promoted.json()).api_key.scopes, [...ROLES.researcher.scopes]);
  assert.equal((await app.call('POST', `/api/v1/admin/api-keys/${admin.api_key.id}/role`, adminKey, { role: 'viewer' })).status, 400, 'pas sur sa propre clé');
  assert.equal((await app.call('POST', '/api/v1/admin/api-keys/key_inconnue/role', owner.key, { role: 'viewer' })).status, 404);

  // Le propriétaire peut rétrograder l'admin ; la dernière clé propriétaire reste protégée.
  assert.equal((await app.call('POST', `/api/v1/admin/api-keys/${admin.api_key.id}/role`, owner.key, { role: 'analyst' })).status, 200);
  assert.throws(() => sec.revokeApiKey(owner.id, { actor: { scopes: ['admin:jobs', 'admin:owner'] } }), (e) => e.statusCode === 409);
  // Une clé portant admin:owner sans admin:jobs (insérée hors API) ne compte pas comme propriétaire de secours.
  sec.db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES ('k_odd', 'odd', 'hash_odd', '[\"admin:owner\"]', 1, '2026-01-01')").run();
  assert.throws(() => sec.revokeApiKey(owner.id, { actor: { scopes: ['admin:jobs', 'admin:owner'] } }), (e) => e.statusCode === 409);
  assert.throws(() => sec.setApiKeyRole(owner.id, 'admin', { actor: { scopes: ['admin:jobs', 'admin:owner'] } }), (e) => e.statusCode === 409);
  const second = await (await app.call('POST', '/api/v1/admin/api-keys', owner.key, { name: 'second propriétaire', role: 'owner' })).json();
  assert.equal((await app.call('POST', `/api/v1/admin/api-keys/${owner.id}/revoke`, second.api_key.key)).status, 200, 'révocable dès qu’un autre propriétaire existe');
  // Exploitation locale (sans acteur, incident) : révocation toujours possible.
  assert.equal(sec.revokeApiKey(second.api_key.id), true);

  // Demande d'accès publique : jamais de scope administratif.
  const accessRes = await app.call('POST', '/api/v1/access-requests', null, { prenom: 'Test', nom: 'Rôles', email: 'roles@example.com', profil: 'particulier', objectif: 'Vérification automatisée des rôles.', rgpd: true });
  assert.equal(accessRes.status, 201);
  const access = await accessRes.json();
  const freshOwner = sec.createApiKey({ name: 'owner 3', role: 'owner' });
  for (const scopes of [['read:data', 'admin:owner'], ['admin:jobs']]) {
    assert.equal((await app.call('POST', `/api/v1/admin/access-requests/${access.reference}/approve`, freshOwner.key, { scopes })).status, 400, scopes.join());
  }
  const approved = await app.call('POST', `/api/v1/admin/access-requests/${access.reference}/approve`, freshOwner.key, { scopes: ['read:data', 'research:run'] });
  assert.equal(approved.status, 200, 'scope research:run accordable par demande d’accès');
});

test('Dernière utilisation : horodatée à l’usage, écriture limitée à une par minute', async (t) => {
  const app = await startApp();
  t.after(() => app.close());
  const owner = app.ctx.security.createApiKey({ name: 'p', role: 'owner' });
  const lastUsed = () => app.ctx.db.prepare('SELECT last_used_at FROM api_keys WHERE id = ?').get(owner.id).last_used_at;
  assert.equal(lastUsed(), null);
  await app.call('GET', '/api/v1/admin/permissions', owner.key);
  const first = lastUsed();
  assert.ok(Date.parse(first));
  await app.call('GET', '/api/v1/admin/permissions', owner.key);
  assert.equal(lastUsed(), first, 'pas de réécriture dans la minute');
  const listed = (await (await app.call('GET', '/api/v1/admin/api-keys', owner.key)).json()).api_keys.find((k) => k.id === owner.id);
  assert.equal(listed.last_used_at, first);
  assert.equal(listed.role, 'owner');
  const me = await (await app.call('GET', '/api/v1/auth/me', owner.key)).json();
  assert.equal(me.principal.role, 'owner');
});
