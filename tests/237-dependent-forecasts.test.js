import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveSample } from '../src/engine/dependentSamples.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { summarizeCounts } from '../src/engine/trackRecord.js';
import { summarizeReplay } from '../src/engine/walkForward.js';

const gauss = (random) => () => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());

/** Bands that are exactly right: 48 stocks, one forecast a month for three months ahead, over `months` months. */
function rightBands(seed, months, correlation) {
  const next = gauss(mulberry32(seed));
  const paths = Array.from({ length: 48 }, () => [0]);
  for (let m = 0; m < months + 3; m += 1) {
    const market = next();
    for (const path of paths) path.push(path[m] + Math.sqrt(correlation) * market + Math.sqrt(1 - correlation) * next());
  }
  const width = 1.2815516 * Math.sqrt(3);
  const days = Array.from({ length: months }, (_, m) => ({ day: m * 30, n: 48, directional: 0, hits: 0, inBand: paths.filter((path) => Math.abs(path[m + 3] - path[m]) <= width).length }));
  const counts = { n: 48 * months, inBand: days.reduce((sum, day) => sum + day.inBand, 0), below: 0, above: 0, directional: 0, hits: 0, up: 0, calledUp: 0, upHits: 0, downHits: 0 };
  return { days, counts };
}

test('Registry: a band that is right is rarely declared wrong, though its stocks move together and its maturities overlap', () => {
  const wrong = { dependent: 0, independent: 0 };
  for (let seed = 1; seed <= 200; seed += 1) {
    const { days, counts } = rightBands(seed, 96, 0.3);
    if (summarizeCounts(counts, { days, horizonDays: 90 }).band.verdict !== 'conforme') wrong.dependent += 1;
    if (summarizeCounts(counts).band.verdict !== 'conforme') wrong.independent += 1;
  }
  assert.ok(wrong.dependent <= 28, `${wrong.dependent} of 200`);
  assert.ok(wrong.independent >= 60, `as if they were independent: ${wrong.independent} of 200`);
});

test('Registry: a band that is really too narrow is still seen', () => {
  const { days, counts } = rightBands(5, 96, 0.3);
  const narrow = days.map((day) => ({ ...day, inBand: Math.round(day.inBand * 0.75) }));
  const { band } = summarizeCounts({ ...counts, inBand: narrow.reduce((sum, day) => sum + day.inBand, 0) }, { days: narrow, horizonDays: 90 });
  assert.equal(band.verdict, 'trop_etroite');
  assert.ok(band.coverage_ci95[0] < band.coverage && band.coverage < band.coverage_ci95[1]);
});

test('Registry: forecasts issued over less than four times the horizon give no interval and no verdict', () => {
  const { days, counts } = rightBands(5, 11, 0.3);
  const { band } = summarizeCounts(counts, { days, horizonDays: 90 });
  assert.deepEqual([band.coverage_ci95, band.verdict], [null, 'trop_tot']);
  assert.ok(band.coverage > 0.5);
  assert.equal(summarizeCounts({ ...counts, directional: 10, hits: 6, up: 5 }, { days, horizonDays: 90 }).direction.hit_rate_ci95, null);
});

test('Effective size: that of independent forecasts, less when days go together, never more than there are', () => {
  const next = mulberry32(9);
  const independent = Array.from({ length: 400 }, (_, i) => ({ day: i * 30, n: 20, successes: Array.from({ length: 20 }, () => next() < 0.8).filter(Boolean).length }));
  const alone = effectiveSample(independent, 1).size;
  assert.ok(alone > 6000 && alone <= 8000, `${alone}`);
  const together = effectiveSample(Array.from({ length: 400 }, (_, i) => ({ day: i * 30, n: 20, successes: next() < 0.8 ? 20 : 0 })), 1).size;
  assert.ok(together > 300 && together < 500, `${together}: 400 days, not 8,000 forecasts`);
  assert.equal(effectiveSample(independent.map((day) => ({ ...day, successes: 20 })), 90).periods, effectiveSample(independent, 90).periods);
  assert.ok(effectiveSample(independent.map((day) => ({ ...day, successes: 20 })), 90).size < 70, 'all right: only the periods count');
  for (const few of [[], [{ day: 3, n: 5, successes: 2 }], [{ day: NaN, n: 5, successes: 2 }, { day: NaN, n: 5, successes: 2 }]]) assert.equal(effectiveSample(few, 30), null);
});

test('Replay: the effective size counts the stocks that move together, not only the maturities that overlap', () => {
  const next = mulberry32(4);
  const months = Array.from({ length: 60 }, () => next() < 0.8); // the ten stocks leave their band together
  const rows = months.flatMap((inside, m) => Array.from({ length: 10 }, () => (
    { issued_at: new Date(Date.UTC(2015, m, 1)).toISOString(), resolved_at: new Date(Date.UTC(2015, m + 3, 1)).toISOString(), reference_price: 100, p10: 90, p50: 100, p90: 110, confidence: 0.5,
      outcome_price: inside ? 101 : 120, direction_correct: 1, in_band: inside ? 1 : 0 }
  )));
  const { n, effective_sample_size: size } = summarizeReplay(rows, { now: new Date('2026-01-01T00:00:00Z') });
  assert.equal(n, 600);
  assert.ok(size < 150, `${size}, instead of 200 when only the maturities are counted`);
  assert.equal(summarizeReplay(rows.slice(0, 50)).effective_sample_size, null);
});
