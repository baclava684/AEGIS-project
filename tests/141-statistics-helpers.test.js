import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { arithmeticMean, mean, median, quantile, quantileLerp, standardDeviation } from '../src/engine/statistics.js';
import * as canonical from '../src/engine/discovery/canonical.js';
import * as research from '../src/engine/research/statistics.js';
import { rng } from './helpers/market-fixture.js';

/**
 * The helpers below were copied in a dozen files. Each frozen copy is compared, bit for bit, with the shared function that replaced it:
 * a study or a decision recomputed today must give the same figures as before (ADR-027).
 */
const REMOVED = {
  mean: (v) => v.reduce((a, b) => a + b, 0) / v.length, // risk/stress, risk/marketFacts, intelligence/modules, intelligence/regime
  meanLoop: (v) => { let s = 0; for (const x of v) s += x; return s / v.length; }, // quant/allocation, research/ossStrategies
  median: (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; }, // six files
  quantile: (values, q) => { const s = [...values].sort((a, b) => a - b); const k = (s.length - 1) * q; const f = Math.floor(k); return s[f] + (s[Math.min(s.length - 1, f + 1)] - s[f]) * (k - f); }, // ossStrategies, factormodel, canonical
  stdev: (v) => { if (v.length < 2) return null; const m = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)); }, // marketSignals, simulation/market, realData
};
function samples() {
  const random = rng(27); const out = [];
  for (let n = 1; n <= 60; n += 1) for (const scale of [1e-6, 0.02, 1, 5e7]) out.push(Array.from({ length: n }, () => (random() - 0.4) * scale));
  return [...out, [0], [0, 0, 0], [1, 1, 2, 2], [-3, 5], [0.1, 0.2, 0.3]];
}
const same = (a, b, label) => assert.ok(Object.is(a, b), `${label}: ${a} / ${b}`);

test('Shared helpers: bit-identical to the copies they replace, on complete samples', () => {
  for (const v of samples()) {
    const label = `n=${v.length}`;
    same(arithmeticMean(v), REMOVED.mean(v), label); same(arithmeticMean(v), REMOVED.meanLoop(v), label); same(mean(v), REMOVED.mean(v), label);
    same(median(v), REMOVED.median(v), label); same(standardDeviation(v, { sample: true }), REMOVED.stdev(v), label);
    for (const q of [0, 0.05, 0.25, 0.5, 0.8, 0.95, 1]) same(quantileLerp(v, q), REMOVED.quantile(v, q), `${label} q=${q}`);
  }
  assert.equal(median([]), REMOVED.median([])); assert.deepEqual(arithmeticMean(Float64Array.from([1, 2, 6])), 3);
});

test('Shared helpers: what differs keeps its own name', () => {
  // A missing value: skipped by `mean`, spreads with `arithmeticMean`. Turning one into the other would hide a hole in a risk computation.
  assert.equal(mean([1, NaN, 3]), 2); assert.ok(Number.isNaN(arithmeticMean([1, NaN, 3]))); assert.equal(mean([]), null); assert.ok(Number.isNaN(arithmeticMean([])));
  // Two ways to interpolate a quantile: the same mathematics, not always the same last digit. Recorded studies depend on it.
  const differs = samples().some((v) => [0.05, 0.25, 0.95].some((q) => !Object.is(quantile(v, q), quantileLerp(v, q)))); assert.ok(differs, 'if they were identical, one would be enough');
  for (const v of samples()) for (const q of [0.05, 0.25, 0.95]) assert.ok(Math.abs(quantile(v, q) - quantileLerp(v, q)) <= 1e-12 * Math.max(1, ...v.map(Math.abs)));
  // One observation: no dispersion for the shared function, zero for the laboratory with ddof 0.
  assert.equal(standardDeviation([5]), null); assert.equal(canonical.standardDeviationDdof([5], { ddof: 0 }), 0);
  // The research API accepts numbers written as text.
  assert.equal(research.numericMean(['1', 3, null, '']), 2); assert.equal(mean(['1', 3, null, '']), 3);
});

test('Shared helpers: no new private copy of a mean, a median, a quantile or a deviation', () => {
  const allowed = new Set(['src/engine/statistics.js', 'src/engine/discovery/canonical.js', 'src/engine/research/statistics.js']); const found = [];
  for (const file of fs.readdirSync(new URL('../src', import.meta.url), { recursive: true }).map((f) => `src/${f.replaceAll('\\', '/')}`)) {
    if (!file.endsWith('.js') || allowed.has(file) || file.startsWith('src/web/')) continue;
    const text = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const [line] of text.matchAll(/^(?:export )?(?:const (?:mean|avg|average|median|quantile|stdev|std) = \(|function (?:mean|avg|average|median|quantile|stdev|std)\().*$/gm)) found.push(`${file}: ${line.slice(0, 80)}`);
  }
  assert.deepEqual(found, []);
});
