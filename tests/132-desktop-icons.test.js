import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launcherRoot, planRepair } from '../desktop/shortcuts.js';

const exe = 'C:\\Users\\me\\AppData\\Local\\Programs\\aegis-desktop\\AEGIS.exe';
const root = 'C:\\Users\\me\\My project'; const old = `${root}\\assets\\desktop\\Old.bat`; const script = `${root}\\assets\\desktop\\AEGIS.bat`;
const desk = 'C:\\Users\\me\\Desktop'; const main = `${desk}\\AEGIS.lnk`;
const plan = (present, more = {}) => planRepair({ file: `${desk}\\Old.lnk`, target: old, icon: 'C:\\x\\old.ico', exe, workspace: null, exists: (p) => present.includes(p), ...more });
const pngSize = (b, at = 0) => [b.readUInt32BE(at + 16), b.readUInt32BE(at + 20)];

test('Former shortcuts: only those of our launcher are recognised', () => {
  assert.equal(launcherRoot(old), root);
  assert.equal(launcherRoot(`"${script}"`), root);
  for (const other of [exe, 'C:\\Windows\\notepad.exe', 'C:\\games\\desktop\\run.bat', `${root}\\assets\\desktop\\AEGIS.url`, '', null, undefined]) assert.equal(launcherRoot(other), null, String(other));
  assert.equal(plan([], { target: 'C:\\Windows\\notepad.exe' }), null, 'a shortcut of another program is never touched');
});

test('Former shortcuts: icon and name of the application, same project opened', () => {
  assert.deepEqual(plan([old]), { target: old, cwd: root, icon: exe, rename: main });
  assert.deepEqual(plan([script]), { target: script, cwd: root, icon: exe, rename: main }, 'renamed script: the new one of the same project');
  assert.deepEqual(plan([]), { target: exe, cwd: exe.slice(0, -10), icon: exe, rename: main }, 'project gone: the application');
});

test('Former shortcuts: a duplicate goes to the recycle bin only if it opens the same data', () => {
  assert.deepEqual(plan([main]), { trash: true });
  assert.deepEqual(plan([main, old], { workspace: `${root.toLowerCase()}\\` }), { trash: true });
  assert.equal(plan([main, old], { workspace: 'D:\\AEGIS' }).rename, `${desk}\\AEGIS - My project.lnk`);
});

test('Former shortcuts: nothing left to do once repaired; pinned ones keep their file', () => {
  assert.equal(plan([script, main], { file: main, target: script, icon: exe }), null);
  assert.deepEqual(plan([main, script], { pinned: true }), { target: script, cwd: root, icon: exe });
});

test('icon.ico: an image for each size Windows asks for, from 100 to 300 %', () => {
  const ico = fs.readFileSync(new URL('../desktop/build/icon.ico', import.meta.url));
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => pngSize(ico, ico.readUInt32LE(6 + 16 * i + 12)));
  for (const n of [16, 20, 24, 30, 32, 36, 40, 48, 56, 64, 72, 80, 96, 256]) assert.ok(sizes.some(([w, h]) => w === n && h === n), `${n} px`);
  assert.match(fs.readFileSync(new URL('../desktop/electron-builder.yml', import.meta.url), 'utf8'), /^files: \[.*shortcuts\.js/m, 'shipped with the application');
});
