import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));

async function makeExecutable(filePath, source) {
  await writeFile(filePath, source, { mode: 0o755 });
}

async function runLauncher(env) {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', ['scripts/meridien-desktop.sh'], {
      cwd: ROOT_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function readArgumentsWhenReady(filePath) {
  let lastError;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const content = await readFile(filePath, 'utf8');
      if (content.trim()) return content.trim().split('\n');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      lastError = error;
    }
    await delay(20);
  }
  throw lastError ?? new Error('Le faux navigateur n’a reçu aucun argument.');
}

test('le lanceur Unix utilise un profil dédié pour ouvrir le plein écran sans mode kiosque', {
  skip: process.platform === 'win32',
}, async t => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'meridien-desktop-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));

  const binDir = path.join(tempDir, 'bin');
  const browserPath = path.join(binDir, 'custom-chromium');
  const argsPath = path.join(tempDir, 'browser-args.txt');
  const profilePath = path.join(tempDir, 'profil navigateur');
  await mkdir(binDir);
  await makeExecutable(path.join(binDir, 'curl'), '#!/bin/sh\nexit 0\n');
  await makeExecutable(browserPath, '#!/bin/sh\nprintf "%s\\n" "$@" > "$MERIDIEN_TEST_ARGS_FILE"\n');

  const result = await runLauncher({
    ...process.env,
    PATH: `${binDir}:/usr/local/bin:/usr/bin:/bin`,
    PORT: '3211',
    MERIDIEN_BROWSER: browserPath,
    MERIDIEN_BROWSER_PROFILE: profilePath,
    MERIDIEN_TEST_ARGS_FILE: argsPath,
  });

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.equal(result.signal, null);
  assert.deepEqual(await readArgumentsWhenReady(argsPath), [
    `--user-data-dir=${profilePath}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--start-maximized',
    '--start-fullscreen',
    '--new-window',
    'http://localhost:3211/',
  ]);
  assert.equal((await stat(profilePath)).isDirectory(), true);
});

test('le lanceur Windows conserve le plein écran standard et son repli par défaut', async () => {
  const launcher = await readFile(path.join(ROOT_DIR, 'assets/desktop/Meridien.bat'), 'utf8');
  assert.match(launcher, /start "" "%BROWSER%" "--user-data-dir=%BROWSER_PROFILE%" --no-first-run --no-default-browser-check --start-maximized --start-fullscreen --new-window "%URL%"/);
  assert.match(launcher, /else \(\r?\n\s*start "" "%URL%"/);
  assert.doesNotMatch(launcher, /^\s*start .*--kiosk/m);
});
