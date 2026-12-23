import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { anchors, documentationProblems, isLiving } from '../scripts/check-docs.js';
import { TECH_DOCUMENTS } from '../src/vault/techMemory.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const SOUND = { 'docs/STATUS.md': '# State\n\n## Known limits\n', 'docs/ROADMAP.md': '# Next\n\nSee the [limits](STATUS.md#known-limits).\n' };
/** Problems of a small repository: the two reference documents, those of the case, and a few files. */
const problems = (documents = {}, files = []) => {
  const all = new Map(Object.entries({ ...SOUND, ...documents }));
  return documentationProblems(all, new Set([...all.keys(), 'src/engine/pipeline.js', 'assets/logo.svg', ...files]));
};

test('a sound documentation gives no problem', () => {
  assert.deepEqual(problems({
    'README.md': '[state](docs/STATUS.md), [folder](docs/), [site](https://example.org/none.md), ![logo](assets/logo.svg) <img src="assets/logo.svg">, `src/engine/pipeline.js`, `pipeline.js`\n',
    'docs/adr/001-a.md': '[up](../STATUS.md#known-limits)\n',
  }), []);
});

test('a link to a missing file, image or title is refused, in dated documents too', () => {
  assert.deepEqual(problems({ 'README.md': 'a\n[x](docs/NONE.md)\n' }), ['README.md:2: broken link: docs/NONE.md']);
  assert.deepEqual(problems({ 'docs/adr/001-a.md': '[x](STATUS.md)\n' }), ['docs/adr/001-a.md:1: broken link: STATUS.md']);
  assert.deepEqual(problems({ 'README.md': '<img src="assets/none.svg">\n' }), ['README.md:1: broken link: assets/none.svg']);
  assert.deepEqual(problems({ 'README.md': '[x][ref]\n\n[ref]: docs/NONE.md\n' }), ['README.md:3: broken link: docs/NONE.md']);
  assert.deepEqual(problems({ 'README.md': '[x](docs/STATUS.md#old-title)\n' }), ['README.md:1: no such title: docs/STATUS.md#old-title']);
  assert.deepEqual(problems({ 'README.md': '[x](#nowhere)\n' }), ['README.md:1: no such title: #nowhere']);
});

test('a link shown as an example of code is not a link', () => {
  assert.deepEqual(problems({ 'README.md': '`[x](none.md)`\n\n```md\n[x](none.md)\n```\n' }), []);
});

test('a file named in a living document must exist; a dated one may name a file that has moved', () => {
  assert.deepEqual(problems({ 'RUNBOOK.md': 'Read `docs/READINESS.md` and `src/engine/none.js`.\n' }), ['RUNBOOK.md:1: no such file: docs/READINESS.md', 'RUNBOOK.md:1: no such file: src/engine/none.js']);
  assert.deepEqual(problems({ 'docs/archive/OLD.md': 'Read `docs/READINESS.md`.\n', 'docs/adr/001-a.md': 'Read `docs/READINESS.md`.\n' }), []);
});

test('a number of tests is refused in a living document, kept in a dated one', () => {
  for (const text of ['verify:all: **718 tests, 26 suites**', '1,044 tests passed', '38 dedicated tests', '| Number of tests | 330 as of 2026-12-14 |']) {
    assert.equal(problems({ 'TESTS.md': `${text}\n` }).length, 1, text);
    assert.deepEqual(problems({ 'docs/archive/OLD.md': `${text}\n`, 'docs/research/A.md': `${text}\n` }), [], text);
  }
  assert.deepEqual(problems({ 'TESTS.md': 'Tests 160 to 165, `tests/61`, tests from 122 and tests 43 cover this.\n' }), []);
});

test('a second document of state or next actions is refused outside the archive', () => {
  for (const file of ['NEXT_ACTIONS.md', 'docs/READINESS.md', 'TECH_DEBT.md', 'docs/LIMITATIONS-ROADMAP.md', 'IMPLEMENTATION_STATUS.md', 'docs/oss/TASK_BACKLOG.md']) {
    assert.match(problems({ [file]: '# X\n' }).join(), /move this document to docs\/archive/, file);
    assert.deepEqual(problems({ [`docs/archive/${path.basename(file)}`]: '# X\n' }), [], file);
  }
  assert.deepEqual(documentationProblems(new Map(), new Set()), ['docs/STATUS.md: missing', 'docs/ROADMAP.md: missing']);
});

test('the titles get the same anchors as on GitHub', () => {
  assert.deepEqual([...anchors('# Known limits\n## 3. Rejected features (and why)\n## A `code` title & more\n## Known limits\n```\n# not a title\n```\n### État actuel\n')],
    ['known-limits', '3-rejected-features-and-why', 'a-code-title--more', 'known-limits-1', 'état-actuel']);
});

test('the debt numbers cited by the program are explained in the current state', () => {
  const status = fs.readFileSync(path.join(ROOT, 'docs/STATUS.md'), 'utf8');
  const cited = execFileSync('git', ['grep', '-ohE', 'TD-[A0-9]+', '--', 'src', 'scripts', 'openapi.yaml', '.env.example'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(cited.length > 5);
  for (const id of new Set(cited)) assert.ok(status.includes(id), `${id} is cited by the program and absent from docs/STATUS.md`);
});

test('the vault receives the reference documents, each one once', () => {
  const files = TECH_DOCUMENTS.map((d) => d.file);
  assert.equal(new Set(files).size, files.length);
  for (const file of ['docs/STATUS.md', 'docs/ROADMAP.md']) assert.ok(files.includes(file), file);
  // Notes already present in the vaults of the users are found by these identifiers: changing one would leave an old copy behind.
  for (const id of ['tech_readiness', 'tech_aegis_status', 'tech_aegis_overview', 'tech_security_audit']) assert.ok(TECH_DOCUMENTS.some((d) => d.id === id), id);
  assert.ok(isLiving('docs/STATUS.md') && !isLiving('docs/archive/READINESS.md'));
});

test('the documentation of the repository passes', () => {
  const out = execFileSync(process.execPath, ['scripts/check-docs.js'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(out, /no broken link/);
});
