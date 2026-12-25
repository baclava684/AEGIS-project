import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { messagesFor } from '../src/web/i18n.js';

/**
 * Optional columns of a real base were emptied at random and every page read: a macro figure showed "null". The function that writes the numbers gave `null` for an unknown one, and each
 * caller had to think of it.
 */
const folder = new URL('../src/web/client/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, folder), 'utf8');
/** One declaration of a fragment, run apart. */
function extract(source, name, context) {
  const start = source.indexOf(`  const ${name} = `); assert.ok(start > 0, name);
  return new Function(...Object.keys(context), `${source.slice(start, source.indexOf(';\n', start) + 1)} return ${name};`)(...Object.values(context));
}

test('An unknown number is a dash, never "null", and a zero stays a zero', () => {
  const [fr, en] = ['fr-FR', 'en'].map((locale) => extract(read('00-core.js'), 'fmt', { locale, t: (key) => messagesFor(locale)[key] }));
  for (const unknown of [null, undefined, NaN, 'abc']) assert.deepEqual([fr(unknown), en(unknown, 0)], ['—', '—']);
  assert.deepEqual([en(0), en(0, 0), en(1234.567), en('12.5', 1), en(-3)], ['0.00', '0', '1,234.57', '12.5', '-3.00']);
  assert.equal(fr(1234.5).replace(/\s/g, ' '), '1 234,50');
});

test('No page waits for null from the number function any more: another text for an unknown value is chosen before', () => {
  for (const name of fs.readdirSync(folder)) assert.doesNotMatch(read(name), /\bfmt\([^()]*\) *\?\?/, name);
});

test('What a forecast was calibrated on is said in words, in both languages', () => {
  const source = read('30-forecasts-strategies.js');
  const scopes = extract(source, 'CALIBRATION_SCOPES', {});
  for (const locale of ['fr-FR', 'en']) {
    const text = extract(source, 'calibrationText', { CALIBRATION_SCOPES: scopes, t: (key) => messagesFor(locale)[key], esc: (value) => `<${value}>` });
    for (const scope of ['ticker_horizon', 'regime', 'global']) for (const full of [scope, `${scope}+walk_forward_universe`]) assert.doesNotMatch(text(full), /undefined|_|</, full);
    assert.deepEqual([text(null), text('older+global').startsWith('<older>, ')], ['—', true], 'a name that is not known is shown escaped');
  }
});
