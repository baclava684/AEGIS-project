import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchSpace, configHash, successiveHalving, nsga2, randomSearch } from '../src/engine/discovery/search.js';
import {
  simplifyExpression,
  evaluateExpression,
  expressionToFormula,
  expressionComplexity,
  symbolicSearch,
  SymbolicModel,
} from '../src/engine/discovery/symbolic.js';
import { ResearchStore } from '../src/engine/discovery/store.js';
import { seededRandom, normalFromRandom } from '../src/engine/discovery/canonical.js';
import { ResearchAgent } from '../src/engine/discovery/agents.js';
import { createStandardFeatureRegistry } from '../src/engine/discovery/features.js';

test('SearchSpace : échantillonnage reproductible, normalisation et mutation', () => {
  const space = new SearchSpace({
    x: { type: 'float', min: 0, max: 1 },
    n: { type: 'int', min: 1, max: 5 },
    kind: { type: 'categorical', choices: ['a', 'b'] },
    flag: { type: 'bool' },
  }, { name: 'test', version: '1' });
  const a = space.sample(seededRandom(9));
  const b = space.sample(seededRandom(9));
  assert.deepEqual(a, b);
  assert.deepEqual(space.normalize(a), a);
  const mutated = space.mutate(a, seededRandom(10), { rate: 1 });
  assert.deepEqual(space.normalize(mutated), mutated);
  assert.throws(() => space.normalize({ ...a, n: 99 }), /out of bounds/);
  assert.equal(configHash(a), configHash({ ...a }));
  assert.equal(space.versionHash, space.versionHash);
});

test('successive halving : ressources croissantes et élagage comptabilisé', async () => {
  const candidates = Array.from({ length: 9 }, (_, index) => ({ index }));
  const calls = [];
  const result = await successiveHalving({
    candidates,
    minResource: 1,
    maxResource: 3,
    reductionFactor: 3,
    evaluate: async (candidate, resource) => {
      calls.push({ index: candidate.index, resource });
      return { score: candidate.index };
    },
  });
  assert.equal(result.evaluated, 12);
  assert.equal(result.pruned.length, 6);
  assert.equal(result.promoted.length, 3);
  assert.deepEqual(result.rounds.map((round) => round.resource), [1, 3]);
  assert.ok(calls.every((call) => call.resource === 1 || call.resource === 3));
});

test('NSGA-II : front de Pareto sur deux objectifs antagonistes', async () => {
  const space = new SearchSpace({ x: { type: 'float', min: 0, max: 1 } });
  const result = await nsga2({
    space,
    directions: { gain: 'max', safety: 'max' },
    populationSize: 12,
    generations: 4,
    seed: 4,
    evaluate: async ({ x }) => ({ objectives: { gain: x, safety: 1 - x } }),
  });
  assert.ok(result.evaluated >= 12);
  assert.ok(result.pareto_front.length >= 2);
  for (const item of result.pareto_front) {
    assert.ok(item.objectives.gain >= 0 && item.objectives.gain <= 1);
    assert.ok(Math.abs(item.objectives.gain + item.objectives.safety - 1) < 1e-9);
  }
});

test('recherche aléatoire : budget et déduplication', async () => {
  const space = new SearchSpace({ x: { type: 'int', min: 1, max: 5 } });
  const result = await randomSearch({
    space,
    budget: 5,
    seed: 2,
    evaluate: async (config) => ({ score: config.x }),
  });
  assert.equal(result.unique, 5);
  assert.equal(new Set(result.results.map((item) => item.hash)).size, 5);
});

test('expression symbolique : opérateurs protégés, simplification et formule', () => {
  const expression = {
    type: 'binary',
    op: 'add',
    left: { type: 'binary', op: 'multiply', left: { type: 'constant', value: 1 }, right: { type: 'feature', index: 0 } },
    right: { type: 'binary', op: 'multiply', left: { type: 'feature', index: 1 }, right: { type: 'constant', value: 0 } },
  };
  const simplified = simplifyExpression(expression);
  assert.deepEqual(simplified, { type: 'feature', index: 0 });
  assert.equal(expressionComplexity(simplified), 1);
  assert.equal(evaluateExpression({ type: 'binary', op: 'protected_div', left: { type: 'constant', value: 1 }, right: { type: 'constant', value: 0 } }, []), null);
  assert.equal(evaluateExpression({ type: 'unary', op: 'sqrt_abs', child: { type: 'constant', value: -9 } }, []), 3);
  assert.match(expressionToFormula({ type: 'binary', op: 'subtract', left: { type: 'feature', index: 0 }, right: { type: 'feature', index: 1 } }, ['a', 'b']), /a/);
});

