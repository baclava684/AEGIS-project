import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const delay of [0, 0, 0, 5, 20, 50, 100, 200, 500, 1000]) for (const quiet of [0, 1500]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-')); fs.mkdirSync(path.join(dir, 'a')); fs.writeFileSync(path.join(dir, 'a', 'old.md'), 'x'); await wait(quiet);
  const seen = []; const t0 = performance.now(); const w = fs.watch(dir, { recursive: true }, (e, f) => seen.push([Math.round(performance.now() - t0), e, f])); if (delay) await wait(delay);
  const at = Math.round(performance.now() - t0); fs.writeFileSync(path.join(dir, 'a', 'new.md'), 'y'); await wait(1500); const first = seen.find((s) => String(s[2]).endsWith('new.md'));
  console.log(`quiet ${quiet} ms before, written ${at} ms after the start: ${first ? `seen at ${first[0]} ms` : 'NOT SEEN'} (${seen.length} events: ${seen.slice(0, 4).map((s) => s.join(' ')).join(' | ')})`); w.close();
}
