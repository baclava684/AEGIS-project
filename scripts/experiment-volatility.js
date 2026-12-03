#!/usr/bin/env node
/**
 * Expérience : quel estimateur de volatilité produit les meilleurs intervalles ?
 *
 * Protocole (aucun résultat n'est supposé) :
 * - mêmes variables de marché, même projection, **seule la volatilité injectée
 *   change** — les écarts sont donc attribuables à l'estimateur ;
 * - walk-forward strict : chaque estimation n'utilise que l'historique ≤ date
 *   d'émission ;
 * - deux terrains : données réelles (S&P 500 2013-2018, horizons non
 *   chevauchants) et trois familles de DGP synthétiques × plusieurs graines ;
 * - inférence par blocs de dates (dépendance conservée).
 *
 * Un estimateur n'est retenu que s'il bat la référence `v2` sur les deux
 * terrains, à plusieurs horizons, sans dégrader la couverture.
 *
 * Usage :
 *   node scripts/experiment-volatility.js --real data/external/all_stocks_5yr.csv
 *   node scripts/experiment-volatility.js --families regime_switching,garch --seeds 12
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { projectForecastDistribution } from '../src/engine/forecasting.js';
import { fitGarch } from '../src/engine/quant/timeseries.js';
import { solveLinearSystem } from '../src/engine/quant/linalg.js';
import { TRADING_DAYS_PER_YEAR, ewmaVariance, logReturns, mean, variance, winsorize } from '../src/engine/statistics.js';
import { runForecastEvaluation } from '../src/engine/validation/harness.js';
import {
  overlapBlockLength,
  pairedBlockPermutation,
  summarizeRecords,
} from '../src/engine/validation/metrics.js';
import { parseStockCsv } from '../src/engine/validation/realData.js';
import { buildSyntheticMarket } from '../src/engine/validation/synthetic.js';

const DEFAULT_SEED = 20261202;
const SEED_STRIDE = 7919;

function parseArgs(argv) {
  const options = { real: null, families: [], seeds: 12, horizons: [30, 90, 180], iterations: 1000, json: null, variants: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--real') options.real = argv[++index];
    else if (arg === '--families') options.families = argv[++index].split(',').filter(Boolean);
    else if (arg === '--seeds') options.seeds = Number(argv[++index]);
    else if (arg === '--horizons') options.horizons = argv[++index].split(',').map(Number);
    else if (arg === '--iterations') options.iterations = Number(argv[++index]);
    else if (arg === '--json') options.json = argv[++index];
    else if (arg === '--variants') options.variants = argv[++index].split(',');
    else throw new RangeError(`Option inconnue : ${arg}`);
  }
  if (!options.real && !options.families.length) throw new RangeError('Fournir --real <csv> et/ou --families <liste>.');
  return options;
}

// ─── Estimateurs de volatilité ───────────────────────────────────────────────

/** Variance robuste (MAD winsorisé) — composante du mélange historique. */
function madVariance(returns) {
  const winsorized = winsorize(returns, 0.025, 0.975);
  if (winsorized.length < 5) return null;
  const sorted = [...winsorized].sort((left, right) => left - right);
  const median = sorted[Math.floor(sorted.length / 2)];
  const deviations = winsorized.map((value) => Math.abs(value - median)).sort((left, right) => left - right);
  const mad = deviations[Math.floor(deviations.length / 2)] * 1.482602218505602;
  return mad * mad;
}

function longRunVariance(returns, window) {
  const slice = returns.slice(-window);
  if (slice.length < 20) return null;
  const value = variance(winsorize(slice, 0.01, 0.99));
  return value === null ? null : value;
}

/** Mélange historique, généralisé à un λ et une fenêtre longue. */
function blendVariance(returns, { lambda = 0.965, longWindow = 260, weights = [0.55, 0.30, 0.15] } = {}) {
  const ewma = ewmaVariance(returns, { lambda });
  const longRun = longRunVariance(returns, longWindow);
  const robust = madVariance(returns);
  const fallback = longRun ?? ewma;
  if (fallback === null) return null;
  return weights[0] * (ewma ?? fallback) + weights[1] * (longRun ?? fallback) + weights[2] * (robust ?? fallback);
}

/**
 * Variance moyenne sur l'horizon sous retour vers la moyenne :
 * σ²ₕ = σ²_LR + (σ²ₜ − σ²_LR)·(1 − ρʰ)/(h·(1 − ρ)).
 * ρ = persistance quotidienne de la variance (α + β d'un GARCH).
 */
