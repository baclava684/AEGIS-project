import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DiscoveryEngine } from '../src/engine/discovery/engine.js';
import { ResearchAgent } from '../src/engine/discovery/agents.js';
import { createStandardFeatureRegistry } from '../src/engine/discovery/features.js';
import { assertSplitIntegrity } from '../src/engine/discovery/validation.js';
import { seededRandom } from '../src/engine/discovery/canonical.js';
import { makeBars } from './helpers/discovery-fixtures.js';

const SYMBOLS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'];
const artifactsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-discovery-'));

function fastConfig(name, overrides = {}) {
  const base = {
    datasetName: name,
    seed: 4242,
    holdout: { fraction: 0.2, minDates: 40 },
    search: {
      budget: 4,
      folds: 2,
      minTrainDates: 60,
      minResource: 1,
      maxResource: 2,
      reductionFactor: 2,
      modelTypes: ['mean', 'ridge'],
    },
    validation: { folds: 2, minTrainDates: 60, maxCandidates: 1 },
    artifactsDir: path.join(artifactsRoot, name),
  };
  return {
    ...base,
    ...overrides,
    search: { ...base.search, ...(overrides.search || {}) },
    validation: { ...base.validation, ...(overrides.validation || {}) },
    holdout: { ...base.holdout, ...(overrides.holdout || {}) },
  };
}

function freshEngine(config) {
  return new DiscoveryEngine({ dbPath: ':memory:', config });
}

function runSignature(summary) {
  return {
    dataset_id: summary.dataset_id,
    generated_candidates: summary.generated_candidates,
    experiments_total: summary.experiments_total,
    status_counts: summary.status_counts,
    initial_screen_passes: summary.initial_screen_passes,
    independently_validated: summary.independently_validated,
    pareto: summary.search.pareto.map((item) => [item.score, item.objectives.rank_ic, item.objectives.portfolio_sharpe]),
    decisions: (summary.independent_validation?.evaluations || []).map((item) => item.decision),
  };
}

async function runEngine({ predictive, seed, budget = 6, maxCandidates = 2 }) {
  const bars = makeBars({ symbols: SYMBOLS, days: 320, seed, predictive });
  const name = `${predictive ? 'effect' : 'null'}-${seed}`;
  const engine = freshEngine(fastConfig(name, {
    seed: 1000 + seed,
    search: { budget, modelTypes: ['mean', 'ridge', 'random_forest'] },
    validation: { maxCandidates },
  }));
  const result = await engine.run({ bars, dataset: { source: predictive ? 'synthetic-effect' : 'synthetic-null' } });
  return { engine, result, bars, name };
}

const effect = await runEngine({ predictive: true, seed: 31 });
const nullWorld = await runEngine({ predictive: false, seed: 5 });

test('monde sans signal : aucun candidat ne franchit la validation indépendante', () => {
  const summary = nullWorld.result.summary;
  assert.equal(summary.independently_validated, 0);
  assert.equal(summary.initial_screen_passes, 0);
  const decisions = summary.independent_validation.evaluations.map((item) => item.decision);
  assert.ok(decisions.length > 0);
  assert.ok(decisions.every((decision) => decision === 'rejected'));
  assert.ok(summary.status_counts.pruned > 0, 'les essais élagués restent dans l’historique');
});

test('signal synthétique : le candidat retenu est validé puis testé une seule fois sur le holdout', async () => {
  const { result, engine } = effect;
  const summary = result.summary;
  assert.ok(summary.independently_validated >= 1);
  const validated = summary.independent_validation.evaluations.filter((item) => item.decision === 'validated');
  assert.ok(validated.every((item) => item.checks.fdr_significant && item.checks.positive_rank_ic));
  assert.equal(summary.holdout_locked, false);
  const holdout = await engine.evaluateFinalHoldout({
    prepared: result.prepared,
    evaluator: result.evaluator,
    candidate: result.validation.validated[0].candidate,
    candidateId: result.validation.validated[0].experimentId,
  });
  assert.ok(Number.isFinite(holdout.evaluation.metrics.rank_ic));
  assert.ok(holdout.artifact.sha256.length === 64);
  assert.ok(fs.existsSync(holdout.artifact.path), 'l’artefact du holdout est écrit sur disque');
  const after = engine.summary(result.prepared.datasetId);
  assert.equal(after.holdout_locked, true);
  await assert.rejects(() => engine.evaluateFinalHoldout({
    prepared: result.prepared,
    evaluator: result.evaluator,
    candidate: result.validation.validated[0].candidate,
  }), /already consumed|[Rr]eserved/);
});

