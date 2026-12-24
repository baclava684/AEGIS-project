import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';

/** Three notes in a folder, with the index of companies, seen an hour later: files changed within two seconds are always read. */
async function setup(t, { later = 3_600_000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vault = new ObsidianVaultClient({ vaultPath: path.join(dir, 'v'), backupDir: path.join(dir, 'b') });
  for (const name of ['one', 'two', 'three']) await vault.upsertNote({ id: `journal_${name}`, type: 'journal', folder: '00_Inbox', filename: `${name}.md`, autoBody: name });
  if (later) t.mock.timers.enable({ apis: ['Date'], now: Date.now() + later });
  const { storage } = vault;
  const calls = { read: [], written: [] };
  const [read, write] = [storage.read.bind(storage), storage.write.bind(storage)];
  storage.read = (rel) => { calls.read.push(path.basename(rel)); return read(rel); };
  storage.write = (rel, text) => { calls.written.push(path.basename(rel)); return write(rel, text); };
  const file = (name) => path.join(dir, 'v', '00_Inbox', `${name}.md`);
  const look = async () => {
    calls.read.length = 0; calls.written.length = 0;
    const index = await vault.rebuildIndex();
    return { read: calls.read.filter((name) => name.endsWith('.md')).sort(), index, saved: calls.written.includes('vault_index.json') };
  };
  await look();
  return { dir, vault, file, look };
}

test('Notes: nothing changed, nothing is read, and the index is not written again', async (t) => {
  const { look } = await setup(t);
  const first = await look();
  assert.deepEqual([first.read, first.saved, Object.keys(first.index.entries).length], [[], false, 4]);
  const second = await look();
  assert.deepEqual([second.read, second.saved], [[], false]);
});

test('Notes: only the file that changed is read, even with the same size and its former date put back', async (t) => {
  const { file, look } = await setup(t);
  const { mtime, atime, size } = fs.statSync(file('two'));
  const before = (await look()).index.entries.journal_two.hash;
  fs.writeFileSync(file('two'), fs.readFileSync(file('two'), 'utf8').replace('\ntwo\n', '\nTWO\n'));
  fs.utimesSync(file('two'), atime, mtime);
  const now = fs.statSync(file('two'));
  assert.equal(now.size, size);
  assert.ok(Math.abs(now.mtimeMs - mtime.getTime()) < 1, 'the former date, to the precision of the drive');
  const { read, index, saved } = await look();
  assert.deepEqual([read, saved], [['two.md'], true]);
  assert.notEqual(index.entries.journal_two.hash, before);
});

test('Notes: a file added, moved, removed or present twice is seen', async (t) => {
  const { file, look } = await setup(t);
  fs.renameSync(file('one'), file('moved'));
  fs.rmSync(file('three'));
  const after = await look();
  assert.deepEqual([after.read, after.index.entries.journal_one.path, 'journal_three' in after.index.entries, after.saved], [['moved.md'], '00_Inbox/moved.md', false, true]);
  fs.copyFileSync(file('two'), file('copy'));
  assert.deepEqual((await look()).index.duplicate_ids.map((duplicate) => duplicate.id), ['journal_two']);
  assert.deepEqual((await look()).index.duplicate_ids.length, 1, 'still said when nothing is read');
  fs.rmSync(file('copy'));
  assert.deepEqual((await look()).index.duplicate_ids, []);
});

test('Notes: an index changed or removed by hand is made again', async (t) => {
  const { dir, look } = await setup(t);
  await look();
  const index = fs.readdirSync(path.join(dir, 'v'), { recursive: true }).find((name) => String(name).endsWith('vault_index.json'));
  fs.writeFileSync(path.join(dir, 'v', String(index)), '{"entries":{}}');
  const repaired = await look();
  assert.deepEqual([repaired.read, repaired.saved, Object.keys(repaired.index.entries).length], [[], true, 4]);
  fs.rmSync(path.join(dir, 'v', String(index)));
  assert.equal((await look()).saved, true);
});

test('Notes: a file changed a moment ago is always read, and a link is still refused', { skip: process.platform === 'win32' }, async (t) => {
  const recent = await setup(t, { later: 0 });
  assert.deepEqual((await recent.look()).read, ['_Index.md', 'one.md', 'three.md', 'two.md']);
  fs.symlinkSync(recent.file('one'), recent.file('link'));
  await assert.rejects(recent.look(), { code: 'VAULT_PATH_ESCAPE' });
});
