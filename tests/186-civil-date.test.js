import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { civilWeekday, isCivilDate } from '../src/civilDate.js';

/** The check that was written ten times, with a `Date`. */
const reference = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const pad = (n, size = 2) => String(n).padStart(size, '0');

test('Same answer as with a Date: every day and every impossible day of 430 years', () => {
  let real = 0;
  for (const [from, to] of [[0, 4], [1599, 1601], [1890, 2310], [9998, 9999]]) for (let year = from; year <= to; year += 1) for (let month = 0; month <= 13; month += 1) for (let day = 0; day <= 32; day += 1) {
    const value = `${pad(year, 4)}-${pad(month)}-${pad(day)}`; const expected = reference(value);
    if (isCivilDate(value) !== expected) assert.fail(value);
    if (expected) { real += 1; if (civilWeekday(value) !== new Date(`${value}T00:00:00Z`).getUTCDay()) assert.fail(`weekday of ${value}`); }
  }
  assert.equal(real, 1_827 + 1_096 + 153_766 + 730, 'days of the four ranges, leap years included');
});

test('Same answer for what is not a date', () => {
  const others = [null, undefined, 20240315, new Date(), {}, [], '', '2024-3-15', '2024-03-15T00:00:00Z', ' 2024-03-15', '2024-03-15\n', '2024/03/15', '+024-03-15', '-024-03-15', '20 4-03-15', '2024-0x-15', '2024-99-99', '٢٠٢٤-٠٣-١٥', '２０２４-03-15', '2024-03-1e', '1e10-03-15', 'abcd-ef-gh', '2024-02-30', '2023-02-29', '1900-02-29', '2000-02-29'];
  for (const value of others) assert.equal(isCivilDate(value), reference(value), String(value));
  let seed = 7; const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const alphabet = '0123456789-/: Tx+';
  for (let i = 0; i < 200_000; i += 1) {
    const text = [...'2024-02-28']; text[random(10)] = alphabet[random(alphabet.length)]; text[random(10)] = alphabet[random(alphabet.length)]; const value = text.join('');
    if (isCivilDate(value) !== reference(value)) assert.fail(value);
  }
});

test('The check is written once in the server code', () => {
  const files = fs.readdirSync(new URL('../src', import.meta.url), { recursive: true }).filter((file) => file.endsWith('.js') && !file.startsWith('web'));
  const copies = files.filter((file) => /function \w*[cC]ivilDate\(/.test(fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')));
  assert.deepEqual(copies, ['civilDate.js']);
});
