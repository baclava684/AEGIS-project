import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { config } from '../src/config.js';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { freshDb } from './helpers/market-fixture.js';

/** The ECB takes 6 to 29 seconds for an answer it has not kept ready: with the time given to a price (8 seconds), it was given up. */
test('A slow ECB is waited for, longer than a price', async (t) => {
  const db = freshDb(); t.after(() => db.close()); const { answers } = JSON.parse(fs.readFileSync(new URL('./fixtures/live/ecb-rates.json', import.meta.url), 'utf8')); let asked = 0;
  const slow = (url, { signal } = {}) => new Promise((resolve, reject) => {
    asked += 1; const answer = answers.find((a) => a.url === String(url)); const timer = setTimeout(() => resolve(new Response(answer.body, { status: 200, headers: { 'content-type': answer.type } })), 120);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
  });
  const items = await createLiveAdapters({ db, config: { ...config, enableLiveFetch: true, liveFetchTimeoutMs: 40 }, fetchImpl: slow }).macro_ecb();
  assert.equal(items.length, 6); assert.deepEqual(items.failed_series, []); assert.equal(asked, 6, 'none of them is asked twice');
});
