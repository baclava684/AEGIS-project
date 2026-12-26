import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditVault } from '../src/vault/audit.js';
import { isAttachment, linkedNotes, NoteTargets } from '../src/vault/noteLinks.js';
import { FsVaultStorage } from '../src/vault/storage.js';
import { VaultWatcher } from '../src/vault/watcher.js';

const until = async (check, label) => { const end = Date.now() + 8000; while (!check()) { if (Date.now() > end) assert.fail(label); await new Promise((resolve) => { setTimeout(resolve, 15); }); } };
function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-notes-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const root = path.join(dir, 'vault'); fs.mkdirSync(path.join(root, 'A'), { recursive: true }); fs.writeFileSync(path.join(root, 'A', 'one.md'), '1'); return { dir, root }; }
function watch(t, root, more = {}) { const seen = []; const watcher = new VaultWatcher({ rootPath: root, debounceMs: 20, folderCheckMs: 40, platform: 'linux', onChange: async (paths) => { seen.push(paths); }, ...more }); t.after(() => watcher.close()); assert.equal(watcher.start().state, 'watching'); return { watcher, seen }; }

/** The notes of a folder thrown into the trash stayed in the index: the system says the name of the folder, and nothing of its notes. */
test('A folder thrown away, renamed or brought in is read again in full; a picture is not', async (t) => {
  const { dir, root } = folder(t); fs.mkdirSync(path.join(root, '.trash')); fs.mkdirSync(path.join(root, '2026.Q1')); const { seen } = watch(t, root); await new Promise((resolve) => { setTimeout(resolve, 60); });
  fs.renameSync(path.join(root, 'A'), path.join(root, '.trash', 'A')); await until(() => seen.some((paths) => !paths.length), 'to the trash of Obsidian'); seen.length = 0;
  fs.renameSync(path.join(root, '2026.Q1'), path.join(dir, 'away')); await until(() => seen.some((paths) => !paths.length), 'a dot in its name'); await new Promise((resolve) => { setTimeout(resolve, 80); }); seen.length = 0;
  fs.writeFileSync(path.join(root, 'chart.png'), 'x'); await new Promise((resolve) => { setTimeout(resolve, 120); }); assert.deepEqual(seen, [], 'a picture added');
});

test('The notes folder that leaves and comes back is watched again, and read in full', async (t) => {
  const { dir, root } = folder(t); const { watcher, seen } = watch(t, root); const away = path.join(dir, 'away');
  fs.renameSync(root, away); await until(() => watcher.status().state === 'error', 'gone'); assert.match(watcher.status().last_error, /is not there/); seen.length = 0;
  fs.renameSync(away, root); await until(() => watcher.status().state === 'watching' && seen.some((paths) => !paths.length), 'back'); assert.equal(watcher.status().last_error, null); seen.length = 0;
  fs.writeFileSync(path.join(root, 'A', 'two.md'), '2'); await until(() => seen.flat().includes('A/two.md'), 'a note written after');
  // Another folder put in its place between two looks: the drive was changed.
  fs.renameSync(root, away); fs.cpSync(away, root, { recursive: true }); seen.length = 0; watcher.checkFolder(); await until(() => seen.some((paths) => !paths.length), 'replaced');
  await watcher.close(); watcher.checkFolder(); assert.equal(watcher.status().state, 'stopped');
});

test('What is saved during a long refresh is taken right after it', async (t) => {
  const { root } = folder(t); let release; const seen = []; const { watcher } = watch(t, root, { onChange: async (paths) => { seen.push(paths); if (seen.length === 1) await new Promise((resolve) => { release = resolve; }); } });
  await new Promise((resolve) => { setTimeout(resolve, 60); }); // macOS: see the next test
  fs.writeFileSync(path.join(root, 'A', 'first.md'), '1'); await until(() => release, 'first refresh'); fs.writeFileSync(path.join(root, 'A', 'second.md'), '2'); await until(() => watcher.pending.has('A/second.md'), 'noticed'); // macOS announces the first note twice: it may be waiting too
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  assert.equal(seen.length, 1); release(); await until(() => seen.length === 2, 'the second note'); assert.ok(seen[1].includes('A/second.md') && seen[1].every((rel) => /^A\/(?:first|second)\.md$/.test(rel)), seen[1].join()); assert.equal(watcher.status().pending_changes, 0);
});

