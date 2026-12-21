import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assembleClient } from '../scripts/build-client.js';

test('Client SPA : le fichier servi est exactement l’assemblage des fragments, dans l’ordre', () => {
  const { text, parts } = assembleClient();
  assert.equal(fs.readFileSync('src/web/appClient.js', 'utf8'), text, 'lancer npm run build:client');
  assert.ok(parts.length >= 10);
  assert.deepEqual([...parts].sort(), parts);
  assert.match(text, /^\/\* Terminal web Méridien/);
  assert.ok(text.endsWith('})();\n'));
  for (const name of parts) assert.ok(text.includes(`// ===== src/web/client/${name} =====`), name);
  assert.ok(text.indexOf('src/web/client/00-core.js') < text.indexOf('src/web/client/95-navigation.js'));
});

test('Client SPA : fragment sans saut de ligne final refusé, dérive détectée par --check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-client-'));
  try {
    fs.writeFileSync(path.join(dir, '00-a.js'), 'const a = 1;');
    assert.throws(() => assembleClient(dir), /saut de ligne final/);
    fs.writeFileSync(path.join(dir, '00-a.js'), 'const a = 1;\n');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignoré');
    assert.deepEqual(assembleClient(dir).parts, ['00-a.js']);
    assert.throws(() => assembleClient(path.join(dir, 'vide-inexistant')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.match(execFileSync(process.execPath, ['scripts/build-client.js', '--check'], { encoding: 'utf8' }), /à jour/);
});
