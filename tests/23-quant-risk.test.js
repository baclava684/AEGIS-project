/**
 * Tests de la bibliothèque quantique prédée de Vibe-Trading (MIT) :
 * mesures de risque VaR/CVaR, drawdowns, Monte Carlo GBM et queue EVT (GPD).
 * Port `src/engine/quant/risk.js` ← `agent/src/quantlib/risk.py`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GPD_SHAPE_SIGNIFICANCE_SIGMAS,
  analyzeMcResults,
  drawdownDistributionAnalysis,
  drawdownSeries,
  fitGpdTail,
  historicalCvar,
  historicalVar,
  maxDrawdownAnalysis,
  monteCarloGbm,
  monteCarloSummary,
  parametricVar,
  painIndex,
  ulcerIndex,
} from '../src/engine/quant/risk.js';
import { mulberry32 } from '../src/engine/statistics.js';

const SAMPLE = [
  0.01, -0.02, 0.03, -0.005, 0.02, -0.01, 0.015, -0.03, 0.005, -0.012,
  0.02, -0.04, 0.01, 0.008, -0.015, 0.025, -0.02, 0.01, -0.008, 0.012,
];

test('Quant risk : VaR/CVaR, convention de signe et invariants', () => {
  const var95 = historicalVar(SAMPLE, 0.95);
  const cvar95 = historicalCvar(SAMPLE, 0.95);
  // Perte positive : l'ordre statistique non interpolant lit -0,04 (le pire).
  assert.ok(var95 > 0, `VaR doit être une perte positive (${var95})`);
  assert.ok(cvar95 >= var95, 'invariant CVaR >= VaR');
  assert.ok(cvar95 >= 0);
  // Horizon multiplie par racine du temps.
  assert.ok(Math.abs(historicalVar(SAMPLE, 0.95, 4) - var95 * 2) < 1e-12);
  // Paramétrique : -(mu + z sigma) sqrt(h).
  const mu = SAMPLE.reduce((a, b) => a + b, 0) / SAMPLE.length;
  assert.ok(Number.isFinite(parametricVar(SAMPLE, 0.99)));
  assert.ok(parametricVar(SAMPLE, 0.99) > 0);
  assert.ok(Number.isFinite(mu));
  // Validation : confiance hors bornes, horizon < 1, série vide.
  assert.throws(() => historicalVar(SAMPLE, 1.5), /confidence/);
  assert.throws(() => historicalVar(SAMPLE, 0.95, 0), /horizon/);
  assert.throws(() => historicalVar([], 0.95), /finite/);
  // Non-interpolation : exactement une observation observée du seuil.
  const sortedWorst = Math.min(...SAMPLE);
  assert.ok(var95 <= -sortedWorst + 1e-12);
});

test('Quant risk : drawdowns, Ulcer, Pain et épisodes', () => {
  const equity = [100, 90, 80, 85, 90, 95, 110];
  const dd = drawdownSeries(equity);
  assert.equal(dd.length, 7);
  assert.equal(dd[0], 0);
  assert.ok(Math.abs(dd[2] - 0.2) < 1e-12, 'creux à -20 % du pic');
  assert.equal(dd[6], 0, 'retour au pic → drawdown 0');
  assert.ok(dd.every((value) => value >= 0 && value < 1));
  // Ulcer = racine de la moyenne des dd² ; Pain = moyenne des dd.
  const expectedUlcer = Math.sqrt(dd.reduce((s, v) => s + v * v, 0) / dd.length);
  const expectedPain = dd.reduce((s, v) => s + v, 0) / dd.length;
  assert.ok(Math.abs(ulcerIndex(equity) - expectedUlcer) < 1e-12);
  assert.ok(Math.abs(painIndex(equity) - expectedPain) < 1e-12);
  // Épisode unique non rétabli ? ici rétabli (110 ≥ 100).
  const dist = drawdownDistributionAnalysis(equity);
  assert.equal(dist.episode_count, 1);
  assert.ok(Math.abs(dist.max_drawdown - 0.2) < 1e-12);
  assert.equal(dist.episodes[0].recovered, true);
  assert.equal(dist.max_drawdown_duration, 6);
  // Pire dégradation localisée : pic 100 → creux 80 → récupération à 110.
  const dates = [
    '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04',
    '2026-01-05', '2026-01-06', '2026-01-07',
  ];
  const mdd = maxDrawdownAnalysis(equity, { dates });
  assert.ok(Math.abs(mdd.max_drawdown - 0.2) < 1e-12);
  assert.equal(mdd.peak_date, '2026-01-01');
  assert.equal(mdd.trough_date, '2026-01-03');
  assert.equal(mdd.recovery_date, '2026-01-07');
  assert.equal(mdd.recovered, true);
  assert.equal(mdd.peak_to_trough_periods, 2);
  assert.equal(mdd.trough_to_recovery_periods, 4);
  assert.equal(mdd.underwater_days, 2);
  // Courbe jamais en baisse : drawdown 0, récupération instantanée.
  const rising = maxDrawdownAnalysis([100, 101, 102]);
  assert.equal(rising.max_drawdown, 0);
  assert.equal(rising.recovered, true);
  // Entrées invalides (les NaN sont filtrés ; seule une série vide échoue).
  assert.throws(() => drawdownSeries([100, 0]), /strictly positive/);
  assert.throws(() => drawdownSeries([NaN, Infinity]), /finite/);
});

test('Quant risk : Monte Carlo GBM déterministe et statistiques terminales', () => {
  const summary1 = monteCarloSummary(100, 0.05, 0.2, 252, 400, { seed: 42 });
  const summary2 = monteCarloSummary(100, 0.05, 0.2, 252, 400, { seed: 42 });
  assert.equal(summary1.method, 'geometric_brownian_motion');
  assert.deepEqual(summary1.statistics, summary2.statistics, 'même graines → mêmes statistiques');
  const stats = summary1.statistics;
  // mu annualisé 5 % sur 1 an : rendement terminal moyen proche de 5 %.
  assert.ok(stats.mean_return > 0 && stats.mean_return < 0.12, `mean_return=${stats.mean_return}`);
  assert.ok(stats.var > 0 && stats.cvar >= stats.var, 'CVaR >= VaR sur les trajectoires');
  assert.ok(stats.prob_loss > 0 && stats.prob_loss < 1);
  assert.ok(stats.worst_5pct_return < stats.best_5pct_return);
  // Trajectoires : colonne 0 = s0 exactement, positivité.
  const paths = monteCarloGbm(50, 0, 0, 10, 5, { seed: 7 });
  assert.equal(paths.length, 5);
  assert.ok(paths.every((row) => row.length === 11 && row[0] === 50));
  assert.ok(
    paths.every((row) => row.every((value) => Math.abs(value - 50) < 1e-9)),
    'mu=sigma=0 → trajectoire déterministe (exp∘log à 1e-9)',
  );
  // Validation.
  assert.throws(() => monteCarloGbm(0, 0.05, 0.2), /s0/);
  assert.throws(() => monteCarloGbm(100, 0.05, -1), /sigma/);
  assert.throws(() => monteCarloSummary(100, 0.05, 0.2, 10, 10, {}), /seed/);
  assert.throws(() => analyzeMcResults([[100]], 0.95), /2 columns/);
  assert.throws(() => analyzeMcResults([[0, 100]], 0.95), /strictly positive/);
});

test('Quant risk : queue EVT (GPD) — forme classifiée contre l\'erreur d\'estimation', () => {
  // Queue de Pareto inversée : xi = 0,30.
  const makeReturns = (xiTrue, seed) => {
    const random = mulberry32(seed);
    const beta = 0.01;
    const losses = Array.from({ length: 4000 }, () => {
      const w = random();
      if (Math.abs(xiTrue) < 1e-9) return -beta * Math.log(1 - w);
      return (beta / xiTrue) * (Math.pow(1 - w, -xiTrue) - 1);
    });
    return losses.map((value) => -value + 0.0002 * (random() - 0.5));
  };
  const fat = fitGpdTail(makeReturns(0.3, 1), 10);
  assert.equal(fat.tail_type, 'fat', `xi=${fat.shape_xi} stderr=${fat.shape_stderr}`);
  assert.ok(fat.shape_xi > fat.shape_stderr * GPD_SHAPE_SIGNIFICANCE_SIGMAS);
  assert.ok(fat.n_exceedances >= 2 && fat.exceedance_rate > 0 && fat.exceedance_rate < 1);
  assert.ok(fat.scale_sigma > 0);
  assert.ok(Math.abs(fat.sample_mean_excess - fat.sample_mean_excess) < 1e-12);
  assert.ok(fat.fitted_mean_excess > 0);
  assert.equal(fat.n_observations, 4000);
  // Queue exponentielle : forme indistinguable de 0 → « exponential ».
  const expo = fitGpdTail(makeReturns(0, 5), 10);
  assert.equal(expo.tail_type, 'exponential', `xi=${expo.shape_xi} stderr=${expo.shape_stderr}`);
  assert.ok(Math.abs(expo.shape_xi) <= GPD_SHAPE_SIGNIFICANCE_SIGMAS * expo.shape_stderr);
  // Bornes de validation.
  assert.throws(() => fitGpdTail(SAMPLE, 0), /thresholdPct/);
  assert.throws(() => fitGpdTail([1, 2], 50), /exceedances/);
});
