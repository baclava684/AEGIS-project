#!/usr/bin/env node
/**
 * Records again the real answers that tests/279 replays: `node scripts/record-sources.js [name…]`, all of them without a name. Free sources only, no key, no personal data.
 * To do when a source changes its format (the weekly `npm run check:sources` says so): record, read the difference, then adapt the connector and the expected values.
 */
const { RECORDINGS, record } = await import('../tests/helpers/recorded-answers.js');

const names = process.argv.slice(2);
const unknown = names.filter((name) => !Object.hasOwn(RECORDINGS, name));
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(', ')}. Known: ${Object.keys(RECORDINGS).join(', ')}.`);
  process.exit(2);
}
let failed = 0;
for (const name of names.length ? names : Object.keys(RECORDINGS)) {
  try { console.log(`${name}: ${await record(name)} answer(s)`); } catch (err) { failed += 1; console.error(`${name}: ${err.message}`); }
}
process.exit(failed ? 1 : 0);
