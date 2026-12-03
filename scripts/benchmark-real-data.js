#!/usr/bin/env node
/**
 * Banc de validation sur **données de marché réelles** (S&P 500, 2013-2018).
 *
 * Objectif : mesurer, hors données synthétiques, la couverture et la qualité
 * des intervalles du moteur prévisionnel — et comparer à une règle de
 * référence simple. Chaque émission n'utilise que l'historique antérieur
 * (walk-forward strict, aucune fuite temporelle).
 *
 * Les données ne sont **jamais** commitées. Deux façons de les obtenir :
 *   1. `node scripts/benchmark-real-data.js --download` (réseau requis), ou
 *   2. `--data <chemin.csv>` avec un fichier déjà présent.
 *
 * Usage :
 *   node scripts/benchmark-real-data.js --data data/external/all_stocks_5yr.csv
 *   node scripts/benchmark-real-data.js --download --horizons 30,90,180 --json out.json
 *
 * Options :
 *   --data <path>        CSV local (date,open,high,low,close,volume,Name)
 *   --download           Télécharge la source de référence si absente
 *   --horizons <list>    Horizons en séances (défaut 30,90,180)
 *   --step <n>           Pas entre émissions (défaut = horizon → non chevauchant)
 *   --max-tickers <n>    Limite le nombre de titres (diagnostic rapide)
 *   --iterations <n>     Tirages bootstrap (défaut 2000)
 *   --json <path>        Écrit le résultat complet en JSON
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { buildCalibrationProfile } from '../src/engine/calibration.js';
import { projectForecastDistribution } from '../src/engine/forecasting.js';
import { logReturns, standardDeviation } from '../src/engine/statistics.js';
import { runForecastEvaluation } from '../src/engine/validation/harness.js';
import {
  blockBootstrapCi,
  effectiveIndependentCount,
  overlapBlockLength,
  pairedBlockPermutation,
  perDateMeans,
  summarizeBy,
  summarizeRecords,
  temporalStability,
} from '../src/engine/validation/metrics.js';
import { REAL_DATA_SOURCE, causalVolatilityRegimes, equalWeightedMarketIndex, parseStockCsv, volatilityRegimes } from '../src/engine/validation/realData.js';

const TRADING_DAYS = 252;
const DEFAULT_DATA_PATH = 'data/external/all_stocks_5yr.csv';

function parseArgs(argv) {
  const options = { horizons: [30, 90, 180], step: null, maxTickers: Infinity, iterations: 2000, json: null, data: null, download: false, calibrated: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--download') options.download = true;
    else if (arg === '--calibrated') options.calibrated = true;
    else if (arg === '--data') options.data = argv[++index];
    else if (arg === '--horizons') options.horizons = argv[++index].split(',').map(Number).filter((value) => value > 0);
    else if (arg === '--step') options.step = Number(argv[++index]);
    else if (arg === '--max-tickers') options.maxTickers = Number(argv[++index]);
    else if (arg === '--iterations') options.iterations = Number(argv[++index]);
    else if (arg === '--json') options.json = argv[++index];
    else throw new RangeError(`Option inconnue : ${arg}`);
  }
  return options;
}

/** Règle historique de référence : bande normale fixe ±1,28 σ sur tout l'historique. */
function oldReferenceModel(features, context) {
  const closes = context.history.map((row) => row.close);
  const returns = logReturns(closes);
  const sigma = (standardDeviation(returns) || 0.2) * Math.sqrt(TRADING_DAYS);
  const horizonSigma = sigma * Math.sqrt(context.horizonDays / TRADING_DAYS);
  const reference = features.last_close;
  return {
    p10: reference * Math.exp(-1.2815515655446004 * horizonSigma),
    p50: reference,
    p90: reference * Math.exp(1.2815515655446004 * horizonSigma),
  };
}

/** Modèle v2 du moteur, sans calibration (corrections neutres). */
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

