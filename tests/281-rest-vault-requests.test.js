import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { RestVaultStorage, isAbandonedLock, isLockFromHere, newLock } from '../src/vault/storage.js';
import { startFakeObsidianRest } from './helpers/fake-obsidian-rest.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/**
 * Notes written through the REST plugin of Obsidian. Each new note read the whole vault again: 53,000 requests for 300 notes, and a synchronization that never ended with some thousands.
 * The index now holds for the time of a synchronization, which begins by reading every file.
 */
const closed = () => { throw Object.assign(new Error('closed'), { code: 'VAULT_UNAVAILABLE' }); };
const note = (id, autoBody, filename = `${id}.md`) => ({ id, type: 'news', filename, status: 'published', links: ['AIR.PA'], tags: [], source: { name: 'x', url: null, retrieved_at: null }, autoBody });
const quiet = { info() {}, warn() {}, error() {} };
async function start(t, news) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-rest-count-')); const remote = path.join(dir, 'remote'); const db = freshDb();
  const fake = await startFakeObsidianRest(remote, { apiKey: 'k'.repeat(24) });
  t.after(async () => { await fake.stop(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  addCompany(db, 'AIR.PA');
  const add = (from, to) => { const row = db.prepare("INSERT INTO news (id, date, title, source, summary, sentiment, tickers_json, sectors_json, impact, regulation, created, updated) VALUES (?, ?, ?, 'x', 'y', 0, '[\"AIR.PA\"]', '[]', 'faible', 0, 'x', 'x')"); for (let i = from; i < to; i += 1) row.run(`n${i}`, new Date(Date.parse('2026-12-24T09:00:00Z') - i * 3_600_000).toISOString().replaceAll(':', '-'), `Title number ${i}`); };
  add(0, news);
  const another = () => new ObsidianVaultClient({ db, vaultMode: 'rest', restUrl: fake.baseUrl, restKey: fake.apiKey, vaultPath: path.join(dir, 'unused'), logger: quiet }); const vault = another();
  const files = () => fs.readdirSync(remote, { recursive: true }).map((f) => String(f).split(path.sep).join('/')).filter((f) => f.endsWith('.md') && !f.startsWith('13_Templates'));
  const idsOf = () => files().map((f) => /^id: "?([^"\n]+)/m.exec(fs.readFileSync(path.join(remote, f), 'utf8'))?.[1]);
  const index = () => JSON.parse(fs.readFileSync(path.join(remote, 'vault_index.json'), 'utf8'));
  /** Each note once, and an index that says where each one is. */
  const consistent = () => { const ids = idsOf(); assert.equal(new Set(ids).size, ids.length, 'no note twice'); assert.deepEqual(Object.keys(index().entries).sort(), [...ids].sort()); for (const e of Object.values(index().entries)) assert.ok(fs.existsSync(path.join(remote, e.path)), e.path); assert.equal(fs.existsSync(path.join(remote, '.vault.lock')), false); };
  const count = async (work) => { const before = fake.stats.requests; const result = await work(); return { requests: fake.stats.requests - before, result }; };
  const real = vault.storage.requestImpl;
  /** `fn(path, options)` before each request: it may change the vault, or refuse with `closed()`. */
  const during = (fn, client = vault) => { client.storage.requestImpl = async (url, options) => { await fn(decodeURIComponent(new URL(url).pathname), options); return real(url, options); }; };
  const calm = () => { vault.storage.requestImpl = real; };
  const conflicts = () => files().filter((f) => f.includes('conflicts'));
  return { db, vault, another, fake, remote, files, consistent, count, add, index, during, calm, conflicts, sync: () => vault.syncAllFromDb(db) };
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
  // 40 seconds: enough for a dead program, and not older than the start of a machine that has just been switched on.
  assert.deepEqual([[other.pid, 40_000], [gone.pid, 5_000], [gone.pid, 31_000], [process.pid, 5_000]].map(([pid, age]) => isAbandonedLock(lock(pid, age), 30_000)), [false, false, true, false]);
  const started = Math.round(performance.timeOrigin); assert.deepEqual([started - 1000, started + 1000].map((at) => isAbandonedLock(`${process.pid}:${at}:abc`, 0)), [true, false], 'our own number, given again after a restart: before this process, not since');
  assert.equal(isAbandonedLock(`${other.pid}:1000:abcdef0123456789`, 30_000), true, 'older than the start of the machine: its number was given to another program');
  assert.deepEqual(['', 'text', '12:34', 'a:b:c'].map((text) => isAbandonedLock(text, 30_000)), [null, null, null, null]);

  const v = await start(t, 3); await v.sync(); const file = path.join(v.remote, '.vault.lock'); v.add(3, 5);
  for (const held of [lock(other.pid, 40_000), lock(gone.pid, 5_000), 'not a lock of AEGIS']) {
    fs.writeFileSync(file, held); await assert.rejects(v.sync(), { code: 'VAULT_LOCKED' }); assert.equal(fs.readFileSync(file, 'utf8'), held, 'left untouched');
  }
  fs.writeFileSync(file, lock(gone.pid, 31_000)); assert.deepEqual((await v.sync()).errors, []); v.consistent();
});