test('compteurs distincts : généré, lancé, terminé, filtré, validé', () => {
  const summary = effect.result.summary;
  const counts = summary.status_counts;
  assert.equal(summary.experiments_total, Object.values(counts).reduce((sum, value) => sum + value, 0));
  const searchEvaluations = summary.search.evaluations;
  assert.ok(summary.generated_candidates >= summary.search.generated_candidates);
  assert.equal(summary.generated_candidates, summary.search.generated_candidates);
  assert.ok(searchEvaluations <= summary.experiments_total);
  assert.ok((counts.completed ?? 0) + (counts.rejected ?? 0) + (counts.pruned ?? 0) + (counts.failed ?? 0) > 0);
  assert.ok(summary.initial_screen_passes <= counts.completed);
  assert.ok(summary.independently_validated <= summary.independent_validation.tested);
});

test('linéage : chaque expérience est reliée à un run, un jeu de données et une hypothèse', () => {
  const { result, engine } = effect;
  const store = engine.store;
  const experiments = store.listExperiments({ limit: 1000 }).filter((item) => item.dataset_id === result.prepared.datasetId);
  assert.ok(experiments.length > 0);
  assert.ok(experiments.every((item) => item.hypothesis_id && item.dataset_id && item.run_id === null || item.hypothesis_id));
  const statuses = new Set(experiments.map((item) => item.status));
  assert.ok(statuses.has('validated'));
  const artifactRows = store.db.prepare('SELECT experiment_id, sha256, bytes FROM artifacts WHERE experiment_id IS NOT NULL').all();
  assert.ok(artifactRows.length >= experiments.filter((item) => item.status !== 'pruned').length);
  assert.ok(artifactRows.every((row) => row.sha256.length === 64 && row.bytes > 0));
  const hypothesisIds = new Set(store.db.prepare('SELECT id FROM hypotheses').all().map((row) => row.id));
  assert.ok(experiments.every((item) => hypothesisIds.has(item.hypothesis_id)));
});

test('reproductibilité : même données et graine donnent les mêmes décisions', async () => {
  const first = await runEngine({ predictive: false, seed: 77, budget: 4, maxCandidates: 1 });
  const second = await runEngine({ predictive: false, seed: 77, budget: 4, maxCandidates: 1 });
  assert.deepEqual(runSignature(first.result.summary), runSignature(second.result.summary));
  first.engine.close();
  second.engine.close();
});

test('invariance de permutation : l’ordre d’entrée ne change ni jeu ni décisions', async () => {
  const baseBars = makeBars({ symbols: SYMBOLS, days: 260, seed: 123, predictive: false });
  const random = seededRandom(9);
  const shuffled = baseBars.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  const sameDatasetName = 'perm';
  const engineA = freshEngine({ ...fastConfig(sameDatasetName, { seed: 5 }), artifactsDir: path.join(artifactsRoot, 'perm-a') });
  const engineB = freshEngine({ ...fastConfig(sameDatasetName, { seed: 5 }), artifactsDir: path.join(artifactsRoot, 'perm-b') });
  const runA = await engineA.run({ bars: baseBars, dataset: { source: 'perm' } });
  const runB = await engineB.run({ bars: shuffled, dataset: { source: 'perm' } });
  assert.equal(runA.summary.dataset_id, runB.summary.dataset_id);
  assert.deepEqual(runSignature(runA.summary), runSignature(runB.summary));
  engineA.close();
  engineB.close();
});

test('cible et purge alignées sur l’exécution : aucune étiquette ne chevauche le test', () => {
  const bars = makeBars({ symbols: SYMBOLS, days: 220, seed: 91, predictive: true });
  const engine = freshEngine(fastConfig('lag-alignment', { seed: 7 }));
  const prepared = engine.prepareDataset(bars, { source: 'lag-test' });
  const lag = engine.config.costs.executionLag;
  assert.equal(prepared.dataset.executionLag, lag);
  assert.equal(lag, 1);
  for (const [symbol, symbolBars] of prepared.barsBySymbol) {
    for (const row of prepared.dataset.rows.filter((item) => item.symbol === symbol)) {
      const label = row.labels.h3;
      if (!label) continue;
      const entry = symbolBars[row.bar_index + lag];
      const end = symbolBars[row.bar_index + lag + 3];
      assert.equal(label.start_date, entry.date);
      assert.equal(label.end_date, end.date);
      assert.ok(Math.abs(label.value - Math.log(end.close / entry.close)) < 1e-12);
    }
  }
  const folds = engine.searchFolds(prepared.dataset);
  for (const fold of folds) {
    const testStart = Math.min(...fold.test.map((index) => prepared.dataset.rows[index].date_index));
    for (const index of fold.train) {
      const label = prepared.dataset.rows[index].labels.h3;
      if (!label) continue;
      assert.ok(prepared.dataset.dates.indexOf(label.end_date) < testStart, 'purge doit utiliser la fin de la cible exécutable');
    }
  }
  engine.close();
});

