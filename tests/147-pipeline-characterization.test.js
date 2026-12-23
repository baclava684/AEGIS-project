import test from 'node:test';
import { compareWithRecord } from './helpers/characterization.js';
import { SCENARIO_NOW, runScenario } from './helpers/pipeline-scenarios.js';

test('Analysis pipeline: same answers, same stored rows, same calls in the same order as recorded', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(SCENARIO_NOW) });
  const cases = []; for (let seed = 1; seed <= 120; seed += 1) cases.push(await runScenario(seed));
  for (const forced of [{ ticker: 'UNKNOWN' }, { trouble: 'forecasts IGNORE' }, { trouble: 'recommendations IGNORE' }, { trouble: 'recommendations ABORT' }]) cases.push(await runScenario(3, forced));
  compareWithRecord('pipeline', cases);
});
