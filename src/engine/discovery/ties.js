/**
 * The first places of a ranking when several rows have the same score. Cutting such a group by the order of the names gave the constant forecast, the reference of the study, the first five names
 * of the alphabet: a Sharpe ratio of 0.45 on 40 real stocks, and of -0.16 with the names reversed.
 *
 * @module engine/discovery/ties
 */

/**
 * Part of each row in the first `places`, from 0 to 1: rows with the same score share alike. The parts add up to `places`, or to the number of rows if there are fewer.
 * @param {number[]} scores sorted, best first (or worst first, for the last places)
 * @param {number} places
 * @returns {number[]}
 */
export function sharedPlaces(scores, places) {
  const parts = new Array(scores.length).fill(0);
  let left = places;
  for (let start = 0; start < scores.length && left > 0;) {
    let end = start; while (end < scores.length && scores[end] === scores[start]) end += 1;
    const part = Math.min(1, left / (end - start));
    parts.fill(part, start, end); left -= part * (end - start); start = end;
  }
  return parts;
}

/**
 * Mean of a value over the best rows, and over the worst ones.
 * @template T
 * @param {T[]} rows @param {number} count rows of each side @param {(row: T) => number} score @param {(row: T) => number} value
 * @returns {{ best: number, worst: number, chosen: T[] }} `chosen`: rows that count among the best
 */
export function extremes(rows, count, score, value) {
  const ranked = rows.slice().sort((a, b) => score(b) - score(a));
  // Worked out twice, the same mean differs in its last digit, and a ratio made of rounding came out of it.
  if (ranked.length && score(ranked[0]) === score(ranked[ranked.length - 1])) { const mean = ranked.reduce((sum, row) => sum + value(row), 0) / ranked.length; return { best: mean, worst: mean, chosen: ranked }; }
  const reversed = ranked.slice().reverse();
  const top = sharedPlaces(ranked.map(score), count); const bottom = sharedPlaces(reversed.map(score), count);
  const average = (/** @type {T[]} */ list, /** @type {number[]} */ parts) => list.reduce((sum, row, i) => sum + parts[i] * value(row), 0) / parts.reduce((sum, part) => sum + part, 0);
  return { best: average(ranked, top), worst: average(reversed, bottom), chosen: ranked.filter((_, i) => top[i] > 0) };
}
