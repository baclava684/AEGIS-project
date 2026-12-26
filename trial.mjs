import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const self = process.argv[2];
if (self === 'burn') { for (;;) Math.sqrt(Math.random()); }
if (self === 'one') { // one process, one watcher: written `delay` ms after the start
  const delay = Number(process.argv[3]); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-')); fs.mkdirSync(path.join(dir, 'a')); fs.writeFileSync(path.join(dir, 'a', 'old.md'), 'x'); await wait(300);
  const seen = []; const w = fs.watch(dir, { recursive: true }, (e, f) => seen.push(String(f))); if (delay) await wait(delay); fs.writeFileSync(path.join(dir, 'a', 'new.md'), 'y'); await wait(6000); const ok = seen.some((f) => f.endsWith('new.md'));
  fs.writeFileSync(path.join(dir, 'a', 'later.md'), 'z'); await wait(1500); console.log(ok ? 'seen' : 'LOST', seen.some((f) => f.endsWith('later.md')) ? 'later seen' : 'later LOST'); w.close(); process.exit(0);
}
const run = (delay) => new Promise((done) => { const c = spawn(process.execPath, ['trial.mjs', 'one', String(delay)]); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('exit', () => done(out.trim())); });
for (const load of [0, 6]) { const burners = Array.from({ length: load }, () => spawn(process.execPath, ['trial.mjs', 'burn']));
  for (const delay of [0, 20, 100, 300, 1000]) { const all = []; for (let k = 0; k < 3; k += 1) all.push(...await Promise.all(Array.from({ length: 10 }, () => run(delay)))); const count = {}; for (const r of all) count[r] = (count[r] ?? 0) + 1; console.log(`${os.cpus().length} processors, ${load} busy programs, written ${delay} ms after the start: ${JSON.stringify(count)}`); }
  for (const b of burners) b.kill(); }
