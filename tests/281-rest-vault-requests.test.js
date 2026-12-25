import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { RestVaultStorage, isAbandonedLock } from '../src/vault/storage.js';
import { startFakeObsidianRest } from './helpers/fake-obsidian-rest.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/**
 * Notes written through the REST plugin of Obsidian. Each new note read the whole vault again: 53,000 requests for 300 notes, and a synchronization that never ended with some thousands.
 * The index now holds for the time of a synchronization, which begins by reading every file.
 */
const quiet = { info() {}, warn() {}, error() {} };
async function start(t, news) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-rest-count-')); const remote = path.join(dir, 'remote'); const db = freshDb();
  const fake = await startFakeObsidianRest(remote, { apiKey: 'k'.repeat(24) });
  t.after(async () => { await fake.stop(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  addCompany(db, 'AIR.PA');
  const add = (from, to) => { const row = db.prepare("INSERT INTO news (id, date, title, source, summary, sentiment, tickers_json, sectors_json, impact, regulation, created, updated) VALUES (?, ?, ?, 'x', 'y', 0, '[\"AIR.PA\"]', '[]', 'faible', 0, 'x', 'x')"); for (let i = from; i < to; i += 1) row.run(`n${i}`, new Date(Date.parse('2026-12-24T09:00:00Z') - i * 3_600_000).toISOString(), `Title number ${i}`); };
  add(0, news);
  const vault = new ObsidianVaultClient({ db, vaultMode: 'rest', restUrl: fake.baseUrl, restKey: fake.apiKey, vaultPath: path.join(dir, 'unused'), logger: quiet });
  const files = () => fs.readdirSync(remote, { recursive: true }).map(String).filter((f) => f.endsWith('.md') && !f.startsWith('13_Templates'));
  const idsOf = () => files().map((f) => /^id: "?([^"\n]+)/m.exec(fs.readFileSync(path.join(remote, f), 'utf8'))?.[1]);
  const index = () => JSON.parse(fs.readFileSync(path.join(remote, 'vault_index.json'), 'utf8'));
  /** Each note once, and an index that says where each one is. */
  const consistent = () => { const ids = idsOf(); assert.equal(new Set(ids).size, ids.length, 'no note twice'); assert.deepEqual(Object.keys(index().entries).sort(), [...ids].sort()); for (const e of Object.values(index().entries)) assert.ok(fs.existsSync(path.join(remote, e.path)), e.path); assert.equal(fs.existsSync(path.join(remote, '.vault.lock')), false); };
  const count = async (work) => { const before = fake.stats.requests; const result = await work(); return { requests: fake.stats.requests - before, result }; };
  return { db, vault, fake, remote, files, consistent, count, add, index, sync: () => vault.syncAllFromDb(db) };
}

test('First synchronization: the requests grow like the notes, not like their square', async (t) => {
  const [small, large] = [await start(t, 30), await start(t, 120)];
  const [a, b] = [await small.count(small.sync), await large.count(large.sync)];
  assert.deepEqual([a.result.errors, b.result.errors, b.result.written - a.result.written], [[], [], 90]);
  const each = (b.requests - a.requests) / 90; assert.ok(each < 12, `${each.toFixed(1)} requests for each note more (${a.requests}, ${b.requests})`);
  small.consistent(); large.consistent();
});

test('A note renamed in Obsidian is found where it is, with what was written in it', async (t) => {
  const v = await start(t, 6); await v.sync();
  const from = v.files().find((f) => f.includes('number-3')); const to = path.join(path.dirname(from), 'my-own-name.md');
  const text = fs.readFileSync(path.join(v.remote, from), 'utf8').replace(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/, '<!-- HUMAN:START -->\nmy words\n<!-- HUMAN:END -->');
  fs.writeFileSync(path.join(v.remote, to), text); fs.rmSync(path.join(v.remote, from));
  v.db.prepare("UPDATE news SET summary = 'changed' WHERE id = 'n3'").run(); v.add(6, 9); await v.sync();
  v.consistent(); assert.equal(fs.existsSync(path.join(v.remote, from)), false);
  const after = fs.readFileSync(path.join(v.remote, to), 'utf8'); assert.match(after, /my words/); assert.match(after, /changed/);
});

test('Outside a synchronization the index is read each time: an entry removed by hand does not make a second note', async (t) => {
  const v = await start(t, 4); await v.sync(); const before = v.files().length;
  const idx = v.index(); const [id, entry] = Object.entries(idx.entries).find(([key]) => key.endsWith('n2')) ?? Object.entries(idx.entries).find(([, e]) => e.type === 'news'); delete idx.entries[id];
  fs.writeFileSync(path.join(v.remote, 'vault_index.json'), JSON.stringify(idx));
  const written = await v.vault.upsertNote({ id, type: 'news', filename: 'another-name.md', status: 'published', links: [], tags: [], source: { name: 'x', url: null, retrieved_at: null }, autoBody: '# Again' });
  assert.deepEqual([written.path, v.files().length], [entry.path, before]); v.consistent();
});