function meanRevertingVariance(returns, horizon, { rho = 0.97, longWindow = 780, lambda = 0.965 } = {}) {
  const current = ewmaVariance(returns, { lambda });
  const longRun = longRunVariance(returns, longWindow);
  if (current === null || longRun === null) return null;
  const weight = rho >= 0.9999 ? 1 : (1 - rho ** horizon) / (horizon * (1 - rho));
  return longRun + (current - longRun) * weight;
}

/**
 * HAR-RV (Corsi 2009) à horizon h : la variance moyenne future est régressée
 * sur les variances réalisées journalière, hebdomadaire et mensuelle.
 * Coefficients estimés par moindres carrés sur l'historique disponible.
 */
function harVariance(returns, horizon) {
  const n = returns.length;
  if (n < 120 + horizon) return null;
  const rv = returns.map((value) => value * value);
  const prefix = new Float64Array(n + 1);
  for (let index = 0; index < n; index += 1) prefix[index + 1] = prefix[index] + rv[index];
  const avg = (from, to) => (prefix[to + 1] - prefix[from]) / (to - from + 1);
  const xtx = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const xty = [0, 0, 0, 0];
  let rows = 0;
  for (let t = 21; t + horizon < n; t += 1) {
    const x = [1, rv[t], avg(t - 4, t), avg(t - 20, t)];
    const y = avg(t + 1, t + horizon);
    for (let i = 0; i < 4; i += 1) {
      xty[i] += x[i] * y;
      for (let j = 0; j < 4; j += 1) xtx[i][j] += x[i] * x[j];
    }
    rows += 1;
  }
  if (rows < 40) return null;
  // Ridge infime pour stabiliser les colonnes quasi colinéaires.
  const trace = xtx[1][1] + xtx[2][2] + xtx[3][3];
  for (let i = 1; i < 4; i += 1) xtx[i][i] += 1e-8 * trace;
  let beta;
  try {
    beta = solveLinearSystem(xtx, xty);
  } catch {
    return null;
  }
  if (!beta.every(Number.isFinite)) return null;
  const forecast = beta[0] + beta[1] * rv[n - 1] + beta[2] * avg(n - 5, n - 1) + beta[3] * avg(n - 21, n - 1);
  const floor = 0.2 * (longRunVariance(returns, 260) ?? mean(rv));
  if (!Number.isFinite(forecast)) return null;
  return Math.max(forecast, floor);
}

/** GARCH(1,1) : variance moyenne des h prochaines séances. */
function garchVariance(returns, horizon) {
  const slice = returns.slice(-500);
  if (slice.length < 60) return null;
  try {
    const fit = fitGarch(slice, horizon);
    if (!fit || !Array.isArray(fit.forecast_vol) || !fit.forecast_vol.length) return null;
    const average = mean(fit.forecast_vol.map((vol) => vol * vol));
    return Number.isFinite(average) && average > 0 ? average : null;
  } catch {
    return null;
  }
}

/** Plancher conservateur : jamais sous la variance longue. */
function flooredVariance(returns) {
  const ewma = ewmaVariance(returns, { lambda: 0.965 });
  const longRun = longRunVariance(returns, 260);
  if (ewma === null || longRun === null) return null;
  return Math.max(ewma, longRun);
}

/** Catalogue : nom → fonction (retours, horizon) → variance journalière moyenne ou null. */
export const VOLATILITY_ESTIMATORS = Object.freeze({
  v2: () => null, // référence : valeur du moteur, aucune substitution
  ewma94: (returns) => blendVariance(returns, { lambda: 0.94 }),
  ewma90: (returns) => blendVariance(returns, { lambda: 0.90 }),
  lr780: (returns) => blendVariance(returns, { longWindow: 780 }),
  mr97: (returns, horizon) => meanRevertingVariance(returns, horizon, { rho: 0.97 }),
  mr98: (returns, horizon) => meanRevertingVariance(returns, horizon, { rho: 0.98 }),
  har: (returns, horizon) => harVariance(returns, horizon),
  garch: (returns, horizon) => garchVariance(returns, horizon),
  plancher: (returns) => flooredVariance(returns),
});

function makeModel(name, stats) {
  const estimator = VOLATILITY_ESTIMATORS[name];
  return (features, context) => {
    let input = features;
    if (name !== 'v2') {
      const returns = logReturns(context.history.map((row) => row.close));
      const dailyVariance = estimator(returns, context.horizonDays);
      if (dailyVariance === null || !(dailyVariance > 0)) {
        stats.fallbacks[name] = (stats.fallbacks[name] || 0) + 1;
      } else {
        const annualized = Math.min(1.5, Math.max(0.05, Math.sqrt(dailyVariance * TRADING_DAYS_PER_YEAR)));
        input = { ...features, volatility: { ...features.volatility, annualized } };
      }
    }
    return projectForecastDistribution(input, {
      compositeScore: 0,
      signalCoverage: 1,
      horizonDays: context.horizonDays,
      regime: 'neutre',
      calibration: null,
      now: context.now,
    });
  };
}

