import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const core = fs.readFileSync(new URL('../src/web/client/00-core.js', import.meta.url), 'utf8');
const part = (start, end) => core.slice(core.indexOf(start), core.indexOf(end));
/** The functions of the page, taken from its own file: the client is one closure and exports nothing. */
const load = (locale) => new Function('locale', `const esc = String;\n${part('  const isDay = ', '  const num = ')}\nreturn { dateFr, dateTimeFr };`)(locale);

function inTimeZone(zone, run) {
  const before = process.env.TZ; process.env.TZ = zone;
  try { run(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

test('A day is the same day for every reader', () => {
  for (const zone of ['Pacific/Honolulu', 'America/New_York', 'UTC', 'Europe/Paris', 'Asia/Tokyo', 'Pacific/Kiritimati']) inTimeZone(zone, () => {
    const { dateFr } = load('en');
    assert.deepEqual(['2026-12-22', '2026-01-01', '2024-02-29'].map(dateFr), ['Dec 22, 2026', 'Jan 1, 2026', 'Feb 29, 2024'], zone);
    assert.equal(load('fr-FR').dateFr('2026-01-01'), '1 janv. 2026', zone);
  });
});

test('An instant is still written in the time zone of the reader', () => {
  const instant = '2026-12-22T02:30:00.000Z';
  inTimeZone('America/New_York', () => { assert.equal(load('en').dateFr(instant), 'Dec 21, 2026'); assert.match(load('en').dateTimeFr(instant), /^12\/21\/26, 9:30/); });
  inTimeZone('Europe/Paris', () => { assert.equal(load('en').dateFr(instant), 'Dec 22, 2026'); assert.match(load('en').dateTimeFr(instant), /^12\/22\/26, 3:30/); });
});

test('No time is invented for a day, and unreadable or missing dates do not change', () => {
  inTimeZone('Europe/Paris', () => {
    const { dateFr, dateTimeFr } = load('en');
    assert.equal(dateTimeFr('2026-12-22'), 'Dec 22, 2026');
    assert.deepEqual([dateFr(null), dateTimeFr(''), dateFr('unknown date'), dateTimeFr('unknown date')], [null, null, 'unknown da', 'unknown date']);
  });
});
