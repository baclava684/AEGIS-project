/** Files that another program holds for a moment: on Windows, an antivirus, Obsidian or a cloud folder is enough for a replacement to be refused. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceNow } from '../desktop/replace.js';
import { Settings } from '../desktop/settings.js';
import { Patience, finishCopyNow } from '../src/heldFiles.js';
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
const folder = () => { const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-held-')), 'vault'); fs.mkdirSync(dir); return dir; };

test('Patience: tried again while the file is held, on Windows only, and only for that', async () => {
  const work = (times, code) => { let n = 0; return { run: () => { n += 1; if (n <= times) throw held(code); return 'done'; }, count: () => n }; };
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) { const one = work(3, code); assert.equal(await quick().try(one.run), 'done'); assert.equal(one.count(), 4); }
  const stuck = work(99, 'EBUSY'); await assert.rejects(quick().try(stuck.run), { code: 'EBUSY' }); assert.equal(stuck.count(), 4);
  const full = work(99, 'ENOSPC'); await assert.rejects(quick().try(full.run), { code: 'ENOSPC' }); assert.equal(full.count(), 1, 'a full drive is not a held file');
  const linux = work(1, 'EACCES'); await assert.rejects(new Patience({ platform: 'linux', waits: [1, 1] }).try(linux.run), { code: 'EACCES' }); assert.equal(linux.count(), 1, 'elsewhere, a refusal is final');
  assert.ok(new Patience({ platform: 'win32' }).waits.reduce((a, b) => a + b, 0) < 1500);
});

test('Patience: a folder that refuses everything is not waited for a thousand times, and one success gives patience back', async () => {
  const patience = quick(); let calls = 0; const refuse = () => { calls += 1; throw held(); };
  for (let i = 0; i < 10; i += 1) await assert.rejects(patience.try(refuse));
  assert.equal(calls, 3 * 4 + 7, 'three waits in vain, then one try each'); assert.equal(await patience.try(() => 1), 1);
  calls = 0; await assert.rejects(patience.try(refuse)); assert.equal(calls, 4);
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
  // Held by a program that only reads it: nothing has changed, it is written at once.
  const again = holds(t, 'renameSync', 2, /Check\.md$/); await vault.upsertNote({ ...note, autoBody: 'Third' }); assert.equal(again(), 2); assert.match(text(), /Third/); assert.match(text(), /Written during the wait/);
});

test('A real program that holds the note: refused by Windows, then written', async () => {
  const dir = folder(); const storage = new FsVaultStorage(dir); await storage.write('n.md', 'one'); const reader = fs.openSync(path.join(dir, 'n.md'), 'r');
  const writing = storage.write('n.md', 'two'); setTimeout(() => fs.closeSync(reader), 150); await writing; assert.equal(await storage.read('n.md'), 'two'); assert.deepEqual(fs.readdirSync(dir), ['n.md']);
});

test('The restoration of the database waits too, without letting anything else run', () => {
  let n = 0; const rename = () => { n += 1; if (n < 4) throw held('EACCES'); }; finishCopyNow('a', 'b', { rename, waitMs: 1 }); assert.equal(n, 4);
  n = -99; assert.throws(() => finishCopyNow('a', 'b', { rename, waitMs: 1 }), { code: 'EACCES' }); assert.equal(n, -89);
  let once = 0; assert.throws(() => finishCopyNow('a', 'b', { rename: () => { once += 1; throw held('EXDEV'); }, waitMs: 1 }), { code: 'EXDEV' }); assert.equal(once, 1);
});

test('The settings of the desktop application are saved while an antivirus reads them', (t) => {
  const dir = folder(); const file = path.join(dir, 'settings.json'); const settings = new Settings(file); settings.set({ intro: 'none' }); const saved = () => new Settings(file).get('intro');
  const twice = holds(t, 'renameSync', 2, /settings\.json$/); settings.set({ intro: 'short' }); assert.equal(twice(), 2); assert.equal(saved(), 'short');
  holds(t, 'renameSync', 99, /settings\.json$/); settings.set({ intro: 'full' }); assert.equal(saved(), 'full', 'held to the end: written in place'); assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  holds(t, 'renameSync', 1, /x\.json$/, { code: 'ENOENT' }); assert.throws(() => replaceNow(path.join(dir, 'x.json.tmp'), path.join(dir, 'x.json')), { code: 'ENOENT' });
});

test('The installer carries every file that the desktop application imports', () => {
  const root = path.resolve(import.meta.dirname, '../desktop'); const packed = /^files: \[(.+)\]$/m.exec(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'))[1].split(',').map((name) => name.trim());
  const seen = new Set(); const read = (name) => { if (seen.has(name)) return; seen.add(name); for (const [, next] of fs.readFileSync(path.join(root, name), 'utf8').matchAll(/(?:from|import\()\s*'\.\/([\w-]+\.js)'/g)) read(next); };
  for (const entry of ['boot.js', 'main.js', 'server-process.js']) read(entry); assert.ok(seen.size >= 7, [...seen].join(', ')); assert.deepEqual([...seen].filter((name) => !packed.includes(name)), []);
});
