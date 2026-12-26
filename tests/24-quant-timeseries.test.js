// Tests de la couche économétrie de séries temporelles (2026-12-03) :
// prédate Vibe-Trading `timeseries.py` (MIT) + MacKinnon (statsmodels, BSD-3).
// Les valeurs dorées viennent d'un oracle statsmodels 0.15.0 exécuté hors
// ligne (fixture `statsmodels-oracle.json`) : ADF, cointégration d'Engle-Granger,
// causalité de Granger, Durbin-Watson/Ljung-Box, White/Breusch-Pagan, VIF et
// AR(1) d'Ornstein-Uhlenbeck doivent reproduire l'oracle à ~1e-9.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  adfTest,
  autocorrelationTest,
  bootstrapSharpe,
  bootstrapStatistic,
  cointegrationTest,
  computeHalfLife,
  fitGarch,
  fitMarkovRegime,
  fitOrnsteinUhlenbeck,
  findHedgeRatio,
  grangerTest,
  heteroscedasticityTest,
  mackinnonCrit,
  mackinnonP,
  vifTest,
} from '../src/engine/quant/timeseries.js';
import { mulberry32 } from '../src/engine/statistics.js';

const oracle = JSON.parse(readFileSync(new URL('./fixtures/statsmodels-oracle.json', import.meta.url), 'utf8'));
const S = oracle.series;
const E = oracle.expected;

test('mackinnonP : surface 1994 aux points de référence (1 %, 5 %)', () => {
  // Les valeurs critiques asymptotiques 2010 doivent retomber sur les p
  // nominales de la surface 1994 à ~1e-3.
  assert.ok(Math.abs(mackinnonP(-3.43035, 'c', 1) - 0.01) < 2e-3);
  assert.ok(Math.abs(mackinnonP(-2.86154, 'c', 1) - 0.05) < 2e-3);
  assert.equal(mackinnonP(3.0, 'c', 1), 1); // au-dessus du max de la table (2.74)
  assert.equal(mackinnonP(-19.5, 'c', 1), 0); // sous le min de la table
  // Cointégration N=2 : p au CV asymptotique 5 %.
  assert.ok(Math.abs(mackinnonP(-3.33613, 'c', 2) - 0.05) < 2e-3);
});

test('mackinnonCrit : valeurs critiques 2010 (finies + asymtotiques)', () => {
  const asym = mackinnonCrit(1, 'c');
  assert.ok(Math.abs(asym[0] - -3.43035) < 1e-12);
  assert.ok(Math.abs(asym[1] - -2.86154) < 1e-12);
  assert.ok(Math.abs(asym[2] - -2.56677) < 1e-12);
  // Oracles statsmodels (n=500) : identiques à 1e-9.
  const crit500 = mackinnonCrit(1, 'c', 499); // nobs adfuller = 500 − 1 − lag 0
  assert.ok(Math.abs(crit500[0] - E.adf_ar1.crit1) < 1e-9);
  assert.ok(Math.abs(crit500[1] - E.adf_ar1.crit5) < 1e-9);
  assert.throws(() => mackinnonCrit(3, 'c'), RangeError);
});

test('adfTest : reproduit l’oracle statsmodels (AR(1) stationnaire, marche aléatoire)', () => {
  const ar1 = adfTest(S.ar1);
  assert.ok(Math.abs(ar1.adf_statistic - E.adf_ar1.stat) < 1e-9);
  assert.ok(Math.abs(ar1.p_value - E.adf_ar1.p) < 1e-9); // p ≈ 1.4e-27
  assert.equal(ar1.lags_used, E.adf_ar1.lags);
  assert.ok(ar1.is_stationary);
  assert.ok(Math.abs(ar1.critical_values['5%'] - E.adf_ar1.crit5) < 1e-9);

  const rw = adfTest(S.rw);
  assert.ok(Math.abs(rw.adf_statistic - E.adf_rw.stat) < 1e-9);
  assert.ok(Math.abs(rw.p_value - E.adf_rw.p) < 1e-6);
  assert.equal(rw.lags_used, E.adf_rw.lags);
  assert.ok(!rw.is_stationary); // p = 0.312 : on ne rejette pas la racine unitaire

  const resid = adfTest(S.ar);
  assert.ok(Math.abs(resid.adf_statistic - E.adf_ar.stat) < 1e-9);
  assert.ok(Math.abs(resid.p_value - E.adf_ar.p) < 1e-9); // p ≈ 6.6e-19
  assert.equal(resid.lags_used, E.adf_ar.lags);
  // Garde-fous.
  assert.throws(() => adfTest([1, 1, 1, 1]), RangeError);
  assert.throws(() => adfTest([1]), RangeError);
});

