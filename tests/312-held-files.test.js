/** Files that another program holds for a moment: on Windows, an antivirus, Obsidian or a cloud folder is enough for a replacement to be refused. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceNow } from '../desktop/replace.js';
import { Versions } from '../desktop/updates.js';
import { backupDatabase, compressBackups, restoreDatabase } from '../src/db/backup.js';
import { Settings } from '../desktop/settings.js';
import { Patience, finishCopy, finishCopyNow } from '../src/heldFiles.js';
import { FsVaultStorage } from '../src/vault/storage.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { freshDb } from './helpers/market-fixture.js';

const held = (code = 'EPERM') => Object.assign(new Error(`${code}: held`), { code });
const quick = () => new Patience({ platform: 'win32', waits: [1, 1, 1] });
/** `fs[name]` refuses `times` times for the files that `of` names, as Windows does; `meanwhile` runs at each refusal. */
function holds(t, name, times, of, { code = 'EPERM', meanwhile = () => {} } = {}) {
  const real = fs[name]; let refused = 0;
  t.mock.method(fs, name, (...args) => { if (refused < times && args.some((arg) => typeof arg === 'string' && of.test(arg))) { refused += 1; meanwhile(refused); throw held(code); } return real(...args); });
  return () => refused;
}
/** The code that asks the system where it runs believes that it is on Windows. */
const onWindows = (t) => { const real = Object.getOwnPropertyDescriptor(process, 'platform'); Object.defineProperty(process, 'platform', { ...real, value: 'win32' }); t.after(() => Object.defineProperty(process, 'platform', real)); };
const folder = () => { const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-held-')), 'vault'); fs.mkdirSync(dir); return dir; };

test('Patience: tried again while the file is held, on Windows only, and only for that', async () => {
  const work = (times, code) => { let n = 0; return { run: () => { n += 1; if (n <= times) throw held(code); return 'done'; }, count: () => n }; };
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) { const one = work(3, code); assert.equal(await quick().try(one.run), 'done'); assert.equal(one.count(), 4); }
  const stuck = work(99, 'EBUSY'); await assert.rejects(quick().try(stuck.run), { code: 'EBUSY' }); assert.equal(stuck.count(), 4);
  const full = work(99, 'ENOSPC'); await assert.rejects(quick().try(full.run), { code: 'ENOSPC' }); assert.equal(full.count(), 1, 'a full drive is not a held file');
  const linux = work(1, 'EACCES'); await assert.rejects(new Patience({ platform: 'linux', waits: [1, 1] }).try(linux.run), { code: 'EACCES' }); assert.equal(linux.count(), 1, 'elsewhere, a refusal is final');
  assert.ok(new Patience({ platform: 'win32' }).waits.reduce((a, b) => a + b, 0) < 1500);
});

test('Patience: a folder that refuses everything is waited for a few seconds in a minute, whatever succeeds in between', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 }); const patience = new Patience({ platform: 'win32', waits: [1, 1, 1], atMostMs: 7 });
  for (let i = 0; i < 20; i += 1) { let left = 3; assert.equal(await patience.try(() => { if (left) { left -= 1; throw held(); } return 'late'; }), 'late', 'waits that end well are not counted'); }
  let calls = 0; const refuse = () => { calls += 1; throw held(); };
  for (let i = 0; i < 10; i += 1) { await assert.rejects(patience.try(refuse)); assert.equal(await patience.try(() => 'read'), 'read'); }
  assert.equal(calls, 10 + 7, 'seven waits in all, then one try each'); t.mock.timers.tick(60_001); calls = 0; await assert.rejects(patience.try(refuse)); assert.equal(calls, 4, 'a minute later, patience is back');
});

test('A note held for a moment is written, read, removed and locked all the same', async (t) => {
  const dir = folder(); const storage = new FsVaultStorage(dir, { patience: quick() }); await storage.write('a/n.md', 'one');
  const renamed = holds(t, 'renameSync', 2, /n\.md$/); await storage.write('a/n.md', 'two'); assert.equal(renamed(), 2); assert.equal(fs.readFileSync(path.join(dir, 'a/n.md'), 'utf8'), 'two');
  const read = holds(t, 'readFileSync', 2, /n\.md$/, { code: 'EBUSY' }); assert.equal(await storage.read('a/n.md'), 'two'); assert.equal(read(), 2);
  const removed = holds(t, 'unlinkSync', 1, /n\.md$/); await storage.remove('a/n.md'); assert.equal(removed(), 1); assert.deepEqual(fs.readdirSync(path.join(dir, 'a')), []);
  const locked = holds(t, 'writeFileSync', 1, /\.vault\.lock$/); assert.equal(await storage.acquireLock('.vault.lock', 'me', 1000), true); assert.equal(locked(), 1);
  const freed = holds(t, 'unlinkSync', 1, /\.vault\.lock$/); await storage.releaseLock('.vault.lock', 'me'); assert.equal(freed(), 1); assert.equal(fs.existsSync(path.join(dir, '.vault.lock')), false);
});

