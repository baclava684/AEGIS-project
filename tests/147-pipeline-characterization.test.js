import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewReasons } from '../src/engine/pipeline/persist.js';
import { compareWithRecord } from './helpers/characterization.js';
import { SCENARIO_NOW, runScenario } from './helpers/pipeline-scenarios.js';

test('Analysis pipeline: same answers, same stored rows, same calls in the same order as recorded', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(SCENARIO_NOW) });
  const cases = []; for (let seed = 1; seed <= 120; seed += 1) cases.push(await runScenario(seed));
  for (const forced of [{ ticker: 'UNKNOWN' }, { trouble: 'forecasts IGNORE' }, { trouble: 'recommendations IGNORE' }, { trouble: 'recommendations ABORT' }]) cases.push(await runScenario(3, forced));
  compareWithRecord('pipeline', cases);
});

test('Human review: unreliable prices, too little information, a low confidence, a downgraded or Discord-driven forecast, at the exact limits', () => {
  const review = (forecast, guardrail, known = []) => reviewReasons(known, { confidence: 0.6, ...forecast }, { downgraded: false, discordShare: 0, ...guardrail }).length > 0;
  assert.equal(review(), false); assert.equal(review({ degraded: true }), false, 'a missing layer alone is not a reason'); assert.equal(review({}, {}, ['data']), true); assert.equal(review({}, { downgraded: true }), true);
  assert.equal(review({ confidence: 0.45 }), false); assert.equal(review({ confidence: 0.4499 }), true); assert.equal(review({}, { discordShare: 0.35 }), false); assert.equal(review({}, { discordShare: 0.3501 }), true);
});
