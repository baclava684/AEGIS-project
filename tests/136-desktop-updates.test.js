import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPOSITORY, Updater, Versions, gitCandidates, gitProblem } from '../desktop/updates.js';
import { sanitizeSettings } from '../desktop/settings.js';
import { TEXT_KEYS } from '../desktop/strings.js';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-updates-'));
const BUNDLED = 'b'.repeat(40);

/** A repository like ours, and an application installed from its first commit. */
function setup({ tryOut = async () => {} } = {}) {
  const dir = tmp(); const work = path.join(dir, 'work'); fs.mkdirSync(work);
  let clock = 1_800_000_000; // one minute between two commits: AEGIS compares their dates
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_COMMITTER_DATE: `${clock += 60} +0000` } }).trim();
  const put = (file, body) => { fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true }); fs.writeFileSync(path.join(work, file), body); };
  /** Merged into `main`, checks failed or still running. */
  const unchecked = (message) => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD'); };
  /** What `scripts/advance-stable.js` does once every check is green. */
  const deliver = (sha) => { git('update-ref', 'refs/heads/stable', sha); return sha; };
  const commit = (message) => deliver(unchecked(message));
  git('init', '-q', '-b', 'main'); git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  put('desktop/main.js', '// v1\n'); put('desktop/package.json', '{"aegis":{"shell":1}}\n'); put('src/server.js', 'export {};\n'); put('assets/promo.mp4', 'video'); put('assets/logo.svg', '<svg/>'); put('promo/a.js', ''); put('tests/a.js', '');
  const first = commit('first');
  const versions = new Versions(path.join(dir, 'updates')); const logs = [];
  const start = (bundled = first) => versions.start({ bundled, shell: 1 }); start();
  const updater = (more = {}) => new Updater({ versions, tryOut, source: pathToFileURL(work).href, log: (_l, m) => logs.push(m), ...more });
  return { dir, work, git, put, commit, unchecked, deliver, first, versions, start, updater, logs, clean: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

test('Updates: a new commit is downloaded, tried, then used at the next start', async () => {
  const tried = []; const x = setup({ tryOut: async (folder) => { tried.push(fs.readFileSync(path.join(folder, 'desktop/main.js'), 'utf8')); } });
  try {
    const up = x.updater();
    assert.equal(await up.check(), 'latest', 'the installer already contains this commit');
    x.put('desktop/main.js', '// v2\n'); const second = x.commit('Merge pull request #7 from me/branch\n\nA readable title');
    assert.equal(await up.check(), 'ready'); assert.deepEqual(tried, ['// v2\n']);
    assert.equal(up.summary().current.commit, x.first.slice(0, 7), 'the running version does not change');
    assert.deepEqual([up.summary().pending.commit, up.summary().pending.title], [second.slice(0, 7), 'A readable title']);
    assert.equal(await up.check(), 'ready'); assert.equal(tried.length, 1, 'not prepared twice');
    const folder = x.start(); assert.equal(fs.readFileSync(path.join(folder, 'desktop/main.js'), 'utf8'), '// v2\n');
    assert.ok(fs.existsSync(path.join(folder, 'assets/logo.svg')));
    for (const left of ['promo', 'tests', 'assets/promo.mp4']) assert.equal(fs.existsSync(path.join(folder, left)), false, left);
    x.versions.confirm(); assert.equal(await up.check(), 'latest'); assert.equal(x.start(), folder, 'still there at the following starts');
  } finally { x.clean(); }
});

test('Updates: a version that does not start is refused after three checks, the next one is taken', async () => {
  const x = setup({ tryOut: async (folder) => { if (/broken/.test(fs.readFileSync(path.join(folder, 'src/server.js'), 'utf8'))) throw new Error('boom'); } });
  try {
    const up = x.updater(); x.put('src/server.js', 'broken'); const bad = x.commit('bad');
    assert.equal(await up.check(), 'refused'); assert.match(x.logs.at(-1), /refused, check 1 of 3: boom/); assert.equal(x.start(), null, 'packaged version kept');
    assert.deepEqual(x.versions.read().failed, [], 'one check may have met a chance'); assert.equal(fs.existsSync(x.versions.folder(bad)), false);
    await up.check(); assert.equal(await up.check(), 'refused'); assert.deepEqual(x.versions.read().failed, [bad]); const said = x.logs.length;
    assert.equal(await up.check(), 'refused'); assert.equal(x.logs.length, said, 'not tried any more');
    x.put('src/server.js', 'fixed'); x.commit('good'); assert.equal(await up.check(), 'ready');
  } finally { x.clean(); }
});

/**
 * Seen with the application published on 23 December 2026: the window finished to open while a version was being checked, and the cleaning of the older copies took its folder away. That good
 * version was then refused for ever.
 */
test('Updates: the cleaning at the end of the launch leaves the version that is being checked', async () => {
  const x = setup({ tryOut: async (folder) => { const before = fs.readdirSync(folder).length; x.versions.confirm(); assert.equal(fs.readdirSync(folder).length, before); } });
  try {
    const old = path.join(x.versions.dir, 'versions', 'a'.repeat(12)); fs.mkdirSync(old, { recursive: true }); x.versions.preparing = 'b'.repeat(40); for (const end of ['', '.tmp']) fs.mkdirSync(`${x.versions.folder('b'.repeat(40))}${end}`); x.versions.prune();
    assert.deepEqual(fs.readdirSync(path.dirname(old)).sort(), ['b'.repeat(12), `${'b'.repeat(12)}.tmp`], 'the older copy goes, the one that is being copied stays'); x.versions.preparing = null;
    x.put('desktop/main.js', '// v2\n'); const second = x.commit('v2'); assert.equal(await x.updater().check(), 'ready'); assert.equal(x.versions.read().pending, second); assert.equal(x.versions.preparing, null);
    x.versions.prune(); assert.deepEqual(fs.readdirSync(path.dirname(old)), [second.slice(0, 12)], 'nothing is kept once it is over');
  } finally { x.clean(); }
});

test('Updates: a good version that meets a chance is tried again; the user can ask for it', async () => {
  let failures = 1; const x = setup({ tryOut: async () => { if (failures > 0) { failures -= 1; throw new Error('no answer (exit code 139)'); } } });
  try {
    const up = x.updater(); x.put('desktop/main.js', '// v2\n'); const second = x.commit('v2'); assert.equal(await up.check(), 'refused'); assert.equal(await up.check(), 'ready');
    assert.deepEqual([x.versions.read().pending, x.versions.read().tries, x.versions.read().failed], [second, {}, []]); const good = x.start(); x.versions.confirm();
    failures = 3; x.put('desktop/main.js', '// v3\n'); const third = x.commit('v3'); for (let i = 0; i < 4; i += 1) assert.equal(await up.check(), 'refused'); assert.deepEqual(x.versions.read().failed, [third]);
    assert.equal(await up.check({ interactive: true }), 'ready', 'the button tries again'); assert.deepEqual(x.versions.read().failed, []); const next = x.start(); assert.notEqual(next, good);
    // It really started and never displayed its interface: the button does not bring it back.
    x.start(); assert.equal(x.start(), good); assert.equal(await up.check({ interactive: true }), 'refused');
  } finally { x.clean(); }
});

test('Updates: a commit whose checks failed is never offered, downloaded or tried', async () => {
  const tried = []; const x = setup({ tryOut: async (folder) => { tried.push(fs.readFileSync(path.join(folder, 'src/server.js'), 'utf8')); } });
  try {
    const up = x.updater(); x.put('src/server.js', 'starts, but its tests fail'); const red = x.unchecked('red');
    assert.equal(await up.check(), 'latest'); assert.equal(x.versions.read().pending, null); assert.equal(x.start(), null, 'packaged version kept');
    assert.throws(() => execFileSync('git', [`--git-dir=${up.repo}`, 'cat-file', '-e', red], { stdio: 'ignore' }), 'not even downloaded');
    x.put('src/server.js', 'fixed'); const green = x.commit('green'); assert.equal(await up.check(), 'ready');
    assert.deepEqual([x.versions.read().pending, tried], [green, ['fixed']]);
  } finally { x.clean(); }
});

test('Updates: an application 1.1.0, which follows main, moves over to the checked versions', async () => {
  const x = setup(); x.git('update-ref', '-d', 'refs/heads/stable');
  try {
    x.put('desktop/main.js', '// follows stable\n'); const switched = x.unchecked('the change of branch');
    assert.equal(await x.updater({ branch: 'main' }).check(), 'ready'); const good = x.start(); x.versions.confirm();
    const up = x.updater(); assert.equal(await up.check(), 'unpublished', 'its checks are still running'); assert.equal(x.start(), good);
    x.deliver(x.first); assert.equal(await up.check(), 'latest', 'never back to an older version'); assert.equal(x.start(), good);
    x.put('desktop/main.js', '// red\n'); x.unchecked('red'); assert.equal(await up.check(), 'latest');
    x.deliver(switched); assert.equal(await up.check(), 'latest');
    x.put('desktop/main.js', '// green\n'); const green = x.commit('green'); assert.equal(await up.check(), 'ready');
    const next = x.start(); assert.equal(next, x.versions.folder(green)); x.start(); assert.equal(x.start(), good, 'going back still works');
    assert.equal(await up.check(), 'refused');
  } finally { x.clean(); }
});

test('Updates: an installer newer than the checked version is kept, a withdrawn version is not installed', async () => {
  const x = setup();
  try {
    const up = x.updater(); x.put('desktop/main.js', '// v2\n'); const second = x.commit('v2'); assert.equal(await up.check(), 'ready');
    x.deliver(x.first); assert.equal(await up.check(), 'latest'); assert.equal(x.versions.read().pending, null, 'withdrawn before its installation');
    x.start(second); assert.equal(await up.check(), 'latest'); assert.equal(x.start(second), null, 'installer kept');
    x.start(BUNDLED); x.deliver(second); assert.equal(await up.check(), 'ready', 'installer of an unknown commit: the checked version');
    assert.throws(() => execFileSync('git', [`--git-dir=${up.repo}`, 'config', '--get-regexp', 'promisor|partialclone'], { stdio: 'ignore' }), 'a partial clone with a missing commit makes Git start itself without end');
  } finally { x.clean(); }
});

test('Updates: back to the previous version if the new one never displays its interface', async () => {
  const x = setup();
  try {
    const up = x.updater(); x.put('desktop/main.js', '// v2\n'); x.commit('v2'); await up.check(); const good = x.start(); x.versions.confirm();
    x.put('desktop/main.js', '// v3\n'); const third = x.commit('v3'); await up.check(); const bad = x.start(); assert.notEqual(bad, good);
    x.versions.forgive(); assert.equal(x.start(), bad, 'closed by the user during the launch: no blame');
    assert.equal(x.start(), bad); assert.equal(x.start(), good, 'two starts without an interface: the previous version is back');
    assert.equal(await up.check(), 'refused'); assert.ok(x.versions.read().failed.includes(third));
    assert.equal(x.versions.reject(), false, 'a confirmed version is never thrown away');
    x.put('desktop/main.js', '// v4\n'); x.commit('v4'); await up.check(); x.start(); assert.equal(x.versions.reject(), true); assert.equal(x.start(), good);
  } finally { x.clean(); }
});

test('Updates: another installer wins, old copies are removed', async () => {
  const x = setup();
  try {
    const up = x.updater();
    for (const n of [2, 3, 4]) { x.put('desktop/main.js', `// v${n}\n`); x.commit(`v${n}`); await up.check(); assert.ok(x.start()); x.versions.confirm(); }
    assert.equal(fs.readdirSync(path.join(x.versions.dir, 'versions')).length, 2, 'current and previous');
    assert.equal(x.start(BUNDLED), null); assert.equal(x.versions.read().bundled, BUNDLED); x.versions.prune();
    assert.equal(fs.readdirSync(path.join(x.versions.dir, 'versions')).length, 0);
  } finally { x.clean(); }
});

test('Updates: an update that needs another installer is announced, not applied', async () => {
  const x = setup();
  try { x.put('desktop/package.json', '{"aegis":{"shell":2}}'); x.commit('new Electron'); assert.equal(await x.updater().check(), 'installer'); assert.equal(x.start(), null); } finally { x.clean(); }
});

test('Updates: files arrive as they are in the repository, and no Git hook of the user runs', async () => {
  const x = setup(); const home = path.join(x.dir, 'home'); const hooks = path.join(home, 'hooks'); fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'post-checkout'), `#!/bin/sh\ntouch "${path.join(home, 'ran')}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(home, 'gitconfig'), `[core]\n\tautocrlf = true\n\thooksPath = ${hooks.replaceAll('\\', '/')}\n`);
  const before = process.env.GIT_CONFIG_GLOBAL; process.env.GIT_CONFIG_GLOBAL = path.join(home, 'gitconfig');
  try {
    x.put('src/server.js', 'one\ntwo\n'); const sha = x.commit('lines'); assert.equal(await x.updater().check(), 'ready');
    assert.equal(fs.readFileSync(path.join(x.versions.folder(sha), 'src/server.js'), 'utf8'), 'one\ntwo\n'); fs.rmSync(path.join(home, 'ran'), { force: true });
    x.put('src/server.js', 'three\n'); execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'core.hooksPath=/none', 'commit', '-qam', 'again'], { cwd: x.work, stdio: 'ignore' });
    assert.equal(await x.updater().check(), 'ready'); assert.equal(fs.existsSync(path.join(home, 'ran')), false);
  } finally { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; x.clean(); }
});

test('Updates: causes of failure are told apart, and a failed check never throws', async () => {
  assert.equal(gitProblem("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), 'signin');
  assert.equal(gitProblem('fatal: Cannot prompt because user interactivity has been disabled.'), 'signin');
  assert.equal(gitProblem("remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found"), 'signin');
  assert.equal(gitProblem("fatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 403"), 'signin');
  assert.equal(gitProblem("fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com"), 'offline');
  assert.equal(gitProblem('fatal: bad object'), 'error');
  const x = setup();
  try {
    assert.equal(await x.updater({ candidates: [path.join(x.dir, 'no-git')] }).check(), 'nogit');
    assert.equal(await x.updater({ source: pathToFileURL(path.join(x.dir, 'gone')).href }).check(), 'error');
    assert.equal(await x.updater({ branch: 'gone' }).check(), 'unpublished', 'no fallback to an unchecked branch');
    const up = x.updater(); const [a, b] = await Promise.all([up.check(), up.check()]); assert.deepEqual([a, b], ['latest', 'latest']);
  } finally { x.clean(); }
});

test('Updates: a damaged state file means the packaged version', () => {
  const dir = tmp();
  try {
    const v = new Versions(dir);
    for (const bad of ['', '{', 'null', '{"current":"../../evil","pending":42,"failed":"x","trial":{"sha":"y"},"info":[]}']) { fs.writeFileSync(v.file, bad); assert.equal(v.start({ bundled: 'x', shell: 1 }), null, bad); }
    fs.writeFileSync(v.file, JSON.stringify({ bundled: 'x', current: 'c'.repeat(40) })); assert.equal(v.start({ bundled: 'x', shell: 1 }), null, 'folder deleted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Updates: Git is searched in its usual Windows places', () => {
  const env = { LOCALAPPDATA: 'C:\\L', ProgramFiles: 'C:\\P' };
  assert.deepEqual(gitCandidates({ platform: 'win32', env, list: () => ['app-3.4.1', 'packages', 'app-3.5.0'] }), ['git', 'C:\\P\\Git\\cmd\\git.exe', 'C:\\L\\Programs\\Git\\cmd\\git.exe',
    'C:\\L\\GitHubDesktop\\app-3.5.0\\resources\\app\\git\\cmd\\git.exe', 'C:\\L\\GitHubDesktop\\app-3.4.1\\resources\\app\\git\\cmd\\git.exe']);
});

test('Updates: installer level, setting, texts and packaging agree', () => {
  assert.match(REPOSITORY, /^https:\/\/github\.com\/baclava684\/AEGIS-project\.git$/);
  const pkg = JSON.parse(read('desktop/package.json')); assert.equal(pkg.main, 'boot.js');
  assert.equal(Number(/^const SHELL = (\d+);$/m.exec(read('desktop/boot.js'))[1]), pkg.aegis.shell, 'boot.js and package.json');
  assert.match(read('desktop/electron-builder.yml'), /^files: \[boot\.js, main\.js, updates\.js, build\/commit,/m);
  assert.equal(sanitizeSettings({}).updates, true); assert.equal(sanitizeSettings({ updates: false }).updates, false); assert.equal(sanitizeSettings({ updateNotice: 'x' }).updateNotice, null);
  const labels = read('src/web/i18nAegis.js');
  for (const s of ['idle', 'checking', 'downloading', 'testing', 'latest', 'unpublished', 'ready', 'refused', 'installer', 'signin', 'nogit', 'offline', 'error']) assert.ok(labels.includes(`['desktop.update.${s}',`), s);
  for (const s of ['nogit', 'signin', 'installer', 'ready', 'readyBody', 'applying', 'blocked']) assert.ok(TEXT_KEYS.includes(`update.${s}`), s);
});
