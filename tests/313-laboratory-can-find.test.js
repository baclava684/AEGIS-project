/** The quantitative laboratory on made-up prices: it must find an obvious signal, find nothing in noise, and say why it refuses. Until 26 December 2026 it refused everything. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAlphaDiscovery } from '../src/engine/research/engine.js';

function random(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Ten years of sessions whose volatility comes in waves. `back`: part of the last five days that each session takes back; 0 is pure noise. */
function prices(seed, back, count = 2560) {
  const uniform = random(seed); const normal = () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform()); const returns = []; const bars = []; let price = 100; let volatility = 0.012;
  for (let day = Date.UTC(2016, 0, 4); bars.length < count; day += 86_400_000) {
    if ([0, 6].includes(new Date(day).getUTCDay())) continue;
    volatility = Math.sqrt(1e-6 + 0.08 * (returns.at(-1) ?? 0) ** 2 + 0.9 * volatility ** 2); const last = returns.slice(-5).reduce((sum, r) => sum + r, 0) / 5; const r = -back * last + volatility * normal(); returns.push(r);
    const open = price * Math.exp(0.3 * volatility * normal()); price *= Math.exp(r); const spread = 0.4 * volatility;
    bars.push({ date: new Date(day).toISOString().slice(0, 10), open, high: Math.max(open, price) * (1 + spread * uniform()), low: Math.min(open, price) * (1 - spread * uniform()), close: price, volume: Math.round(1e6 * Math.exp(0.4 * normal())) });
  }
  return bars;
}
const search = (bars) => runAlphaDiscovery({ bars, ticker: 'MADE', asOf: '2026-12-26', horizon: 5, costsBps: 10, candidateLimit: 32 });
const finalists = (result) => result.candidates.filter((candidate) => candidate.locked_out_of_sample);
const REASONS = ['not_point_in_time', 'no_net_gain', 'locked_not_significant', 'screen_not_significant', 'sharpe_may_be_luck', 'unstable', 'overfitting', 'not_better_than_momentum'];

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

test('A market regime is one trend and one volatility: four at most, and together they hold every period', () => {
  const [candidate] = finalists(search(prices(30, 0))); const known = ['tendance_positive', 'tendance_negative'].flatMap((trend) => ['volatilite_haute', 'volatilite_basse'].map((volatility) => `${trend}+${volatility}`));
  for (const part of [candidate.development.development, candidate.locked_out_of_sample]) {
    const regimes = Object.entries(part.regime_metrics); assert.ok(regimes.length >= 2 && regimes.length <= 4, regimes.map(([name]) => name).join()); for (const [name] of regimes) assert.ok(known.includes(name), name);
    assert.equal(regimes.reduce((sum, [, metrics]) => sum + metrics.n, 0), part.metrics.n);
  }
});
