import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFastCache, cacheKey } from '../src/engine/fastCache.js';

test('fast cache: set/get, LRU eviction, TTL and memoize', () => {
  const cache = createFastCache({ maxEntries: 2 });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // a becomes most-recently-used
  cache.set('c', 3); // evicts b (least recently used)
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.memoize('c', () => 99), 3);
  assert.equal(cache.memoize('d', () => 4), 4);
  const stats = cache.stats();
  assert.ok(stats.hits >= 2);
  assert.ok(stats.evictions >= 1);
  assert.equal(cacheKey('AAPL', 30, null), 'AAPL:30:');
});

test('fast cache: expired entries are misses', () => {
  let clock = 1000;
  const cache = createFastCache({ ttlMs: 50, now: () => clock });
  cache.set('x', 42);
  clock = 1049;
  assert.equal(cache.get('x'), 42);
  clock = 1051;
  assert.equal(cache.get('x'), undefined);
});
