/** The quantitative laboratory on made-up prices: it must find an obvious signal, find nothing in noise, and say why it refuses. Until 26 December 2026 it refused everything. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAlphaDiscovery } from '../src/engine/research/engine.js';
import { evaluateLockedOutOfSample } from '../src/engine/research/validation.js';

function random(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Ten years of sessions whose volatility comes in waves. `back`: how many times the mean of the last five days each session takes back; 0 is pure noise. `rise`: at each session. */
function prices(seed, back, { count = 2560, rise = 0 } = {}) {
  const uniform = random(seed); const normal = () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform()); const returns = []; const bars = []; let price = 100; let volatility = 0.012;
  for (let day = Date.UTC(2016, 0, 4); bars.length < count; day += 86_400_000) {
    if ([0, 6].includes(new Date(day).getUTCDay())) continue;
    volatility = Math.sqrt(1e-6 + 0.08 * (returns.at(-1) ?? 0) ** 2 + 0.9 * volatility ** 2); const last = returns.slice(-5).reduce((sum, r) => sum + r, 0) / 5; const r = rise - back * last + volatility * normal(); returns.push(r);
    const open = price * Math.exp(0.3 * volatility * normal()); price *= Math.exp(r); const spread = 0.4 * volatility;
    bars.push({ date: new Date(day).toISOString().slice(0, 10), open, high: Math.max(open, price) * (1 + spread * uniform()), low: Math.min(open, price) * (1 - spread * uniform()), close: price, volume: Math.round(1e6 * Math.exp(0.4 * normal())) });
  }
  return bars;
}
const search = (bars, more = {}) => runAlphaDiscovery({ bars, ticker: 'MADE', asOf: '2026-12-26', horizon: 5, costsBps: 10, candidateLimit: 32, ...more });
const finalists = (result) => result.candidates.filter((candidate) => candidate.locked_out_of_sample);
const REASONS = ['not_point_in_time', 'no_net_gain', 'locked_not_significant', 'screen_not_significant', 'sharpe_may_be_luck', 'unstable', 'overfitting', 'overfitting_unknown', 'no_better_than_holding', 'not_better_than_momentum'];

test('An obvious signal is kept for a person to look at', () => {
  const results = [1, 2, 3].map((seed) => search(prices(seed, 1.6))); const kept = results.filter((result) => result.decision === 'human_review_required'); assert.ok(kept.length >= 2, results.map((result) => result.decision).join());
  for (const result of kept) {
    const chosen = result.candidates.filter((candidate) => candidate.decision === 'candidate_for_human_review'); assert.ok(chosen.length); assert.ok(result.pbo.pbo <= 0.5 && result.pbo.splits > 0);
    for (const candidate of chosen) { assert.deepEqual(candidate.rejection_reasons, []); assert.ok(candidate.screen_q_value <= 0.1, 'judged on the whole development, not on its first quarter'); assert.ok(candidate.locked_out_of_sample.metrics.net_mean_return > 0); }
  }
});

test('Nothing is kept in noise, and every finalist says all that it lacks', () => {
  for (let seed = 10; seed < 22; seed += 1) {
    const result = search(prices(seed, 0)); assert.equal(result.decision, 'no_candidate_passed'); assert.ok(Number.isFinite(result.pbo.pbo), 'the risk of overfitting is computed'); const list = finalists(result); assert.ok(list.length);
    for (const { rejection_reasons: reasons, locked_out_of_sample: locked } of list) { assert.ok(reasons.length && reasons.every((reason) => REASONS.includes(reason)), reasons.join()); assert.equal(reasons.includes('no_net_gain'), !(locked.metrics.net_mean_return > 0 && locked.metrics.annualized_net_sharpe > 0)); }
    for (const candidate of result.candidates) if (!list.includes(candidate)) assert.deepEqual(candidate.rejection_reasons, [], 'left before the final test: its decision says at which step');
  }
});

test('A stock that rises by itself is not a signal, and a proven loss is no proof of a gain', () => {
  let rising = 0;
  for (let seed = 40; seed < 52; seed += 1) {
    const result = search(prices(seed, 0, { rise: 0.004 })); assert.equal(result.decision, 'no_candidate_passed', `seed ${seed}`);
    for (const { rejection_reasons: reasons, locked_out_of_sample: locked, timing } of finalists(result)) if (locked.metrics.net_mean_return > 0 && locked.metrics.p_value_hac < 0.05) { rising += 1; assert.ok((timing.p_value === null || timing.p_value > 0.01) && reasons.includes('locked_not_significant'), 'a gain, but not from the moments chosen'); }
  }
  assert.ok(rising > 3, `${rising} finalists that gain only because the stock rises`);
  // High costs: every signal loses for sure. None may be said to be proven in the development.
  const losing = search(prices(60, 0), { costsBps: 200 }).candidates.filter((candidate) => candidate.development?.development); assert.ok(losing.some((candidate) => candidate.development.development.metrics.net_mean_return < 0 && candidate.development.development.metrics.p_value_hac < 0.05)); for (const candidate of losing) assert.ok(candidate.screen_q_value > 0.5);
});

