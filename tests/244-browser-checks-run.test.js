import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Every browser check of the folder is run by CI: one that nothing runs grows old without anyone seeing it', () => {
  const callers = [path.join(ROOT, 'scripts', 'check-browser.js'), ...fs.readdirSync(path.join(ROOT, '.github', 'workflows')).map((name) => path.join(ROOT, '.github', 'workflows', name))];
  const called = callers.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const checks = fs.readdirSync(path.join(ROOT, 'tests', 'browser')).filter((name) => name.endsWith('.cjs') && name !== 'support.cjs');
  assert.ok(checks.length >= 16, `${checks.length} checks`);
  assert.deepEqual(checks.filter((name) => !called.includes(name)), []);
});