test('The lock says on which computer it was written', async (t) => {
  assert.equal(isLockFromHere(newLock()), true); assert.match(newLock(), /^\d+:\d+:[0-9a-f]{36}$/);
  assert.equal(isLockFromHere(`12:1700000000000:${'0'.repeat(36)}`), false); assert.equal(isLockFromHere(`12:1700000000000:${'0'.repeat(24)}`), null, 'before this version: no mark');
  const at = (baseUrl) => new RestVaultStorage({ baseUrl, apiKey: 'x' }).local;
  assert.deepEqual(['http://127.0.0.1:27123', 'https://localhost:27124/', 'https://[::1]:27124', 'https://192.168.1.20:27124', 'https://127.0.0.1.example.org', 'https://localhost.example.org'].map(at), [true, true, true, false, false, false]);

  const v = await start(t, 3); await v.sync(); v.add(3, 5); const file = path.join(v.remote, '.vault.lock');
  const gone = spawn(process.execPath, ['-e', '']); await once(gone, 'exit'); const held = (mark) => `${gone.pid}:${Date.now() - 3_600_000}:${mark}${'a'.repeat(24)}`; const here = newLock().split(':')[2].slice(0, 12);
  const refused = async (text) => { fs.writeFileSync(file, text); await assert.rejects(v.sync(), { code: 'VAULT_LOCKED' }); fs.rmSync(file); };
  await refused(held('0'.repeat(12))); // through a tunnel: Obsidian looks local, the writer is not
  v.vault.storage.local = false; await refused(held('0'.repeat(12))); await refused(held(''));
  fs.writeFileSync(file, held(here)); assert.deepEqual((await v.sync()).errors, []); v.consistent();
});

test('The writing of a lock times out, and Obsidian does it a little later: it is still ours', async (t) => {
  const v = await start(t, 2); await v.sync(); v.vault.storage.local = false; let late = null;
  v.during((file, o) => { if (file.endsWith('.vault.lock') && o.method === 'PUT' && late === null) { late = o.body; closed(); } });
  assert.equal((await v.vault.upsertNote(note('a1', '# a'))).queued, true);
  await v.vault.upsertNote(note('a2', '# a')); // another lock, written and removed meanwhile
  v.calm(); fs.writeFileSync(path.join(v.remote, '.vault.lock'), late);
  assert.equal((await v.vault.upsertNote(note('a3', '# a'))).queued, false); await v.sync(); v.consistent();
});

