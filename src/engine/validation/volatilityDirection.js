import { mulberry32 } from '../statistics.js';

/**
 * Does the volatility of a stock say how often it rises? The question, the data and the thresholds were written before the computation
 * (docs/research/PREREGISTRATION-VOLATILITY-DIRECTION-2026-12-26.md); the answer is in docs/research/VOLATILITY-DIRECTION-2026-12-26.md.
 *
 * @typedef {{ close: number, volume: number | null }} Bar
 * @typedef {{ ticker: string, bars: Map<string, Bar> }} Stock
 * @typedef {{ volatility: number, rise: boolean }} Observation
 */
export const PROTOCOL = Object.freeze({ horizon: 63, history: 120, minReturns: 100, minTurnover: 10_000, largestMove: 2.5, groups: 5, fewObservations: 200, firstForecastAfter: 4, block: 2, draws: 2_000, minSkill: 0.01, seed: 20_261_226 });

/** Chance that a stock that rose has a higher score than one that did not; ties count for half. `null` when one of the two is missing. @param {number[]} scores @param {boolean[]} outcomes */
export function areaUnderCurve(scores, outcomes) {
  const order = scores.map((_, i) => i).sort((a, b) => scores[a] - scores[b]); const positives = outcomes.filter(Boolean).length; const negatives = outcomes.length - positives; if (!positives || !negatives) return null;
  let sum = 0;
  for (let i = 0; i < order.length;) {
    let j = i; while (j + 1 < order.length && scores[order[j + 1]] === scores[order[i]]) j += 1;
    for (let k = i; k <= j; k += 1) if (outcomes[order[k]]) sum += (i + j) / 2 + 1;
    i = j + 1;
  }
  return (sum - positives * (positives + 1) / 2) / (positives * negatives);
}

/** What is known of a stock on the session `at`, and whether it is higher `horizon` sessions later; `null` when it does not count. @param {Stock} stock @param {string[]} sessions @param {number} at @param {typeof PROTOCOL} o @returns {Observation | null} */
export function observe({ bars }, sessions, at, o = PROTOCOL) {
  const [now, later] = [bars.get(sessions[at]), bars.get(sessions[at + o.horizon])]; if (!now || !later || at < o.history) return null;
  const returns = []; const turnover = []; let last = null;
  for (let i = at - o.history; i <= at + o.horizon; i += 1) {
    const bar = bars.get(sessions[i]);
    if (bar && last && Math.abs(Math.log(bar.close / last.close)) > Math.log(o.largestMove)) return null; // a corporate action, or an error
    if (i <= at) { if (i > at - o.history) turnover.push(bar ? bar.close * (bar.volume ?? 0) : 0); if (bar && last && last.at === i - 1) returns.push(bar.close / last.close - 1); }
    if (bar) last = { close: bar.close, at: i };
  }
  const middle = turnover.sort((a, b) => a - b)[turnover.length >> 1];
  if (returns.length < o.minReturns || !(middle >= o.minTurnover)) return null;
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  return { volatility: Math.sqrt(returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1)), rise: later.close > now.close };
}

/** Share of rises in each group of volatility, from what is already over. @param {Observation[]} past @param {typeof PROTOCOL} o */
export function learnProbabilities(past, o = PROTOCOL) {
  const sorted = past.map((x) => x.volatility).sort((a, b) => a - b); const borders = Array.from({ length: o.groups - 1 }, (_, g) => sorted[Math.floor((g + 1) * sorted.length / o.groups)]);
  const general = past.filter((x) => x.rise).length / past.length; const groupOf = (/** @type {number} */ volatility) => borders.filter((border) => volatility >= border).length;
  const groups = Array.from({ length: o.groups }, () => ({ n: 0, rises: 0 })); for (const x of past) { const g = groups[groupOf(x.volatility)]; g.n += 1; g.rises += Number(x.rise); }
  const shares = groups.map(({ n, rises }) => (n === 0 ? general : n < o.fewObservations ? (rises / n + general) / 2 : rises / n));
  return { general, shares, borders, probabilityOf: (/** @type {number} */ volatility) => shares[groupOf(volatility)] };
}

/** Mean of a measure over blocks of dates drawn again, 95 % interval. `measure` receives the positions of the dates. @param {number} count @param {(dates: number[]) => number} measure @param {typeof PROTOCOL} o */
function interval(count, measure, o) {
  const random = mulberry32(o.seed); const values = [];
  for (let d = 0; d < o.draws; d += 1) {
    const dates = []; while (dates.length < count) { const from = Math.floor(random() * (count - o.block + 1)); for (let k = 0; k < o.block && dates.length < count; k += 1) dates.push(from + k); }
    values.push(measure(dates));
  }
  values.sort((a, b) => a - b); return { low: values[Math.floor(0.025 * o.draws)], high: values[Math.ceil(0.975 * o.draws) - 1] };
}

/**
 * @param {Stock[]} stocks @param {string[]} sessions every session of the market, in order
 * @param {{ from?: string, endBefore: string } & Partial<typeof PROTOCOL>} options dates start at `from` (or as soon as there is enough history); every window ends before `endBefore`
 */
export function evaluateVolatilityDirection(stocks, sessions, { from = '', endBefore, ...changes }) {
  const o = { ...PROTOCOL, ...changes }; const dates = [];
  for (let at = Math.max(o.history, sessions.findIndex((day) => day >= from)); at + o.horizon < sessions.length && sessions[at + o.horizon] < endBefore; at += o.horizon) {
    const seen = stocks.map((stock) => observe(stock, sessions, at, o)).filter((x) => x !== null); const auc = areaUnderCurve(seen.map((x) => -x.volatility), seen.map((x) => x.rise));
    if (auc !== null) dates.push({ date: sessions[at], end: sessions[at + o.horizon], n: seen.length, rises: seen.filter((x) => x.rise).length / seen.length, auc, seen });
  }
  const average = (/** @type {number[]} */ x) => x.reduce((s, v) => s + v, 0) / x.length;
  if (dates.length <= o.firstForecastAfter + o.block) throw new Error(`Only ${dates.length} dates: not enough to conclude.`);
  const auc = { value: average(dates.map((d) => d.auc)), ...interval(dates.length, (drawn) => average(drawn.map((i) => dates[i].auc)), o) };
  const forecasts = dates.slice(o.firstForecastAfter).map((d, i) => {
    const learnt = learnProbabilities(dates.slice(0, o.firstForecastAfter + i).flatMap((x) => x.seen), o); const errors = [0, 0];
    for (const x of d.seen) { const y = Number(x.rise); errors[0] += (learnt.probabilityOf(x.volatility) - y) ** 2; errors[1] += (learnt.general - y) ** 2; }
    return { date: d.date, errors, shares: learnt.shares, general: learnt.general };
  });
  const skillOf = (/** @type {number[]} */ drawn) => 1 - drawn.reduce((s, i) => s + forecasts[i].errors[0], 0) / drawn.reduce((s, i) => s + forecasts[i].errors[1], 0);
  const skill = { value: skillOf(forecasts.map((_, i) => i)), ...interval(forecasts.length, skillOf, o) };
  return { options: o, dates: dates.map(({ seen: _seen, ...d }) => d), auc, skill, holds: auc.low > 0.5, useful: skill.value >= o.minSkill && skill.low > 0, learnt: learnProbabilities(dates.flatMap((d) => d.seen), o) };
}
