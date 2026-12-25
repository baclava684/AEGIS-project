import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * An action ends seconds after it was asked for. A page that then drew itself again came back on the screen of a person who had gone elsewhere, under the address of the other page (found on
 * 25 December 2026 on 11 pages). `tests/browser/leaving.cjs` checks it in a browser; this one catches the next page that forgets it.
 */
test('After an action, a page is only drawn again through drawAgain()', () => {
  const folder = new URL('../src/web/client/', import.meta.url); const found = [];
  /** Readings that follow each other: what arrives late is already thrown away by `api()`. */
  const allowed = [/^14-command\.js: if \(arrived .*await renderDashboard\(\)/, /^72-operations\.js: .*card\.isConnected\) await renderOperations\(/, /^70-admin\.js: await \(window\.location\.pathname === '\/admin' \? renderAdmin\(\) : navigate\('\/admin'\)\)/];
  for (const file of fs.readdirSync(folder).sort()) for (const line of fs.readFileSync(new URL(file, folder), 'utf8').split('\n')) {
    if (!/await \(?.*\brender[A-Z]\w*\(/.test(line)) continue;
    const text = `${file}: ${line.slice(line.search(/(if \(.*)?await /)).trim()}`; if (!allowed.some((rule) => rule.test(text))) found.push(text.slice(0, 160));
  }
  assert.deepEqual(found, [], 'use `const again = drawAgain(renderPage)`, then `await again()` (00-core.js)');
  const drawn = fs.readdirSync(folder).flatMap((file) => [...fs.readFileSync(new URL(file, folder), 'utf8').matchAll(/drawAgain\((render\w+)\)/g)].map((m) => m[1]));
  assert.ok(new Set(drawn).size >= 11, `${new Set(drawn).size} pages`);
});