test('cointegrationTest : reproduit l’oracle Engle-Granger (paire cointégrée vs indépendante)', () => {
  const yes = cointegrationTest(S.c2, S.c1);
  assert.ok(Math.abs(yes.test_statistic - E.coint_yes.stat) < 1e-9);
  assert.ok(Math.abs(yes.p_value - E.coint_yes.p) < 1e-6);
  assert.ok(Math.abs(yes.critical_values['5%'] - E.coint_yes.crit5) < 1e-9);
  assert.ok(yes.is_cointegrated);

  const no = cointegrationTest(S.d2, S.d1);
  assert.ok(Math.abs(no.test_statistic - E.coint_no.stat) < 1e-9);
  assert.ok(Math.abs(no.p_value - E.coint_no.p) < 1e-6);
  assert.ok(!no.is_cointegrated);

  assert.throws(() => cointegrationTest([1, 2, 3], [1, 2]), RangeError);
});

test('grangerTest : reproduit l’oracle ssr_ftest sur 5 lags (x prédit y)', () => {
  const results = grangerTest(S.gy, S.gx, 5);
  for (let lag = 1; lag <= 5; lag += 1) {
    assert.ok(Math.abs(results[lag] - E.granger[String(lag)]) < 1e-9,
      `lag ${lag}: ${results[lag]} vs ${E.granger[String(lag)]}`);
  }
  assert.throws(() => grangerTest(S.gy, S.gx, 0), RangeError);
});

test('autocorrelationTest : reproduit Durbin-Watson + Ljung-Box de l’oracle', () => {
  const result = autocorrelationTest(S.ar, 10);
  assert.ok(Math.abs(result.durbin_watson - E.dw) < 1e-9);
  assert.ok(result.durbin_watson < 1.5);
  assert.equal(result.dw_interpretation, 'positive autocorrelation');
  for (let i = 0; i < 10; i += 1) {
    assert.ok(Math.abs(result.ljung_box_p[i] - E.ljungbox[i]) < 1e-9, `lag ${i + 1}`);
  }
  assert.ok(result.has_autocorrelation);
  assert.throws(() => autocorrelationTest(S.ar, 400), RangeError);
  assert.throws(() => autocorrelationTest(S.ar, 0), RangeError);
});

test('heteroscedasticityTest : reproduit White + Breusch-Pagan (Koenker) de l’oracle', () => {
  const result = heteroscedasticityTest(S.resid, S.X);
  assert.ok(Math.abs(result.white_p - E.white_p) < 1e-9);
  assert.ok(Math.abs(result.bp_p - E.bp_p) < 1e-9);
  assert.equal(result.has_heteroscedasticity, result.white_p < 0.05 || result.bp_p < 0.05);
  // Structure hétéroscédastique franche : variance croissante avec x.
  const rand = mulberry32(9);
  const n = 400;
  const exog = [];
  const resid = [];
  for (let i = 0; i < n; i += 1) {
    const x = i / n;
    exog.push([x, 1]);
    resid.push((rand() - 0.5) * (0.1 + 2 * x)); // écart-type croissant
  }
  const het = heteroscedasticityTest(resid, exog);
  assert.ok(het.has_heteroscedasticity, `white=${het.white_p} bp=${het.bp_p}`);
  assert.equal(het.fix, 'Use HAC standard errors (Newey-West) or WLS');
});

test('vifTest : reproduit l’oracle VIF + seuils severe/watch', () => {
  const results = vifTest(S.V);
  for (let i = 0; i < 4; i += 1) {
    assert.ok(Math.abs(results[i].VIF - E.vif[i]) < 1e-9, `col ${i}: ${results[i].VIF} vs ${E.vif[i]}`);
  }
  // Collinéarité parfaite (2e colonne = 1re) : VIF infini → severe.
  const rand = mulberry32(4);
  const X = [];
  for (let i = 0; i < 100; i += 1) {
    const a = rand();
    X.push([a, a, rand(), 1]);
  }
  const collinear = vifTest(X);
  assert.equal(collinear[0].concern, 'severe');
  assert.ok(collinear[0].VIF > 10);
  assert.throws(() => vifTest([]), RangeError);
});

