import test from 'node:test';
import assert from 'node:assert/strict';
import { DECISION_POLICY, aggregate, decide, roundTripCostPct } from '../src/engine/intelligence/decision.js';

/** The figures of a decision, worked out by hand. Changing the engine one operator at a time showed that most of them were noticed by no test. */
const vote = (id, score, confidence = 1, status = 'ok') => ({ id, role: 'directional', status, score, confidence, metrics: {} });
const context = (id, metrics = {}, status = 'ok') => ({ id, role: 'context', status, score: null, confidence: null, metrics });

test('Votes: weighted by weight and confidence; coverage, contradiction and confidence measured apart', () => {
  const weights = { a: 0.3, b: 0.25, c: 0.25, d: 0.2 };
  const modules = [vote('a', 0.5, 0.4), vote('b', -0.3, 0.2), vote('c', 1, 1, 'unavailable'), vote('d', 0.05, 0.4), vote('unknown', 1), { ...vote('a', 1), role: 'context' }];
  const { votes, ...seen } = aggregate(modules, weights);
  // 0.3·0.4·0.5 − 0.25·0.2·0.3 + 0.2·0.4·0.05 = 0.049, over 0.25; 0.015 against 0.06.
  assert.deepEqual(seen, { score: 0.196, coverage: 0.75, contradiction: 0.2, confidence: 0.3333, supporting: ['a'], contradicting: ['b'] });
  assert.deepEqual(votes.map((v) => v.id), ['a', 'b', 'd'], 'neither an unavailable module, nor one without a weight, nor a context');
  const slight = aggregate([vote('a', 0.1), vote('b', -0.1), vote('c', -0.0999), vote('d', 0.4)], weights);
  assert.deepEqual([slight.supporting, slight.contradicting, slight.contradiction], [['a', 'd'], ['b'], 0.1852], 'a score of 0.1 counts, 0.0999 does not');
  assert.deepEqual(aggregate([], weights), { score: null, coverage: 0, contradiction: 0, confidence: null, supporting: [], contradicting: [], votes: [] });
  assert.deepEqual([aggregate([vote('a', 0.5, 0)], weights).score, aggregate([vote('a', 0.5)], { a: 2, b: 2 }).coverage], [null, 0.5]);
});

test('Cost of a purchase and its sale: twice the fee and the slippage, the spread once, the tax once', () => {
  assert.deepEqual(roundTripCostPct({ feeBps: 10, slippageBps: 8, spreadBps: 12, taxBps: 30 }), { pct: 0.78, spread_included: true, purchase_tax_pct: 0.3 });
  assert.deepEqual(roundTripCostPct({ feeBps: 10, slippageBps: 8, spreadBps: null }), { pct: 0.36, spread_included: false, purchase_tax_pct: 0 });
});

const FACTS = { source_ok: true, history_sessions: 252, data_age_sessions: 3, price: 100 };
const FORECAST = { id: 'f', issued_at: 'i', target_date: 't', horizon: '3M', p10: 90, p50: 100.5, p90: 120 };
function decision({ scores = [0.2, 0.2], weights = { a: 0.5, b: 0.5 }, skill = true, regime = 0, facts = {}, forecast = FORECAST, risk = null, extra = [], costs = { feeBps: 0, slippageBps: 0 } } = {}) {
  const modules = [...Object.keys(weights).slice(0, scores.length).map((id, i) => vote(id, scores[i])), context('model_uncertainty', { skill_demonstrated: skill, brier_skill_score: 0.02 }), ...extra];
  return decide({ ticker: 'A.PA', asOf: '2026-11-27', modules, weights, forecast, facts: { ...FACTS, ...facts }, costs, risk, regimeUncertainty: regime });
}
const said = (options) => { const { state, reasons } = decision(options); return [state, ...reasons.map((reason) => reason.code)]; };

