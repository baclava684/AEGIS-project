// Hansen's SPA test (ADR-040): same p-values as arch, and informative only in the discovery engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { superiorPredictiveAbility } from '../src/engine/discovery/spa.js';
import { whiteRealityCheck } from '../src/engine/discovery/statistics.js';
import { independentValidationChecks } from '../src/engine/discovery/engine.js';
import { mulberry32 } from '../src/engine/statistics.js';

const reference = JSON.parse(fs.readFileSync(new URL('./fixtures/arch-spa-reference.json', import.meta.url), 'utf8'));

/** Same generator as scripts/reference/arch_spa_reference.py. */
function returns({ seed, observations, candidates }) {
  const draw = mulberry32(seed);
  return Array.from({ length: observations }, () => candidates.map(({ mean, volatility }) => {
    let sum = 0;
    for (let i = 0; i < 12; i += 1) sum += draw();
    return (sum - 6) * volatility + mean;
  }));
}

for (const entry of reference.cases) {
  test(`SPA: same p-value as arch ${reference.arch} (${entry.name})`, () => {
    const { p_value: p } = superiorPredictiveAbility(returns(entry), { blockLength: reference.block_length, iterations: 4000, seed: 1 });
    assert.ok(Math.abs(p - entry.p_value) < 0.03, `${p} instead of ${entry.p_value}`); // 0.03: about four standard errors of 4000 draws
  });
}

test('SPA: bad and volatile candidates do not hide a good one, unlike the Reality Check', () => {
  const matrix = returns(reference.cases.find((entry) => entry.name.includes('among bad')));
  assert.ok(superiorPredictiveAbility(matrix).p_value < 0.05);
  assert.ok(whiteRealityCheck(matrix, { iterations: 1000 }).p_value > 0.5);
});

test('SPA: reproducible, ignores constant candidates, refuses incomplete data', () => {
  const matrix = returns(reference.cases[0]);
  assert.deepEqual(superiorPredictiveAbility(matrix, { iterations: 200 }), superiorPredictiveAbility(matrix, { iterations: 200 }));
  assert.equal(superiorPredictiveAbility(matrix.map((row) => [...row, 0]), { iterations: 200 }).p_value, superiorPredictiveAbility(matrix, { iterations: 200 }).p_value);
  assert.throws(() => superiorPredictiveAbility(matrix.slice(0, 7)), /too short/);
  assert.throws(() => superiorPredictiveAbility([...matrix.slice(1), [NaN, 0, 0, 0, 0]]), /complete matrix/);
  assert.throws(() => superiorPredictiveAbility(matrix.map(() => [0.01])), /variable return/);
});

test('SPA: the validation decision does not read it', () => {
  const input = { metrics: { rank_ic: 0.1, fold_sign_consistency: 1, psr: 1, deflated_sharpe: 1 }, objectives: { portfolio_sharpe: 1 }, fdr: { rejected: true }, pbo: { pbo: 0 },
    realityCheck: { p_value: 0.9 }, validationConfig: { minFoldConsistency: 0.5, minPsr: 0.5, maxPbo: 0.5, fdrAlpha: 0.05 } };
  const checks = independentValidationChecks({ ...input, spa: { p_value: 0.001 } });
  assert.equal(checks.reality_check, false);
  assert.deepEqual(checks, independentValidationChecks(input));
});
