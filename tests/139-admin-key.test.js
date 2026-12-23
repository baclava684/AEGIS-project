import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_ADMIN_KEY, loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { hashApiKey, seedDatabase } from '../src/db/seed.js';
import { deliverAdminKey, ensureAdminKey } from '../src/security/adminKey.js';
import { SecurityManager } from '../src/security/auth.js';
import { startServer } from '../src/server.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-key-'));
const wipe = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
const keys = (db) => db.prepare('SELECT id, key_hash, active, role FROM api_keys ORDER BY created, id').all();
/** A database as earlier versions created it: with the key published in the repository. */
function oldDatabase(file = ':memory:') { const db = openDatabase(file); migrateUp(db); seedDatabase(db, { adminApiKey: PUBLIC_ADMIN_KEY }); return db; }
const manager = (db) => new SecurityManager({ db, sessionSecret: 'x'.repeat(40) });

test('Admin key: the published key never opens anything, whatever the database contains', () => {
  const db = oldDatabase(); const security = manager(db);
  assert.equal(security.verifyApiKey(PUBLIC_ADMIN_KEY), null); assert.equal(security.createSessionForKey(PUBLIC_ADMIN_KEY), null); db.close();
});

test('Admin key: the published key counts as no key in the configuration', () => {
  const before = process.env.DEFAULT_ADMIN_API_KEY;
  try {
    for (const raw of [PUBLIC_ADMIN_KEY, '', undefined]) { if (raw === undefined) delete process.env.DEFAULT_ADMIN_API_KEY; else process.env.DEFAULT_ADMIN_API_KEY = raw; assert.equal(loadConfig().defaultAdminApiKey, ''); }
    process.env.DEFAULT_ADMIN_API_KEY = 'my own key'; assert.equal(loadConfig().defaultAdminApiKey, 'my own key');
  } finally { if (before === undefined) delete process.env.DEFAULT_ADMIN_API_KEY; else process.env.DEFAULT_ADMIN_API_KEY = before; }
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8'), new RegExp(PUBLIC_ADMIN_KEY));
});

test('Admin key: a new database receives a random key, given once', () => {
  const db = openDatabase(':memory:'); migrateUp(db); const given = []; const deliver = (key, info) => given.push([key, info.reason]);
  assert.equal(ensureAdminKey(db, { deliver }).reason, 'created'); assert.equal(given.length, 1);
  const [[key, reason]] = given; assert.equal(reason, 'created'); assert.match(key, /^mrd_[0-9a-f]{48}$/);
  const principal = manager(db).verifyApiKey(key); assert.equal(principal.role, 'owner'); assert.ok(manager(db).hasScope(principal, 'admin:owner'));
  assert.equal(ensureAdminKey(db, { deliver }), null); assert.equal(given.length, 1, 'never shown again');
  const other = openDatabase(':memory:'); migrateUp(other); ensureAdminKey(other, { deliver }); assert.notEqual(given[1][0], key, 'different for each installation'); db.close(); other.close();
});

test('Admin key: the published key is replaced in an existing database; its data stays, its sessions are closed', () => {
  const db = oldDatabase(); const id = keys(db)[0].id; const now = new Date().toISOString();
  db.prepare('INSERT INTO web_sessions (id, key_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run('a'.repeat(32), id, now, new Date(Date.now() + 3600_000).toISOString());
  const given = []; assert.equal(ensureAdminKey(db, { deliver: (key) => given.push(key) }).reason, 'replaced');
  const after = keys(db); assert.equal(after.length, 1); assert.equal(after[0].id, id, 'alerts and conversations belong to this identifier'); assert.equal(after[0].active, 1);
  assert.equal(after[0].key_hash, hashApiKey(given[0])); assert.equal(manager(db).verifyApiKey(given[0]).id, id);
  assert.ok(db.prepare('SELECT revoked_at FROM web_sessions').get().revoked_at, 'a session opened with the published key is closed'); db.close();
});

test('Admin key: the key of the configuration is used when there is one, and nothing is shown', () => {
  const db = oldDatabase(); const deliver = () => assert.fail('the user already has this key');
  assert.equal(ensureAdminKey(db, { configured: 'my own strong key', deliver }).reason, 'replaced'); assert.ok(manager(db).verifyApiKey('my own strong key')); db.close();
  const twice = oldDatabase(); manager(twice).createApiKey({ name: 'mine', role: 'owner' }); twice.prepare("UPDATE api_keys SET key_hash = ? WHERE name = 'mine'").run(hashApiKey('already used'));
  const given = []; ensureAdminKey(twice, { configured: 'already used', deliver: (key) => given.push(key) }); assert.equal(given.length, 1, 'two rows cannot share a key'); twice.close();
});

test('Admin key: keys revoked on purpose are never created again', () => {
  const db = oldDatabase(); db.exec('UPDATE api_keys SET active = 0'); const before = keys(db);
  assert.equal(ensureAdminKey(db, { deliver: () => assert.fail() }), null); assert.deepEqual(keys(db), before); db.close();
});

test('Admin key: nothing changes if the key cannot be given', () => {
  const db = oldDatabase(); const before = keys(db);
  assert.throws(() => ensureAdminKey(db, { deliver: () => { throw new Error('disk full'); } }), /disk full/); assert.deepEqual(keys(db), before); db.close();
});

test('Admin key: shown on a terminal, written to a private file elsewhere', () => {
  const dir = temp(); const file = path.join(dir, 'admin-key.txt');
  try {
    let shown = ''; const terminal = { isTTY: true, write: (s) => { shown += s; } };
    assert.equal(deliverAdminKey('mrd_test_one', { dir, reason: 'created', out: terminal }).file, null); assert.match(shown, /mrd_test_one/); assert.equal(fs.existsSync(file), false);
    let logged = ''; const pipe = { write: (s) => { logged += s; } };
    assert.equal(deliverAdminKey('mrd_test_two', { dir, reason: 'replaced', out: pipe }).file, file); assert.equal(logged, '', 'never in the log of a service');
    assert.match(fs.readFileSync(file, 'utf8'), /^mrd_test_two$/m); if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.chmodSync(file, 0o644); deliverAdminKey('mrd_test_three', { dir, reason: 'replaced', out: pipe }); assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /mrd_test_two/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'an older file does not keep wider rights');
  } finally { wipe(dir); }
});

