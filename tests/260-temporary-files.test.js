import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HELPER = new URL('./helpers/test-env.js', import.meta.url).href;

test('What a run of the tests writes in the temporary folder is removed when it ends, even after a failure', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-parent-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const script = "const fs = require('fs'); const os = require('os'); const path = require('path'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'left-')); fs.writeFileSync(path.join(dir, 'test.db'), 'x'); console.log(dir);";
  for (const [ending, code] of [['', 0], ["throw new Error('a test that fails');", 1], ['process.exit(3);', 3]]) {
    const run = spawnSync(process.execPath, ['--import', HELPER, '-e', script + ending], { encoding: 'utf8', env: { ...process.env, TMPDIR: parent, TEMP: parent, TMP: parent } });
    assert.equal(run.status, code, run.stderr);
    const written = run.stdout.trim();
    assert.equal(path.dirname(path.dirname(written)), parent, 'inside the folder of the run');
    assert.deepEqual([fs.existsSync(written), fs.readdirSync(parent)], [false, []]);
  }
});