test('fitOrnsteinUhlenbeck : reproduit l’AR(1) de l’oracle + formules θ/μ/σ', () => {
  const fit = fitOrnsteinUhlenbeck(S.ou, 1.0);
  assert.ok(Math.abs(fit.ar1_a - E.ou.a) < 1e-9);
  assert.ok(Math.abs(fit.ar1_b - (1 + E.ou.b)) < 1e-9); // fixture = b delta; AR(1) niveaux = 1 + bΔ
  assert.ok(fit.is_mean_reverting); // b = 0.889 ∈ (0,1)
  assert.ok(Math.abs(fit.theta - -Math.log(1 + E.ou.b)) < 1e-9);
  assert.ok(Math.abs(fit.mu - E.ou.a / (1 - (1 + E.ou.b))) < 1e-9);
  assert.ok(Math.abs(fit.half_life - Math.log(2) / fit.theta) < 1e-9);
  assert.ok(Math.abs(fit.stationary_variance - fit.residual_std ** 2 / (1 - fit.ar1_b ** 2)) < 1e-12);
  assert.ok(fit.sigma > 0 && Number.isFinite(fit.sigma));
  // Marche aléatoire : b̂ = 0.9916 ∈ (0,1) → la porte de Vibe (b ∈ (0,1))
  // dit « mean reverting » — c'est la convention du module amont ; le test
  // ADF (p = 0.312) reste le verdict statistique de non-stationnarité.
  const rwFit = fitOrnsteinUhlenbeck(S.rw, 1.0);
  assert.equal(rwFit.is_mean_reverting, rwFit.ar1_b > 0 && rwFit.ar1_b < 1);
  assert.ok(rwFit.half_life > 50); // retour très lent, quasi unit root
  // Série explosive manifeste : b > 1 → pas de retour, demi-vie infinie.
  const explosive = [1];
  for (let i = 1; i < 300; i += 1) explosive.push(1.03 * explosive[i - 1] + ((i % 7) - 3) * 0.5);
  const expFit = fitOrnsteinUhlenbeck(explosive, 1.0);
  assert.ok(expFit.ar1_b > 1);
  assert.ok(!expFit.is_mean_reverting);
  assert.equal(expFit.half_life, Infinity);
  assert.throws(() => fitOrnsteinUhlenbeck(S.ou, 0), RangeError);
  assert.throws(() => fitOrnsteinUhlenbeck([1, 2]), RangeError);
});

test('computeHalfLife / findHedgeRatio : régression delta et ratio de couverture', () => {
  // Série mean-reverting générée : demi-vie proche de la théorie.
  const rand = mulberry32(21);
  const spread = [0];
  for (let i = 1; i < 800; i += 1) {
    spread.push(spread[i - 1] + 0.05 * (0 - spread[i - 1]) + (rand() - 0.5) * 0.1);
  }
  const halfLife = computeHalfLife(spread);
  // Théorique : -ln(2)/ln(1-0.05) ≈ 19.5 pas.
  assert.ok(halfLife > 8 && halfLife < 40, `demi-vie=${halfLife}`);
  // Tendance pure : pas de retour → Infinity.
  const trend = Array.from({ length: 50 }, (_, i) => 100 + 2 * i);
  assert.equal(computeHalfLife(trend), Infinity);
  assert.throws(() => computeHalfLife([1, 1, 1]), RangeError);
  // Couverture : y = 1.5 x + bruit.
  const y = S.c2;
  const x = S.c1;
  const hedge = findHedgeRatio(y, x);
  assert.ok(Math.abs(hedge.hedge_ratio - 1.5217273069865747) < 1e-9); // oracle OLS
  assert.ok(hedge.spread_std > 0);
  assert.ok(Number.isFinite(hedge.half_life) || hedge.half_life === Infinity);
  assert.throws(() => findHedgeRatio([1, 2, 3], [1, 2]), RangeError);
  assert.throws(() => findHedgeRatio([1, 2, 3], [5, 5, 5]), RangeError); // jambe plate
});

