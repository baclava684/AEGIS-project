import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { serviceDefinition, SERVICE_PLATFORMS } from '../src/operations/serviceFiles.js';
import { waitForPort } from '../src/operations/standby.js';
import { watchdogMinutes } from '../src/config.js';
import { main } from '../scripts/service.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const LINUX = { platform: 'linux', node: '/opt/no de/bin/node', root: '/srv/ae%gis', home: '/home/nina/My $data "x"', userHome: '/home/nina' };
const listen = (port = 0) => new Promise((resolve) => { const s = net.createServer(); s.listen(port, '127.0.0.1', () => resolve(s)); });
const close = (server) => new Promise((resolve) => { server.close(resolve); });

test('Service: each system gets a file that starts again after a crash, without administrator rights', () => {
  for (const platform of SERVICE_PLATFORMS) {
    const windows = platform === 'win32';
    const def = serviceDefinition({ platform, node: windows ? 'C:\\node\\node.exe' : '/usr/bin/node', root: windows ? 'C:\\AEGIS & co' : '/srv/aegis',
      home: windows ? 'C:\\Users\\nina\\AEGIS' : '/data/aegis', userHome: windows ? 'C:\\Users\\nina' : '/home/nina', user: 'PC\\nina', uid: 501 });
    assert.match(def.content, /service-run\.js/);
    assert.match(def.content, /Restart=always|KeepAlive|RestartOnFailure/);
    assert.doesNotMatch(def.content, /sudo|HighestAvailable|User=root/);
    assert.doesNotMatch(JSON.stringify(def.install), /sudo|runas/i);
  }
  assert.match(serviceDefinition({ platform: 'win32', node: 'n', root: 'C:\\AEGIS & co', home: 'C:\\d', userHome: 'C:\\u', user: 'a<b' }).content, /C:\\AEGIS &amp; co[\s\S]*/);
  assert.throws(() => serviceDefinition({ ...LINUX, platform: 'sunos' }), /No service for this system/);
});

test('Service: a path cannot add a directive to the systemd file', () => {
  const { content } = serviceDefinition(LINUX);
  assert.match(content, /^ExecStart="\/opt\/no de\/bin\/node" "\/srv\/ae%%gis\/scripts\/service-run\.js"$/m);
  assert.match(content, /^Environment="AEGIS_HOME=\/home\/nina\/My \$data \\"x\\""$/m);
  assert.match(content, /^WorkingDirectory=\/srv\/ae%%gis$/m);
  assert.throws(() => serviceDefinition({ ...LINUX, home: '/data\nExecStartPre=/bin/evil' }), /control character/);
});

