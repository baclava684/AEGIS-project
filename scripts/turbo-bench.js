// Turbo micro-benchmark — `node scripts/turbo-bench.js`
// Compares naive recomputation vs the fast cache on synthetic hot-path work.
import { createFastCache } from '../src/engine/fastCache.js';

function expensiveFeatures(symbol) {
  let acc = 0;
  for (let i = 0; i < 2000; i += 1) acc += Math.sin(i + symbol.length) * Math.cos(i);
  return { symbol, score: acc };
}

const N = 20000;
const SYMBOLS = Array.from({ length: 64 }, (_, i) => `AEGIS${i}`);

function bench(label, fn) {
  const start = performance.now();
  const out = fn();
  const ms = performance.now() - start;
  console.log(`${label.padEnd(28)} ${ms.toFixed(1).padStart(8)} ms  (${out} ops)`);
  return ms;
}

const naiveMs = bench('naive recompute', () => {
  let total = 0;
  for (let i = 0; i < N; i += 1) total += expensiveFeatures(SYMBOLS[i % SYMBOLS.length]).score;
  return N;
});

const cache = createFastCache({ maxEntries: 4096 });
const cachedMs = bench('fast cache memoize', () => {
  let total = 0;
  for (let i = 0; i < N; i += 1) {
    const s = SYMBOLS[i % SYMBOLS.length];
    total += cache.memoize(s, () => expensiveFeatures(s)).score;
  }
  return N;
});

console.log(`cache stats: ${JSON.stringify(cache.stats())}`);
console.log(`speedup: x${(naiveMs / Math.max(cachedMs, 0.01)).toFixed(1)}`);
