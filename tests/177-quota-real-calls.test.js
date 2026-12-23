import test from 'node:test';
import assert from 'node:assert/strict';
import { conditionalFetchText } from '../src/ingestion/httpCache.js';
import { fetchFredMacroSeries, FRED_CORE_SERIES } from '../src/ingestion/macroFred.js';
import { PROVIDER_QUOTA_LIMITS } from '../src/ingestion/providerQuota.js';
import { freshDb } from './helpers/market-fixture.js';

const at = (time) => () => new Date(`2026-12-23T${time}Z`);
const used = (db, id, kind) => db.prepare('SELECT COALESCE(SUM(request_count), 0) AS n FROM provider_usage WHERE provider_id = ? AND bucket_kind = ?').get(id, kind).n;

test('FRED: one collection obtains every series, and the next one costs nothing', async () => {
  // Five calls per minute were allowed for twelve series in a row: the last seven were never collected, on any day.
  const db = freshDb(); let calls = 0;
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const fetchImpl = async (url) => { calls += 1; return new Response(`observation_date,${new URL(url).searchParams.get('id')}\n${day},4.2\n`, { status: 200 }); };
  for (const round of ['first', 'second']) {
    const items = await fetchFredMacroSeries({ db, fetchImpl });
    assert.deepEqual([round, items.failed_series, items.length, calls], [round, [], FRED_CORE_SERIES.length, FRED_CORE_SERIES.length]);
  }
  assert.equal(used(db, 'fred', 'day'), FRED_CORE_SERIES.length);
  assert.ok(PROVIDER_QUOTA_LIMITS.fred.minute >= FRED_CORE_SERIES.length, 'a new series must fit in the quota of a minute');
  db.close();
});

test('An answer read from the cache is not a call, and a refused call never goes out', async () => {
  const db = freshDb(); let calls = 0;
  const get = (n, now) => conditionalFetchText({ db, providerId: 'eurostat', url: `https://example.org/${n}`, ttlMs: 3_600_000, quota: true, now, fetchImpl: async () => { calls += 1; return new Response('ok', { status: 200 }); } });
  for (let i = 0; i < 30; i += 1) await get(1, at('10:00:00'));
  assert.deepEqual([calls, used(db, 'eurostat', 'minute')], [1, 1]);
  for (const n of [2, 3, 4, 5]) await get(n, at('10:00:10'));
  await assert.rejects(get(6, at('10:00:20')), { code: 'PROVIDER_QUOTA_EXCEEDED' });
  assert.equal((await get(1, at('10:00:30'))).fromCache, true, 'the cache still answers when the quota is spent');
  assert.equal(calls, 5);
  // The next minute, the call goes out.
  await get(6, at('10:01:00'));
  assert.equal(calls, 6);
  db.close();
});

test('Two simultaneous requests for the same address count once', async () => {
  const db = freshDb(); let calls = 0;
  const get = () => conditionalFetchText({ db, providerId: 'eurostat', url: 'https://example.org/same', ttlMs: 3_600_000, quota: true, now: at('10:00:00'), fetchImpl: async () => { calls += 1; return new Response('ok', { status: 200 }); } });
  await Promise.all([get(), get(), get()]);
  assert.deepEqual([calls, used(db, 'eurostat', 'minute')], [1, 1]);
  db.close();
});
