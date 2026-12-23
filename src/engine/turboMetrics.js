// Turbo metrics — wave 2 formatting helpers for the fast cache.
// Pure functions only: turn raw cache counters into a human report and
// a stable "speedup" number that benchmarks can print verbatim.
import { cacheKey } from './fastCache.js';

export function hitRatePercent(stats) {
  return `${(stats.hitRate * 100).toFixed(1)}%`;
}

export function formatTurboReport(cache, label = 'fast-cache') {
  const s = cache.stats();
  return [
    `${label}: size=${s.size}/${s.maxEntries}`,
    `hits=${s.hits} misses=${s.misses} evictions=${s.evictions}`,
    `hit-rate=${hitRatePercent(s)}`,
  ].join(' | ');
}

export function speedupLabel(naiveMs, cachedMs) {
  const factor = naiveMs / Math.max(cachedMs, 0.01);
  return `x${factor.toFixed(1)}`;
}

export function turboKey(symbol, horizonDays, stamp) {
  return cacheKey(symbol, `${horizonDays}d`, stamp ?? 'live');
}