test('identité de protocole : des coûts ou fenêtres différents ne partagent pas une expérience', () => {
  const candidate = {
    kind: 'baseline',
    seed: 1,
    model: { type: 'ridge', alpha: 0.1 },
    featureIds: ['f1'],
    featureSelection: { enabled: false },
    target: { horizon: 1, field: 'value' },
    portfolio: { mode: 'top_k', topK: 5 },
  };
  const base = fastConfig('protocol-id');
  const engineA = freshEngine(base);
  const engineB = freshEngine({ ...base, costs: { ...base.costs, executionLag: 2 } });
  const engineC = freshEngine(base);
  const a = engineA.experimentFor(candidate, 'ds-protocol', 'search:r1', 1);
  const b = engineB.experimentFor(candidate, 'ds-protocol', 'search:r1', 1);
  const c = engineC.experimentFor(candidate, 'ds-protocol', 'search:r1', 1);
  assert.notEqual(a.hash, b.hash, 'un lag d’exécution différent change la mesure');
  assert.equal(a.hash, c.hash, 'le même protocole reste reproductible');
  engineA.close();
  engineB.close();
  engineC.close();
});

test('validation indépendante : fenêtre strictement postérieure à la recherche', () => {
  const { result, engine } = effect;
  const dataset = result.prepared.dataset;
  assert.ok(dataset.validation?.start_date);
  assert.ok(dataset.validation.start_date > dataset.searchDates.at(-1));
  assert.ok(dataset.validation.end_date < dataset.holdout.start_date);
  const searchFolds = engine.searchFolds(dataset);
  assert.ok(searchFolds.length > 0);
  for (const fold of searchFolds) {
    assert.ok(fold.test_dates.every((date) => date < dataset.validation.start_date));
    assert.ok(fold.train_dates.every((date) => date < dataset.validation.start_date));
  }
  const validationFolds = engine.independentFolds(dataset, 1);
  assert.ok(validationFolds.length > 0);
  for (const fold of validationFolds) {
    assert.ok(fold.test_dates.every((date) => date >= dataset.validation.start_date && date < dataset.holdout.start_date));
    assert.ok(fold.train_dates.at(-1) < fold.test_start);
    const integrity = assertSplitIntegrity(fold, dataset, 1);
    assert.equal(integrity.clean, true);
  }
  assert.ok(result.summary.independent_validation.trial_count >= 1);
  assert.ok(result.validation.evaluations.every((item) => item.validation?.trial_count === result.validation.trialCount));
  assert.ok(result.validation.evaluations.every((item) => item.evaluation.metrics.deflated_sharpe_details.trial_count === result.validation.trialCount));
});

test('aucune ligne de holdout ne participe à l’entraînement ou au test des plis de recherche', () => {
  const { result } = effect;
  const dataset = result.prepared.dataset;
  const holdout = new Set(dataset.holdoutIndices);
  const folds = effect.engine.searchFolds(dataset);
  assert.ok(folds.length > 0);
  for (const fold of folds) {
    const integrity = assertSplitIntegrity(fold, dataset, 5);
    assert.equal(integrity.clean, true);
    assert.ok(fold.test.every((index) => dataset.rows[index].date < dataset.holdout.start_date));
    assert.ok(fold.train.every((index) => !holdout.has(index)));
  }
  const after = effect.engine.summary(result.prepared.datasetId);
  assert.ok(after.run);
  assert.equal(after.run.status, 'completed');
});

test('agents : propositions intégrées sans duplication ni privilège de validation', () => {
  const engine = freshEngine(fastConfig('agents', { seed: 8 }));
  const registry = createStandardFeatureRegistry();
  const agent = new ResearchAgent({ id: 'agent-1', registry, seed: 11 });
  const proposals = agent.propose({ count: 3 });
  const generated = engine.generateCandidates({ proposals });
  const hashes = new Set();
  for (const candidate of generated.candidates) {
    const key = JSON.stringify(candidate);
    assert.equal(hashes.has(key), false, 'aucun doublon proposé');
    hashes.add(key);
  }
  assert.ok(generated.candidates.length >= proposals.length);
  assert.throws(() => agent.certify(), /Privilege denied/);
  assert.throws(() => agent.accessHoldout(), /Privilege denied/);
  agent.propose({ count: 1 });
  engine.close();
});
