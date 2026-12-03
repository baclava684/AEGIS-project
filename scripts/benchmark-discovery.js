/**
 * Banc de mesure du moteur de découverte.
 *
 * Mesure uniquement ce qui est exécuté ici, sur cette machine : coût de calcul
 * des variables, mise à l'échelle du panel, effet du cache, débit d'évaluation
 * des candidats, comparaison à une base « sans matrice partagée », débit de
 * backtest, et calibration statistique (taux de validation sur un monde sans
 * signal vs un monde avec signal injecté).
 *
 * Aucune de ces mesures ne démontre une performance de marché.
 *
 * Usage : node scripts/benchmark-discovery.js [--json] [--quick]
 */

import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seededRandom, normalFromRandom, sha256 } from '../src/engine/discovery/canonical.js';
import { syntheticPanel } from '../src/engine/discovery/synthetic.js';
import { normalizeBars } from '../src/engine/discovery/data.js';
import {
  createStandardFeatureRegistry,
  computeSymbolFeatures,
  buildFeatureDataset,
  FeatureCache,
} from '../src/engine/discovery/features.js';
import { assignFinalHoldout, panelWalkForwardSplits } from '../src/engine/discovery/validation.js';
import { DiscoveryEngine } from '../src/engine/discovery/engine.js';
import { runBacktest, scoresToTargetWeights } from '../src/engine/discovery/backtest.js';

const QUICK = process.argv.includes('--quick');
const JSON_OUT = process.argv.includes('--json');

function timeIt(action, repeats = 1) {
  let best = Infinity;
  for (let index = 0; index < repeats; index += 1) {
    const started = performance.now();
    action();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

function rssMb() {
  return Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1));
}

const results = {
  generated_at: new Date().toISOString(),
  hardware: {
    node: process.version,
    platform: `${os.platform()} ${os.release()}`,
    cpu: os.cpus()[0]?.model || 'unknown',
    cores: os.cpus().length,
    total_memory_mb: Math.round(os.totalmem() / 1024 / 1024),
    rss_start_mb: rssMb(),
  },
  quick: QUICK,
  sections: {},
};

// ---------------------------------------------------------------- 1. variables
{
  const bars = normalizeBars(syntheticPanel({ symbols: 20, days: 400, seed: 11 }), { source: 'bench' }).bars;
  const registry = createStandardFeatureRegistry();
  const definitions = registry.list();
  const ids = definitions.map((definition) => definition.id);
  const total = timeIt(() => computeSymbolFeatures(bars, registry, ids), QUICK ? 1 : 3);
  const perFeature = [];
  for (const definition of definitions) {
    const milliseconds = timeIt(() => computeSymbolFeatures(bars, registry, [definition.id]), 1);
    perFeature.push({ name: definition.name, family: definition.family, lookback: definition.lookback, ms: Number(milliseconds.toFixed(3)) });
  }
  perFeature.sort((left, right) => right.ms - left.ms);
  results.sections.features = {
    symbols: 20,
    bars: bars.length,
    features: definitions.length,
    total_ms: Number(total.toFixed(1)),
    bars_per_second: Math.round((bars.length / total) * 1000),
    feature_values_per_second: Math.round((bars.length * definitions.length / total) * 1000),
    slowest: perFeature.slice(0, 8),
    fastest: perFeature.slice(-5).reverse(),
    sum_individual_ms: Number(perFeature.reduce((sum, item) => sum + item.ms, 0).toFixed(1)),
  };
}

// ------------------------------------------------------- 2. mise à l'échelle
{
  const cases = QUICK
    ? [{ symbols: 10, days: 400 }, { symbols: 25, days: 400 }]
    : [{ symbols: 10, days: 500 }, { symbols: 25, days: 500 }, { symbols: 50, days: 500 }];
  const scaling = [];
  for (const testCase of cases) {
    const bars = normalizeBars(syntheticPanel({ ...testCase, seed: 7 }), { source: 'bench' }).bars;
    const registry = createStandardFeatureRegistry();
    const cache = new FeatureCache({ maxEntries: 50000 });
    const coldMs = timeIt(() => buildFeatureDataset(bars, { registry, cache, datasetHash: 'cold' }));
    const coldStats = cache.stats();
    const warmMs = timeIt(() => buildFeatureDataset(bars, { registry, cache, datasetHash: 'cold' }));
    const warmStats = cache.stats();
    const noCacheMs = timeIt(() => buildFeatureDataset(bars, { registry }));
    scaling.push({
      symbols: testCase.symbols,
      days: testCase.days,
      bars: bars.length,
      rows_per_second_cold: Math.round((bars.length / coldMs) * 1000),
      cold_ms: Number(coldMs.toFixed(1)),
      warm_ms: Number(warmMs.toFixed(1)),
      no_cache_ms: Number(noCacheMs.toFixed(1)),
      cache_hits: warmStats.hits - coldStats.hits,
      cache_misses: warmStats.misses - coldStats.misses,
      cache_hit_rate: warmStats.hit_rate,
      rss_mb: rssMb(),
    });
  }
  results.sections.panel_scaling = scaling;
}

