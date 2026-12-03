#!/usr/bin/env node
/**
 * Banc de robustesse : plusieurs familles de DGP × plusieurs graines.
 *
 * Pourquoi : le banc historique (`benchmark-algorithm.js`) évalue une seule
 * réalisation de marché. Les mesures par régime et les p-values qui en
 * découlent sont alors dominées par le bruit d'une réalisation unique, et les
 * tests de permutation naïfs ignorent le chevauchement des horizons. Ce banc :
 *
 * 1. répète l'évaluation sur `seeds` graines indépendantes ;
 * 2. utilise plusieurs familles de DGP (régimes, GARCH, sauts) ;
 * 3. infère par blocs de dates contiguës (dépendance temporelle et
 *    transversale conservées) et rapporte la p-value minimale atteignable ;
 * 4. compare v2 à la règle historique **et** à v2 calibré en walk-forward.
 *
 * Usage :
 *   node scripts/benchmark-robustness.js [--families a,b] [--seeds 12]
 *       [--horizon 90] [--step 5] [--iterations 2000] [--json out.json]
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildCalibrationProfile } from '../src/engine/calibration.js';
import { projectForecastDistribution } from '../src/engine/forecasting.js';
import { logReturns, mean, standardDeviation } from '../src/engine/statistics.js';
import { runForecastEvaluation } from '../src/engine/validation/harness.js';
import {
  blockBootstrapCi,
  effectiveIndependentCount,
  overlapBlockLength,
  pairedBlockPermutation,
  perDateMeans,
  sampleStd,
  summarizeRecords,
} from '../src/engine/validation/metrics.js';
import { DGP_FAMILIES, buildSyntheticMarket, regimeOf } from '../src/engine/validation/synthetic.js';

const TRADING_DAYS = 252;
const DEFAULT_SEED = 20261202;
const SEED_STRIDE = 7919;

function parseArgs(argv) {
  const options = {
    families: Object.keys(DGP_FAMILIES),
    seeds: 12,
    horizon: 90,
    step: 5,
    iterations: 2000,
    json: null,
    calibrated: true,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--families') options.families = argv[++index].split(',').map((value) => value.trim()).filter(Boolean);
    else if (arg === '--seeds') options.seeds = Number(argv[++index]);
    else if (arg === '--horizon') options.horizon = Number(argv[++index]);
    else if (arg === '--step') options.step = Number(argv[++index]);
    else if (arg === '--iterations') options.iterations = Number(argv[++index]);
    else if (arg === '--json') options.json = argv[++index];
    else if (arg === '--no-calibrated') options.calibrated = false;
    else throw new RangeError(`Option inconnue : ${arg}`);
  }
  for (const family of options.families) {
    if (!DGP_FAMILIES[family]) throw new RangeError(`Famille inconnue : ${family} (attendu : ${Object.keys(DGP_FAMILIES).join(', ')})`);
  }
  return options;
}

/** Règle historique : bande normale fixe ±1,28 σ sur tout l'historique disponible. */
function oldReferenceModel(features, context) {
  const returns = logReturns(context.history.map((row) => row.close));
  const sigma = (standardDeviation(returns) || 0.2) * Math.sqrt(TRADING_DAYS);
  const horizonSigma = sigma * Math.sqrt(context.horizonDays / TRADING_DAYS);
  const reference = features.last_close;
  return {
    p10: reference * Math.exp(-1.2815515655446004 * horizonSigma),
    p50: reference,
    p90: reference * Math.exp(1.2815515655446004 * horizonSigma),
  };
}

function engineModel(features, context) {
  return projectForecastDistribution(features, {
    compositeScore: 0,
    signalCoverage: 1,
    horizonDays: context.horizonDays,
    regime: 'neutre',
    calibration: null,
    now: context.now,
  });
}

function calibratedEngineModel(features, context, profile) {
  return projectForecastDistribution(features, {
    compositeScore: 0,
    signalCoverage: 1,
    horizonDays: context.horizonDays,
    regime: 'neutre',
    calibration: profile,
    now: context.now,
  });
}

/** Calibration walk-forward : profil reconstruit uniquement sur les résultats échus. */
function calibrationProvider({ asOf, resolved }) {
  return buildCalibrationProfile(resolved.map((item) => item.row), {
    now: new Date(`${asOf}T20:00:00Z`),
    regimeVolatility: null,
    intervalOptions: { targetCoverage: 0.8 },
    halfLifeDays: 240,
  });
}

