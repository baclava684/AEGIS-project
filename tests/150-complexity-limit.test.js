import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { SLACK, outdated, raised } from '../scripts/check-complexity.js';

const base = { limit: 30, exceptions: { 'src/a.js': 60, 'src/b.js': 40 } };

test('Complexity limit: it can only go down', () => {
  assert.deepEqual(raised(base, base), []);
  assert.deepEqual(raised(base, { limit: 25, exceptions: { 'src/a.js': 35 } }), []);
  assert.deepEqual(raised(base, { limit: 31, exceptions: { 'src/a.js': 61, 'src/b.js': 40, 'src/c.js': 50 } }), [
    'limit: 30 → 31', 'src/a.js: 60 → 61', 'src/c.js: new exception (50); split the function to stay under 31',
  ]);
});

test('Complexity limit: a simplified or deleted file loses its exception', () => {
  assert.deepEqual(outdated(base, { 'src/a.js': 60, 'src/b.js': 40 - SLACK }), []);
  assert.deepEqual(outdated(base, { 'src/a.js': 60 - SLACK - 1, 'src/b.js': 12 }), ['src/a.js: 60 allowed, 54 needed', 'src/b.js: 40 allowed, no exception needed any more']);
  assert.deepEqual(outdated(base, { 'src/a.js': 60 }), ['src/b.js: the file no longer exists']);
});

test('Complexity limit: ESLint refuses a new function above it, and checks it in the CI', async () => {
  const { limit, exceptions } = JSON.parse(fs.readFileSync(new URL('../config/complexity.json', import.meta.url), 'utf8')); const eslint = new ESLint({ cwd: path.resolve(import.meta.dirname, '..') });
  const refusals = async (branches, filePath) => { const [{ messages }] = await eslint.lintText(`export function f(a) {\n${'  if (a) a += 1;\n'.repeat(branches)}  return a;\n}\n`, { filePath }); return messages.map((m) => m.ruleId); };
  assert.deepEqual(await refusals(limit - 1, 'src/engine/new.js'), []); assert.deepEqual(await refusals(limit, 'src/engine/new.js'), ['complexity']);
  const [older, max] = Object.entries(exceptions)[0]; assert.deepEqual(await refusals(max - 1, older), []); assert.deepEqual(await refusals(max, older), ['complexity']);
  for (const file of ['src/engine/pipeline.js', 'src/routes/data.js', 'src/vault/vaultClient.js']) assert.ok((exceptions[file] ?? limit) <= 40, `${file} was split: it does not go back above 40`);
  const { scripts } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')); assert.match(scripts['check:lint'], /check:complexity/); assert.match(scripts['verify:all'], /check:lint/);
  assert.match(fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'), /fetch-depth: 2 # the previous commit/);
});
