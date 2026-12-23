import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFastCache } from '../src/engine/fastCache.js';
import {
  formatTurboReport, hitRatePercent, speedupLabel, turboKey,
} from '../src/engine/turboMetrics.js';

test('turbo metrics: report, hit-rate, speedup label, key', () => {
  const cache = createFastCache({ maxEntries: 4 });
  cache.memoize('AAPL:30d:live', () => 1);
  cache.memoize('AAPL:30d:live', () => 2); // hit: factory skipped
  assert.match(formatTurboReport(cache), /hit-rate=50\.0%/);
  assert.equal(hitRatePercent({ hitRate: 0.997 }), '99.7%');
  assert.equal(speedupLabel(1114, 10), 'x111.4');
  assert.equal(turboKey('AAPL', 30), 'AAPL:30d:live');
});
