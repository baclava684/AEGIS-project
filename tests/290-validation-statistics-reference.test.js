import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deflatedSharpeRatio, falseDiscoveryRate, minimumTrackRecordLength, neweyWestTest, probabilityOfBacktestOverfitting, sharpeRatio, whiteRealityCheck } from '../src/engine/discovery/statistics.js';
import { rng } from './helpers/market-fixture.js';

/**
 * The statistics that say whether a strategy found among many is real or due to chance, against a computation made elsewhere: statsmodels 0.15.0 and scipy 1.18.1 for Newey-West and the false
 * discovery rate; the published formulas written again in Python for the deflated Sharpe ratio, the minimum track record (Bailey and López de Prado), the probability of overfitting (CSCV) and
 * the Reality Check (White). They were only compared with one another before.
 */
const REF = JSON.parse(fs.readFileSync(new URL('./fixtures/validation-statistics-reference.json', import.meta.url), 'utf8'));
/** Six strategies of 240 sessions, of which one is good: uneven tails, and each day carries a part of the day before. */
export function strategies() {
  const random = rng(20261225);
  return Array.from({ length: 6 }, (_, k) => { let last = 0; return Array.from({ length: 240 }, () => { const shock = (random() + random() + random() - 1.5) * (random() < 0.04 ? 0.05 : 0.012); last = 0.15 * last + shock + (k === 2 ? 0.0009 : 0); return Number(last.toFixed(8)); }); });
}
const near = (value, expected, name) => assert.ok(Math.abs(value - expected) <= 1e-8 * Math.max(1, Math.abs(expected)), `${name}: ${value}, reference ${expected}`);

test('Newey-West and false discoveries, as statsmodels', () => {
  const tests = strategies().map((s) => neweyWestTest(s, { lag: 5 })); tests.forEach((r, i) => { near(r.standard_error, REF.newey_west_error[i], 'error'); near(r.p_value, REF.p_values[i], 'p'); });
  for (const method of ['BH', 'BY']) { const { results } = falseDiscoveryRate(tests.map((r) => r.p_value), { alpha: 0.2, method }); results.forEach((r, i) => near(r.q_value, REF[method].q[i], method)); assert.deepEqual(results.map((r) => r.rejected), REF[method].rejected, method); }
});

test('Deflated Sharpe ratio, minimum track record, probability of overfitting', () => {
  const list = strategies(); const trialSharpes = list.map((s) => sharpeRatio(s)); list.forEach((s, i) => { const r = deflatedSharpeRatio(s, { trialSharpes }); near(r.expected_max_sharpe, REF.expected_max_sharpe, 'best of six by chance'); near(r.dsr, REF.deflated_sharpe[i], 'deflated Sharpe'); });
  assert.deepEqual(list.map((s) => minimumTrackRecordLength(s).observations_required), REF.minimum_track_record);
  const matrix = list[0].map((_, day) => list.map((s) => s[day])); near(probabilityOfBacktestOverfitting(matrix, { partitions: 8 }).pbo, REF.pbo, 'probability of overfitting');
  const { p_value: p } = whiteRealityCheck(matrix, { iterations: 4000, blockLength: 10 }); assert.ok(Math.abs(p - REF.reality_check_p) < 0.03, `Reality Check: ${p}, reference ${REF.reality_check_p}, both drawn at random`);
});