// --------------------------------------------------- 3. matrice partagée vs naive
{
  const bars = normalizeBars(syntheticPanel({ symbols: 20, days: 400, seed: 13, predictive: true }), { source: 'bench' }).bars;
  const registry = createStandardFeatureRegistry({ windows: [5, 10, 20], momentumWindows: [5, 10, 20] });
  const cache = new FeatureCache({ maxEntries: 50000 });
  const prepareMs = timeIt(() => buildFeatureDataset(bars, { registry, cache, datasetHash: 'shared', horizons: [1, 3, 5] }), 1);
  const sharedMs = prepareMs + timeIt(() => buildFeatureDataset(bars, { registry, cache, datasetHash: 'shared', horizons: [1, 3, 5] }), 1);
  const naiveRuns = 5;
  const naiveMs = timeIt(() => {
    for (let index = 0; index < naiveRuns; index += 1) buildFeatureDataset(bars, { registry, horizons: [1, 3, 5] });
  }, 1);
  results.sections.shared_matrix = {
    panel_bars: bars.length,
    features: registry.list().length,
    candidates: naiveRuns,
    shared_total_ms: Number(sharedMs.toFixed(1)),
    naive_total_ms: Number(naiveMs.toFixed(1)),
    naive_per_candidate_ms: Number((naiveMs / naiveRuns).toFixed(1)),
    speedup_vs_naive: Number((naiveMs / sharedMs).toFixed(2)),
  };
}

// ------------------------------------------------------------- 4. évaluation
{
  const bars = normalizeBars(syntheticPanel({ symbols: 20, days: 450, seed: 17, predictive: true }), { source: 'bench' }).bars;
  const engine = new DiscoveryEngine({
    dbPath: ':memory:',
    config: {
      datasetName: 'bench-eval',
      seed: 909,
      holdout: { fraction: 0.2, minDates: 40 },
      search: { budget: 10, folds: 3, minTrainDates: 80, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['ridge', 'elastic_net', 'random_forest'] },
      validation: { folds: 3, minTrainDates: 80, maxCandidates: 2 },
      artifactsDir: path.join(os.tmpdir(), 'meridian-bench-artifacts'),
    },
  });
  const prepared = engine.prepareDataset(bars, { source: 'bench' });
  const evaluator = engine.createEvaluator(prepared);
  const folds = panelWalkForwardSplits(prepared.dataset, {
    folds: 3, horizon: 5, embargo: 0, minTrainDates: 80, holdoutStart: prepared.dataset.holdout.start_date,
  });
  const generated = engine.generateCandidates();
  const timings = [];
  for (const candidate of generated.candidates.slice(0, 6)) {
    const started = performance.now();
    const evaluation = evaluator.evaluate(candidate, { folds, resource: 2, horizon: 5, field: 'value', runPortfolio: true });
    timings.push({ model: candidate.model.type, ms: performance.now() - started, rank_ic: evaluation.metrics.rank_ic, predictions: evaluation.predictions.length });
  }
  const meanMs = timings.reduce((sum, item) => sum + item.ms, 0) / timings.length;
  results.sections.evaluation = {
    dataset_rows: prepared.dataset.rows.length,
    folds: folds.length,
    candidates_timed: timings.length,
    mean_ms_per_candidate: Number(meanMs.toFixed(1)),
    candidates_per_minute: Number((60000 / meanMs).toFixed(1)),
    per_model: timings,
  };
  engine.close();
}