test('programmation génétique : retrouve une relation simple sur validation', () => {
  const random = seededRandom(12);
  const X = [];
  const y = [];
  for (let index = 0; index < 160; index += 1) {
    const a = normalFromRandom(random);
    const b = normalFromRandom(random);
    X.push([a, b]);
    y.push(a - b);
  }
  const train = Array.from({ length: 100 }, (_, index) => index);
  const validation = Array.from({ length: 60 }, (_, index) => index + 100);
  const result = symbolicSearch(X, y, {
    trainIndices: train,
    validationIndices: validation,
    featureCount: 2,
    featureNames: { 0: 'a', 1: 'b' },
    populationSize: 50,
    generations: 8,
    maxDepth: 3,
    seed: 5,
  });
  assert.ok(result.evaluated > 20);
  assert.ok(result.best.validation_rank_ic > 0.9);
  assert.ok(result.pareto_front.length >= 1);
  const model = new SymbolicModel({ populationSize: 40, generations: 5, seed: 5, featureNames: { 0: 'a', 1: 'b' } })
    .fit(X.slice(0, 100), y.slice(0, 100));
  assert.equal(model.predict(X.slice(100)).length, 60);
  assert.equal(model.serialize().kind, 'symbolic');
});

test('store : cycle de vie, déduplication, échecs et checkpoints persistants', () => {
  const store = new ResearchStore(':memory:', { clock: () => '2026-12-03T12:00:00.000Z' });
  store.saveDataset({ id: 'ds', hash: 'h', rows: 10, symbols: 1, quality: {}, schema: {} });
  store.saveFeature({ id: 'f1', name: 'momentum', family: 'momentum', version: '1', formula: 'x', lookback: 2, params: {}, inputs: ['close'], complexity: 1 });
  const hypothesis = store.createHypothesis({ statement: 'test', featureIds: ['f1'], config: { a: 1 } });
  const first = store.createExperiment({ hypothesisId: hypothesis.id, datasetId: 'ds', candidateHash: 'c1', config: { a: 1 }, seed: 1, stage: 'search:r1' });
  assert.equal(first.created, true);
  const duplicate = store.createExperiment({ hypothesisId: hypothesis.id, datasetId: 'ds', candidateHash: 'c1', config: { a: 1 }, seed: 1, stage: 'search:r1' });
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.id, first.id);
  store.markLaunched(first.id, { resource: 1 });
  store.markCompleted(first.id, { metrics: { score: 1 }, objectives: { rank_ic: 0.1 }, validation: {} });
  assert.equal(store.getExperiment(first.id).status, 'completed');
  const failed = store.createExperiment({ datasetId: 'ds', candidateHash: 'c2', config: { a: 2 }, seed: 1, stage: 'search:r1' });
  store.markFailed(failed.id, new Error('boom'));
  assert.equal(store.getExperiment(failed.id).status, 'failed');
  assert.equal(store.countByStatus().failed, 1);
  assert.equal(store.countSearchTrials('ds'), 2);
  store.createRun({ id: 'run1', datasetId: 'ds', config: { seed: 1 } });
  store.saveCheckpoint('run1', 'step', { index: 2 });
  assert.deepEqual(store.getCheckpoint('run1', 'step'), { index: 2 });
  assert.deepEqual(store.listCheckpoints('run1'), { step: { index: 2 } });
  store.reserveHoldoutAccess('ds', 'candidate');
  assert.throws(() => store.reserveHoldoutAccess('ds', 'other'), /already reserved/);
  store.completeHoldoutAccess('ds', { status: 'completed', result: { ok: true } });
  assert.deepEqual(store.getHoldoutAccess('ds').result, { ok: true });
  store.close();
});

test('agent de recherche : propose et analyse sans privilège de validation', () => {
  const agent = new ResearchAgent({ id: 'a1', registry: createStandardFeatureRegistry(), seed: 4 });
  const proposals = agent.propose({ count: 3 });
  assert.equal(proposals.length, 3);
  assert.ok(proposals.every((candidate) => candidate.proposed_by === 'a1'));
  assert.equal(agent.permissions.modify_validation, false);
  assert.throws(() => agent.certify(), /Privilege denied/);
  assert.throws(() => agent.modifyValidation(), /Privilege denied/);
  assert.throws(() => agent.accessHoldout(), /Privilege denied/);
  const analysis = agent.analyze({ status: 'failed', metrics: { rank_ic: 0.1 }, objectives: {} });
  assert.equal(analysis.agent_can_certify, false);
  assert.match(analysis.recommendation, /history/);
});
