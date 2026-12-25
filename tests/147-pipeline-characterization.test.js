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
  // Prices that cannot be relied on always ask for a review, whatever else is known. The first version of ADR-053 forgot the demo data and the close that is not attested.
  let seen = 0; for (const { name, output } of cases) for (const row of output.stored?.forecasts ?? []) { const missing = [row.missing_layers_json ?? row.missing_layers].flat().join(); if (!/volatilite|non_atteste|historique_insuffisant|donnees_demo|provenance_a_verifier/.test(missing)) continue; seen += 1; assert.ok(row.review_flagged === 1 && JSON.stringify(row.model_json).includes('data'), name); }
  assert.ok(seen > 20, `${seen} forecasts on unreliable data`);
});

test('Human review: unreliable prices, too little information, a low confidence, a downgraded or Discord-driven forecast, at the exact limits', () => {
  const review = (forecast, guardrail, known = []) => reviewReasons(known, { confidence: 0.6, ...forecast }, { downgraded: false, discordShare: 0, ...guardrail }).length > 0;
  assert.equal(review(), false); assert.equal(review({ degraded: true }), false, 'a missing layer alone is not a reason'); assert.equal(review({}, {}, ['data']), true); assert.equal(review({}, { downgraded: true }), true);
  assert.equal(review({ confidence: 0.45 }), false); assert.equal(review({ confidence: 0.4499 }), true); assert.equal(review({}, { discordShare: 0.35 }), false); assert.equal(review({}, { discordShare: 0.3501 }), true);
});