test('A note renamed while the vault is being read is not created a second time', async (t) => {
  const v = await start(t, 30); await v.sync();
  const from = v.files().find((f) => f.endsWith('number-15.md')); const to = path.join(path.dirname(from), 'my-own-name.md'); let done = false;
  v.during((file, o) => { if (!done && o.method === 'GET' && file === `/vault/${from}`) { done = true; fs.renameSync(path.join(v.remote, from), path.join(v.remote, to)); } });
  assert.deepEqual((await v.sync()).errors, []); assert.ok(done); v.consistent(); assert.equal(fs.existsSync(path.join(v.remote, from)), false);

  // Moved to a folder already listed: under neither of its names in the list. Moved after having been read: its old path is known.
  for (const [seen, name] of [[/\/vault\/09_Actualites\/$/, 'moved'], [/number-29\.md$/, 'after']]) {
    const old = v.files().find((f) => f.endsWith(name === 'moved' ? 'number-7.md' : 'number-1.md')); let moved = false;
    v.during((file, o) => { if (!moved && o.method === 'GET' && seen.test(file)) { moved = true; fs.renameSync(path.join(v.remote, old), path.join(v.remote, '01_Entreprises', `${name}.md`)); } });
    assert.deepEqual((await v.sync()).errors, [], name); assert.ok(moved, name); v.consistent();
  }
});

test('A file listed but never readable stops nothing', async (t) => {
  const v = await start(t, 30); fs.mkdirSync(path.join(v.remote, '09_Actualites'), { recursive: true }); fs.writeFileSync(path.join(v.remote, '09_Actualites/broken.md'), 'x'); const { storage } = v.vault; const read = storage.read.bind(storage); let asked = 0;
  storage.read = async (rel) => { if (rel.endsWith('broken.md')) { asked += 1; return null; } return read(rel); };
  const { errors, written } = await v.sync(); assert.deepEqual(errors, []); assert.ok(written >= 30); assert.ok(asked <= 10, `${asked} times`); // four, or five on a slow computer: never once per note
});

test('A file absent, empty or cut at the moment it is read may be the note: no second one is created', async (t) => {
  for (const what of ['absent', 'empty', 'cut']) {
    const v = await start(t, 12); await v.sync(); const old = v.files().find((f) => f.endsWith('number-5.md')); const mine = path.join(v.remote, path.dirname(old), 'my-own-name.md'); fs.renameSync(path.join(v.remote, old), mine); await v.sync();
    const text = fs.readFileSync(mine, 'utf8'); let state = 0;
    // Another program replaces the file while the vault is read, and has finished before the note is written.
    v.during((file, o) => {
      if (state === 1) { state = 2; fs.writeFileSync(mine, text); }
      if (state === 0 && o.method === 'GET' && file.endsWith('my-own-name.md')) { state = 1; if (what === 'absent') fs.rmSync(mine); else fs.writeFileSync(mine, what === 'empty' ? '' : text.slice(0, 60)); }
    });
    assert.deepEqual((await v.sync()).errors, [], what); assert.equal(state, 2); assert.equal(fs.readFileSync(mine, 'utf8'), text, what); v.consistent();
  }
});

