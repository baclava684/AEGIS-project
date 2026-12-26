/**
 * Automatic updates of the packaged application, from a copy of this repository: real Git, real application, no network.
 *
 *   xvfb-run -a node tests/browser/desktop-updates.cjs <packaged executable>
 *
 * Uses temporary folders only. At the end, every process of this executable is stopped.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const exe = path.resolve(process.argv[2]); const ROOT = path.resolve(__dirname, '../..'); const PORT = 3227; const KEY = 't'.repeat(40);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-maj-')); const source = path.join(tmp, 'source'); const userData = path.join(tmp, 'profile'); const home = path.join(tmp, 'data');
const sandbox = process.platform === 'linux' && process.getuid() === 0 ? ['--no-sandbox'] : [];
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: fs.existsSync(source) ? source : tmp, encoding: 'utf8' }).trim();
const edit = (file, change) => { const at = path.join(source, file); fs.writeFileSync(at, change(fs.readFileSync(at, 'utf8'))); };
const merge = (title) => { git('commit', '-qam', title); return git('rev-parse', 'HEAD'); };
/** Merged, then every check is green: only then does `stable` move, and the application follows `stable`. */
const commit = (title) => { const sha = merge(title); git('branch', '-f', 'stable', sha); return sha; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(fn, label, ms = 60_000) { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${label}\n${log()}`); await wait(200); } }
const state = () => JSON.parse(fs.readFileSync(path.join(userData, 'updates', 'state.json'), 'utf8'));
const log = () => { try { return fs.readFileSync(path.join(userData, 'logs', 'aegis.log'), 'utf8').split('\n').filter((l) => /updates/.test(l)).slice(-6).join('\n'); } catch { return ''; } };
const health = async () => (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
const served = (version) => until(async () => (await health()).version === version, `version ${version}`);
const stopAll = () => spawnSync(process.platform === 'win32' ? 'taskkill' : 'pkill', process.platform === 'win32' ? ['/IM', path.basename(exe), '/F'] : ['-9', '-f', `^${exe}`]);
const env = { ...process.env, AEGIS_USER_DATA: userData, AEGIS_HOME: home, AEGIS_UPDATE_SOURCE: pathToFileURL(source).href, AEGIS_UPDATE_DELAY_MS: '500' }; for (const name of ['PORT', 'DB_PATH']) delete env[name];
// Folders of a check machine may belong to another account.
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[safe]\n\tdirectory = *\n'); process.env.GIT_CONFIG_GLOBAL = env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
async function start() {
  const app = await electron.launch({ executablePath: exe, args: sandbox, env });
  const page = await until(() => app.windows().find((w) => w.url().includes(`127.0.0.1:${PORT}`)), 'interface');
  await until(() => page.evaluate(() => document.documentElement.hasAttribute('data-ready') && !document.documentElement.hasAttribute('data-launching')), 'launch finished');
  return { app, page };
}
const exited = ({ app }) => new Promise((r) => { app.process().once('exit', r); });
const stop = async ({ app }) => { const gone = new Promise((r) => { app.process().once('exit', r); }); await app.evaluate(({ app: a }) => { a.quit(); }).catch(() => {}); await gone; };
const step = (name) => console.log(`ok - ${name}`);

(async () => {
  git('clone', '-q', '--depth', '1', pathToFileURL(ROOT).href, source); git('checkout', '-q', '-B', 'main'); git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(path.join(home, 'data'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ intro: 'none', background: true }));
  fs.writeFileSync(path.join(home, '.env'), `DEFAULT_ADMIN_API_KEY=${KEY}\nSESSION_SECRET=${'s'.repeat(40)}\nENABLE_LIVE_FETCH=false\nENABLE_SCHEDULER=false\nVAULT_GIT_BACKUP=off\nVAULT_AUTO_RELOCATE=false\nPORT=${PORT}\n`);
  const bump = (v) => edit('src/config.js', (s) => s.replace(/version: '[^']+',/, `version: '${v}',`));

  git('branch', '-f', 'stable'); bump('8.9.0'); const red = merge('Its checks failed');
  let a = await start(); const before = (await health()).version; assert.notEqual(before, '8.9.0');
  await until(() => state().checkedAt, 'first check'); assert.equal(state().pending, null); assert.equal(fs.existsSync(path.join(userData, 'updates', 'versions')), false, 'nothing downloaded');
  await a.page.goto(`http://127.0.0.1:${PORT}/settings`); await a.page.locator('[data-desk="update-check"]').click();
  await until(async () => /up to date/.test(await a.page.locator('#desk-update').textContent()), 'nothing offered'); assert.equal(state().pending, null); assert.equal(await a.page.locator('[data-desk="update-apply"]').count(), 0);
  step(`commit whose checks failed (${red.slice(0, 7)}): never offered`);

  bump('9.0.0'); edit('desktop/strings.js', (s) => s.replace("['Fichier', 'File']", "['Fichier', 'File 9']")); const good = commit('Nine arrives');
  await a.page.locator('[data-desk="update-check"]').click();
  await until(() => state().pending === good, 'update prepared', 180_000); assert.equal((await health()).version, before, 'the running version is not replaced under the user');
  await a.page.locator('[data-desk="update-apply"]').waitFor();
  assert.match(await a.page.locator('#desk-update').textContent(), /New version ready[\s\S]*Nine arrives/); if (process.argv[3]) await a.page.screenshot({ path: path.join(process.argv[3], '8-update-ready.png') });
  await stop(a); step('new commit: downloaded, tried, offered');

  a = await start(); await served('9.0.0'); await until(() => state().current === good && state().trial === null, 'version confirmed');
  // On macOS, the first menu has the name of the application.
  assert.equal(await a.app.evaluate(({ Menu }, at) => Menu.getApplicationMenu().items[at].label, process.platform === 'darwin' ? 1 : 0), 'File 9', 'the code of the window is updated too');
  await a.page.goto(`http://127.0.0.1:${PORT}/settings`); await a.page.locator('[data-desk="update-check"]').click(); await until(async () => /up to date/.test(await a.page.locator('#desk-update').textContent()), 'up to date');
  step('next start: new service and new window code');

  edit('src/server.js', (s) => `throw new Error('broken on purpose');\n${s}`); const broken = commit('Broken service');
  await a.page.locator('[data-desk="update-check"]').click(); await until(() => state().tries[broken] === 1, 'broken service refused', 180_000); assert.equal(state().pending, null); assert.equal((await health()).version, '9.0.0');
  edit('src/server.js', (s) => s.replace(/^.*\n/, '')); edit('desktop/main.js', (s) => `${s}\nconst = ;\n`); const unreadable = commit('Unreadable window code');
  await a.page.locator('[data-desk="update-check"]').click(); await until(() => state().tries[unreadable] === 1, 'unreadable code refused', 180_000);
  for (const n of [2, 3]) { await until(async () => /did not start/.test(await a.page.locator('#desk-update').textContent()), 'said in the settings'); await a.page.locator('[data-desk="update-check"]').click(); await until(() => state().tries[unreadable] === n, `check ${n}`, 180_000); }
  assert.ok(state().failed.includes(unreadable), 'refused for good after three checks');
  step('broken versions: refused before they are used');

  edit('desktop/main.js', (s) => `${s.replace('\nconst = ;\n', '')}\nthrow new Error('fails only when it runs');\n`); bump('9.1.0'); const late = commit('Fails when it runs');
  await a.page.locator('[data-desk="update-check"]').click(); await until(() => state().pending === late, 'prepared', 180_000);
  // Window reopened from the background: the application restarts into the new version. Playwright would lose it, so the restart is only counted.
  await a.app.evaluate(({ app, BrowserWindow }) => { app.relaunch = () => {}; BrowserWindow.getAllWindows()[0].close(); }); await wait(500);
  assert.equal(await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false); const gone = exited(a);
  spawnSync(exe, sandbox, { env, timeout: 20_000 }); await gone; step('window reopened from the background: restart into the new version');
  // From here the application restarts by itself for real.
  spawn(exe, sandbox, { env, stdio: 'ignore', detached: true }).unref(); await until(() => state().failed.includes(late), 'dropped at start'); await served('9.0.0');
  await until(() => state().current === good && state().trial === null, 'previous version in place'); stopAll(); await wait(1500);
  step('version that fails when it runs: the previous one comes back by itself');

  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
})().catch((err) => { console.error(err); console.error(log()); process.exitCode = 1; }).finally(stopAll);