test('State of a decision: each threshold at its exact value, and just beyond', () => {
  assert.equal(decision().state, 'simulation_candidate', 'score, history, age of the prices and gain at their exact limit');
  for (const [options, expected] of [
    [{ scores: [0.1999, 0.1999] }, ['no_actionable_conclusion', 'evidence_neutral']], [{ scores: [-0.1999, -0.1999] }, ['no_actionable_conclusion', 'evidence_neutral']], [{ scores: [-0.2, -0.2] }, ['opportunity_rejected', 'evidence_negative']],
    [{ facts: { history_sessions: 251 } }, ['insufficient_information', 'history_too_short']], [{ facts: { data_age_sessions: 4 } }, ['insufficient_information', 'data_stale']], [{ facts: { data_age_sessions: null } }, ['insufficient_information', 'data_stale']],
    [{ facts: { source_ok: false } }, ['insufficient_information', 'data_source_untrusted']], [{ facts: { history_sessions: undefined } }, ['insufficient_information', 'history_too_short']],
    [{ weights: { a: 0.25, b: 0.24, c: 0.51 } }, ['insufficient_information', 'coverage_too_low']], [{ scores: [0.5], weights: { a: 0.6, b: 0.4 } }, ['insufficient_information', 'coverage_too_low']],
    [{ forecast: { ...FORECAST, p50: 100.49 } }, ['opportunity_rejected', 'edge_below_costs']], [{ forecast: null }, ['insufficient_information', 'no_open_forecast']],
    [{ scores: [1, -0.54] }, ['elevated_uncertainty', 'signals_contradict']], [{ skill: false }, ['elevated_uncertainty', 'forecast_skill_not_demonstrated']],
    [{ skill: false, regime: 1 }, ['elevated_uncertainty', 'forecast_skill_not_demonstrated']], [{ skill: false, regime: 1, extra: [context('x', {}, 'stale')] }, ['elevated_uncertainty', 'forecast_skill_not_demonstrated', 'uncertainty_too_high']],
    [{ risk: { protection: 'active', breaches: [{ rule: 'sector_exposure', observed: 31, limit: 30 }] } }, 'risk_restriction'], [{ risk: { protection: 'active', breaches: [{ rule: 'history', observed: 1, limit: 2 }] } }, 'simulation_candidate'],
    [{ risk: { protection: 'suspended', breaches: [] } }, ['risk_restriction', 'simulation_suspended']], [{ risk: { protection: 'shutdown', breaches: [] } }, ['risk_restriction', 'emergency_shutdown']],
  ]) {
    if (typeof expected === 'string') assert.equal(decision(options).state, expected, JSON.stringify(options));
    else assert.deepEqual(said(options), expected, JSON.stringify(options));
  }
  assert.equal(decision({ weights: { a: 0.25, b: 0.25, c: 0.5 } }).state, 'simulation_candidate', 'half of the weights is enough');
  assert.equal(decision({ scores: [1, -0.35 / 0.65] }).state, 'simulation_candidate', 'a contradiction of 0.35');
});

test('Uncertainty, scenarios and confidence: exact figures', () => {
  const seen = decision({ scores: [0.8, -0.2], skill: false, regime: 0.4, extra: [context('liquidity', { estimated_spread_bps: 14 }), context('x', {}, 'unavailable'), context('y')], costs: { feeBps: 10, slippageBps: 8, taxBps: 30 }, forecast: { ...FORECAST, p50: 103 } });
  // 0.35 (no skill) + 0.25·0.4 (regime) + 0.2·2·0.2 (contradiction) + 0.2·1/6 (one module out of six)
  assert.deepEqual([seen.contradiction, seen.uncertainty, seen.uncertainty_parts], [0.2, 0.5633, { model: 1, regime: 0.4, contradiction: 0.4, data: 0.1667 }]);
  assert.deepEqual([seen.costs.pct, seen.scenarios.map((s) => [s.id, s.price, s.gross_pct, s.net_pct]), seen.net_edge_pct], [0.8, [['adverse', 90, -10, -10.8], ['central', 103, 3, 2.2], ['favourable', 120, 20, 19.2]], 2.2]);
  assert.deepEqual([seen.score, seen.coverage, seen.confidence], [0.3, 1, 0.8], 'confidence × coverage × (1 − contradiction)');
  assert.equal(decision({ regime: null }).uncertainty_parts.regime, 1, 'an unknown regime is the most uncertain');
  assert.deepEqual([decision({ facts: { price: 0 } }).scenarios[0].gross_pct, decision({ forecast: null }).scenarios], [null, []]);
});

test('The thresholds of the decisions are those that were decided', () => {
  assert.deepEqual({ ...DECISION_POLICY }, { min_score: 0.2, min_coverage: 0.5, min_directional_modules: 2, max_contradiction: 0.35, max_uncertainty: 0.6, min_forecast_skill: 0.01, min_net_edge_pct: 0.5, max_data_age_sessions: 3, min_history_sessions: 252 });
});