// --------------------------------------------------------------- 5. backtest
{
  const bars = normalizeBars(syntheticPanel({ symbols: 25, days: 500, seed: 19 }), { source: 'bench' }).bars;
  const bySymbol = new Map();
  for (const bar of bars) {
    if (!bySymbol.has(bar.symbol)) bySymbol.set(bar.symbol, []);
    bySymbol.get(bar.symbol).push(bar);
  }
  const dates = [...new Set(bars.map((bar) => bar.date))].sort();
  const random = seededRandom(4);
  const symbols = [...bySymbol.keys()].sort();
  const scores = new Map(symbols.map((symbol) => [symbol, []]));
  for (let index = 0; index < dates.length; index += 1) {
    for (const symbol of symbols) scores.get(symbol).push(normalFromRandom(random) * 0.1);
  }
  const weights = scoresToTargetWeights(scores, dates, { topK: 5, longOnly: true, maxWeight: 0.25, grossLeverage: 1 });
  const ms = timeIt(() => runBacktest({
    barsBySymbol: bySymbol,
    targetWeights: weights,
    initialCapital: 100000,
    executionLag: 1,
    transactionCostBps: 5,
    slippageBps: 2,
    impactCoefficientBps: 10,
    participationRate: 0.1,
    advWindow: 20,
  }), 2);
  const result = runBacktest({ barsBySymbol: bySymbol, targetWeights: weights, initialCapital: 100000, executionLag: 1, transactionCostBps: 5, slippageBps: 2 });
  results.sections.backtest = {
    symbols: bySymbol.size,
    dates: dates.length,
    bars: bars.length,
    ms: Number(ms.toFixed(1)),
    bars_per_second: Math.round((bars.length / ms) * 1000),
    rebalances: weights.size,
    sharpe: Number((result.metrics.sharpe ?? 0).toFixed(3)),
    total_return_pct: Number((result.metrics.total_return_pct ?? 0).toFixed(2)),
    costs_paid: Number((result.metrics.costs_paid ?? 0).toFixed(2)),
  };
}

// ---------------------------------------------------- 6. calibration statistique
{
  const seeds = QUICK ? [1, 2] : [1, 2, 3, 4, 5];
  const effectSeeds = QUICK ? [31] : [31, 32];
  const runs = [];
  const matchedRuns = [];
  async function runCase({ seed, predictive, matched = false, target = null }) {
    const bars = syntheticPanel({ symbols: 16, days: 420, seed, predictive });
    const engine = new DiscoveryEngine({
      dbPath: ':memory:',
      config: {
        datasetName: `bench-${matched ? 'matched' : 'default'}-${predictive ? 'effect' : 'null'}-${seed}`,
        seed: 5000 + seed,
        target: target || undefined,
        holdout: { fraction: 0.2, minDates: 40 },
        search: { budget: 8, folds: 3, minTrainDates: 80, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['mean', 'ridge', 'random_forest'] },
        validation: { folds: 3, minTrainDates: 80, maxCandidates: 3 },
        ...(matched ? {
          portfolio: { mode: 'long_short', topFraction: 0.3, maxWeight: 0.2, longOnly: false },
          costs: { transactionCostBps: 3, slippageBps: 1 },
        } : {}),
        artifactsDir: path.join(os.tmpdir(), 'meridian-bench-artifacts', `${matched ? 'matched' : 'default'}-${predictive ? 'effect' : 'null'}-${seed}`),
      },
    });
    const started = performance.now();
    const out = await engine.run({ bars, dataset: { source: 'bench' } });
    const ms = performance.now() - started;
    const summary = out.summary;
    const record = {
      world: predictive ? 'signal' : 'null',
      seed,
      target_horizon: engine.config.target.horizon,
      portfolio_mode: engine.config.portfolio.mode,
      duration_ms: Math.round(ms),
      generated: summary.generated_candidates,
      experiments: summary.experiments_total,
      completed: summary.status_counts.completed ?? 0,
      pruned: summary.status_counts.pruned ?? 0,
      failed: summary.status_counts.failed ?? 0,
      screen_passes: summary.initial_screen_passes,
      validated: summary.independently_validated,
      pbo: summary.independent_validation?.pbo?.pbo ?? null,
      reality_check_p: summary.independent_validation?.reality_check?.p_value ?? null,
      statistical_detection: summary.independent_validation?.evaluations
        ?.filter((item) => item.checks?.fdr_significant && item.checks?.positive_rank_ic).length ?? 0,
    };
    (matched ? matchedRuns : runs).push(record);
    engine.close();
  }
  for (const seed of seeds) await runCase({ seed, predictive: false });
  for (const seed of effectSeeds) await runCase({ seed, predictive: true });
  // Configuration alignée : le signal injecté est une autocorrélation de lag 2,
  // donc horizon 1 et portefeuille long-short (neutre au marché).
  const matchedNullSeeds = QUICK ? [1] : [1, 2, 3];
  for (const seed of matchedNullSeeds) await runCase({ seed, predictive: false, matched: true, target: { horizon: 1, field: 'value' } });
  for (const seed of effectSeeds) await runCase({ seed, predictive: true, matched: true, target: { horizon: 1, field: 'value' } });

  const summarize = (list) => {
    const nulls = list.filter((run) => run.world === 'null');
    const effects = list.filter((run) => run.world === 'signal');
    return {
      runs: list,
      null_false_positive_rate: nulls.length ? nulls.filter((run) => run.validated > 0).length / nulls.length : null,
      effect_detection_rate: effects.length ? effects.filter((run) => run.validated > 0).length / effects.length : null,
      null_statistical_detection_rate: nulls.length ? nulls.filter((run) => run.statistical_detection > 0).length / nulls.length : null,
      effect_statistical_detection_rate: effects.length ? effects.filter((run) => run.statistical_detection > 0).length / effects.length : null,
    };
  };
  results.sections.calibration = {
    protocol: 'cible alignée sur l’exécution (lag 1) + fenêtre de validation disjointe + walk-forward purgé + FDR BY + PSR/DSR + PBO + reality check, holdout non consommé',
    ...summarize(runs),
    note: 'config par défaut : horizon 5, portefeuille long-only — le signal lag-2 injecté est exploitable au close suivant mais n’est pas toujours monétisé par ce portefeuille',
  };
  results.sections.calibration_matched = {
    protocol: 'horizon 1, portefeuille long-short, coûts 3+1 bp, mêmes plis et mêmes seuils',
    ...summarize(matchedRuns),
    note: 'configuration alignée sur la structure du signal injecté (autocorrélation de lag 2, exploitable au close suivant)',
  };
}

