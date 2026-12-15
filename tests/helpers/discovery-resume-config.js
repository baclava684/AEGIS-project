import { syntheticPanel } from '../../src/engine/discovery/synthetic.js';

/** Configuration partagée par le run de référence, le run interrompu et sa reprise (P4-11). */
export function resumeConfig(artifactsDir) {
  return {
    datasetName: 'resume-p4-11',
    seed: 4242,
    target: { horizon: 1, field: 'value' },
    holdout: { fraction: 0.2, minDates: 40 },
    search: { budget: 10, folds: 3, minTrainDates: 80, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['mean', 'ridge', 'random_forest'] },
    validation: { folds: 3, minTrainDates: 80, maxCandidates: 3 },
    portfolio: { mode: 'long_short', topFraction: 0.3, maxWeight: 0.2, longOnly: false },
    costs: { transactionCostBps: 3, slippageBps: 1 },
    artifactsDir,
  };
}

export function resumeBars() {
  return syntheticPanel({ symbols: 16, days: 420, seed: 31, predictive: true });
}