test('Service: systemd accepts the file', { skip: spawnSync('systemd-analyze', ['--version']).status !== 0 && 'systemd is not installed' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-unit-'));
  try {
    const { content } = serviceDefinition({ ...LINUX, node: process.execPath, root: ROOT });
    const file = path.join(dir, 'aegis.service'); fs.writeFileSync(file, content);
    const res = spawnSync('systemd-analyze', ['verify', '--user', '--man=no', file], { encoding: 'utf8', env: { ...process.env, XDG_RUNTIME_DIR: dir } });
    assert.doesNotMatch(res.stderr, /aegis\.service.*(Unknown|Invalid|Failed to parse|not executable|ignoring)/i, res.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Service: install, status and uninstall write and remove one file, and report a refusal of the system', () => {
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-service-'));
  const saved = process.env.XDG_CONFIG_HOME; delete process.env.XDG_CONFIG_HOME;
  const lines = []; const commands = [];
  const io = { platform: 'linux', userHome, log: (l) => lines.push(l), exec: (c) => { commands.push(c.join(' ')); return { ok: true, output: '' }; } };
  const file = path.join(userHome, '.config', 'systemd', 'user', 'aegis.service');
  try {
    assert.equal(main(['print'], io), 0);
    assert.equal(fs.existsSync(file), false, 'print changes nothing');
    assert.equal(main(['status'], io), 1);
    assert.equal(main(['install', '--home', userHome], io), 0);
    assert.ok(fs.readFileSync(file, 'utf8').includes(`AEGIS_HOME=${userHome.replaceAll('\\', '\\\\')}`));
    assert.deepEqual(commands, ['systemctl --user daemon-reload', 'systemctl --user enable aegis.service', 'systemctl --user restart aegis.service']);
    assert.equal(main(['status'], io), 0);
    assert.equal(main(['install'], { ...io, exec: () => ({ ok: false, output: 'no bus' }) }), 1);
    assert.match(lines.at(-1), /no bus/);
    assert.equal(main(['uninstall'], io), 0);
    assert.equal(fs.existsSync(file), false);
    assert.equal(main(['uninstall'], io), 0, 'twice is not an error');
    assert.throws(() => main(['instal'], io), /Usage/);
    assert.throws(() => main(['install', '--hom', 'x'], io), /Usage/);
  } finally {
    if (saved !== undefined) process.env.XDG_CONFIG_HOME = saved;
    fs.rmSync(userHome, { recursive: true, force: true });
  }
});

test('Standby: the service waits while another AEGIS has the port, then takes over, or stops when asked', async () => {
  const other = await listen(); const { port } = other.address();
  let waits = 0;
  const waiting = waitForPort({ port, host: '127.0.0.1', everyMs: 20, onWait: () => { waits += 1; } });
  await new Promise((r) => { setTimeout(r, 80); });
  await close(other);
  assert.equal(await waiting, true);
  assert.equal(waits, 1, 'said once, not at each attempt');

  const stop = new AbortController();
  const never = waitForPort({ port: 1, host: '127.0.0.1', everyMs: 60_000, signal: stop.signal, isFree: async () => false });
  setTimeout(() => stop.abort(), 20);
  assert.equal(await never, false);
});

test('Watchdog: a setting that is not a number, or too short, never stops a normal calculation', () => {
  assert.deepEqual([undefined, '', 'soon', '-3', '0', '1', '45'].map(watchdogMinutes), [30, 30, 30, 30, 0, 5, 45]);
});

test('Watchdog: a frozen process is stopped, a busy or finished one is not', { skip: process.platform === 'win32' && 'signals are different' }, async () => {
  const child = (body, minutes = 0.005) => new Promise((resolve) => {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', `import { startWatchdog } from ${JSON.stringify(path.join(ROOT, 'src/operations/watchdog.js'))};
      startWatchdog({ minutes: ${minutes}, tickMs: 50 }); await new Promise((r) => setTimeout(r, 300)); ${body}`], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 20_000, killSignal: 'SIGABRT' });
    let err = ''; proc.stderr.on('data', (d) => { err += d; });
    proc.on('exit', (code, signal) => resolve({ code, signal, err }));
  });
  const [frozen, alive, off] = await Promise.all([child('for (;;);'), child('await new Promise((r) => setTimeout(r, 900));'), child('const end = Date.now() + 900; while (Date.now() < end);', 0)]);
  assert.equal(frozen.signal, 'SIGKILL'); assert.match(frozen.err, /no longer answers/);
  assert.equal(alive.code, 0, 'and the watchdog does not keep the process alive');
  assert.equal(off.code, 0);
});

test('Service: the real entry point answers, and starts again on the same data after a brutal stop', { skip: process.platform === 'win32' && 'signals are different', timeout: 90_000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-run-'));
  const probe = await listen(); const { port } = probe.address(); await close(probe);
  const env = { ...process.env, PORT: String(port), ENABLE_SCHEDULER: 'false', SEED_DEMO_DATA: 'false', ENABLE_LIVE_FETCH: 'false' };
  const start = () => spawn(process.execPath, [path.join(ROOT, 'scripts/service-run.js'), '--home', home], { env, stdio: 'ignore' });
  const exited = (proc) => new Promise((resolve) => { proc.on('exit', (code, signal) => resolve({ code, signal })); });
  const healthy = async () => {
    for (let i = 0; i < 200; i += 1) {
      try { const h = await (await fetch(`http://127.0.0.1:${port}/health`)).json(); if (h.bootstrap === 'ready') return h; } catch { /* not yet */ }
      await new Promise((r) => { setTimeout(r, 100); });
    }
    throw new Error('the service does not answer');
  };
  let proc = start(); let end = exited(proc);
  try {
    await healthy();
    assert.ok(fs.existsSync(path.join(home, 'data', 'aegis.db')), 'the data is in --home');
    proc.kill('SIGKILL'); await end;
    proc = start(); end = exited(proc);
    assert.equal((await healthy()).db, 'ok');
    proc.kill('SIGTERM');
    assert.deepEqual(await end, { code: 0, signal: null });
  } finally { proc.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); }
});
