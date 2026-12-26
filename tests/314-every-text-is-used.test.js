/** A text of the interface that nothing shows any more is translated, checked and downloaded for nothing: 37 had stayed behind the pages that they belonged to. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGE_CATALOG } from '../src/web/i18n.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The program without the dictionaries, and without the file assembled from the fragments. */
const program = ['src', 'desktop'].flatMap((folder) => fs.readdirSync(path.join(ROOT, folder), { recursive: true }).map((rel) => path.join(folder, String(rel))))
  .filter((rel) => /\.(?:js|cjs|mjs)$/.test(rel) && !rel.includes('node_modules') && !/^(?:appClient|i18n|i18nAegis|storedTexts)\.js$/.test(path.basename(rel))).map((rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')).join('\n');

test('Every text of the interface is shown somewhere', () => {
  const whole = new Set([...program.matchAll(/['"`]([a-zA-Z][\w.-]*)['"`]/g)].map(([, key]) => key));
  // `alerts.kind.${kind}` or 'alerts.kind.' + kind: every key that starts so.
  const starts = [...new Set([...program.matchAll(/`([a-zA-Z][\w-]*\.[\w.-]*)\$\{/g), ...program.matchAll(/['"]([a-zA-Z][\w-]*\.[\w.-]*)['"]\s*\+/g)].map(([, start]) => start))];
  const keys = Object.keys(PAGE_CATALOG.en).filter((key) => !key.startsWith('value.')); assert.ok(keys.length > 2000 && starts.length > 20, `${keys.length} texts, ${starts.length} families`);
  assert.deepEqual(keys.filter((key) => !whole.has(key) && !starts.some((start) => key.startsWith(start))), []);
});
