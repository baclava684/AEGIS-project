#!/usr/bin/env node
/**
 * AEGIS as a background service of this computer, for the current user and without administrator rights.
 *
 *   npm run service -- print       shows the file and the commands, changes nothing
 *   npm run service -- install     installs and starts it
 *   npm run service -- status      says whether it runs
 *   npm run service -- uninstall   stops and removes it; the data stays
 *
 * `--home <folder>`: folder of the data, when it is not the one of the program (that of the desktop application, for example).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMain } from '../src/cli/isMain.js';
import { serviceDefinition } from '../src/operations/serviceFiles.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const ACTIONS = ['print', 'install', 'status', 'uninstall'];

/** @returns {{ ok: boolean, output: string }} */
function run([command, ...args]) {
  const res = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  return { ok: res.status === 0, output: `${res.stdout || ''}${res.stderr || ''}${res.error ? res.error.message : ''}`.trim() };
}

function parse(argv) {
  const [action, ...rest] = argv;
  const at = rest.indexOf('--home');
  if (!ACTIONS.includes(action) || (rest.length && (at !== 0 || rest.length !== 2))) throw new Error(`Usage: npm run service -- ${ACTIONS.join('|')} [--home <folder>]`);
  return { action, home: path.resolve(rest[1] || process.env.AEGIS_HOME || ROOT) };
}

function install(service, exec, log) {
  fs.mkdirSync(path.dirname(service.file), { recursive: true });
  fs.writeFileSync(service.file, service.content, { encoding: service.encoding, mode: 0o600 });
  for (const command of service.install) {
    const { ok, output } = exec(command);
    if (!ok) { log(`Failed: ${command.join(' ')}\n${output}\nThe file stays in ${service.file}.`); return 1; }
  }
  log(`AEGIS now runs in the background, and starts with your session.\nFile: ${service.file}\nLog:  ${service.logs}`);
  return 0;
}

function uninstall(service, exec, log) {
  if (!fs.existsSync(service.file)) { log('No AEGIS service is installed.'); return 0; }
  const failed = service.uninstall.map((command) => ({ command, ...exec(command) })).filter((result) => !result.ok);
  // An already stopped service is refused by the system: only the file decides whether it can come back.
  for (const { command, output } of failed) log(`Note: ${command.join(' ')}: ${output}`);
  fs.rmSync(service.file);
  log('The AEGIS service is removed. Your data did not change.');
  return 0;
}

/** @param {string[]} argv @param {{ exec?: typeof run, log?: (line: string) => void, platform?: string, userHome?: string }} [io] @returns {number} exit code */
export function main(argv, { exec = run, log = console.log, platform = process.platform, userHome = os.homedir() } = {}) {
  const { action, home } = parse(argv);
  const { username, uid } = os.userInfo();
  const service = serviceDefinition({
    platform, node: process.execPath, root: ROOT, home, userHome, uid, configHome: process.env.XDG_CONFIG_HOME,
    user: process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${username}` : username,
  });
  if (action === 'print') { log(`# ${service.file}\n${service.content.replace('\ufeff', '')}\n# Commands\n${service.install.map((c) => c.join(' ')).join('\n')}`); return 0; }
  if (action === 'install') return install(service, exec, log);
  if (action === 'uninstall') return uninstall(service, exec, log);
  if (!fs.existsSync(service.file)) { log('Not installed.'); return 1; }
  const { ok, output } = exec(service.status);
  log(output || (ok ? 'active' : 'inactive'));
  return ok ? 0 : 1;
}

if (isMain(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exitCode = 2; }
}
