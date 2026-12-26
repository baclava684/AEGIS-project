import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { finishCopy } from '../src/heldFiles.js';
import { pruneSnapshots, snapshotsToKeep } from '../src/vault/snapshots.js';

const dayAfter = (start, n) => new Date(Date.parse(`${start}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const copy = (day, time = '03-00-00-000', id = '0a1b2c3d') => `vault-snapshot-${day}T${time}Z-${id}`;
const dayOf = (name) => name.slice(15, 25);

test('Two years of nights: at most 46 copies, and never a long gap', () => {
  let names = []; const start = '2025-01-01';
  for (let night = 0; night < 730; night += 1) {
    names.push(copy(dayAfter(start, night)));
    names = [...snapshotsToKeep(names)];
    const days = names.map(dayOf).sort(); const today = dayAfter(start, night);
    assert.ok(names.length <= 14 + 8 + Math.floor(night / 28) + 1, `${names.length} copies on night ${night}`);
    for (let back = 0; back < Math.min(14, night + 1); back += 1) assert.ok(days.includes(dayAfter(today, -back)), `day ${back} before ${today}`);
    // The first copy of every month that has passed is still there.
    for (let month = new Date(`${start}T00:00:00Z`); month <= new Date(`${today}T00:00:00Z`); month.setUTCMonth(month.getUTCMonth() + 1)) assert.ok(days.includes(month.toISOString().slice(0, 10)));
    const gaps = days.slice(1).map((day, i) => [day, (Date.parse(day) - Date.parse(days[i])) / 86_400_000]);
    for (const [day, gap] of gaps) assert.ok(gap <= (Date.parse(today) - Date.parse(day) < 40 * 86_400_000 ? 7 : 31), `gap of ${gap} days before ${day}, seen on ${today}`);
  }
  assert.ok(names.length <= 46, `${names.length}`);
});

test('Several copies in one day are all kept, and a computer left off loses nothing', () => {
  const busy = ['01-00-00-000', '02-00-00-000', '03-00-00-000'].map((time) => copy('2026-12-24', time));
  assert.equal(snapshotsToKeep(busy).size, 3);
  const old = Array.from({ length: 14 }, (_, i) => copy(dayAfter('2026-01-10', i)));
  assert.equal(snapshotsToKeep([...old, copy('2026-12-24')]).size >= 14, true, 'eleven months later, only the oldest of the recent days can go');
  assert.ok(snapshotsToKeep([...old, copy('2026-12-24')]).has(old[0]));
});

test('Only the copies made by AEGIS are removed, links are not followed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-copies-'));
  try {
    const outside = path.join(dir, 'outside'); const root = path.join(dir, 'backups'); fs.mkdirSync(outside); fs.mkdirSync(root); fs.writeFileSync(path.join(outside, 'mine.md'), 'mine');
    const nights = Array.from({ length: 40 }, (_, i) => copy(dayAfter('2026-11-02', i)));
    for (const name of nights) { fs.mkdirSync(path.join(root, name)); fs.writeFileSync(path.join(root, name, 'note.md'), name); }
    fs.symlinkSync(outside, path.join(root, nights[1], 'link'));
    const others = ['sqlite', 'my own copy', 'vault-snapshot-2026-01-05', `${copy('2026-01-05')}-keep`, `.part-${copy('2026-12-12')}`, `.part-${copy('2026-12-11')}`];
    for (const name of others) fs.mkdirSync(path.join(root, name));
    const old = new Date(Date.now() - 2 * 86_400_000); fs.utimesSync(path.join(root, others[5]), old, old);
    const result = pruneSnapshots(root); const left = fs.readdirSync(root);
    assert.deepEqual(result, { kept: snapshotsToKeep(nights).size, removed: 40 - snapshotsToKeep(nights).size + 1 });
    assert.ok(others.slice(0, 5).every((name) => left.includes(name)), 'other folders and the copy being made'); assert.equal(left.includes(others[5]), false, 'interrupted two days ago');
    assert.equal(left.includes(nights[1]), false); assert.equal(fs.readFileSync(path.join(outside, 'mine.md'), 'utf8'), 'mine');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('A copy that fails leaves nothing that looks like a copy, and removes no older one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-copies-'));
  try {
    const backupDir = path.join(dir, 'backups'); const vaultPath = path.join(dir, 'vault');
    for (let i = 0; i < 40; i += 1) fs.mkdirSync(path.join(backupDir, copy(dayAfter('2026-11-02', i))), { recursive: true });
    const vault = new ObsidianVaultClient({ vaultPath, backupDir }); await vault.ensureStructure();
    fs.symlinkSync(dir, path.join(vaultPath, '14_link'));
    await assert.rejects(vault.createSnapshot(), { code: 'VAULT_PATH_ESCAPE' }); assert.equal(fs.readdirSync(backupDir).length, 40);
    fs.unlinkSync(path.join(vaultPath, '14_link'));
    const done = await vault.createSnapshot(); const left = fs.readdirSync(backupDir);
    assert.ok(done.created && left.includes(path.basename(done.path))); assert.equal(left.length, done.retention.kept); assert.ok(done.retention.removed > 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Windows refuses to rename for a moment: AEGIS tries again, and gives up on a real error', async () => {
  const refuse = (times, code) => { let calls = 0; return { rename: () => { calls += 1; if (calls <= times) throw Object.assign(new Error(code), { code }); }, count: () => calls, waitMs: 1, platform: 'win32' }; };
  const busy = refuse(3, 'EPERM'); await finishCopy('a', 'b', busy); assert.equal(busy.count(), 4);
  const stuck = refuse(99, 'EBUSY'); await assert.rejects(finishCopy('a', 'b', stuck), { code: 'EBUSY' }); assert.equal(stuck.count(), 10);
  const full = refuse(99, 'ENOSPC'); await assert.rejects(finishCopy('a', 'b', full), { code: 'ENOSPC' }); assert.equal(full.count(), 1);
});