test('fitGarch : contraintes, persistance et prévision de volatilité', () => {
  const rand = mulberry32(7);
  const returns = [];
  let variance = 0.0004;
  for (let t = 0; t < 2000; t += 1) {
    const z = (rand() + rand() + rand() + rand() + rand() + rand() - 3) / Math.sqrt(0.5); // var = 1
    variance = 1e-5 + 0.08 * (returns.length ? returns[returns.length - 1] ** 2 : variance) + 0.9 * variance;
    returns.push(Math.sqrt(variance) * z);
  }
  const fit = fitGarch(returns, 5);
  assert.ok(fit.omega > 0);
  assert.ok(fit.alpha >= 0 && fit.beta >= 0);
  assert.ok(fit.persistence >= 0.85 && fit.persistence < 1.0001);
  assert.ok(fit.long_run_vol > 0 && Number.isFinite(fit.long_run_vol));
  assert.equal(fit.forecast_vol.length, 5);
  assert.ok(fit.forecast_vol.every((value) => value > 0 && Number.isFinite(value)));
  assert.ok(fit.aic < 0 && fit.bic < 0); // vraisemblance finie → IC négatifs
  // Persistance = α + β exactement.
  assert.ok(Math.abs(fit.persistence - (fit.alpha + fit.beta)) < 1e-12);
  assert.throws(() => fitGarch(returns, 0), RangeError);
  assert.throws(() => fitGarch([0.01, -0.02, 0.03], 5), RangeError);
});

test('fitGarch: the best likelihood, where one search stopped 18 points away', () => {
  // Reference: scipy 1.18.1, seven searches of 9,000 steps on the same likelihood (26 December 2026).
  const rand = mulberry32(43); const returns = []; let variance = 0.0004;
  for (let t = 0; t < 500; t += 1) {
    const z = Array.from({ length: 6 }, rand).reduce((a, b) => a + b, -3) / Math.sqrt(0.5);
    variance = 2e-4 + 0.35 * (t ? returns[t - 1] ** 2 : variance) + 0.1 * variance;
    returns.push(Math.sqrt(variance) * z * (rand() < 0.03 ? 5 : 1));
  }
  const fit = fitGarch(returns);
  assert.ok(Math.abs((fit.aic - 8) / 2 - -1138.7653852866) < 1e-4, `${(fit.aic - 8) / 2}`);
  assert.ok(Math.abs(fit.alpha - 0.39498) < 1e-3 && Math.abs(fit.beta - 0.02358) < 1e-3 && Math.abs(fit.omega - 4.32541e-4) < 1e-6);
});

test('fitGarch: neither the level nor the scale of a series changes its fit', () => {
  // Searched in the units of the series, a mean of zero did not move (up to one point of likelihood lost), and very small or very large returns were fitted otherwise.
  for (const seed of [3, 11, 27]) {
    const rand = mulberry32(seed); const returns = []; let variance = 2e-4;
    for (let t = 0; t < 400; t += 1) {
      const z = Array.from({ length: 6 }, rand).reduce((a, b) => a + b, -3) / Math.sqrt(0.5);
      variance = 1e-5 + 0.1 * (t ? returns[t - 1] ** 2 : variance) + 0.85 * variance; returns.push(Math.sqrt(variance) * z);
    }
    const center = returns.reduce((a, b) => a + b, 0) / returns.length; const still = fitGarch(returns.map((r) => r - center));
    for (const [shift, scale] of [[0.05, 1], [0, 1e-3], [3, 250]]) {
      const moved = fitGarch(returns.map((r) => (r - center) * scale + shift)); const close = (a, b, limit) => assert.ok(Math.abs(a - b) < limit, `${seed}, ${shift}, ${scale}: ${a} and ${b}`);
      close(moved.aic - 2 * 400 * Math.log(scale), still.aic, 1e-4); close(moved.alpha, still.alpha, 1e-3); close(moved.beta, still.beta, 1e-3); close(moved.current_vol / scale / still.current_vol, 1, 1e-3); close(moved.omega / scale ** 2 / still.omega, 1, 1e-2);
    }
  }
});

