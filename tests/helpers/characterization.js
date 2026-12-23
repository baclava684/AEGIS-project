/**
 * Characterization: the exact outputs of a function, recorded before it is reorganized, then compared after.
 *
 * tests/fixtures/characterization/<name>.json keeps one line per case: a short readable summary and a digest of the complete output.
 * Same output, same digest; numbers are compared to 9 significant digits, because the last bits depend on the processor.
 *
 *   CHARACTERIZATION_DIR=/tmp/after  writes the complete outputs: run it on two versions, then compare the two folders;
 *   CHARACTERIZATION_UPDATE=1        records the current outputs. Only for a change of behaviour that is wanted and explained.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FOLDER = path.resolve(import.meta.dirname, '../fixtures/characterization');

const rounded = (key, value) => (typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(9)) : value);
/** Text of an output. The order of the keys is part of it: the API returns them in that order. */
export const outputText = (value) => JSON.stringify(value, rounded, 1);
export const digest = (value) => crypto.createHash('sha256').update(typeof value === 'string' ? value : outputText(value)).digest('hex').slice(0, 24);

/** `cases`: [{ name, summary, output }]. */
export function compareWithRecord(record, cases) {
  const actual = Object.fromEntries(cases.map(({ name, summary, output }) => [name, `${summary} | ${digest(output)}`]));
  assert.equal(Object.keys(actual).length, cases.length, 'each case has its own name');
  if (process.env.CHARACTERIZATION_DIR) {
    const dir = path.join(process.env.CHARACTERIZATION_DIR, record); fs.mkdirSync(dir, { recursive: true });
    for (const { name, output } of cases) fs.writeFileSync(path.join(dir, `${name.replace(/[^\w.-]+/g, '_')}.json`), outputText(output));
  }
  const file = path.join(FOLDER, `${record}.json`);
  if (process.env.CHARACTERIZATION_UPDATE === '1') fs.writeFileSync(file, `${JSON.stringify(actual, null, 1)}\n`);
  assert.deepEqual(actual, JSON.parse(fs.readFileSync(file, 'utf8')), `${record}: an output changed. See tests/helpers/characterization.js to display the difference.`);
}
