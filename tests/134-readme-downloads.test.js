import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLI_VERSION } from '../src/cli/aegis.js';
import { config } from '../src/config.js';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json'));

test('README: one click downloads the installer of the current version', () => {
  assert.equal(JSON.parse(read('desktop/package.json')).version, version);
  const base = `https://github.com/baclava684/AEGIS-project/releases/download/v${version}`;
  for (const file of ['README.md', 'README.fr.md']) {
    const text = read(file);
    for (const name of [`AEGIS-Setup-${version}.exe`, `AEGIS-${version}.AppImage`, `aegis-desktop_${version}_amd64.deb`]) assert.ok(text.includes(`href="${base}/${name}"`), `${file}: ${name}`);
    const linked = [...text.matchAll(/releases\/download\/v([^/]+)\//g)].map((m) => m[1]);
    assert.deepEqual([...new Set(linked)], [version], `${file}: no link to another version`);
    assert.ok(text.includes(`badge/version-${version}-`), `${file}: version badge`);
  }
});

test('Version: the same one in the server, the command line, the build, the lockfiles and the release notes', () => {
  assert.deepEqual({ server: config.version, cli: CLI_VERSION }, { server: version, cli: version });
  assert.match(read('scripts/build.js'), new RegExp(`version: '${version.replaceAll('.', '\\.')}'`));
  for (const file of ['package-lock.json', 'desktop/package-lock.json']) {
    const lock = JSON.parse(read(file));
    assert.deepEqual([lock.version, lock.packages[''].version], [version, version], file);
  }
  assert.ok(read('.github/release-notes.md').includes(`## What's new in ${version}\n`));
});

test('README: the video shown is the whole video', () => {
  for (const file of ['README.md', 'README.fr.md']) assert.match(read(file), /<img src="assets\/promo\.webp"/);
  const webp = fs.readFileSync(new URL('../assets/promo.webp', import.meta.url));
  let ms = 0;
  for (let at = 12; at + 8 <= webp.length;) { const size = webp.readUInt32LE(at + 4); if (webp.toString('latin1', at, at + 4) === 'ANMF') ms += webp.readUIntLE(at + 8 + 12, 3); at += 8 + size + (size % 2); }
  assert.ok(ms > 44_000 && ms < 45_000, `${ms} ms`);
});
