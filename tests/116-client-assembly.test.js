import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Linter } from 'eslint';
import { assembleClient, withoutComments } from '../scripts/build-client.js';
import { APP_CSS } from '../src/web/styles.js';

test('Client SPA : le fichier servi est exactement l’assemblage des fragments, dans l’ordre', () => {
  const { text, parts } = assembleClient();
  assert.equal(fs.readFileSync('src/web/appClient.js', 'utf8'), text, 'lancer npm run build:client');
  assert.ok(parts.length >= 10);
  assert.deepEqual([...parts].sort(), parts);
  assert.match(text, /^\/\* AEGIS web terminal/);
  assert.ok(text.endsWith('})();\n'));
  for (const name of parts) assert.ok(text.includes(`// ===== src/web/client/${name} =====`), name);
  assert.ok(text.indexOf('src/web/client/00-core.js') < text.indexOf('src/web/client/95-navigation.js'));
});

test('Client SPA : fragment sans saut de ligne final refusé, dérive détectée par --check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-client-'));
  try {
    fs.writeFileSync(path.join(dir, '00-a.js'), 'const a = 1;');
    assert.throws(() => assembleClient(dir), /trailing newline/);
    fs.writeFileSync(path.join(dir, '00-a.js'), 'const a = 1;\n');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignoré');
    assert.deepEqual(assembleClient(dir).parts, ['00-a.js']);
    assert.throws(() => assembleClient(path.join(dir, 'vide-inexistant')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.match(execFileSync(process.execPath, ['scripts/build-client.js', '--check'], { encoding: 'utf8' }), /up to date/);
});

test('Comments stay in the fragments: what is sent is the same program, symbol by symbol', () => {
  const linter = new Linter(); // a fragment is the inside of a function: it is read as one
  const symbols = (code) => { assert.deepEqual(linter.verify(`(async () => {\n${code}\n})();`, { languageOptions: { ecmaVersion: 'latest', sourceType: 'script' } }), []); return linter.getSourceCode().ast.tokens.map((token) => `${token.type} ${token.value}`); };
  for (const name of fs.readdirSync('src/web/client')) {
    const text = fs.readFileSync(path.join('src/web/client', name), 'utf8'); assert.deepEqual(symbols(withoutComments(text)), symbols(text), name);
  }
  assert.equal(withoutComments("a = 1 // kept\n  * 2;\n/* one\n * two */\nb = `x`; /* kept */\n// gone\n"), "a = 1 // kept\n  * 2;\nb = `x`; /* kept */\n");
  const sent = fs.readFileSync('src/web/appClient.js', 'utf8'); assert.ok(!sent.split('\n').slice(8).some((line) => /^\s*\/\/ (?!=====)/.test(line)), 'no comment line is sent');
  assert.doesNotMatch(APP_CSS, /\/\*/); assert.match(APP_CSS, /\.c-table \{[^}]*\}/);
});
