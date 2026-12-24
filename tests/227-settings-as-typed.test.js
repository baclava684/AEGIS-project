import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sanitizeSettings } from '../desktop/settings.js';
import { Updater, Versions, removeStaleLocks } from '../desktop/updates.js';
import { pathSetting, reserveRatio } from '../src/config.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { validateVaultPath } from '../src/vault/settings.js';
import { freshDb } from './helpers/market-fixture.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-typed-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('.env: `~/` is the home folder; a folder named `~` made by an earlier version keeps its data', (t) => {
  const home = temporary(t);
  assert.equal(pathSetting('~/Obsidian/AEGIS', './x', home), path.join(os.homedir(), 'Obsidian', 'AEGIS'));
  assert.equal(pathSetting('./notes', './x', home), path.join(home, 'notes'));
  assert.equal(pathSetting(undefined, './x', home), path.join(home, 'x'));
  assert.equal(pathSetting('~notes', './x', home), path.join(home, '~notes'), 'an ordinary name');
  fs.mkdirSync(path.join(home, '~', 'Obsidian', 'AEGIS'), { recursive: true });
  assert.equal(pathSetting('~/Obsidian/AEGIS', './x', home), path.join(home, '~', 'Obsidian', 'AEGIS'));
});

test('.env: a Windows path between double quotes and the switches are read as they are typed', (t) => {
  const home = temporary(t);
  const env = { ...process.env, AEGIS_HOME: home };
  for (const name of ['AEGIS_IGNORE_DOTENV', 'OBSIDIAN_VAULT_PATH', 'ENABLE_GDELT', 'QUOTA_RESERVE_RATIO', 'DB_PATH']) delete env[name];
  const read = (lines) => {
    fs.writeFileSync(path.join(home, '.env'), lines.join('\n'));
    const script = `import { loadConfig } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config.js')).href)}; const c = loadConfig(); console.log(JSON.stringify([c.vaultPath, c.enableGdelt, c.quotaReserveRatio]));`;
    return JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env, encoding: 'utf8' }));
  };
  const [vault, gdelt, reserve] = read(['OBSIDIAN_VAULT_PATH="C:\\Users\\nina\\Notes"', 'ENABLE_GDELT=off', 'QUOTA_RESERVE_RATIO=0']);
  assert.ok(vault.endsWith('C:\\Users\\nina\\Notes'), vault);
  assert.deepEqual([gdelt, reserve], [false, 0]);
  assert.deepEqual(read([]).slice(1), [true, 0.2]);
});

test('Quota: nothing kept aside when 0 is asked for, down to the collection', () => {
  assert.deepEqual([0, '0', 0.5, 3, -1, '', undefined, null, 'x'].map(reserveRatio), [0, 0, 0.5, 0.8, 0, 0.2, 0.2, 0.2, 0.2]);
  assert.equal(new IngestionService({ db: freshDb(), logger: { warn() {}, info() {}, error() {} }, quotaReserveRatio: 0 }).quotaReserveRatio, 0);
});

test('Settings: a notes folder pasted with quotes is accepted, as well as an external drive of Fedora or Arch; system folders are not', { skip: process.platform === 'win32' }, (t) => {
  const folder = path.join(temporary(t), 'My notes');
  for (const typed of [folder, `"${folder}"`, `'${folder}'`, ` "${folder}" `]) assert.deepEqual([validateVaultPath(typed, { config: {} }).path, validateVaultPath(typed, { config: {} }).errors], [folder, []], typed);
  const refused = (typed) => validateVaultPath(typed, { config: {} }).errors.some((message) => /system folder/.test(message));
  assert.deepEqual(['/run/media/me/USB/notes', '/run/media/me/USB'].map(refused), [false, false]);
  assert.deepEqual(['/run/media/me', '/run/media', '/run/user/1000', '/run/media/../systemd/a/b', '/etc/notes', '"/etc/notes"'].map(refused), [true, true, true, true, true, true]);
});

test('Updates: the lock of a download cut short does not block the following ones; a recent lock is left alone', async (t) => {
  const dir = temporary(t);
  const work = path.join(dir, 'work');
  fs.mkdirSync(path.join(work, 'desktop'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q', '-b', 'stable');
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  const commit = (text) => {
    fs.writeFileSync(path.join(work, 'desktop', 'package.json'), '{"aegis":{"shell":1}}\n');
    fs.writeFileSync(path.join(work, 'a.txt'), text);
    git('add', '-A');
    git('commit', '-q', '-m', text);
    return git('rev-parse', 'HEAD');
  };
  const first = commit('one');
  const versions = new Versions(path.join(dir, 'updates'));
  versions.start({ bundled: first, shell: 1 });
  const updater = new Updater({ versions, tryOut: async () => {}, source: pathToFileURL(work).href });
  assert.equal(await updater.check(), 'latest');

  commit('two');
  const lock = path.join(updater.repo, 'shallow.lock');
  fs.writeFileSync(lock, '');
  assert.equal(await updater.check(), 'error', 'maybe in use');
  assert.ok(fs.existsSync(lock));
  const hourAgo = new Date(Date.now() - 3_600_000);
  fs.utimesSync(lock, hourAgo, hourAgo);
  assert.equal(await updater.check(), 'ready');
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(removeStaleLocks(path.join(dir, 'nowhere')), []);
});

test('Desktop: the key of a folder chosen while AEGIS runs is remembered until it is shown', () => {
  assert.equal(sanitizeSettings({ newKey: true }).newKey, true);
  assert.equal(sanitizeSettings({ newKey: 'yes' }).newKey, false);
  const main = fs.readFileSync(path.join(ROOT, 'desktop', 'main.js'), 'utf8');
  assert.match(main, /settings\.set\(\{ newKey: prepareWorkspace\(dir\)\.created, workspace: dir \}\)/);
  assert.match(main, /if \(settings\.get\('newKey'\)\) \{ newKey = \{ file: path\.join\(resolveWorkspace\(\), '\.env'\) \}; settings\.set\(\{ newKey: false \}\); \}/);
});