test('A note refused to the end keeps its text, and leaves no file behind', async (t) => {
  const dir = folder(); const storage = new FsVaultStorage(dir, { patience: quick() }); await storage.write('n.md', 'one'); holds(t, 'renameSync', 99, /n\.md$/);
  await assert.rejects(storage.write('n.md', 'two'), { code: 'EPERM' }); assert.deepEqual(fs.readdirSync(dir), ['n.md']); assert.equal(fs.readFileSync(path.join(dir, 'n.md'), 'utf8'), 'one');
  holds(t, 'rmSync', 1, /\.tmp-/); await assert.rejects(storage.write('n.md', 'two'), { code: 'EPERM' }, 'the refusal of the writing, not that of the cleaning');
});

test('What the person saves while AEGIS waits for the note is never covered', async (t) => {
  const dir = folder(); const db = freshDb(); t.after(() => db.close()); const storage = new FsVaultStorage(dir, { patience: quick() });
  const vault = new ObsidianVaultClient({ vaultPath: dir, storage, db, logger: { info() {}, warn() {}, error() {} } }); const note = { id: 'n1', folder: '01_Entreprises', filename: 'Check.md', autoBody: 'First' };
  await vault.upsertNote(note); const file = path.join(dir, '01_Entreprises/Check.md'); const text = () => fs.readFileSync(file, 'utf8');
  // Obsidian holds the note because it is saving it: the personal text is written during the wait.
  const refused = holds(t, 'renameSync', 1, /Check\.md$/, { meanwhile: () => fs.writeFileSync(file, text().replace('<!-- HUMAN:START -->\n', '<!-- HUMAN:START -->\nWritten during the wait\n')) });
  await vault.upsertNote({ ...note, autoBody: 'Second' }); assert.equal(refused(), 1); assert.match(text(), /Written during the wait/); assert.doesNotMatch(text(), /Second/); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM vault_queue').get().n, 1, 'kept for later');
  await vault.upsertNote({ ...note, autoBody: 'Second' }); assert.match(text(), /Written during the wait/); assert.match(text(), /Second/);
  // The person has corrected the text of AEGIS: a copy of it is written aside first. They save the note again while that copy is held.
  fs.writeFileSync(file, text().replace('Second', 'Second, corrected by hand')); const copied = holds(t, 'renameSync', 1, /conflicts/, { meanwhile: () => fs.writeFileSync(file, text().replace('Written during the wait', 'Written during the copy')) });
  await vault.upsertNote({ ...note, autoBody: 'New' }); assert.equal(copied(), 1); assert.match(text(), /Written during the copy/); assert.match(text(), /Second, corrected by hand/); await vault.upsertNote({ ...note, autoBody: 'New' }); assert.match(text(), /Written during the copy/); assert.match(text(), /New/);
  // Held by a program that only reads it: nothing has changed, it is written at once.
  const again = holds(t, 'renameSync', 2, /Check\.md$/); await vault.upsertNote({ ...note, autoBody: 'Third' }); assert.equal(again(), 2); assert.match(text(), /Third/); assert.match(text(), /Written during the copy/);
});

test('A note saved again by an editor of Windows is still the same note', async (t) => {
  const dir = folder(); const db = freshDb(); t.after(() => db.close()); const warnings = []; const vault = new ObsidianVaultClient({ vaultPath: dir, db, logger: { info() {}, warn: (text) => warnings.push(text), error() {} } }); const note = { id: 'n1', folder: '01_Entreprises', filename: 'Check.md', autoBody: 'First\nline' };
  await vault.upsertNote(note); const file = path.join(dir, '01_Entreprises/Check.md'); const text = () => fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, `\uFEFF${text().replace('<!-- HUMAN:START -->\n', '<!-- HUMAN:START -->\nMine\n').replace('id: n1', 'id: n1\nmood: calm').replaceAll('\n', '\r\n')}`);
  await vault.upsertNote({ ...note, autoBody: 'Second' }); assert.match(text(), /^---\n/); assert.match(text(), /Second/); assert.match(text(), /Mine/); assert.match(text(), /mood: calm/); assert.deepEqual(warnings, [], 'no conflict, no collision'); assert.equal(fs.existsSync(path.join(dir, '00_Inbox/conflicts')) && fs.readdirSync(path.join(dir, '00_Inbox/conflicts')).length > 0, false);
});

test('A note that appears or disappears just before its writing is not covered either', async () => {
  const dir = folder(); const storage = new FsVaultStorage(dir); fs.writeFileSync(path.join(dir, 'mine.md'), 'mine'); await assert.rejects(storage.write('mine.md', 'x', { over: null }), { code: 'VAULT_UNAVAILABLE' }); assert.equal(await storage.read('mine.md'), 'mine');
  await assert.rejects(storage.write('gone.md', 'x', { over: 'was here' }), { code: 'VAULT_UNAVAILABLE' }); await storage.write('mine.md', 'x', { over: 'mine' }); await storage.write('new.md', 'y', { over: null }); assert.deepEqual([await storage.read('mine.md'), await storage.read('new.md'), fs.readdirSync(dir).length], ['x', 'y', 2]);
});

