#!/usr/bin/env node
/**
 * Browser checks on demo data: `npm run check:browser`.
 *
 *   npm run check:browser -- --only pages            # checks whose name contains "pages"
 *   npm run check:browser -- --repeat 5              # five times in a row, to find an unstable check
 *
 * Each check receives its own AEGIS: a copy of the same demo, a free port, no network, temporary folders, and the data of `tests/browser/fixtures.mjs` when it needs some. Checks therefore run in parallel
 * without sharing a session, a portfolio or a request limit. Chromium: `npx playwright-core install chromium`, or BROWSER_EXECUTABLE.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import * as fixtures from '../tests/browser/fixtures.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const only = option('only', ''); const repeat = Number(option('repeat', 1)); const parallel = Number(option('parallel', Math.max(1, Math.min(4, os.availableParallelism() - 1))));
const output = path.resolve(process.env.BROWSER_OUTPUT_DIR || path.join(os.tmpdir(), 'aegis-browser-results')); fs.mkdirSync(output, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-browser-')); const LIMIT_MS = 240_000;
const owner = `mrd_test_${crypto.randomBytes(16).toString('hex')}`; const running = new Set();

/** Every language, theme and width; visitor and owner alternate, so that each value of one meets each value of the others. */
const COMBINATIONS = ['en', 'fr-FR'].flatMap((UI_LOCALE, l) => ['dark', 'light'].flatMap((UI_THEME, t) => ['1440', '390'].map((UI_WIDTH, w) => ({ UI_LOCALE, UI_THEME, UI_WIDTH, UI_VISITOR: String((l + t + w) % 2) }))));
const named = (c) => `${c.UI_LOCALE.slice(0, 2)} ${c.UI_THEME} ${c.UI_WIDTH}`;
const CHECKS = [
  ...COMBINATIONS.map((c) => ({ name: `pages ${named(c)}`, file: 'aegis-pages.cjs', env: ({ base }) => ({ ...c, AEGIS_UI_PART: 'pages', AEGIS_UI_BASE_URL: base, AEGIS_UI_OWNER_KEY: owner }) })),
  ...COMBINATIONS.map((c) => ({ name: `journeys ${named(c)}`, file: 'main-journeys.cjs', env: ({ base }) => ({ ...c, UI_BASE_URL: base, UI_OWNER_KEY: owner }) })),
  { name: 'everyday actions', file: 'everyday.cjs', env: ({ base }) => ({ EVERYDAY_UI_BASE_URL: base, EVERYDAY_UI_KEY: owner }) },
  { name: 'administration pages', file: 'admin-pages.cjs', env: ({ base }) => ({ ADMIN_UI_BASE_URL: base, ADMIN_UI_KEY: owner }) },
  { name: 'laboratory', file: 'laboratory.cjs', env: ({ base }) => ({ LAB_UI_BASE_URL: base, LAB_UI_KEY: owner }) },
  { name: 'leaving a page', file: 'leaving.cjs', env: ({ base }) => ({ LEAVING_UI_BASE_URL: base, LEAVING_UI_KEY: owner }) },
  { name: 'answer fields', file: 'answer-fields.cjs', env: ({ base }) => ({ FIELDS_BASE_URL: base, FIELDS_OWNER_KEY: owner }) },
  { name: 'strategies', file: 'strategies-nav.cjs', env: ({ base }) => ({ NAV_UI_BASE_URL: base }) },
  ...['1280', '390'].map((KEYBOARD_WIDTH) => ({ name: `keyboard ${KEYBOARD_WIDTH}`, file: 'keyboard.cjs', env: ({ base }) => ({ KEYBOARD_UI_BASE_URL: base, KEYBOARD_WIDTH }) })),
  { name: 'paper', file: 'print.cjs', env: ({ base }) => ({ PRINT_UI_BASE_URL: base }) },
  { name: 'exports', file: 'table-export.cjs', env: ({ base }) => ({ TABLE_EXPORT_BASE_URL: base }) },
  { name: 'assistant', file: 'assistant.cjs', env: ({ base, keys }) => ({ ASSISTANT_UI_BASE_URL: base, ASSISTANT_UI_KEY: keys.analyst }) },
  { name: 'discord import', file: 'discord-import.cjs', env: ({ base }) => ({ DISCORD_IMPORT_UI_BASE_URL: base }), args: ({ file }) => [file('analyst')] },
  { name: 'two computers', file: 'multi-pc.cjs', env: ({ base }) => ({ MULTI_PC_BASE_URL: base }), args: ({ file }) => [file('owner'), file('analyst')] },
  { name: 'roles', file: 'roles-admin.cjs', env: ({ base }) => ({ ROLES_UI_BASE_URL: base, ROLES_UI_OWNER_KEY: owner }) },
  { name: 'providers', file: 'providers-admin.cjs', env: ({ base }) => ({ PROVIDERS_UI_BASE_URL: base, PROVIDERS_UI_ADMIN_KEY: owner }) },
  { name: 'alerts', file: 'alerts.cjs', prepare: fixtures.alerts, env: ({ base, keys }) => ({ ALERTS_UI_BASE_URL: base, ALERTS_UI_KEY: keys.analyst }) },
  { name: 'dividends', file: 'dividends.cjs', prepare: fixtures.dividends, env: ({ base }) => ({ DIVIDENDS_UI_BASE_URL: base }) },
  { name: 'dividends of a month', file: 'dividends-month.cjs', prepare: fixtures.dividends, env: ({ base }) => ({ DIV_MONTH_UI_BASE_URL: base }) },
  { name: 'dividend alerts', file: 'dividend-alerts.cjs', prepare: fixtures.dividends, env: ({ base }) => ({ DIV_ALERTS_UI_BASE_URL: base }), args: ({ file }) => [file('analyst')] },
  { name: 'sec diagnostics', file: 'sec-diagnostics.cjs', prepare: fixtures.secObservations, env: ({ base, file }) => ({ SEC_UI_BASE_URL: base, SEC_UI_KEY_FILE: file('owner') }) },
  { name: 'sec queue', file: 'sec-queue-review.cjs', prepare: fixtures.secQueue, env: ({ base, file }) => ({ SEC_UI_BASE_URL: base, SEC_UI_KEY_FILE: file('owner') }) },
].filter((c) => c.name.includes(only));