test('Obsidian closed in the middle: the next synchronization finishes the work, without a double', async (t) => {
  const v = await start(t, 25); const { storage } = v.vault; const real = storage.requestImpl; let left = 120;
  storage.requestImpl = (...args) => { if ((left -= 1) < 0) return Promise.reject(Object.assign(new Error('closed'), { code: 'VAULT_UNAVAILABLE' })); return real(...args); };
  await v.sync().catch((err) => assert.match(String(err.code ?? err.message), /VAULT|closed/));
  assert.ok(v.files().length < 25, 'stopped before the end');
  storage.requestImpl = real;
  const { errors } = await v.sync(); assert.deepEqual(errors, []);
  assert.equal(v.files().filter((f) => f.includes('title-number')).length, 25); v.consistent();
});

test('Obsidian closed at any moment: the lock left behind never blocks the vault for good', async (t) => {
  // The lock of the note being written stayed in the vault, hidden, and refused every later writing: 26 times out of 40.
  for (let stop = 62; stop < 92; stop += 3) {
    const v = await start(t, 6); const { storage } = v.vault; const real = storage.requestImpl; let left = stop;
    storage.requestImpl = (...args) => { if ((left -= 1) < 0) return Promise.reject(Object.assign(new Error('closed'), { code: 'VAULT_UNAVAILABLE' })); return real(...args); };
    await v.sync().catch(() => {}); storage.requestImpl = real;
    const { errors } = await v.sync(); assert.deepEqual(errors, [], `stopped after ${stop} requests`);
    assert.equal(v.files().filter((f) => f.includes('title-number')).length, 6); v.consistent();
  }
});

test('The lock of another program is respected as long as it can be alive', async (t) => {
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); t.after(() => other.kill()); await once(other, 'spawn');
  const gone = spawn(process.execPath, ['-e', '']); await once(gone, 'exit');
  const lock = (pid, age) => `${pid}:${Date.now() - age}:abcdef0123456789`;
  assert.deepEqual([[other.pid, 3_600_000], [gone.pid, 5_000], [gone.pid, 31_000], [process.pid, 31_000], [process.pid, 5_000]].map(([pid, age]) => isAbandonedLock(lock(pid, age), 30_000)), [false, false, true, true, false]);
  assert.equal(isAbandonedLock(`${other.pid}:1000:abcdef0123456789`, 30_000), true, 'older than the start of the machine: its number was given to another program');
  assert.deepEqual(['', 'text', '12:34', 'a:b:c'].map((text) => isAbandonedLock(text, 30_000)), [null, null, null, null]);

  const v = await start(t, 3); await v.sync(); const file = path.join(v.remote, '.vault.lock'); v.add(3, 5);
  for (const held of [lock(other.pid, 3_600_000), lock(gone.pid, 5_000), 'not a lock of AEGIS']) {
    fs.writeFileSync(file, held); await assert.rejects(v.sync(), { code: 'VAULT_LOCKED' }); assert.equal(fs.readFileSync(file, 'utf8'), held, 'left untouched');
  }
  fs.writeFileSync(file, lock(gone.pid, 31_000)); assert.deepEqual((await v.sync()).errors, []); v.consistent();
});

test('Obsidian on another computer: nobody can tell who wrote the lock, a person has to look', async (t) => {
  const at = (baseUrl) => new RestVaultStorage({ baseUrl, apiKey: 'x' }).local;
  assert.deepEqual(['http://127.0.0.1:27123', 'https://localhost:27124/', 'https://[::1]:27124', 'https://192.168.1.20:27124', 'https://127.0.0.1.example.org', 'https://localhost.example.org'].map(at), [true, true, true, false, false, false]);
  const v = await start(t, 3); await v.sync(); v.vault.storage.local = false; v.add(3, 4);
  const gone = spawn(process.execPath, ['-e', '']); await once(gone, 'exit'); const file = path.join(v.remote, '.vault.lock');
  fs.writeFileSync(file, `${gone.pid}:${Date.now() - 3_600_000}:abcdef0123456789`); await assert.rejects(v.sync(), { code: 'VAULT_LOCKED' });
  // Its own lock is recognised there too.
  fs.rmSync(file); const { storage } = v.vault; const real = storage.requestImpl; let left = 60;
  storage.requestImpl = (...args) => { if ((left -= 1) < 0 && args[1].method === 'DELETE') return Promise.reject(Object.assign(new Error('closed'), { code: 'VAULT_UNAVAILABLE' })); return real(...args); };
  await v.sync().catch(() => {}); storage.requestImpl = real; assert.deepEqual((await v.sync()).errors, []); v.consistent();
});
