/**
 * The machine stops while a file is being replaced. Without waiting for the disk, the new name can be there and its text not: an empty file, or full of zeros on Windows. These tests check the order
 * of the requests made to the system, since a test cannot cut the power, and what becomes of a note that was emptied.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceNow } from '../desktop/replace.js';
import { settle, settleNow, writeSettledNow } from '../src/durableFile.js';
import { finishCopy, finishCopyNow } from '../src/heldFiles.js';
import { lastCopyOf } from '../src/vault/snapshots.js';
import { FsVaultStorage } from '../src/vault/storage.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { freshDb } from './helpers/market-fixture.js';

const folder = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cut-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
/** What is asked of the system, in order: `disk` (the text must be on the disk) and `name`. */
function asked(t, { refuse = null } = {}) {
  const seen = []; const error = () => Object.assign(new Error(`${refuse}: fsync`), { code: refuse });
  const { open } = fs.promises; const { fsyncSync, renameSync } = fs;
  t.mock.method(fs.promises, 'open', async (...args) => { const handle = await open(...args); const sync = handle.sync.bind(handle); handle.sync = async () => { seen.push('disk'); if (refuse) throw error(); return sync(); }; return handle; });
  t.mock.method(fs, 'fsyncSync', (fd) => { seen.push('disk'); if (refuse) throw error(); return fsyncSync(fd); });
  t.mock.method(fs, 'renameSync', (...args) => { seen.push('name'); return renameSync(...args); });
  return seen;
}

test('Notes, copies, restored database, settings: the text is on the disk before the file has its name', async (t) => {
  const dir = folder(t); const seen = asked(t); const at = (name) => path.join(dir, name); const order = async (work) => { seen.length = 0; await work(); return seen.join(' '); };
  const notes = new FsVaultStorage(dir);
  assert.equal(await order(() => notes.write('a/note.md', 'text')), 'disk name'); assert.equal(fs.readFileSync(at('a/note.md'), 'utf8'), 'text');
  for (const finish of [finishCopy, finishCopyNow, replaceNow]) {
    fs.writeFileSync(at('part'), 'copy'); assert.equal(await order(() => finish(at('part'), at('copy'))), 'disk name', finish.name); assert.equal(fs.readFileSync(at('copy'), 'utf8'), 'copy');
  }
});

test('A folder that does not know the request keeps the file; a disk that has lost the text says so', async (t) => {
  const dir = folder(t); const file = path.join(dir, 'f');
  await t.test('unknown request', async (s) => { asked(s, { refuse: 'EINVAL' }); writeSettledNow(file, 'text'); await settle(file); settleNow(file); assert.equal(fs.readFileSync(file, 'utf8'), 'text'); });
  for (const refuse of ['EIO', 'ENOSPC']) await t.test(refuse, async (s) => {
    asked(s, { refuse }); assert.throws(() => writeSettledNow(path.join(dir, refuse), 'x'), { code: refuse }); await assert.rejects(settle(file), { code: refuse }); assert.throws(() => settleNow(file), { code: refuse });
    const notes = new FsVaultStorage(dir); fs.writeFileSync(path.join(dir, 'kept.md'), 'before'); await assert.rejects(notes.write('kept.md', 'after', { over: 'before' }), { code: refuse });
    assert.equal(fs.readFileSync(path.join(dir, 'kept.md'), 'utf8'), 'before'); assert.deepEqual(fs.readdirSync(dir).filter((name) => name.includes('.tmp-')), []);
  });
  await settle(dir); settleNow(dir); // a folder of notes is copied, then named, by the same function
});

const HAND = 'Bought for the dividend.\nMy own words, on two lines.';
/** Emptied a while ago: a file emptied this very minute may be being written by Obsidian. */
const wipedFile = (file, content, minutesAgo = 5) => { fs.writeFileSync(file, content); const at = new Date(Date.now() - minutesAgo * 60_000); fs.utimesSync(file, at, at); };
async function written(t) {
  const dir = folder(t); const vaultPath = path.join(dir, 'v'); const backupDir = path.join(dir, 'b'); fs.mkdirSync(vaultPath); const db = freshDb(); t.after(() => db.close());
  const open = () => new ObsidianVaultClient({ vaultPath, backupDir, db });
  const note = { id: 'co_AIR', type: 'company', title: 'Airbus', filename: 'AIR.md', folder: '01_Entreprises', autoBody: 'Price: 190', source: { name: 'aegis-engine' } };
  const first = await open().upsertNote(note); const file = path.join(vaultPath, first.path);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/<!-- HUMAN:START -->\s*<!-- HUMAN:END -->/, () => `<!-- HUMAN:START -->\n${HAND}\n<!-- HUMAN:END -->`)); assert.ok(fs.readFileSync(file, 'utf8').includes(HAND));
  await open().upsertNote(note);
  return { open, note, file, vaultPath, conflicts: () => { try { return fs.readdirSync(path.join(vaultPath, '00_Inbox/conflicts')); } catch { return []; } } };
}

for (const [how, wipe] of [['emptied', () => ''], ['full of zeros', (size) => Buffer.alloc(size)]]) {
  test(`Note ${how} by a power cut: written again, with what the person had written in it the night before`, async (t) => {
    const { open, note, file, conflicts } = await written(t); await open().createSnapshot();
    wipedFile(file, wipe(fs.statSync(file).size));
    const out = await open().upsertNote({ ...note, autoBody: 'Price: 195' }, { skipUnchanged: true }); const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.includes(HAND) && text.includes('Price: 195') && text.startsWith('---\nid: co_AIR')); assert.deepEqual([out.conflict, conflicts()], [false, []], 'nobody has changed anything: no conflict to settle');
    wipedFile(file, wipe(10)); await open().upsertNote({ ...note, autoBody: 'Price: 190' }, { skipUnchanged: true }); assert.ok(fs.readFileSync(file, 'utf8').includes(HAND), 'the same text as in the copy is written too');
  });
}

