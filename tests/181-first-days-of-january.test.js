import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchHouseClerkCatalog } from '../src/ingestion/houseClerk.js';
import { fetchUsTreasuryYields } from '../src/ingestion/macroUsTreasury.js';
import { latestYearlyFile } from '../src/ingestion/yearlyFile.js';

const HEADER = 'Date,"1 Mo","2 Yr","10 Yr"';
const treasury = (files) => {
  const asked = [];
  const fetchImpl = async (url) => { const year = /csv\/(\d{4})\//.exec(String(url))[1]; asked.push(year); return files[year] === undefined ? new Response('', { status: 404 }) : new Response(files[year], { status: 200 }); };
  return { asked, read: async (now) => (await fetchUsTreasuryYields({ fetchImpl, now: new Date(now) })).filter((r) => r.id.includes('_10y_')).map((r) => r.period) };
};
const december = `${HEADER}\n12/31/2026,3.6,3.5,4.1\n12/30/2026,3.6,3.5,4.2`;

test('US Treasury: until the first rate of January, the rates are those of December', async () => {
  // Header only, empty answer or missing file: the three forms of a year that has not started.
  for (const files of [{ 2026: december, 2027: HEADER }, { 2026: december, 2027: '' }, { 2026: december }]) {
    const source = treasury(files);
    assert.deepEqual(await source.read('2027-01-02T10:00:00Z'), ['2026-12-30', '2026-12-31']);
    assert.deepEqual(source.asked, ['2027', '2026']);
  }
});

test('US Treasury: from the first rate on, and during the rest of the year, one file is enough', async () => {
  const files = { 2026: december, 2027: `${HEADER}\n01/04/2027,3.6,3.5,4.3` };
  const january = treasury(files); assert.deepEqual([await january.read('2027-01-05T10:00:00Z'), january.asked], [['2027-01-04'], ['2027']]);
  const december2026 = treasury(files); assert.deepEqual([await december2026.read('2026-12-31T23:00:00Z'), december2026.asked], [['2026-12-30', '2026-12-31'], ['2026']]);
  // Out of January, a missing file is a failure, not a reason to show old rates.
  const june = treasury({ 2026: december }); await assert.rejects(june.read('2027-06-01T10:00:00Z')); assert.deepEqual(june.asked, ['2027']);
});

test('US House: the register of the year before is read while the new one does not exist', async () => {
  const asked = [];
  const fetchImpl = async (url) => { asked.push(/(\d{4})FD/.exec(String(url))[1]); return new Response('', { status: 404 }); };
  await assert.rejects(fetchHouseClerkCatalog({ fetchImpl, now: new Date('2027-01-02T10:00:00Z') }), /HTTP 404 from House Clerk \(2027\)/);
  assert.deepEqual(asked, ['2027', '2026']);
});

test('Yearly file: when both fail, the error is the one of the current year', async () => {
  const now = new Date('2027-01-02T10:00:00Z'); const isEmpty = (rows) => !rows.length;
  await assert.rejects(latestYearlyFile(async (year) => { throw new Error(`down ${year}`); }, { now, isEmpty }), /down 2027/);
  assert.deepEqual(await latestYearlyFile(async (year) => { if (year === 2027) return []; throw new Error('down'); }, { now, isEmpty }), [], 'an empty new year is not a failure');
});
