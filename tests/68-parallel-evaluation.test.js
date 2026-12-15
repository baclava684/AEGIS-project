import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { DiscoveryEngine } from '../src/engine/discovery/engine.js';
import { syntheticPanel } from '../src/engine/discovery/synthetic.js';
import { mapOrdered } from '../src/engine/discovery/evaluatorPool.js';

const config = (workers) => ({
  datasetName: 'p4-9', seed: 77, target: { horizon: 1, field: 'value' }, holdout: { fraction: 0.2, minDates: 40 },
  search: { budget: 8, folds: 3, minTrainDates: 80, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['mean', 'ridge'], workers },
  validation: { folds: 3, minTrainDates: 80, maxCandidates: 2 },
  portfolio: { mode: 'long_short', topFraction: 0.3, maxWeight: 0.2, longOnly: false },
  costs: { transactionCostBps: 3, slippageBps: 1 },
  artifactsDir: path.join(os.tmpdir(), `meridien-p4-9-${workers}-${process.pid}`),
});

async function snapshot(workers) {
  const engine = new DiscoveryEngine({ dbPath: ':memory:', config: config(workers) });
  try {
    const out = await engine.run({ bars: syntheticPanel({ symbols: 12, days: 360, seed: 31, predictive: true }), dataset: { source: 'test' } });
    return {
      rows: engine.store.listExperiments({ limit: 100_000 }).map((e) => [e.id, e.stage, e.status, JSON.stringify(e.metrics)]).sort(),
      validated: out.summary.independently_validated,
      poolClosed: engine.evaluatorPool === null || engine.evaluatorPool === undefined,
    };
  } finally { engine.close(); }
}

test('P4-9 : évaluation parallèle strictement identique au séquentiel, pool arrêté en fin de run', { timeout: 300_000 }, async () => {
  const sequential = await snapshot(1);
  const parallel = await snapshot(2);
  assert.ok(sequential.rows.length > 5);
  assert.deepEqual(parallel.rows, sequential.rows, 'mêmes expériences, statuts et métriques');
  assert.equal(parallel.validated, sequential.validated);
  assert.equal(parallel.poolClosed, true);
});

test('P4-9 : mapOrdered respecte l’ordre et la limite de concurrence', async () => {
  let active = 0; let peak = 0;
  const out = await mapOrdered([5, 1, 3, 2, 4], 2, async (v) => {
    active += 1; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, v * 5));
    active -= 1;
    return v * 10;
  });
  assert.deepEqual(out, [50, 10, 30, 20, 40]);
  assert.equal(peak, 2);
});

test('P4-9 : ordre des expériences = ordre d’insertion, indépendant de l’horloge (écritures dans la même milliseconde)', async () => {
  const { ResearchStore } = await import('../src/engine/discovery/store.js');
  // Horloge figée : toutes les lignes ont le même created_at, comme deux écritures dans la même milliseconde.
  const store = new ResearchStore(':memory:', { clock: () => '2026-12-15T00:00:00.000Z' });
  try {
    store.saveDataset({ id: 'ds_order', hash: 'h', rows: 1, symbols: 1 });
    const inserted = [];
    for (let i = 0; i < 12; i += 1) {
      inserted.push(store.createExperiment({ datasetId: 'ds_order', candidateHash: `cand_${i}`, config: { i }, seed: 1, stage: 'search:r1' }).id);
    }
    assert.notDeepEqual([...inserted].sort(), inserted, 'les identifiants (hachés) ne sont pas déjà triés : le test discrimine');
    assert.deepEqual(store.listExperiments({ stage: 'search:r1', limit: 100 }).map((e) => e.id), inserted);
  } finally { store.close?.(); }
});