test('A note known before is looked for again right before it would be created: a program was replacing it', async (t) => {
  const renamed = async (v) => { await v.sync(); const old = v.files().find((f) => f.endsWith('number-5.md')); const mine = path.join(v.remote, path.dirname(old), 'my-own-name.md'); fs.renameSync(path.join(v.remote, old), mine); await v.sync(); return mine; };
  for (const restart of [false, true]) { // absent from the list of the names, twice, then back
    const v = await start(t, 12); const mine = await renamed(v); let state = 0; const vault = restart ? v.another() : v.vault;
    v.during((file, o) => {
      if (state === 0 && o.method === 'GET' && file === '/vault/') { state = 1; fs.renameSync(mine, `${mine}.x`); }
      else if (state === 1 && o.method === 'PUT' && file.endsWith('vault_index.json')) { state = 2; fs.renameSync(`${mine}.x`, mine); }
    }, vault);
    assert.deepEqual((await vault.syncAllFromDb(v.db)).errors, []); assert.equal(state, 2); v.consistent();
  }
  { // empty while the vault is read and while another new note is created
    const v = await start(t, 12); const mine = await renamed(v); const text = fs.readFileSync(mine, 'utf8'); v.add(-1, 0); let state = 0;
    v.during((file, o) => {
      if (state === 0 && o.method === 'GET' && file === '/vault/') { state = 1; fs.writeFileSync(mine, ''); }
      else if (state === 1 && o.method === 'PUT' && file.endsWith('number-1.md')) { state = 2; fs.writeFileSync(mine, text); }
    });
    assert.deepEqual((await v.sync()).errors, []); assert.equal(state, 2); v.consistent();
  }
  { // empty until its own name has been refused: no copy under another name
    const v = await start(t, 12); await v.sync(); const mine = path.join(v.remote, v.files().find((f) => f.endsWith('number-5.md'))); const text = fs.readFileSync(mine, 'utf8'); let state = 0;
    v.during((file, o) => {
      if (state === 0 && o.method === 'GET' && file === '/vault/') { state = 1; fs.writeFileSync(mine, ''); }
      else if (state === 1 && o.method === 'PUT' && file.endsWith('vault_index.json')) state = 2;
      else if (state === 2 && o.method === 'GET' && file.endsWith('number-5.md')) state = 3;
      else if (state === 3 && o.method === 'DELETE' && file.endsWith('.vault.lock')) { state = 4; fs.writeFileSync(mine, text); }
    });
    await v.sync(); assert.equal(state, 4); assert.equal(v.files().filter((f) => f.includes('number-5')).length, 1); v.calm(); await v.sync(); v.consistent();
  }
});

test('A whole folder deleted by a person is written again without a complete reading for each note', async (t) => {
  const v = await start(t, 60); const first = (await v.count(v.sync)).requests; fs.rmSync(path.join(v.remote, '09_Actualites'), { recursive: true });
  const { requests } = await v.count(v.sync); assert.ok(requests < first * 4, `${requests} requests, ${first} the first time`); assert.equal(v.files().filter((f) => f.includes('title-number')).length, 60); v.consistent();
});

