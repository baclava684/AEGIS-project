/**
 * How much a set of forecasts really says (ADR-049).
 *
 * Forecasts of the same day are about stocks that move together, and forecasts whose maturities overlap share part of their future: 4,600 of them can say no more than
 * 200 independent ones. Counting them all as independent makes every interval too narrow, and a sound band is declared wrong almost one time in two.
 *
 * The variance of a rate is measured on the days of issue: the gaps of two days count together, the less so the further apart they are, up to twice the horizon (Bartlett
 * kernel, Newey and West 1987). The interval is Wilson's with the size that gives this variance, and Student's quantile for the few independent periods there are.
 *
 * @module engine/dependentSamples
 */
import { studentTQuantile } from './statistics.js';

const DAY_MS = 86_400_000;
/** Below two independent periods, nothing can be said of the spread. */
const MIN_PERIODS = 2;

export const dayNumber = (instant) => Math.floor(Date.parse(instant) / DAY_MS);

/**
 * @param {Array<{ day: number, n: number, successes: number }>} days one line per day of issue
 * @param {number} horizonDays longest horizon of these forecasts
 * @returns {{ size: number, periods: number } | null} null when there is too little time to tell
 */
export function effectiveSample(days, horizonDays) {
  const issued = days.filter((day) => day.n > 0).sort((a, b) => a.day - b.day);
  if (issued.length < 2) return null;
  const window = 2 * horizonDays;
  const span = (issued.at(-1).day - issued[0].day) * (issued.length / (issued.length - 1));
  const periods = span / window;
  if (!(periods >= MIN_PERIODS)) return null;
  const n = issued.reduce((sum, day) => sum + day.n, 0);
  const rate = issued.reduce((sum, day) => sum + day.successes, 0) / n;
  if (rate <= 0 || rate >= 1) return { size: Math.min(n, periods), periods }; // no variation to measure: only the periods count
  const gaps = issued.map((day) => day.successes - day.n * rate);
  let spread = 0;
  for (let i = 0; i < gaps.length; i += 1) {
    spread += gaps[i] ** 2;
    for (let j = i + 1; j < gaps.length && issued[j].day - issued[i].day < window; j += 1) {
      spread += 2 * (1 - (issued[j].day - issued[i].day) / window) * gaps[i] * gaps[j];
    }
  }
  const variance = Math.max(0, spread) / n ** 2 * (periods / (periods - 1));
  return { size: variance > 0 ? Math.min(n, rate * (1 - rate) / variance) : n, periods };
}

/** Wilson (score) interval of a rate measured on `size` independent observations. */
export function scoreInterval(rate, size, z = 1.959964) {
  const denominator = 1 + (z * z) / size;
  const centre = (rate + (z * z) / (2 * size)) / denominator;
  const half = (z * Math.sqrt((rate * (1 - rate)) / size + (z * z) / (4 * size * size))) / denominator;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** 95 % interval of a rate measured on dependent forecasts; null when there is too little time to tell. */
export function dependentInterval(days, horizonDays) {
  const sample = effectiveSample(days, horizonDays);
  if (!sample) return null;
  const n = days.reduce((sum, day) => sum + day.n, 0);
  const rate = days.reduce((sum, day) => sum + day.successes, 0) / n;
  return scoreInterval(rate, sample.size, studentTQuantile(0.975, sample.periods - 1));
}