function describe(values) {
  const clean = values.filter(Number.isFinite);
  if (!clean.length) return { n: 0, mean: null, std: null, min: null, max: null, median: null };
  const sorted = [...clean].sort((left, right) => left - right);
  return {
    n: clean.length,
    mean: Number(mean(clean).toFixed(4)),
    std: Number((sampleStd(clean) ?? 0).toFixed(4)),
    min: Number(sorted[0].toFixed(4)),
    median: Number(sorted[Math.floor(sorted.length / 2)].toFixed(4)),
    max: Number(sorted.at(-1).toFixed(4)),
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const blockLength = overlapBlockLength(options.horizon, options.step);
  const seeds = Array.from({ length: options.seeds }, (_, index) => DEFAULT_SEED + index * SEED_STRIDE);
  const report = {
    generated_at: new Date().toISOString(),
    methodology: {
      families: options.families,
      seeds,
      horizon_days: options.horizon,
      step_days: options.step,
      block_length: blockLength,
      inference: 'Bootstrap et permutation par blocs de dates contiguës ; p-value minimale atteignable rapportée.',
      note: 'Données 100 % synthétiques : aucune conclusion de performance de marché.',
    },
    families: {},
  };

  console.log(`Banc de robustesse — ${options.families.length} familles × ${seeds.length} graines, horizon ${options.horizon}, pas ${options.step}, blocs de ${blockLength} dates`);

  for (const family of options.families) {
    const runs = [];
    for (const seed of seeds) {
      const started = Date.now();
      const market = buildSyntheticMarket(family, { seed });
      const evaluation = runForecastEvaluation({
        market,
        models: { v2: engineModel, ancien: oldReferenceModel },
        calibratedModels: options.calibrated ? { v2_calibre: calibratedEngineModel } : {},
        calibrationProvider: options.calibrated ? calibrationProvider : null,
        horizonDays: options.horizon,
        stepDays: options.step,
        warmup: 280,
        calibrationEvery: 10,
      });
      const run = { seed, elapsed_ms: Date.now() - started, models: {} };
      for (const [name, records] of Object.entries(evaluation.records)) {
        const summary = summarizeRecords(records);
        const bootstrap = blockBootstrapCi(records, { blockLength, iterations: options.iterations, seed });
        run.models[name] = {
          ...summary,
          coverage_ci: [bootstrap.coverage_pct.ci_low, bootstrap.coverage_pct.ci_high],
          interval_ci: [bootstrap.interval_score_pct.ci_low, bootstrap.interval_score_pct.ci_high],
          effective_dates: effectiveIndependentCount(perDateMeans(records, 'interval')),
        };
        if (family === 'regime_switching') {
          const byRegime = {};
          for (const regime of ['calme', 'modere', 'stress']) {
            const subset = records.filter((record) => regimeOf(record.date) === regime);
            byRegime[regime] = summarizeRecords(subset);
          }
          run.models[name].by_regime = byRegime;
        }
      }
      run.significance = {
        interval_v2_vs_ancien: pairedBlockPermutation(evaluation.records.v2, evaluation.records.ancien, { metric: 'interval', blockLength, iterations: options.iterations, seed }),
        coverage_v2_vs_ancien: pairedBlockPermutation(evaluation.records.v2, evaluation.records.ancien, { metric: 'covered', blockLength, iterations: options.iterations, seed }),
      };
      if (options.calibrated) {
        run.significance.interval_calibre_vs_v2 = pairedBlockPermutation(evaluation.records.v2_calibre, evaluation.records.v2, { metric: 'interval', blockLength, iterations: options.iterations, seed });
      }
      runs.push(run);
      const v2 = run.models.v2;
      const old = run.models.ancien;
      console.log(`  ${family.padEnd(17)} seed ${String(seed).padEnd(9)} v2 couv ${v2.coverage_pct.toFixed(1)} IS ${v2.interval_score_pct.toFixed(2)} | ancien couv ${old.coverage_pct.toFixed(1)} IS ${old.interval_score_pct.toFixed(2)}`
        + `${options.calibrated ? ` | calibré IS ${run.models.v2_calibre.interval_score_pct.toFixed(2)}` : ''}`
        + ` | p(bloc) ${run.significance.interval_v2_vs_ancien.p_value} (min ${run.significance.interval_v2_vs_ancien.min_p_value}) — ${(run.elapsed_ms / 1000).toFixed(1)} s`);
    }

    const names = Object.keys(runs[0].models);
    const aggregate = {};
    for (const name of names) {
      aggregate[name] = {
        coverage_pct: describe(runs.map((run) => run.models[name].coverage_pct)),
        interval_score_pct: describe(runs.map((run) => run.models[name].interval_score_pct)),
        width_pct: describe(runs.map((run) => run.models[name].width_pct)),
        mae_pct: describe(runs.map((run) => run.models[name].mae_pct)),
        hit_rate_pct: describe(runs.map((run) => run.models[name].hit_rate_pct)),
      };
      if (family === 'regime_switching') {
        aggregate[name].coverage_by_regime = Object.fromEntries(['calme', 'modere', 'stress'].map((regime) => [
          regime, describe(runs.map((run) => run.models[name].by_regime[regime].coverage_pct)),
        ]));
      }
    }
    const wins = runs.filter((run) => run.models.v2.interval_score_pct < run.models.ancien.interval_score_pct).length;
    const significant = runs.filter((run) => run.significance.interval_v2_vs_ancien.p_value < 0.05).length;
    const familySummary = {
      runs,
      aggregate,
      v2_beats_ancien_runs: wins,
      v2_beats_ancien_pct: Number((wins / runs.length * 100).toFixed(1)),
      significant_runs_p_lt_0_05: significant,
    };
    if (options.calibrated) {
      const calibratedWins = runs.filter((run) => run.models.v2_calibre.interval_score_pct < run.models.v2.interval_score_pct).length;
      familySummary.calibrated_beats_v2_runs = calibratedWins;
      familySummary.calibrated_beats_v2_pct = Number((calibratedWins / runs.length * 100).toFixed(1));
    }
    report.families[family] = familySummary;

    console.log(`  → ${family} : v2 bat l'ancienne règle dans ${wins}/${runs.length} graines ; p(bloc) < 0,05 dans ${significant}/${runs.length}`);
    for (const name of names) {
      const agg = aggregate[name];
      console.log(`      ${name.padEnd(11)} couverture ${agg.coverage_pct.mean} ± ${agg.coverage_pct.std} [${agg.coverage_pct.min} ; ${agg.coverage_pct.max}]  IS ${agg.interval_score_pct.mean} ± ${agg.interval_score_pct.std}`);
    }
  }

  if (options.json) {
    writeFileSync(resolve(options.json), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nJSON écrit : ${options.json}`);
  }
}

main();