test('A note that disappears between two looks is not written over: another program is replacing it', async (t) => {
  const v = await start(t, 3); await v.sync(); await v.vault.upsertNote(note('a1', '# a')); const file = v.files().find((f) => f.endsWith('a1.md')); const { storage } = v.vault; const read = storage.read.bind(storage);
  storage.read = async (rel) => (rel === file ? null : read(rel)); const before = fs.readFileSync(path.join(v.remote, file), 'utf8');
  assert.equal((await v.vault.upsertNote(note('a1', '# b'))).queued, true); assert.equal(fs.readFileSync(path.join(v.remote, file), 'utf8'), before);
  storage.read = read; assert.equal((await v.vault.replayQueue()).remaining, 0); assert.match(fs.readFileSync(path.join(v.remote, file), 'utf8'), /# b/); v.consistent();
});

test('Empty notes, common in a vault, do not slow the others down', async (t) => {
  const v = await start(t, 60); const plain = await start(t, 60); for (let i = 0; i < 40; i += 1) fs.mkdirSync(path.join(v.remote, 'Mine'), { recursive: true }), fs.writeFileSync(path.join(v.remote, 'Mine', `Untitled ${i}.md`), '');
  const [a, b] = [await v.count(v.sync), await plain.count(plain.sync)]; assert.deepEqual(a.result.errors, []);
  assert.ok(a.requests < b.requests + 40 * 12, `${a.requests} requests, ${b.requests} without them`); assert.ok(v.files().filter((f) => f.startsWith('Mine')).every((f) => fs.readFileSync(path.join(v.remote, f), 'utf8') === ''));
});

test('A note brought from elsewhere during a synchronization is found, though its name is not looked for each time', async (t) => {
  const v = await start(t, 3); await v.sync(); await v.vault.upsertNote(note('z9', '# z')); const [file] = v.files().filter((f) => f.endsWith('z9.md')); const text = fs.readFileSync(path.join(v.remote, file), 'utf8');
  fs.rmSync(path.join(v.remote, file)); await v.sync();
  await v.vault.batch(async () => {
    await v.vault.rebuildIndex(); await v.vault.upsertNote(note('b1', '# b')); fs.writeFileSync(path.join(v.remote, '01_Entreprises/brought.md'), text);
    await new Promise((resolve) => { setTimeout(resolve, 400); }); assert.equal((await v.vault.upsertNote(note('z9', '# z again'))).path, '01_Entreprises/brought.md');
  });
  v.consistent();
});

test('A writing refused in the middle of a synchronization loses nothing of the index: no false trace of a change by hand', async (t) => {
  const v = await start(t, 12); await v.sync(); v.db.exec("UPDATE news SET summary = 'changed'"); let n = 0;
  v.during((file, o) => { if (o.method === 'PUT' && file.includes('title-number') && (n += 1) === 8) closed(); }); await v.sync(); v.calm(); v.consistent();
  v.db.exec("UPDATE news SET summary = 'changed again'"); await v.sync(); assert.deepEqual(v.conflicts(), []); v.consistent();
});

test('Writings refused one after the other do not make the whole vault be read again each time', async (t) => {
  const v = await start(t, 60); await v.sync(); v.db.exec("UPDATE news SET summary = 'changed'"); const usual = (await v.count(v.sync)).requests; v.db.exec("UPDATE news SET summary = 'again'");
  v.during((file, o) => { if (o.method === 'PUT' && /number-1\d\.md$/.test(file)) closed(); }); const { requests } = await v.count(v.sync); assert.equal(v.db.prepare('SELECT COUNT(*) AS n FROM vault_queue').get().n, 10);
  assert.ok(requests < usual * 1.5, `${requests} requests, ${usual} without a refusal`); v.calm(); await v.sync(); assert.equal(v.db.prepare('SELECT COUNT(*) AS n FROM vault_queue').get().n, 0); assert.deepEqual(v.conflicts(), []); v.consistent();
});

test('A writing refused, but done all the same, is not taken for a change by hand', async (t) => {
  const v = await start(t, 2); await v.sync(); await v.vault.upsertNote(note('a1', '# a')); await v.vault.batch(async () => {
    const file = v.files().find((f) => f.endsWith('a1.md'));
    v.during((name, o) => { if (o.method === 'PUT' && name.endsWith('a1.md')) { fs.writeFileSync(path.join(v.remote, file), o.body); closed(); } }); assert.equal((await v.vault.upsertNote(note('a1', '# b'))).queued, true);
    v.calm(); assert.equal((await v.vault.upsertNote(note('a1', '# b'), { skipUnchanged: true })).unchanged, true);
  });
  assert.equal((await v.vault.upsertNote(note('a1', '# c'))).conflict, false);
  assert.deepEqual(v.conflicts(), []); v.consistent();
});

test('An index that can no longer be written does not close the company pages', async (t) => {
  const v = await start(t, 4); await v.sync(); const { total_related_notes: related } = await v.vault.getCompanyContext('AIR.PA');
  v.during((file, o) => { if (o.method === 'PUT' && file.endsWith('vault_index.json')) closed(); }); assert.equal((await v.vault.upsertNote(note('a1', '# a'))).queued, true);
  assert.equal((await v.vault.getCompanyContext('AIR.PA')).total_related_notes, related); v.calm(); await v.vault.replayQueue(); v.consistent();
  assert.equal((await v.vault.getCompanyContext('AIR.PA')).total_related_notes, related + 1);
});

test('The index is written at the end, even when somebody reads a company at that moment or when Obsidian closes there', async (t) => {
  const v = await start(t, 2); await v.sync(); let page;
  await v.vault.batch(async () => { for (const [id, text] of [['a1', '# a'], ['a2', '# b'], ['a1', '# c']]) await v.vault.upsertNote(note(id, text)); page = v.vault.getCompanyContext('AIR.PA'); await new Promise((resolve) => { setImmediate(resolve); }); });
  const related = (await page).total_related_notes; v.consistent(); assert.equal((await v.vault.getCompanyContext('AIR.PA')).total_related_notes, related);

  let last = false; v.during((file, o) => { if (last && o.method === 'PUT' && file.endsWith('vault_index.json')) closed(); });
  await assert.rejects(v.vault.batch(async () => { await v.vault.upsertNote(note('a3', '# a')); await v.vault.upsertNote(note('a4', '# b')); last = true; }), { code: 'VAULT_UNAVAILABLE' }); v.calm();
  assert.equal((await v.vault.getCompanyContext('AIR.PA')).total_related_notes, related + 2); v.consistent();
  // The batch is over: the index is read each time again.
  fs.writeFileSync(path.join(v.remote, 'vault_index.json'), JSON.stringify({ ...v.index(), entries: {} })); assert.equal((await v.vault.getCompanyContext('AIR.PA')).total_related_notes, 0);
});

test('Two series of writings that overlap: the last to end closes them', async (t) => {
  const v = await start(t, 2); await v.sync(); let go; const wait = new Promise((resolve) => { go = resolve; });
  const first = v.vault.batch(() => v.vault.upsertNote(note('a1', '# a'))); const second = v.vault.batch(async () => { await wait; await v.vault.upsertNote(note('a2', '# a')); await v.vault.upsertNote(note('a3', '# a')); });
  await first; assert.equal(v.vault.batchDepth, 1); go(); await second; assert.equal(v.vault.batchDepth, 0); v.consistent();
});

test('A series that begins while the previous one is writing its index goes on with the same one', async (t) => {
  const v = await start(t, 2); await v.sync(); let page; let next; for (const id of ['a1', 'a2']) await v.vault.upsertNote(note(id, '# first'));
  await v.vault.batch(async () => {
    for (const [id, text] of [['a1', '# a'], ['a2', '# b'], ['a1', '# c']]) await v.vault.upsertNote(note(id, text));
    page = v.vault.getCompanyContext('AIR.PA'); next = page.then(() => v.vault.batch(async () => { for (const [id, text] of [['a1', '# d'], ['a2', '# e']]) assert.equal((await v.vault.upsertNote(note(id, text))).conflict, false); }));
    await new Promise((resolve) => { setImmediate(resolve); });
  });
  await next; assert.equal(v.vault.batchDepth, 0); assert.deepEqual(v.conflicts(), []); v.consistent();
});

test('In a folder: a lock that could not be removed, held by an antivirus for instance, does not block until the next start', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-left-lock-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vault = new ObsidianVaultClient({ vaultPath: path.join(dir, 'vault'), logger: quiet }); await vault.upsertNote(note('a1', '# a'));
  const release = vault.storage.releaseLock; vault.storage.releaseLock = async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  await vault.upsertNote(note('a2', '# a')); vault.storage.releaseLock = release; assert.ok(fs.existsSync(path.join(dir, 'vault/.vault.lock')));
  assert.equal((await vault.upsertNote(note('a3', '# a'))).queued, false); assert.equal(fs.existsSync(path.join(dir, 'vault/.vault.lock')), false);
});

test('In a folder: a note empty while the vault is read, then back, is found again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-second-look-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const open = () => new ObsidianVaultClient({ vaultPath: path.join(dir, 'vault'), logger: quiet });
  const { path: first } = await open().upsertNote(note('a1', '# a')); const mine = path.join(dir, 'vault/01_Entreprises/my-own-name.md'); fs.renameSync(path.join(dir, 'vault', first), mine); const text = fs.readFileSync(mine, 'utf8');
  const vault = open(); await vault.rebuildIndex(); // a new start: this program has only read the note
  await vault.batch(async () => {
    fs.writeFileSync(mine, ''); await vault.rebuildIndex(); await vault.upsertNote(note('a2', '# another')); fs.writeFileSync(mine, text);
    assert.equal((await vault.upsertNote(note('a1', '# b'))).path, '01_Entreprises/my-own-name.md');
  });
  assert.match(fs.readFileSync(mine, 'utf8'), /# b/);
});