test('fitMarkovRegime : EM à 2 régimes, reétiquetage par vol et transition stochastique', () => {
  const rand = mulberry32(11);
  const returns = [];
  let calm = true;
  for (let t = 0; t < 600; t += 1) {
    if (t % 40 === 0) calm = rand() > 0.45;
    const z = (rand() + rand() + rand() + rand() + rand() + rand() - 3) / Math.sqrt(0.5); // var = 1
    returns.push(z * (calm ? 0.005 : 0.03));
  }
  const result = fitMarkovRegime(returns, 2, true);
  assert.equal(result.n_regimes, 2);
  // Reétiquetage canonique : régime 0 = calme.
  assert.ok(result.regime_vols[0] < result.regime_vols[1]);
  assert.ok(result.regime_vols[1] / result.regime_vols[0] > 2, `vols=${result.regime_vols}`);
  // Séparation nette autour des vraies vols 0.005 / 0.03.
  assert.ok(result.regime_vols[0] < 0.012);
  assert.ok(result.regime_vols[1] > 0.018);
  // Transition stochastique par lignes + durées attendues.
  for (const row of result.transition_matrix) {
    assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    assert.ok(row.every((value) => value >= 0));
  }
  assert.ok(result.expected_durations.every((value) => value >= 1));
  assert.equal(result.smoothed_probabilities.length, returns.length);
  // Reference: statsmodels 0.15.0 (MarkovRegression, switching variance), and a backward pass written apart. Smoothed: the whole series is used, not only the days before.
  assert.ok(Math.abs(result.llf - 1784.6168) < Math.log(2), 'the two only differ by the first day'); [0.0050015, 0.0305408].forEach((vol, regime) => assert.ok(Math.abs(result.regime_vols[regime] - vol) < 1e-5));
  for (const [day, smoothed, filtered] of [[41, 0.9643, 0.3412], [80, 0.1749, 0.9024], [240, 0.1830, 0.9053], [360, 0.0555, 0.7146]]) { assert.ok(Math.abs(result.smoothed_probabilities[day].regime_1 - smoothed) < 1e-3, `${day}`); assert.ok(Math.abs(result.filtered_probabilities[day].regime_1 - filtered) < 1e-3, `${day}`); }
  assert.deepEqual(result.smoothed_probabilities.at(-1), result.filtered_probabilities.at(-1));
  const shock = returns.slice(); shock[300] = 3; for (const row of fitMarkovRegime(shock, 2, true).filtered_probabilities) assert.ok(Math.abs(row.regime_0 + row.regime_1 - 1) < 1e-9, 'the probabilities of a day add up to one, with an enormous move too');
  for (const row of result.smoothed_probabilities) {
    const total = row.regime_0 + row.regime_1;
    assert.ok(Math.abs(total - 1) < 1e-9);
  }
  assert.ok(result.current_regime === 0 || result.current_regime === 1);
  assert.ok(result.current_regime_probability > 0 && result.current_regime_probability <= 1);
  assert.ok(Number.isFinite(result.llf) && Number.isFinite(result.aic) && Number.isFinite(result.bic));
  assert.throws(() => fitMarkovRegime(returns, 1), RangeError);
  assert.throws(() => fitMarkovRegime([0.01, -0.01], 2), RangeError);
  // Variance commune (switchingVariance=false) : vols identiques.
  const shared = fitMarkovRegime(returns, 2, false);
  assert.ok(Math.abs(shared.regime_vols[0] - shared.regime_vols[1]) < 1e-9);
});

test('bootstrapStatistic / bootstrapSharpe : déterminisme par graine et IC percentile', () => {
  const rand = mulberry32(3);
  const data = Array.from({ length: 500 }, () => (rand() - 0.5) * 2);
  const meanFn = (sample) => sample.reduce((a, b) => a + b, 0) / sample.length;
  const first = bootstrapStatistic(data, meanFn, { nBootstrap: 500, seed: 42 });
  const second = bootstrapStatistic(data, meanFn, { nBootstrap: 500, seed: 42 });
  assert.equal(first.ci_lower, second.ci_lower); // déterministe
  assert.equal(first.ci_upper, second.ci_upper);
  assert.equal(first.point_estimate, meanFn(data));
  assert.ok(first.ci_lower < first.point_estimate && first.point_estimate < first.ci_upper);
  assert.ok(first.bootstrap_std > 0);
  assert.equal(first.confidence, 0.95);
  const other = bootstrapStatistic(data, meanFn, { nBootstrap: 500, seed: 43 });
  assert.notEqual(first.ci_lower, other.ci_lower); // graine différente → tirage différent
  assert.throws(() => bootstrapStatistic([], meanFn, { seed: 1 }), RangeError);
  assert.throws(() => bootstrapStatistic(data, meanFn, { nBootstrap: 0 }), RangeError);
  assert.throws(() => bootstrapStatistic(data, meanFn, { confidence: 1.5 }), RangeError);

  const sharpe = bootstrapSharpe(data, { nBootstrap: 300, seed: 5 });
  assert.ok(Number.isFinite(sharpe.point_estimate));
  assert.ok(sharpe.ci_lower <= sharpe.ci_upper);
  assert.equal(sharpe.is_significant, sharpe.ci_lower > 0);
});