const environment = (dir, extra = {}) => ({ ...process.env, AEGIS_IGNORE_DOTENV: '1', AEGIS_HOME: dir, DB_PATH: path.join(dir, 'data', 'aegis.db'), OBSIDIAN_VAULT_PATH: path.join(dir, 'vault'), VAULT_BACKUP_DIR: path.join(dir, 'backups'), ENABLE_LIVE_FETCH: 'false', ENABLE_SCHEDULER: 'false', SEED_DEMO_DATA: 'false', VAULT_GIT_BACKUP: 'off', PORT: '0', HOST: '127.0.0.1', DEFAULT_ADMIN_API_KEY: '', ...extra });

test('Admin key: the service creates it, replaces the published one, and never logs it', async () => {
  const dir = temp(); const file = path.join(dir, 'data', 'admin-key.txt'); const env = environment(dir); const saved = { ...process.env };
  const opened = async (service, key) => (await fetch(`http://127.0.0.1:${service.port}/api/v1/admin/api-keys`, { headers: { Authorization: `Bearer ${key}` } })).status;
  const running = []; const start = async (options) => { const s = await startServer({ onExit: () => {}, ...options }); running.push(s); return s; };
  const lines = []; const write = process.stdout.write; process.stdout.write = (s, ...rest) => { if (/"job":/.test(String(s))) { lines.push(String(s)); return true; } return write.call(process.stdout, s, ...rest); };
  try {
    Object.assign(process.env, env); fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); oldDatabase(env.DB_PATH).close();
    const told = []; const first = await start({ onAdminKey: (info) => told.push(info) }); await first.ctx.bootstrapPromise;
    const key = /^mrd_[0-9a-f]{48}$/m.exec(fs.readFileSync(file, 'utf8'))[0];
    assert.deepEqual(told, [{ reason: 'replaced', file }]); assert.equal(await opened(first, PUBLIC_ADMIN_KEY), 401); assert.equal(await opened(first, key), 200);
    const login = await fetch(`http://127.0.0.1:${first.port}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: PUBLIC_ADMIN_KEY }) });
    assert.equal(login.status, 401); assert.match((await login.json()).error, /published|replaced/i, 'the user is told why their old key stopped working');
    const stored = JSON.stringify([first.ctx.db.prepare('SELECT * FROM errors').all(), first.ctx.db.prepare('SELECT * FROM audit_log').all()]);
    assert.doesNotMatch(stored + lines.join(''), new RegExp(key)); assert.match(lines.join(''), /admin-key\.txt/); assert.match(stored, /admin_key_replaced/);
    await first.shutdown(); fs.rmSync(file);
    const second = await start(); assert.equal(fs.existsSync(file), false, 'given once'); assert.equal(await opened(second, key), 200);
  } finally {
    for (const service of running) await service.shutdown();
    process.stdout.write = write; for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved); wipe(dir); }
});

test('Admin key: a lost key is replaced by a local command', () => {
  const dir = temp(); const env = environment(dir);
  try {
    const run = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'admin-key.js')], { env, encoding: 'utf8' });
    const none = run(); assert.notEqual(none.status, 0); assert.match(none.stderr, /database/i); assert.equal(fs.existsSync(env.DB_PATH), false, 'no empty database created');
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); const db = openDatabase(env.DB_PATH); migrateUp(db); let lost; ensureAdminKey(db, { deliver: (key) => { lost = key; } }); const { id } = keys(db)[0]; db.close();
    const out = run(); assert.equal(out.status, 0, out.stderr); const key = /^mrd_[0-9a-f]{48}$/m.exec(fs.readFileSync(path.join(dir, 'data', 'admin-key.txt'), 'utf8'))[0];
    const after = openDatabase(env.DB_PATH); assert.equal(manager(after).verifyApiKey(lost), null); assert.equal(manager(after).verifyApiKey(key).id, id);
    after.exec('UPDATE api_keys SET active = 0'); after.close(); assert.equal(run().status, 0); const again = openDatabase(env.DB_PATH);
    assert.equal(manager(again).verifyApiKey(/^mrd_[0-9a-f]{48}$/m.exec(fs.readFileSync(path.join(dir, 'data', 'admin-key.txt'), 'utf8'))[0]).role, 'owner', 'also when every key was revoked');
    assert.equal(keys(again).filter((k) => k.id === id)[0].active, 0, 'a revoked key stays revoked'); again.close();
  } finally { wipe(dir); }
});

test('Admin key: the MCP bridge refuses the published key and says what to do', async () => {
  const dir = temp(); const env = environment(dir, { AEGIS_API_KEY: PUBLIC_ADMIN_KEY });
  try {
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); oldDatabase(env.DB_PATH).close();
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let text = ''; child.stderr.on('data', (c) => { text += c; });
    assert.equal(await new Promise((resolve) => { child.once('exit', resolve); }), 2); assert.match(text, /published/i);
  } finally { wipe(dir); }
});