test('Fully invested but for one lucky period: nothing is proven about the moments chosen', () => {
  const bars = prices(70, 0, { rise: 0.004 }); const uniform = random(9); const cut = Math.floor(bars.length * 0.8);
  const locked = (inFinal, from = cut) => evaluateLockedOutOfSample({ bars, horizon: 5, costsBps: 10, featureValues: bars.map((_, i) => (i < from ? uniform() - 0.5 : inFinal(i))) }); let first = true;
  const once = locked(() => { const x = first ? 0 : 9; first = first && x !== 0 ? first : false; return x; }); assert.equal(once.status, 'evaluated'); assert.ok(once.metrics.n > 80); assert.ok(once.timing_periods < 3, `${once.timing_periods} periods`);
  assert.ok(locked(() => uniform() - 0.5).timing_periods > 20, 'choices at every period'); for (const x of [9, 0.31]) assert.equal(locked(() => x, cut - 50).timing_periods, 0, 'a position that never changes, whatever its rounding');
  for (let seed = 40; seed < 46; seed += 1) for (const { timing, rejection_reasons: reasons } of finalists(search(prices(seed, 0, { rise: 0.004 })))) if (timing.periods < 20) { assert.equal(timing.p_value, null); assert.ok(reasons.includes('no_better_than_holding') && reasons.includes('locked_not_significant')); }
});

test('Too few signals or too short a history: said, and never taken for a proof', () => {
  const [alone, ...others] = finalists(search(prices(1, 1.6), { candidateLimit: 5 })); assert.equal(others.length, 0); assert.ok(alone.rejection_reasons.includes('overfitting_unknown') && !alone.rejection_reasons.includes('overfitting'));
  const short = search(prices(5, 0, { count: 400 }), { horizon: 1, costsBps: 0 }); for (const candidate of finalists(short)) { const { folds, stable_positive_folds: stable } = candidate.development.development; const good = folds.filter((fold) => fold.status === 'ok' && fold.metrics.annualized_net_sharpe > 0).length; assert.equal(stable, good / folds.length, 'a fold without training proves nothing'); }
});

test('A market regime is one trend and one volatility: four at most, and together they hold every period', () => {
  const [candidate] = finalists(search(prices(30, 0))); const known = ['tendance_positive', 'tendance_negative'].flatMap((trend) => ['volatilite_haute', 'volatilite_basse'].map((volatility) => `${trend}+${volatility}`));
  for (const part of [candidate.development.development, candidate.locked_out_of_sample]) {
    const regimes = Object.entries(part.regime_metrics); assert.ok(regimes.length >= 2 && regimes.length <= 5, regimes.map(([name]) => name).join()); for (const [name] of regimes) assert.ok(known.includes(name) || name === 'unknown', name);
    assert.equal(regimes.reduce((sum, [, metrics]) => sum + metrics.n, 0), part.metrics.n);
  }
});

test('Every reason of the laboratory is written in both languages, and every decision', async () => {
  const { I18N_CATALOG } = await import('../src/web/i18n.js'); const fs = await import('node:fs'); const source = fs.readFileSync(new URL('../src/engine/research/engine.js', import.meta.url), 'utf8');
  const reasons = [...source.slice(source.indexOf('function rejectionReasons'), source.indexOf('.filter(([, met]) => !met)')).matchAll(/^ {4}([a-z_]+):/gm)].map(([, name]) => name); assert.deepEqual([...reasons].sort(), [...REASONS].sort());
  const left = [...new Set([...source.matchAll(/'(rejected_[a-z_]+)'/g)].map(([, name]) => name))].filter((name) => !['rejected_validation', 'rejected_point_in_time_safety', 'rejected_data_quality'].includes(name)); assert.ok(left.length >= 4, left.join());
  for (const [locale, texts] of Object.entries(I18N_CATALOG)) for (const key of [...reasons.map((name) => `lab.reason.${name}`), ...left.map((name) => `lab.leftAt.${name}`), ...['no_candidate_passed', 'human_review_required', 'rejected_data_quality', 'failed'].map((name) => `lab.decision.${name}`)]) assert.ok(texts[key], `${locale} ${key}`);
});