function evaluate({ market, variants, horizonDays, stepDays, stats, iterations, seed }) {
  const models = Object.fromEntries(variants.map((name) => [name, makeModel(name, stats)]));
  const evaluation = runForecastEvaluation({ market, models, horizonDays, stepDays, warmup: 260 });
  const blockLength = overlapBlockLength(horizonDays, stepDays);
  const result = {};
  for (const [name, records] of Object.entries(evaluation.records)) {
    result[name] = { ...summarizeRecords(records), dates: evaluation.dates.length };
    if (name !== 'v2') {
      result[name].vs_v2 = pairedBlockPermutation(records, evaluation.records.v2, { metric: 'interval', blockLength, iterations, seed });
      result[name].vs_v2_coverage = pairedBlockPermutation(records, evaluation.records.v2, { metric: 'covered', blockLength, iterations, seed });
    }
  }
  return result;
}

function line(name, row) {
  const sig = row.vs_v2 ? `  ΔIS ${row.vs_v2.observed_mean_diff} (p ${row.vs_v2.p_value}, min ${row.vs_v2.min_p_value})` : '  (référence)';
  return `    ${name.padEnd(8)} couv ${row.coverage_pct.toFixed(2)}  IS ${row.interval_score_pct.toFixed(3)}  largeur ${row.width_pct.toFixed(2)}  MAE ${row.mae_pct.toFixed(2)}  dir ${row.hit_rate_pct ?? 'n/a'}${sig}`;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const variants = options.variants || Object.keys(VOLATILITY_ESTIMATORS);
  const stats = { fallbacks: {} };
  const report = { generated_at: new Date().toISOString(), variants, real: {}, synthetic: {} };

  if (options.real) {
    const parsed = parseStockCsv(readFileSync(resolve(options.real), 'utf8'), { source: 'dataset:plotly/all_stocks_5yr', minObservations: 300 });
    const market = { tickers: parsed.tickers, rowsByTicker: parsed.rowsByTicker };
    console.log(`Données réelles : ${parsed.tickers.length} titres, ${parsed.stats.first_date} → ${parsed.stats.last_date}`);
    for (const horizonDays of options.horizons) {
      const started = Date.now();
      const result = evaluate({ market, variants, horizonDays, stepDays: horizonDays, stats, iterations: options.iterations, seed: DEFAULT_SEED });
      report.real[`${horizonDays}j`] = result;
      console.log(`\n  Horizon ${horizonDays} j (pas ${horizonDays}, ${result.v2.dates} dates, ${(Date.now() - started) / 1000 | 0} s)`);
      for (const name of variants) console.log(line(name, result[name]));
    }
  }

  for (const family of options.families) {
    const seeds = Array.from({ length: options.seeds }, (_, index) => DEFAULT_SEED + index * SEED_STRIDE);
    const perVariant = Object.fromEntries(variants.map((name) => [name, []]));
    const started = Date.now();
    for (const seed of seeds) {
      const market = buildSyntheticMarket(family, { seed });
      const result = evaluate({ market, variants, horizonDays: 90, stepDays: 5, stats, iterations: options.iterations, seed });
      for (const name of variants) perVariant[name].push(result[name]);
    }
    report.synthetic[family] = { seeds, runs: perVariant };
    console.log(`\n  ${family} — ${seeds.length} graines, horizon 90 j, pas 5 (${(Date.now() - started) / 1000 | 0} s)`);
    for (const name of variants) {
      const rows = perVariant[name];
      const avg = (key) => mean(rows.map((row) => row[key]));
      const wins = rows.filter((row) => row.interval_score_pct < rows[0].interval_score_pct).length;
      console.log(`    ${name.padEnd(8)} couv ${avg('coverage_pct').toFixed(2)}  IS ${avg('interval_score_pct').toFixed(3)}  largeur ${avg('width_pct').toFixed(2)}  bat v2 : ${wins}/${rows.length} graines`
        + `  p<0,05 : ${rows.filter((row) => row.vs_v2 && row.vs_v2.p_value < 0.05).length}/${rows.length}`);
    }
  }

  console.log(`\n  Replis (données insuffisantes ou estimateur non convergent) : ${JSON.stringify(stats.fallbacks)}`);
  report.fallbacks = stats.fallbacks;
  if (options.json) {
    writeFileSync(resolve(options.json), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`  JSON écrit : ${options.json}`);
  }
}

main();
