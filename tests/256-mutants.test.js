import test from 'node:test';
import assert from 'node:assert/strict';
import { mutantsOf } from '../scripts/check-mutants.js';

test('Errors tried on a file: operators, numbers, conditions and roundings, never a text', () => {
  const changed = (source) => mutantsOf(source).map(({ start, end, text }) => source.slice(0, start) + text + source.slice(end));
  assert.deepEqual(changed('a = b >= 0.5;'), ['a = b > 0.5;', 'a = b >= 0.55;']);
  assert.deepEqual(changed('a = b + c;'), ['a = b - c;']);
  assert.deepEqual(changed("a = 'x' + b + `y`;"), [], 'a sentence is not a sum');
  assert.deepEqual(changed('if (a && !b) c();'), ['if (!(a && !b)) c();', 'if (a || !b) c();', 'if (a && b) c();']);
  assert.deepEqual(changed('a = Math.min(b, 2) ? true : c;'), ['a = !(Math.min(b, 2)) ? true : c;', 'a = Math.max(b, 2) ? true : c;', 'a = Math.min(b, 3) ? true : c;', 'a = Math.min(b, 2) ? false : c;']);
  assert.deepEqual(mutantsOf('a();\nb = 1 / c;').map((mutant) => [mutant.line, mutant.before, mutant.text]), [[2, '1', '2'], [2, '/', '*']]);
});
