/**
 * Test for Superior Predictive Ability (Hansen, 2005): is the best of several candidates better than zero, once the
 * number of candidates is taken into account?
 *
 * Same question as `whiteRealityCheck`, with two corrections: each candidate is divided by its own standard error, and
 * a candidate that is clearly bad no longer counts. Without them, a few bad and volatile candidates hide a good one.
 *
 * Independent implementation from the article, checked against `arch` 9.0.0 (tests 162). Conventions: circular block
 * bootstrap, Bartlett kernel on circular autocovariances, standard error estimated again in each resample,
 * "consistent" p-value.
 *
 * Hansen, P. R. (2005), "A Test for Superior Predictive Ability", Journal of Business & Economic Statistics 23(4).
 *
 * @module engine/discovery/spa
 */
import { mulberry32 } from '../statistics.js';

function average(values) {
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) sum += values[i];
  return sum / values.length;
}

/** Long-run variance of a series, matching a circular bootstrap with blocks of `blockLength`. */
function circularLongRunVariance(values, blockLength) {
  const n = values.length;
  const centre = average(values);
  let total = 0;
  for (let lag = 0; lag < blockLength; lag += 1) {
    let covariance = 0;
    for (let i = 0; i < n; i += 1) covariance += (values[i] - centre) * (values[(i + lag) % n] - centre);
    total += (lag === 0 ? 1 : 2 * (1 - lag / blockLength)) * covariance;
  }
  return Math.max(0, total / n);
}

/**
 * @param {number[][]} performanceMatrix returns, one row per date and one column per candidate, already net of any benchmark
 * @returns {{ method:string, candidates:number, observations:number, block_length:number, iterations:number, statistic:number, p_value:number }}
 */
export function superiorPredictiveAbility(performanceMatrix, { blockLength = 5, iterations = 1000, seed = 1 } = {}) {
  if (!Array.isArray(performanceMatrix) || performanceMatrix.length < 8) throw new RangeError('Series too short for the SPA test.');
  const width = performanceMatrix[0].length;
  if (!width || performanceMatrix.some((row) => row.length !== width || !row.every(Number.isFinite))) throw new RangeError('The SPA test needs a complete matrix of returns.');
  const n = performanceMatrix.length;
  const length = Math.max(1, Math.min(Math.floor(blockLength), n));
  const candidates = Array.from({ length: width }, (_, column) => {
    const values = Float64Array.from(performanceMatrix, (row) => row[column]);
    const variance = circularLongRunVariance(values, length);
    const observed = average(values);
    // A candidate below this bound cannot be the best one: it is not re-centred, so it stops weighing on the result.
    const clearlyBad = observed < -Math.sqrt((variance / n) * 2 * Math.log(Math.log(n)));
    return { values, variance, observed, error: Math.sqrt(variance / n), centre: clearlyBad ? 0 : observed };
  }).filter((candidate) => candidate.variance > 1e-20); // a constant series has no standard error
  if (!candidates.length) throw new RangeError('No candidate with a variable return.');

  const statistic = Math.max(...candidates.map((candidate) => candidate.observed / candidate.error));
  const random = mulberry32(seed);
  const rows = new Int32Array(n);
  const sample = new Float64Array(n);
  let extreme = 0;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    for (let taken = 0; taken < n;) {
      const start = Math.floor(random() * n);
      for (let offset = 0; offset < length && taken < n; offset += 1, taken += 1) rows[taken] = (start + offset) % n;
    }
    let best = -Infinity;
    for (const candidate of candidates) {
      for (let i = 0; i < n; i += 1) sample[i] = candidate.values[rows[i]];
      const variance = circularLongRunVariance(sample, length);
      const error = variance > Number.EPSILON * candidate.variance ? Math.sqrt(variance / n) : candidate.error;
      best = Math.max(best, (average(sample) - candidate.centre) / error);
    }
    if (best >= statistic) extreme += 1;
  }
  return {
    method: 'hansen_spa_consistent_circular_block_bootstrap',
    candidates: candidates.length, observations: n, block_length: length, iterations,
    statistic, p_value: (extreme + 1) / (iterations + 1),
  };
}