results.hardware.rss_end_mb = rssMb();
results.digest = sha256(JSON.stringify({ ...results, hardware: { ...results.hardware, rss_end_mb: null } })).slice(0, 16);

if (JSON_OUT) {
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
} else {
  const { features, panel_scaling: scaling, shared_matrix: shared, evaluation, backtest, calibration } = results.sections;
  console.log(`Méridien — banc du moteur de découverte (${results.hardware.node}, ${results.hardware.cpu}, ${results.hardware.cores} cœurs)`);
  console.log('');
  console.log(`Variables : ${features.features} définitions sur ${features.bars} barres en ${features.total_ms} ms`);
  console.log(`  → ${features.bars_per_second} barres/s, ${features.feature_values_per_second} valeurs de variable/s`);
  console.log(`  → plus coûteuse : ${features.slowest[0].name} (${features.slowest[0].ms} ms pour 20 symboles)`);
  console.log('');
  console.log('Mise à l’échelle du panel (variables froides / cache chaud) :');
  for (const row of scaling) {
    console.log(`  ${String(row.symbols).padStart(3)} symboles × ${row.days} j : ${String(row.cold_ms).padStart(7)} ms froid, ${String(row.warm_ms).padStart(7)} ms chaud, ${row.rows_per_second_cold} lignes/s, RSS ${row.rss_mb} Mo`);
  }
  console.log('');
  console.log(`Matrice partagée vs recalcul par candidat : ${shared.shared_total_ms} ms vs ${shared.naive_total_ms} ms → ×${shared.speedup_vs_naive}`);
  console.log(`Évaluation : ${evaluation.mean_ms_per_candidate} ms/candidat → ${evaluation.candidates_per_minute} candidats/min (${evaluation.dataset_rows} lignes, ${evaluation.folds} plis)`);
  console.log(`Backtest : ${backtest.ms} ms pour ${backtest.bars} barres (${backtest.bars_per_second} barres/s), Sharpe ${backtest.sharpe} après coûts`);
  console.log('');
  const { calibration_matched: matched } = results.sections;
  for (const [label, block] of [['horizon 5 + long-only', calibration], ['horizon 1 + long-short', matched]]) {
    console.log(`Calibration ${label} (monde sans signal / signal injecté) :`);
    for (const run of block.runs) {
      console.log(`  ${run.world.padEnd(6)} graine ${String(run.seed).padStart(2)} : ${run.experiments} expériences, ${run.screen_passes} filtrés, ${run.validated} validés, ${run.statistical_detection} détections statistiques, ${run.duration_ms} ms`);
    }
    console.log(`  → faux positifs monde nul : ${(block.null_false_positive_rate * 100).toFixed(0)} % ; détection validée : ${(block.effect_detection_rate * 100).toFixed(0)} %`);
  }
  console.log('');
  console.log(`Empreinte des résultats : ${results.digest}`);
}

const outDir = path.join('docs', 'benchmarks');
fs.mkdirSync(outDir, { recursive: true });
const fileName = path.join(outDir, `discovery-benchmark-${results.generated_at.slice(0, 10)}.json`);
fs.writeFileSync(fileName, `${JSON.stringify(results, null, 2)}\n`);
console.log(`Résultats écrits : ${fileName}`);