/** Starts AEGIS on a folder, on a port chosen by the system. */
async function serve(dir) {
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server.js')], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AEGIS_IGNORE_DOTENV: '1', AEGIS_HOME: dir, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: '0',
    SEED_DEMO_DATA: 'true', DEMO_SHOWCASE: 'true', ENABLE_LIVE_FETCH: 'false', ENABLE_SCHEDULER: 'false', ENABLE_LLM: 'false', DB_PATH: path.join(dir, 'aegis.db'), OBSIDIAN_VAULT_PATH: path.join(dir, 'vault'), VAULT_BACKUP_DIR: path.join(dir, 'backups'),
    VAULT_GIT_BACKUP: 'off', VAULT_AUTO_RELOCATE: 'false', VAULT_WATCH: 'false', OBSIDIAN_CONFIG_PATH: 'off', DEFAULT_ADMIN_API_KEY: owner, SESSION_SECRET: 's'.repeat(40), PROVIDER_SECRETS_KEY: crypto.randomBytes(32).toString('hex'), SITE_URL: '', ALLOWED_HOSTS: '', TRUST_PROXY: '' } });
  running.add(child); let log = ''; child.once('exit', () => running.delete(child));
  const port = await new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error(`AEGIS did not start in 60 s\n${log.slice(-2000)}`)), 60_000);
    const read = (chunk) => { log += chunk; const found = /AEGIS started on http:\/\/127\.0\.0\.1:(\d+)/.exec(log); if (found) { clearTimeout(late); resolve(found[1]); } };
    child.stdout.on('data', read); child.stderr.on('data', read); child.once('exit', (code) => { clearTimeout(late); reject(new Error(`AEGIS stopped (${code})\n${log.slice(-2000)}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 60_000; ; await new Promise((r) => { setTimeout(r, 100); })) {
    if ((await (await fetch(`${base}/health`)).json()).bootstrap === 'ready') break;
    if (Date.now() > end) throw new Error('AEGIS did not finish its initialization in 60 s');
  }
  return { base, log: () => log, stop: () => new Promise((resolve) => { if (child.exitCode !== null) { resolve(); return; } child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); }) };
}

/** The demo is computed once, then copied. */
async function prepare() {
  const dir = path.join(work, 'demo'); fs.mkdirSync(dir); const server = await serve(dir); const keys = { owner };
  for (const role of ['analyst', 'viewer']) {
    const res = await fetch(`${server.base}/api/v1/admin/api-keys`, { method: 'POST', headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: role, role }) });
    keys[role] = (await res.json()).api_key.key;
  }
  await server.stop(); for (const [name, key] of Object.entries(keys)) fs.writeFileSync(path.join(work, `${name}.key`), key, { mode: 0o600 });
  return { dir, keys };
}

async function run(check, demo, round) {
  const started = Date.now(); const dir = fs.mkdtempSync(path.join(work, 'run-')); fs.cpSync(demo.dir, dir, { recursive: true });
  if (check.prepare) { const db = new DatabaseSync(path.join(dir, 'aegis.db')); try { check.prepare(db); } finally { db.close(); } }
  const server = await serve(dir);
  const context = { base: server.base, keys: demo.keys, file: (name) => path.join(work, `${name}.key`) }; let text = '';
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tests/browser', check.file), ...(check.args?.(context) || [])], { cwd: ROOT, env: { ...process.env, BROWSER_OUTPUT_DIR: output, ...check.env(context) }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child); const add = (chunk) => { text += chunk; }; child.stdout.on('data', add); child.stderr.on('data', add);
    const late = setTimeout(() => { text += `\nStopped after ${LIMIT_MS / 1000} s`; child.kill('SIGKILL'); }, LIMIT_MS); child.once('exit', (c) => { clearTimeout(late); running.delete(child); resolve(c ?? 1); });
  });
  await server.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  console.log(`${code ? 'FAILED' : 'ok    '} ${check.name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  if (code) { const file = path.join(output, `${check.name.replaceAll(' ', '-')}-${round}.log`); fs.writeFileSync(file, `${text}\n--- AEGIS ---\n${server.log()}`); console.log(text.trim().slice(-3500)); }
  return code === 0;
}

let failed = 0;
try {
  if (!CHECKS.length) throw new Error(`No check is called "${only}".`);
  const demo = await prepare();
  for (let round = 1; round <= repeat; round += 1) {
    const queue = [...CHECKS]; const started = Date.now(); let bad = 0;
    await Promise.all(Array.from({ length: parallel }, async () => { for (let check = queue.shift(); check; check = queue.shift()) if (!(await run(check, demo, round))) bad += 1; }));
    failed += bad; console.log(`Round ${round}/${repeat}: ${CHECKS.length - bad}/${CHECKS.length} checks passed in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
} finally {
  for (const child of running) child.kill('SIGKILL');
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
if (failed) process.exitCode = 1;