async function ensureData(options) {
  const path = resolve(options.data || DEFAULT_DATA_PATH);
  if (existsSync(path)) return { path, text: readFileSync(path, 'utf8'), downloaded: false };
  if (!options.download) {
    throw new Error(`Données absentes : ${path}\n  → fournir --data <csv> ou lancer avec --download (source : ${REAL_DATA_SOURCE.url})`);
  }
  mkdirSync(dirname(path), { recursive: true });
  const response = await fetch(REAL_DATA_SOURCE.raw_url);
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}) : ${REAL_DATA_SOURCE.raw_url}`);
  const text = await response.text();
  writeFileSync(path, text);
  return { path, text, downloaded: true };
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

function formatPct(value, digits = 2) {
  return value === null || value === undefined ? 'n/a' : `${value.toFixed(digits)} %`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { path, text, downloaded } = await ensureData(options);
  const sha256 = createHash('sha256').update(text).digest('hex');
  const parsed = parseStockCsv(text, { source: 'dataset:plotly/all_stocks_5yr', minObservations: 300 });
  let tickers = parsed.tickers;
  if (Number.isFinite(options.maxTickers) && options.maxTickers < tickers.length) tickers = tickers.slice(0, options.maxTickers);
  const rowsByTicker = new Map(tickers.map((ticker) => [ticker, parsed.rowsByTicker.get(ticker)]));
  const market = { tickers, rowsByTicker };
  const index = equalWeightedMarketIndex(rowsByTicker);
  const regimes = volatilityRegimes(index);
  const causalRegimes = causalVolatilityRegimes(index);

  const report = {
    generated_at: new Date().toISOString(),
    source: { ...REAL_DATA_SOURCE, local_path: path, sha256, downloaded },
    dataset: { ...parsed.stats, tickers_evaluated: tickers.length },
    methodology: {
      walk_forward: 'Chaque émission n\'utilise que les clôtures de date ≤ date d\'émission.',
      step: 'Pas par défaut égal à l\'horizon : les horizons ne se chevauchent pas.',
      inference: 'Bootstrap et permutation par blocs de dates contiguës (dépendance transversale et temporelle conservée).',
      attestation: 'Aucune attestation de clôture : mode all_available_degraded, qualité réduite — identique au banc synthétique.',
      regimes: 'Deux stratifications sont fournies : ex post (descriptive, seuils pleine période) et causale (terciles expansifs du passé seul, utilisable en temps réel).',
    },
    horizons: {},
  };

  console.log(`Données : ${path}${downloaded ? ' (téléchargées)' : ''}`);
  console.log(`  ${parsed.stats.tickers_kept} titres retenus, ${parsed.stats.first_date} → ${parsed.stats.last_date}, sha256 ${sha256.slice(0, 16)}…`);

  for (const horizonDays of options.horizons) {
    const stepDays = options.step && options.step > 0 ? options.step : horizonDays;
    const started = Date.now();
    const evaluation = runForecastEvaluation({
      market,
      models: { v2: engineModel, ancien: oldReferenceModel },
      calibratedModels: options.calibrated ? { v2_calibre: calibratedEngineModel } : {},
      calibrationProvider: options.calibrated ? calibrationProvider : null,
      calibrationEvery: 1,
      horizonDays,
      stepDays,
      warmup: 260,
    });
    const blockLength = overlapBlockLength(horizonDays, stepDays);
    const horizonReport = { horizon_days: horizonDays, step_days: stepDays, block_length: blockLength, dates: evaluation.dates.length, models: {} };
    for (const [name, records] of Object.entries(evaluation.records)) {
      const summary = summarizeRecords(records);
      const bootstrap = blockBootstrapCi(records, { blockLength, iterations: options.iterations });
      const dependence = effectiveIndependentCount(perDateMeans(records, 'interval'));
      horizonReport.models[name] = {
        ...summary,
        bootstrap_ci: bootstrap,
        effective_independent_dates: dependence,
        by_market_regime: summarizeBy(records, (record) => regimes.get(record.date) || null),
        by_causal_market_regime: summarizeBy(records, (record) => causalRegimes.get(record.date) || null),
        temporal_stability: temporalStability(records, Math.min(5, evaluation.dates.length)),
      };
    }
    horizonReport.significance = {
      note: 'Permutation appariée par blocs de dates (signes). min_p_value = plus petite p-value atteignable avec ce nombre de blocs.',
      interval: pairedBlockPermutation(evaluation.records.v2, evaluation.records.ancien, { metric: 'interval', blockLength, iterations: options.iterations }),
      pinball: pairedBlockPermutation(evaluation.records.v2, evaluation.records.ancien, { metric: 'pinball', blockLength, iterations: options.iterations }),
      coverage: pairedBlockPermutation(evaluation.records.v2, evaluation.records.ancien, { metric: 'covered', blockLength, iterations: options.iterations }),
      mae: pairedBlockPermutation(evaluation.records.v2, evaluation.records.ancien, { metric: 'absError', blockLength, iterations: options.iterations }),
    };
    if (options.calibrated) {
      horizonReport.significance.interval_calibre_vs_v2 = pairedBlockPermutation(evaluation.records.v2_calibre, evaluation.records.v2, { metric: 'interval', blockLength, iterations: options.iterations });
    }
    horizonReport.elapsed_ms = Date.now() - started;
    report.horizons[`${horizonDays}j`] = horizonReport;

    console.log(`\n=== Horizon ${horizonDays} séances (pas ${stepDays}, ${evaluation.dates.length} dates, ${tickers.length} titres, ${(horizonReport.elapsed_ms / 1000).toFixed(1)} s) ===`);
    for (const [name, model] of Object.entries(horizonReport.models)) {
      const ci = model.bootstrap_ci;
      console.log(`  ${name.padEnd(7)} couverture ${formatPct(model.coverage_pct)} [IC95 ${formatPct(ci.coverage_pct.ci_low, 1)} ; ${formatPct(ci.coverage_pct.ci_high, 1)}]`
        + `  IS ${model.interval_score_pct.toFixed(3)} [${ci.interval_score_pct.ci_low.toFixed(2)} ; ${ci.interval_score_pct.ci_high.toFixed(2)}]`
        + `  largeur ${model.width_pct.toFixed(2)}  MAE ${model.mae_pct.toFixed(2)}  RMSE ${model.rmse_pct.toFixed(2)}`
        + `  direction ${formatPct(model.hit_rate_pct)}  dates eff. ${model.effective_independent_dates.n_effective}/${model.effective_independent_dates.n}`);
      for (const [regime, stats] of Object.entries(model.by_market_regime)) {
        console.log(`      ${regime.padEnd(7)} n=${String(stats.n).padStart(5)}  couverture ${formatPct(stats.coverage_pct)}  IS ${stats.interval_score_pct.toFixed(3)}  largeur ${stats.width_pct.toFixed(2)}`);
      }
    }
    const sig = horizonReport.significance;
    console.log(`  v2 − ancien (IS) : Δ ${sig.interval.observed_mean_diff}  p ${sig.interval.p_value} (min ${sig.interval.min_p_value}, ${sig.interval.blocks} blocs${sig.interval.exact ? ', exact' : ''})`);
    console.log(`  v2 − ancien (couv.) : Δ ${sig.coverage.observed_mean_diff}  p ${sig.coverage.p_value}`);
    if (options.calibrated) {
      const cal = horizonReport.models.v2_calibre;
      console.log(`  v2 calibré : couverture ${formatPct(cal.coverage_pct)}  IS ${cal.interval_score_pct.toFixed(3)}  largeur ${cal.width_pct.toFixed(2)}`
        + `  | calibré − v2 (IS) : Δ ${sig.interval_calibre_vs_v2.observed_mean_diff}  p ${sig.interval_calibre_vs_v2.p_value}`);
    }
  }

  if (options.json) {
    writeFileSync(resolve(options.json), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nJSON écrit : ${options.json}`);
  }
}

main().catch((error) => {
  console.error(`Erreur : ${error.message}`);
  process.exitCode = 1;
});