test('macOS says nothing of a note written at the instant when the watching starts: everything is read once more', async (t) => {
  const silent = () => ({ close() {}, on() {} }); const { root } = folder(t); const started = Date.now(); const mac = watch(t, root, { platform: 'darwin', watchImpl: silent }); const other = watch(t, root, { watchImpl: silent });
  await until(() => mac.seen.length === 1, 'the second look'); assert.deepEqual(mac.seen, [[]], 'in full, and once'); assert.ok(Date.now() - started >= 900); await new Promise((resolve) => { setTimeout(resolve, 150); }); assert.equal(mac.seen.length, 1); assert.equal(other.seen.length, 0, 'elsewhere, nothing more is read');
  // Stopped before the second look: nothing is read.
  const stopped = watch(t, root, { platform: 'darwin', watchImpl: silent }); await stopped.watcher.close(); await new Promise((resolve) => { setTimeout(resolve, 1150); }); assert.deepEqual(stopped.seen, []);
});

test('Links are read as Obsidian reads them', () => {
  const body = 'See [[Airbus|the maker]], [[Airbus#Prices]], [[Airbus#^block]], [[A/Airbus.md]].\n| x | [[Mine\\|alias]] |\n![[chart.png]] [[board.canvas]] `[[code]]`\n```\n[[block]]\n```\n[[#Here]] [[Results 3.2]]';
  assert.deepEqual(linkedNotes(['Declared', 'Airbus'], body), ['Declared', 'Airbus', 'A/Airbus', 'Mine', 'chart.png', 'board.canvas', 'Results 3.2']); assert.deepEqual(['chart.png', 'board.canvas', 'x.mp3', 'Results 3.2', 'v1.10', 'St. Gobain', 'Airbus'].map(isAttachment), [true, true, true, false, false, false, false]); assert.deepEqual(linkedNotes(null, ''), []);
  const targets = new NoteTargets(); targets.addNote('A/Airbus.md', ['Air Bus']); targets.addNote('B/Socie\u0301te\u0301.md', null); targets.addNote('B/airbus.md', null); const find = (name, from = 'B/x.md') => [...targets.find(name, from) ?? []];
  assert.deepEqual(find('Airbus'), ['A/Airbus.md'], 'the same capitals first'); assert.deepEqual(find('AIRBUS'), ['A/Airbus.md', 'B/airbus.md']); assert.deepEqual(find('air bus'), ['A/Airbus.md']); assert.deepEqual(find('Soci\u00e9t\u00e9'), ['B/Socie\u0301te\u0301.md']);
  assert.deepEqual(find('../A/Airbus'), ['A/Airbus.md']); assert.deepEqual(find('A/airbus'), ['A/Airbus.md']); assert.deepEqual(find('Nothing'), []); assert.deepEqual(find('../../Airbus'), []);
});

test('The audit of the notes accuses no good link', async (t) => {
  const { root } = folder(t); const write = (rel, text) => fs.writeFileSync(path.join(root, rel), text); write('A/Airbus.md', 'x'); write('A/Socie\u0301te\u0301.md', 'x'); write('Index.md', '| a |\n|---|\n| [[Airbus\\|maker]] |\n\n[[one]] [[soci\u00e9t\u00e9]] ![[chart.png]] [[Plan.final]] [[Gone]]'); write('A/Plan.final.md', 'x');
  const report = await auditVault(new FsVaultStorage(root)); assert.deepEqual(report.broken_links, [{ from: 'Index.md', target: 'Gone' }]); assert.deepEqual(report.orphan_notes, ['Index.md']);
});