test('A real program that holds the note: refused by Windows, then written', async (t) => {
  const dir = folder(); const storage = new FsVaultStorage(dir); await storage.write('n.md', 'one'); const reader = fs.openSync(path.join(dir, 'n.md'), 'r'); const real = fs.renameSync; const refusals = [];
  t.mock.method(fs, 'renameSync', (...args) => { try { return real(...args); } catch (err) { refusals.push(err.code); throw err; } });
  const writing = storage.write('n.md', 'two'); setTimeout(() => fs.closeSync(reader), 150); await writing; assert.equal(await storage.read('n.md'), 'two'); assert.deepEqual(fs.readdirSync(dir), ['n.md']);
  if (process.platform === 'win32') assert.ok(refusals.length > 0, 'Windows has refused at least once'); else assert.deepEqual(refusals, []); t.diagnostic(`refused ${refusals.length} times ${refusals[0] ?? ''}`);
});

test('Each finished file waits where it is made: copy of the database, compressed copy, restoration, version in use', async (t) => {
  onWindows(t); const dir = folder(); const db = freshDb(); t.after(() => db.close()); const copies = [];
  const made = holds(t, 'renameSync', 2, /\.sqlite$/); for (const day of [1, 2, 3]) copies.push((await backupDatabase(db, dir, { now: new Date(`2026-12-0${day}T03:00:00Z`) })).path); assert.equal(made(), 2);
  const compressed = holds(t, 'renameSync', 2, /\.gz$/); assert.equal((await compressBackups(dir)).compressed, 1); assert.equal(compressed(), 2);
  const restored = holds(t, 'renameSync', 2, /restored\.db$/); assert.equal(restoreDatabase(copies[2], path.join(dir, 'restored.db')).restored, true); assert.equal(restored(), 2);
  const state = holds(t, 'renameSync', 2, /state\.json$/); const versions = new Versions(path.join(dir, 'app')); versions.write({ failed: ['a'.repeat(40)] }); assert.equal(state(), 2); assert.deepEqual(versions.read().failed, ['a'.repeat(40)]);
});

test('Elsewhere, a refusal is said at once: nothing waits, nothing is written in place', { skip: process.platform === 'win32' }, async (t) => {
  const dir = folder(); const file = path.join(dir, 'settings.json'); const settings = new Settings(file); settings.set({ intro: 'none' }); const refused = holds(t, 'renameSync', 99, /./);
  assert.throws(() => settings.set({ intro: 'short' }), { code: 'EPERM' }); assert.equal(refused(), 1); assert.equal(new Settings(file).get('intro'), 'none'); assert.throws(() => finishCopyNow('a', 'b'), { code: 'EPERM' }); await assert.rejects(finishCopy('a', 'b'), { code: 'EPERM' }); assert.equal(refused(), 3);
});

test('The restoration of the database waits too, without letting anything else run', () => {
  let n = 0; const rename = () => { n += 1; if (n < 4) throw held('EACCES'); }; finishCopyNow('a', 'b', { rename, waitMs: 1, platform: 'win32' }); assert.equal(n, 4);
  n = -99; assert.throws(() => finishCopyNow('a', 'b', { rename, waitMs: 1, platform: 'win32' }), { code: 'EACCES' }); assert.equal(n, -89);
  let once = 0; assert.throws(() => finishCopyNow('a', 'b', { rename: () => { once += 1; throw held('EXDEV'); }, waitMs: 1, platform: 'win32' }), { code: 'EXDEV' }); assert.equal(once, 1);
});

test('The settings of the desktop application are saved while an antivirus reads them', (t) => {
  onWindows(t); const dir = folder(); const file = path.join(dir, 'settings.json'); const settings = new Settings(file); settings.set({ intro: 'none' }); const saved = () => new Settings(file).get('intro');
  const twice = holds(t, 'renameSync', 2, /settings\.json$/); settings.set({ intro: 'short' }); assert.equal(twice(), 2); assert.equal(saved(), 'short');
  holds(t, 'renameSync', 99, /settings\.json$/); settings.set({ intro: 'full' }); assert.equal(saved(), 'full', 'held to the end: written in place'); assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  holds(t, 'renameSync', 1, /x\.json$/, { code: 'ENOENT' }); assert.throws(() => replaceNow(path.join(dir, 'x.json.tmp'), path.join(dir, 'x.json')), { code: 'ENOENT' });
});

test('The installer carries every file that the desktop application imports', () => {
  const root = path.resolve(import.meta.dirname, '../desktop'); const packed = /^files: \[(.+)\]$/m.exec(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'))[1].split(',').map((name) => name.trim());
  const seen = new Set(); const read = (name) => { if (seen.has(name)) return; seen.add(name); for (const [, next] of fs.readFileSync(path.join(root, name), 'utf8').matchAll(/(?:from|import\()\s*'\.\/([\w-]+\.js)'/g)) read(next); };
  for (const entry of ['boot.js', 'main.js', 'server-process.js']) read(entry); assert.ok(seen.size >= 7, [...seen].join(', ')); assert.deepEqual([...seen].filter((name) => !packed.includes(name)), []);
});
