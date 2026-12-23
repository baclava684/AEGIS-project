import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRANCH } from '../desktop/updates.js';

const SCRIPT = fileURLToPath(new URL('../scripts/advance-stable.js', import.meta.url));
const workflow = (name) => fs.readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8').replace(/^\s*#.*\n/gm, '');
/** Jobs of a workflow: { name: text }. These files use two spaces per level. */
const jobs = (text) => Object.fromEntries(text.split(/^jobs:\n/m)[1].split(/^(?= {2}[\w-]+:\n)/m).filter((t) => t.trim()).map((t) => [/^ {2}([\w-]+):/.exec(t)[1], t]));

/** A repository on a server, and the copy of the machine that runs the checks. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-delivery-')); const server = path.join(dir, 'server.git'); const work = path.join(dir, 'work');
  let clock = 1_700_000_000;
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_COMMITTER_DATE: `${clock += 60} +0000` } }).trim();
  git(dir, 'init', '-q', '--bare', '-b', 'main', server); git(dir, 'clone', '-q', server, work); git(work, 'checkout', '-q', '-B', 'main');
  const commit = (message, branch = 'main') => { git(work, 'commit', '-q', '--allow-empty', '-m', message); git(work, 'push', '-q', '--force', 'origin', `HEAD:${branch}`); return git(work, 'rev-parse', 'HEAD'); };
  const stable = () => { try { return git(server, 'rev-parse', '--verify', `refs/heads/${BRANCH}`); } catch { return null; } };
  const advance = (sha) => spawnSync(process.execPath, [SCRIPT, sha], { cwd: work, encoding: 'utf8' });
  return { work, git, commit, stable, advance, at: (seconds) => { clock = seconds; }, clean: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

test('Delivery: `stable` is created, then only moves forward', () => {
  const x = setup();
  try {
    const one = x.commit('one'); assert.equal(x.stable(), null);
    assert.equal(x.advance(one).status, 0); assert.equal(x.stable(), one);
    const red = x.commit('red'); const three = x.commit('three'); assert.equal(x.stable(), one, 'nothing moves without the script');
    assert.equal(x.advance(three).status, 0); assert.equal(x.stable(), three);
    const again = x.advance(red); assert.equal(again.status, 0); assert.match(again.stdout, /already/); assert.equal(x.stable(), three, 'an old run started again changes nothing');
  } finally { x.clean(); }
});

test('Delivery: a commit outside main, or a rewritten history, is refused', () => {
  const x = setup();
  try {
    const one = x.commit('one'); x.advance(one);
    x.git(x.work, 'checkout', '-q', '-b', 'side'); const side = x.commit('side', 'side');
    const outside = x.advance(side); assert.equal(outside.status, 1); assert.match(outside.stderr, /not on main/); assert.equal(x.stable(), one);
    x.git(x.work, 'checkout', '-q', '--orphan', 'other'); const other = x.commit('other history');
    const rewritten = x.advance(other); assert.equal(rewritten.status, 1); assert.match(rewritten.stderr, /does not follow/); assert.equal(x.stable(), one);
    for (const bad of ['', 'main', '--force', one.slice(0, 7)]) assert.equal(x.advance(bad).status, 1, bad); assert.equal(x.stable(), one);
  } finally { x.clean(); }
});

test('Delivery: the dates of delivered commits never go back, and are never in the future', () => {
  const x = setup(); const now = Math.floor(Date.now() / 1000);
  try {
    const one = x.commit('one'); x.advance(one);
    x.at(1_600_000_000); const early = x.advance(x.commit('clock late')); assert.equal(early.status, 1); assert.match(early.stderr, /date/); assert.equal(x.stable(), one);
    x.at(now + 86_400); const late = x.advance(x.commit('clock ahead')); assert.equal(late.status, 1); assert.match(late.stderr, /date/); assert.equal(x.stable(), one);
    x.at(now - 600); const right = x.commit('right'); assert.equal(x.advance(right).status, 0); assert.equal(x.stable(), right, 'the next merge repairs it');
  } finally { x.clean(); }
});

test('Delivery: every check must be green on the commit pushed to main before `stable` moves', () => {
  const delivery = workflow('delivery'); const d = jobs(delivery);
  assert.match(delivery, /^on:\n {2}push:\n {4}branches: \[main\]\n\n/m, 'main only, no other trigger');
  assert.deepEqual(Object.keys(d), ['checks', 'stable']);
  assert.match(d.checks, /uses: \.\/\.github\/workflows\/ci\.yml/); assert.match(d.stable, /^ {4}needs: checks$/m);
  assert.match(d.stable, /node scripts\/advance-stable\.js "\$GITHUB_SHA"/);
  assert.match(workflow('ci'), /^ {2}workflow_call:/m); assert.match(workflow('desktop'), /^ {2}workflow_call:/m);
  const ci = jobs(workflow('ci')); assert.deepEqual(Object.keys(ci).sort(), ['browser', 'desktop', 'secrets', 'verify', 'workflow-security']);
  assert.match(ci.verify, /npm run verify:all/); assert.match(ci.desktop, /uses: \.\/\.github\/workflows\/desktop\.yml/);
  assert.match(workflow('desktop'), /os: \[windows-latest, ubuntu-latest\]/);
  // A skipped job, or a tolerated failure, would count as green.
  for (const [name, text] of Object.entries({ ...d, ...ci, ...jobs(workflow('desktop')) })) { assert.doesNotMatch(text, /^ {4}if:/m, name); assert.doesNotMatch(text, /continue-on-error|always\(\)[^\n]*\n\s+run:/, name); }
  assert.doesNotMatch(workflow('ci') + workflow('desktop'), /\bpaths(-ignore)?:/, 'no change escapes the checks');
});

test('Delivery: installers go through the same checks, and write access stays where it is needed', () => {
  const release = jobs(workflow('release')); assert.match(release.checks, /uses: \.\/\.github\/workflows\/ci\.yml/); assert.match(release.publish, /^ {4}needs: checks$/m);
  for (const name of ['ci', 'desktop', 'delivery', 'release']) {
    const text = workflow(name); assert.match(text, /^permissions:\n {2}contents: read\n\n/m, name);
    const writers = Object.entries(jobs(text)).filter(([, t]) => /: write\b/.test(t)).map(([job]) => job);
    assert.deepEqual(writers, { delivery: ['stable'], release: ['publish'] }[name] || [], name);
    for (const [, action] of text.matchAll(/uses: ([^.\s]\S*)/g)) assert.match(action, /@[0-9a-f]{40}$/, action);
  }
});
