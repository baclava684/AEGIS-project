/** Numbers of the pages: prices of any size, limits as they were set, and what the direct access finds first. The functions are read from the fragments of the client. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

/** Runs the lines of a fragment that go from one text to another (excluded), and returns the named functions. */
function lines(fragment, from, to, names, given = {}) {
  const text = fs.readFileSync(new URL(`../src/web/client/${fragment}`, import.meta.url), 'utf8'); const start = text.indexOf(from); const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${fragment}: ${from}`); return vm.runInNewContext(`${text.slice(start, end)}\n({ ${names.join(', ')} })`, { ...given });
}
const fmt = (n, d = 2) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : new Intl.NumberFormat('en', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n)));

test('a price keeps the decimals it has, and those of a share of a few thousandths', () => {
  const { price, priceDigits } = lines('00-core.js', '  const priceDigits =', '  /** Amount for one share', ['price', 'priceDigits'], { fmt });
  const shown = { 210.2: '210.20', 1234.5: '1,234.50', 190.875: '190.875', 4.1235: '4.1235', 101.234567: '101.2346', 1: '1.00', 0.98: '0.98', 0.0116: '0.0116', 0.0008: '0.0008', 0.0003: '0.0003', 0.000025: '0.000025', 0: '0.00', '-0.0116': '-0.0116' };
  for (const [value, text] of Object.entries(shown)) assert.equal(price(Number(value)), text, value);
  // The providers send 32-bit numbers: 1.590000033 is 1.59.
  for (const value of [1.59, 210.2, 0.0116, 0.0008, 0.0003, 27.35, 0.98]) assert.equal(price(Math.fround(value)), price(value), String(value));
  assert.equal(price('12.5'), '12.50'); for (const none of [null, undefined, 'x']) assert.equal(price(none), '—');
  assert.deepEqual([150, 1, 0.99, 0.01, 0.0099, 0.0003, 0, -0.5].map(priceDigits), [2, 2, 4, 4, 6, 6, 2, 4]);
});

test('a limit is shown as it was set, and positions are counted', () => {
  const { againstLimit } = lines('14-command.js', '  const againstLimit =', '  function limitBars', ['againstLimit'], { fmt, val: fmt });
  assert.equal(againstLimit('position_size', 11.24, 7.5), '11.2 / 7.5 %'); assert.equal(againstLimit('position_size', 11.24, 8), '11.2 / 8 %'); assert.equal(againstLimit('liquidity', 0.31, 0.25), '0.3 / 0.25 %');
  assert.equal(againstLimit('position_count', 8, 20), '8 / 20'); assert.equal(againstLimit('order_rate', 3, 40), '3 / 40'); assert.equal(againstLimit('drawdown', null, 15), '— / 15 %');
});

test('the direct access puts the code first, then the names that begin so', () => {
  const { rankOf } = lines('95-navigation.js', '  const rankOf =', '  function openFinder', ['rankOf']); const rank = (ticker, name, q) => rankOf({ search: [ticker, name] }, q);
  assert.equal(rank('air.pa', 'airbus se', 'air'), 0); assert.equal(rank('air.pa', 'airbus se', 'air.pa'), 0); assert.equal(rank('air.pa', 'airbus se', 'airbus'), 1); assert.equal(rank('ai.pa', 'air liquide', 'air'), 1);
  assert.equal(rank('airt.pa', 'tour eiffel', 'air'), 2); assert.equal(rank('mc.pa', 'lvmh moet hennessy', 'hennessy'), 3); assert.equal(rank('mc.pa', 'lvmh moet hennessy', 'airbus'), 4);
});
