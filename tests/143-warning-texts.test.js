import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { I18N_CATALOG } from '../src/web/i18n.js';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('Decisions: every warning of an analysis module has a text in English and in French', () => {
  const code = read('src/engine/intelligence/modules.js') + read('src/engine/intelligence/contract.js');
  const reasons = [...code.matchAll(/(?:unavailable|invalid)\(([^)]*)\)/g)].flatMap(([, args]) => [...args.matchAll(/'([a-z_]+)'/g)]);
  const lists = [...code.matchAll(/warnings:(.*)/g)].flatMap(([, value]) => [...value.matchAll(/\['([a-z_]+)'\]/g)]);
  const found = new Set([...reasons, ...lists].map((m) => m[1]));
  assert.ok(found.size >= 25, `${found.size} codes`); found.add('module_error');
  for (const [locale, texts] of Object.entries(I18N_CATALOG)) assert.deepEqual([...found].filter((id) => !texts[`warning.${id}`]), [], locale);
  assert.match(read('src/web/client/16-decisions.js'), /w\.split\(':'\)/, 'module_error:TypeError is a code followed by a detail');
});