test('No copy, or a copy as empty as the note: AEGIS writes what it knows; a copy that holds another note is not used', async (t) => {
  const { open, note, file } = await written(t); wipedFile(file, '');
  await open().upsertNote(note, { skipUnchanged: true }); assert.match(fs.readFileSync(file, 'utf8'), /Price: 190/);
  wipedFile(file, '\n'); await open().createSnapshot(); await open().upsertNote(note, { skipUnchanged: true }); assert.match(fs.readFileSync(file, 'utf8'), /Price: 190/);
  fs.writeFileSync(file, '---\nid: another\n---\nnot this one\n'); await open().createSnapshot(); wipedFile(file, ''); await open().upsertNote(note);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('not this one'));
});

test('A file emptied a moment ago is being written by another program: AEGIS waits, and covers nothing', async (t) => {
  const { open, note, file } = await written(t); await open().createSnapshot(); wipedFile(file, '', 0.2);
  await assert.rejects(open().upsertNote(note, { skipQueueOnFail: true }), { code: 'VAULT_UNAVAILABLE' }); assert.equal(fs.readFileSync(file, 'utf8'), '');
  assert.equal((await open().upsertNote(note)).queued, true, 'kept for later'); wipedFile(file, '', 2); assert.equal((await open().replayQueue()).replayed, 1); assert.ok(fs.readFileSync(file, 'utf8').includes(HAND));
  wipedFile(file, '', -0.1); await assert.rejects(open().upsertNote(note, { skipQueueOnFail: true }), { code: 'VAULT_UNAVAILABLE' }, 'a share whose clock is a few seconds ahead');
  wipedFile(file, '', -60); await open().upsertNote(note); assert.ok(fs.readFileSync(file, 'utf8').includes(HAND), 'a date far in the future does not block the note for ever');
});

test('Through Obsidian (REST), an empty answer is refused as before: there is no copy to give the words back, and no way to see that the note has changed meanwhile', async (t) => {
  const { note, file, vaultPath } = await written(t); const files = new FsVaultStorage(vaultPath); let answers = 0; const puts = []; const rel = path.relative(vaultPath, file).split(path.sep).join('/');
  const client = new ObsidianVaultClient({ vaultPath, storage: { kind: 'rest', read: async (r) => { if (r === rel) { answers += 1; return ''; } return files.read(r); }, write: async (r) => { puts.push(r); }, exists: (r) => files.exists(r), remove: async () => {}, list: (o) => files.list(o), mkdirs: async () => {}, acquireLock: async () => true, releaseLock: async () => {}, unreachable: () => null } });
  await assert.rejects(client.upsertNote(note, { skipQueueOnFail: true }), { code: 'VAULT_FILENAME_COLLISION' }); assert.ok(answers > 0); assert.ok(!puts.includes(rel)); assert.ok(fs.readFileSync(file, 'utf8').includes(HAND));
});

test('While many notes are written on a slow disk, a forecast still reads its notes: the lock is never held during a wait that lets other work in', async (t) => {
  const { open, note } = await written(t); const client = open(); const { fsyncSync } = fs; t.mock.method(fs, 'fsyncSync', (fd) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4); return fsyncSync(fd); });
  const { open: openFile } = fs.promises; t.mock.method(fs.promises, 'open', async (...args) => { const handle = await openFile(...args); const sync = handle.sync.bind(handle); handle.sync = async () => { await new Promise((resolve) => { setTimeout(resolve, 4); }); return sync(); }; return handle; });
  const many = client.batch(async () => { for (let i = 0; i < 500; i += 1) await client.upsertNote({ ...note, id: `n_${i}`, filename: `N${i}.md`, autoBody: String(i) }); });
  await new Promise((resolve) => { setTimeout(resolve, 30); }); const context = await client.getCompanyContext('AIR.PA'); assert.ok(context); await many;
});

test('A note that holds a single word of a person is never taken for an empty one', async (t) => {
  const { open, note, file } = await written(t); await open().createSnapshot(); fs.writeFileSync(file, 'mine');
  await assert.rejects(open().upsertNote(note, { skipQueueOnFail: true }), { code: 'VAULT_FILENAME_COLLISION' }); assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
});

test('The latest copy that holds the note is the one used', (t) => {
  const dir = folder(t); const copy = (day, text) => { const at = path.join(dir, `vault-snapshot-2026-12-${day}T01-00-00-000Z-0123abcd`); fs.mkdirSync(at); if (text !== null) fs.writeFileSync(path.join(at, 'n.md'), text); };
  copy('20', 'old'); copy('21', 'recent'); copy('22', '\0\0'); copy('23', null); fs.mkdirSync(path.join(dir, 'zz-not-a-copy')); fs.writeFileSync(path.join(dir, 'zz-not-a-copy', 'n.md'), 'foreign');
  assert.equal(lastCopyOf(dir, 'n.md'), 'recent'); assert.equal(lastCopyOf(dir, 'absent.md'), null); assert.equal(lastCopyOf(null, 'n.md'), null); assert.equal(lastCopyOf(path.join(dir, 'gone'), 'n.md'), null);
});
