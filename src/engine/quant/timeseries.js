/**
 * Économétrie de séries temporelles : stationnarité, cointégration,
 * mean-reversion, causalité de Granger, GARCH, régimes de Markov,
 * diagnostics de régression et bootstrap.
 *
 * Port adaptatif de Vibe-Trading (**MIT**, `agent/src/quantlib/timeseries.py`),
 * « Copyright (c) 2026 Vibe-Trading Contributors ». Écarts d'adaptation
 * assumés :
 * - `statsmodels`/`arch` remplacés par des implémentations maison sans
 *   dépendance (OLS, ADF autolag AIC, Engle-Granger, F de Granger,
 *   GARCH(1,1) par MLE + Nelder-Mead, HMM gaussien par EM) ;
 * - les surfaces de réponse de MacKinnon (1994 p-values, 2010 valeurs
 *   critiques) sont reprises de `statsmodels/tsa/adfvalues.py`
 *   (**BSD-3-Clause**, MacKinnon 1994/2010) — tables académiques publiées,
 *   attribution ici ;
 * - les tableaux pandas → tableaux JS ; `filtered_probabilities` est un
 *   tableau `{regime_k: p}[]` indexé sur les positions d'observation.
 */

import {
  chi2Sf,
  fSf,
  matMul,
  ols,
  normalCdf,
  transpose,
} from './linalg.js';
import { mean, mulberry32, quantile, standardDeviation } from '../statistics.js';

const TAU_STAR = {
  c: [-1.61, -2.62, -3.13, -3.47, -3.78, -3.93],
  n: [-1.04, -1.53, -2.68, -3.09, -3.07, -3.77],
};
const TAU_MIN = {
  c: [-18.83, -18.86, -23.48, -28.07, -25.96, -23.27],
  n: [-19.04, -19.62, -21.21, -23.25, -21.63, -25.74],
};
const TAU_MAX = {
  c: [2.74, 0.92, 0.55, 0.61, 0.79, 1.0],
  n: [Infinity, 1.51, 0.86, 0.88, 1.05, 1.24],
};
// Petites valeurs de statistique (queues) : [a, b, c] × scaling [1, 1, 1e-2].
const TAU_SMALLP = {
  c: [[2.1659, 1.4412, 3.8269], [2.92, 1.5012, 3.9796]],
  n: [[0.6344, 1.2378, 3.2496], [1.9129, 1.3857, 3.5322]],
};
const SMALLP_SCALING = [1, 1, 1e-2];
// Grandes valeurs : [a, b, c, d] × scaling [1, 1e-1, 1e-1, 1e-2].
const TAU_LARGEP = {
  c: [[1.7339, 9.3202, -1.2745, -1.0368], [2.1945, 6.4695, -2.9198, -4.2377]],
  n: [[0.4797, 9.3557, -0.6999, 3.3066], [1.5578, 8.558, -2.083, -3.3549]],
};
const LARGEP_SCALING = [1, 1e-1, 1e-1, 1e-2];
// MacKinnon 2010 : [1%, 5%, 10%] × coefficients [const, 1/n, 1/n², 1/n³]
// (N = nombre de séries I(1) ; ADF → N = 1 ; cointégration paire → N = 2).
const TAU_2010 = {
  c: [
    [[-3.43035, -6.5393, -16.786, -79.433], [-2.86154, -2.8903, -4.234, -40.040], [-2.56677, -1.5384, -2.809, 0]],
    [[-3.89644, -10.9519, -33.527, 0], [-3.33613, -6.1101, -6.823, 0], [-3.04445, -4.2412, -2.720, 0]],
  ],
  n: [
    [[-2.56574, -2.2358, -3.627, 0], [-1.94100, -0.2686, -3.365, 31.223], [-1.61682, 0.2656, -2.714, 25.364]],
  ],
};

function polyvalHighFirst(coefficientsHighFirst, x) {
  // coefficients[0] × x^(n-1) + ... + coefficients[n-1] (convention numpy.polyval).
  let result = 0;
  for (const coefficient of coefficientsHighFirst) result = result * x + coefficient;
  return result;
}

/** p-value approximative de MacKinnon (1994) pour un test de racine unitaire. */
export function mackinnonP(testStat, regression = 'c', N = 1) {
  const row = N - 1;
  if (!(row >= 0 && row < TAU_STAR[regression].length)) {
    throw new RangeError(`mackinnonP: N=${N} outside the table for regression='${regression}'`);
  }
  if (testStat > TAU_MAX[regression][row]) return 1;
  if (testStat < TAU_MIN[regression][row]) return 0;
  const scaled = testStat <= TAU_STAR[regression][row]
    ? TAU_SMALLP[regression][row].map((value, index) => value * SMALLP_SCALING[index])
    : TAU_LARGEP[regression][row].map((value, index) => value * LARGEP_SCALING[index]);
  // polyval(scaled[::-1], stat) : le coefficient constant d'abord.
  const reversedCoef = scaled.slice().reverse();
  return normalCdf(polyvalHighFirst(reversedCoef, testStat));
}

/** Valeurs critiques de MacKinnon (2010), avec correction finie en 1/nobs. */
export function mackinnonCrit(N = 1, regression = 'c', nobs = Infinity) {
  const table = TAU_2010[regression];
  if (!table || N - 1 >= table.length) {
    throw new RangeError(`mackinnonCrit: N=${N} outside the table for regression='${regression}'`);
  }
  const rows = table[N - 1];
  if (!Number.isFinite(nobs)) return rows.map((coefficients) => coefficients[0]);
  // polyval(row[::-1], 1/nobs) — les coefficients vont du plus haut degré au constant.
  return rows.map((coefficients) => polyvalHighFirst(coefficients.slice().reverse(), 1 / nobs));
}

function cleanFinite(values, label) {
  const clean = Array.from(values).filter((value) => Number.isFinite(value));
  if (clean.length < 2) throw new RangeError(`${label} requires at least 2 finite observations`);
  return clean;
}

function olsWithT(endog, exog) {
  const fit = ols(endog, exog);
  const xtx = matMul(transpose(exog), exog);
  const inv = inverseSafe(xtx);
  const tvalues = fit.coefficients.map((coefficient, index) => {
    if (!inv) return NaN;
    const variance = fit.sigma2 * inv[index][index];
    if (!(variance > 0)) return NaN;
    return coefficient / Math.sqrt(variance);
  });
  return { ...fit, tvalues, inv };
}

function inverseSafe(matrix) {
  const n = matrix.length;
  const augmented = matrix.map((row, index) => [
    ...row,
    ...Array.from({ length: n }, (_, column) => (column === index ? 1 : 0)),
  ]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-14) return null;
    [augmented[pivot], augmented[column]] = [augmented[column], augmented[pivot]];
    const divisor = augmented[column][column];
    for (let col = column; col < 2 * n; col += 1) augmented[column][col] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (factor === 0) continue;
      for (let col = column; col < 2 * n; col += 1) augmented[row][col] -= factor * augmented[column][col];
    }
  }
  return augmented.map((row) => row.slice(n));
}

/**
 * Test ADF (racine unitaire) avec sélection de lags par AIC, régression à
 * constante. H0 : racine unitaire (non stationnaire).
 * Conventions alignées sur `statsmodels.tsa.stattools.adfuller` : matrice de
 * lags « trim both », colonne de niveau en tête, constante en fin de design
 * final, stat = t du coefficient de niveau, sélection sur échantillon fixe
 * (t = maxlag..n-2) puis refit sur l'échantillon du lag retenu.
 */
export function adfTest(series, significance = 0.05, { maxlag = null, autolag = 'aic' } = {}) {
  const x = cleanFinite(series, 'adfTest');
  const n = x.length;
  if (x.every((value) => value === x[0])) throw new RangeError('adfTest: constant series');
  const ntrend = 1; // régression 'c'
  let maxLag = maxlag;
  if (maxLag === null || maxLag === undefined) {
    maxLag = Math.ceil(12 * Math.pow(n / 100, 0.25));
    maxLag = Math.min(Math.floor(n / 2) - ntrend - 1, maxLag);
    if (maxLag < 0) throw new RangeError('adfTest: sample too short for the chosen regression');
  }
  const dy = [];
  for (let i = 1; i < n; i += 1) dy.push(x[i] - x[i - 1]);
  const levelAt = (row) => x[row]; // niveau y_t pour la ligne t (dy index t)
  let bestLag = 0;
  let icBest = Infinity;
  if (autolag === 'aic') {
    // Sélection sur échantillon fixe (t = maxLag..n-2), design
    // [const, niveau, dy_1..dy_L] — l'ordre des colonnes est sans effet sur l'IC.
    for (let L = 0; L <= maxLag; L += 1) {
      const rows = [];
      const dependent = [];
      for (let t = maxLag; t <= n - 2; t += 1) {
        dependent.push(dy[t]);
        const row = [1, levelAt(t)];
        for (let lag = 1; lag <= L; lag += 1) row.push(dy[t - lag]);
        rows.push(row);
      }
      const fit = ols(dependent, rows);
      const kParams = L + 2; // niveau + L lags + constante
      const ssr = fit.residuals.reduce((sum, value) => sum + value * value, 0);
      const icExact = dependent.length * Math.log(Math.max(ssr / dependent.length, 1e-300)) + 2 * kParams;
      if (icExact < icBest) { icBest = icExact; bestLag = L; }
    }
  }
  // Refit final sur l'échantillon du lag retenu : lignes t = bestLag..n-2.
  const rows = [];
  const dependent = [];
  for (let t = bestLag; t <= n - 2; t += 1) {
    dependent.push(dy[t]);
    const row = [levelAt(t)];
    for (let lag = 1; lag <= bestLag; lag += 1) row.push(dy[t - lag]);
    row.push(1);
    rows.push(row);
  }
  const fit = olsWithT(dependent, rows);
  const adfStat = fit.tvalues[0];
  const nobs = dependent.length;
  const pValue = mackinnonP(adfStat, 'c', 1);
  const crit = mackinnonCrit(1, 'c', nobs);
  return {
    adf_statistic: adfStat,
    p_value: pValue,
    lags_used: bestLag,
    is_stationary: pValue < significance,
    critical_values: { '1%': crit[0], '5%': crit[1], '10%': crit[2] },
  };
}

/**
 * Test de cointégration d'Engle-Granger (deux temps) : régression de y sur x
 * (avec constante), test ADF **sans terme déterministe** sur les résidus,
 * p-value et valeurs critiques de MacKinnon avec N = nombre de séries du
 * système (2 pour une paire). H0 : pas de relation de cointégration.
 */
export function cointegrationTest(y, x, significance = 0.05) {
  if (y.length !== x.length) {
    throw new RangeError(`cointegrationTest: different lengths (${y.length} vs ${x.length})`);
  }
  const yClean = Array.from(y);
  const xClean = Array.from(x);
  for (let i = 0; i < yClean.length; i += 1) {
    if (!Number.isFinite(yClean[i]) || !Number.isFinite(xClean[i])) {
      throw new RangeError('cointegrationTest: non-finite values (common index required)');
    }
  }
  if (yClean.length < 4) throw new RangeError('cointegrationTest: at least 4 observations');
  const design = xClean.map((value) => [value, 1]); // tendance 'c' en fin
  const fit = ols(yClean, design);
  const r2 = fit.r2;
  if (r2 >= 1 - 100 * 2.22e-16) {
    return { test_statistic: -Infinity, p_value: 1, is_cointegrated: false, critical_values: { '1%': null, '5%': null, '10%': null } };
  }
  // ADF sans terme déterministe sur les résidus (régression 'n').
  const resid = fit.residuals;
  const n = resid.length;
  const dy = [];
  for (let i = 1; i < n; i += 1) dy.push(resid[i] - resid[i - 1]);
  const maxLag = Math.min(Math.floor(n / 2) - 1, Math.ceil(12 * Math.pow(n / 100, 0.25)));
  let bestLag = 0;
  let icBest = Infinity;
  for (let L = 0; L <= maxLag; L += 1) {
    const rows = [];
    const dependent = [];
    for (let t = maxLag; t <= n - 2; t += 1) {
      dependent.push(dy[t]);
      const row = [resid[t]];
      for (let lag = 1; lag <= L; lag += 1) row.push(dy[t - lag]);
      rows.push(row);
    }
    const fitL = ols(dependent, rows);
    const kParams = L + 1;
    const ssr = fitL.residuals.reduce((sum, value) => sum + value * value, 0);
    const ic = dependent.length * Math.log(Math.max(ssr / dependent.length, 1e-300)) + 2 * kParams;
    if (ic < icBest) { icBest = ic; bestLag = L; }
  }
  const rows = [];
  const dependent = [];
  for (let t = bestLag; t <= n - 2; t += 1) {
    dependent.push(dy[t]);
    const row = [resid[t]];
    for (let lag = 1; lag <= bestLag; lag += 1) row.push(dy[t - lag]);
    rows.push(row);
  }
  const adfFit = olsWithT(dependent, rows);
  const stat = adfFit.tvalues[0];
  const nVars = 2; // y + x
  const pValue = mackinnonP(stat, 'c', nVars);
  const crit = mackinnonCrit(nVars, 'c', n - 1);
  return {
    test_statistic: stat,
    p_value: pValue,
    is_cointegrated: pValue < significance,
    critical_values: { '1%': crit[0], '5%': crit[1], '10%': crit[2] },
  };
}

function lagDeltaPairs(series) {
  const pairs = [];
  for (let i = 1; i < series.length; i += 1) {
    const current = series[i];
    const lag = series[i - 1];
    if (Number.isFinite(current) && Number.isFinite(lag)) pairs.push({ delta: current - lag, lag });
  }
  return pairs;
}

/**
 * Demi-vie du mean-reversion par régression delta : ΔS_t sur S_{t-1}
 * (discrétisation d'Ornstein-Uhlenbeck), demi-vie = -ln(2)/b. `Infinity`
 * quand le coefficient de retour est non négatif (pas de retour à la moyenne).
 */
export function computeHalfLife(spread) {
  const pairs = lagDeltaPairs(spread);
  if (pairs.length < 3) throw new RangeError(`computeHalfLife: at least 3 lag/delta pairs, got ${pairs.length}`);
  const lags = pairs.map((pair) => pair.lag);
  if (standardDeviation(lags, { sample: false }) === 0) {
    throw new RangeError('computeHalfLife: the spread does not vary (constant regressor)');
  }
  const design = lags.map((value) => [1, value]);
  const fit = ols(pairs.map((pair) => pair.delta), design);
  const reversion = fit.coefficients[1];
  if (reversion >= 0) return Infinity;
  return -Math.log(2) / reversion;
}

/**
 * Ajustement d'un processus d'Ornstein-Uhlenbeck mean-reverting par MLE
 * discret exact : AR(1) `X_{t+1} = a + b X_t + ε`, puis
 * `θ = -ln(b)/dt`, `μ = a/(1-b)`, `σ = sqrt(2θ var_stationnaire)`.
 */
export function fitOrnsteinUhlenbeck(series, dt = 1.0) {
  if (!(dt > 0)) throw new RangeError(`fitOrnsteinUhlenbeck: dt must be > 0, received ${dt}`);
  const clean = Array.from(series);
  if (clean.some((value) => !Number.isFinite(value))) {
    throw new RangeError('fitOrnsteinUhlenbeck: the series contains non-finite values');
  }
  const pairs = lagDeltaPairs(clean);
  if (pairs.length < 3) throw new RangeError(`fitOrnsteinUhlenbeck: at least 3 lag pairs, got ${pairs.length}`);
  const lags = pairs.map((pair) => pair.lag);
  if (standardDeviation(lags, { sample: false }) === 0) {
    throw new RangeError('fitOrnsteinUhlenbeck: the series is constant');
  }
  const design = lags.map((value) => [1, value]);
  const current = pairs.map((pair) => pair.lag + pair.delta); // X_{t+1}
  const fit = ols(current, design);
  const a = fit.coefficients[0];
  const b = fit.coefficients[1];
  const n = pairs.length;
  const dof = Math.max(1, n - 2);
  const sigmaEpsSq = fit.residuals.reduce((sum, value) => sum + value * value, 0) / dof;
  const sigmaEps = Math.sqrt(sigmaEpsSq);
  let theta; let mu; let halfLife; let statVar; let statStd; let sigma; let isReverting;
  if (b > 0 && b < 1) {
    theta = -Math.log(b) / dt;
    mu = a / (1 - b);
    halfLife = Math.log(2) / theta;
    statVar = sigmaEpsSq / (1 - b * b);
    statStd = Math.sqrt(statVar);
    sigma = Math.sqrt(2 * theta * statVar);
    isReverting = true;
  } else {
    theta = b >= 1 ? 0 : NaN;
    mu = b === 1 ? NaN : a / (1 - b);
    halfLife = Infinity;
    statVar = Infinity;
    statStd = Infinity;
    sigma = NaN;
    isReverting = false;
  }
  return {
    theta,
    mu,
    sigma,
    half_life: halfLife,
    stationary_variance: statVar,
    stationary_std: statStd,
    ar1_a: a,
    ar1_b: b,
    residual_std: sigmaEps,
    is_mean_reverting: isReverting,
  };
}

/** Ratio de couverture de paire `y = α + β·x + ε` + demi-vie du spread. */
export function findHedgeRatio(y, x) {
  if (y.length !== x.length) throw new RangeError('findHedgeRatio: y and x have different lengths');
  const pairs = [];
  for (let i = 0; i < y.length; i += 1) {
    if (Number.isFinite(y[i]) && Number.isFinite(x[i])) pairs.push({ y: y[i], x: x[i] });
  }
  if (pairs.length < 3) throw new RangeError(`findHedgeRatio: at least 3 aligned observations, got ${pairs.length}`);
  const xValues = pairs.map((pair) => pair.x);
  if (standardDeviation(xValues, { sample: false }) === 0) {
    throw new RangeError('findHedgeRatio: x is constant (flat hedge leg)');
  }
  const design = pairs.map((pair) => [1, pair.x]);
  const fit = ols(pairs.map((pair) => pair.y), design);
  const intercept = fit.coefficients[0];
  const beta = fit.coefficients[1];
  const spread = pairs.map((pair) => pair.y - beta * pair.x);
  return {
    hedge_ratio: beta,
    intercept,
    spread_mean: mean(spread),
    spread_std: standardDeviation(spread, { sample: true }),
    half_life: computeHalfLife(spread),
  };
}

/**
 * Test de causalité de Granger : pour chaque lag de 1 à maxLag, F de SSR
 * restreint (lags de y seul) contre non restreint (lags de y et x).
 * La causalité de Granger est **prédictive, pas structurelle** : elle demande
 * seulement si le passé de x améliore la prévision de y au-delà du passé de y.
 * Retourne `{lag: p_value}`.
 */
export function grangerTest(y, x, maxLag = 5) {
  if (maxLag < 1) throw new RangeError(`grangerTest: maxLag >= 1, received ${maxLag}`);
  if (y.length !== x.length) throw new RangeError('grangerTest: y and x have different lengths');
  const n = y.length;
  const results = {};
  for (let lag = 1; lag <= maxLag; lag += 1) {
    const rowsY = [];
    const rowsXY = [];
    const dependent = [];
    for (let t = lag; t < n; t += 1) {
      dependent.push(y[t]);
      const restricted = [1];
      const unrestricted = [1];
      for (let j = 1; j <= lag; j += 1) {
        restricted.push(y[t - j]);
        unrestricted.push(y[t - j], x[t - j]);
      }
      rowsY.push(restricted);
      rowsXY.push(unrestricted);
    }
    const fitR = ols(dependent, rowsY);
    const fitU = ols(dependent, rowsXY);
    const ssrR = fitR.residuals.reduce((sum, value) => sum + value * value, 0);
    const ssrU = fitU.residuals.reduce((sum, value) => sum + value * value, 0);
    const dfU = dependent.length - (2 * lag + 1);
    if (dfU <= 0 || ssrU <= 0 || ssrR < ssrU) { results[lag] = 1; continue; }
    const fStat = ((ssrR - ssrU) / lag) / (ssrU / dfU);
    results[lag] = fSf(Math.max(fStat, 0), lag, dfU);
  }
  return results;
}

/** Optimiseur Nelder-Mead sans dépendance (simplexe, f objectif à R^k). */
function nelderMead(objective, start, { iterations = 600, tolerance = 1e-10 } = {}) {
  const k = start.length;
  const simplex = [start.slice()];
  for (let i = 0; i < k; i += 1) {
    const point = start.slice();
    point[i] = point[i] === 0 ? 0.05 : point[i] * 1.05;
    simplex.push(point);
  }
  let values = simplex.map(objective);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const order = values.map((value, index) => index).sort((a, b) => values[a] - values[b]);
    const ranked = order.map((index) => simplex[index]);
    const rankedValues = order.map((index) => values[index]);
    simplex.splice(0, simplex.length, ...ranked);
    values = rankedValues;
    if (Math.abs(values[values.length - 1] - values[0]) < tolerance) break;
    const centroid = new Array(k).fill(0);
    for (let i = 0; i < k; i += 1) {
      for (let point = 0; point < k; point += 1) centroid[i] += simplex[point][i] / k;
    }
    const worst = simplex[k];
    const reflected = centroid.map((value, i) => value + (value - worst[i]));
    const fReflected = objective(reflected);
    if (fReflected < values[0]) {
      const expanded = centroid.map((value, i) => value + 2 * (reflected[i] - value));
      const fExpanded = objective(expanded);
      if (fExpanded < fReflected) { simplex[k] = expanded; values[k] = fExpanded; }
      else { simplex[k] = reflected; values[k] = fReflected; }
    } else if (fReflected < values[k - 1]) {
      simplex[k] = reflected; values[k] = fReflected;
    } else {
      const contracted = centroid.map((value, i) => value + 0.5 * (worst[i] - value));
      const fContracted = objective(contracted);
      if (fContracted < values[k]) { simplex[k] = contracted; values[k] = fContracted; }
      else {
        for (let i = 1; i <= k; i += 1) {
          simplex[i] = simplex[i].map((value, j) => simplex[0][j] + 0.5 * (value - simplex[0][j]));
          values[i] = objective(simplex[i]);
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < values.length; i += 1) if (values[i] < values[best]) best = i;
  return { point: simplex[best], value: values[best] };
}

/**
 * GARCH(1,1) from four numbers without a limit: the mean, log omega, and the sum alpha + beta (always below 0.9999) with the share of alpha in it. Searched as alpha and beta, the limit on
 * their sum was a wall against which the search stopped, and the best fit of a price is often close to it.
 */
const logistic = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => Math.log(p / (1 - p));
const PERSISTENCE_LIMIT = 0.9999;
const garchOf = ([mu, rawOmega, rawSum, rawShare]) => { const sum = PERSISTENCE_LIMIT * logistic(rawSum); const alpha = sum * logistic(rawShare); return { mu, omega: Math.exp(rawOmega), alpha, beta: sum - alpha }; };

/** Minus the log-likelihood of these parameters. */
const garchLikelihood = (r) => (point) => {
  const { mu, omega, alpha, beta } = garchOf(point); const total = alpha + beta;
  let variance = omega / Math.max(1 - total, 1e-6);
  let sum = 0;
  for (let t = 0; t < r.length; t += 1) {
    if (t > 0) variance = omega + alpha * (r[t - 1] - mu) ** 2 + beta * variance;
    if (!(variance > 0)) return 1e12;
    sum += 0.5 * (Math.log(2 * Math.PI) + Math.log(variance) + ((r[t] - mu) ** 2) / variance);
  }
  return sum;
};

/**
 * The best of several fits of a series of mean 0 and deviation 1. One search from one place stopped in a hollow on one real stock out of five, up to 19 points of likelihood away from
 * the best fit; each search is also started again from where it stopped, as long as it gains something.
 */
const GARCH_STARTS = [[0.05, 0.9], [0.1, 0.8], [0.2, 0.5], [0.3, 0.1], [0.02, 0.97], [0.6, 0.05], [0.02, 0.4], [0.4, 0.55]];
function bestGarchFit(objective) {
  let best = null;
  for (const [alpha, beta] of GARCH_STARTS) {
    let found = nelderMead(objective, [0, Math.log(1 - alpha - beta), logit((alpha + beta) / PERSISTENCE_LIMIT), logit(alpha / (alpha + beta))]);
    for (let round = 0; round < 8; round += 1) {
      const again = nelderMead(objective, found.point); const gain = found.value - again.value;
      if (gain > 0) found = again;
      if (gain < 1e-6) break;
    }
    if (!best || found.value < best.value) best = found;
  }
  return best;
}

/**
 * Ajustement GARCH(1,1) : `r_t = μ + ε_t`, `σ²_t = ω + α ε²_{t-1} + β σ²_{t-1}`.
 * `α + β` est la persistance (0,95–0,99 typique sur actions). MLE gaussien
 * par Nelder-Mead sur (μ, ω, α, β) avec contraintes ω > 0, α, β ≥ 0,
 * α + β < 1 ; prévision de volatilité `h_{T+k} = ω + (α+β)^{k-1}(α ε_T² + β h_T)`.
 */
export function fitGarch(returns, horizon = 5) {
  if (horizon < 1) throw new RangeError(`fitGarch: horizon >= 1, received ${horizon}`);
  const raw = Array.from(returns).filter((value) => Number.isFinite(value));
  if (raw.length < 50) throw new RangeError(`fitGarch: at least 50 observations, got ${raw.length}`);
  const n = raw.length;
  // Fitted on the series brought to a mean of 0 and a deviation of 1, then put back in its own units: the fit of a series does not depend on its level nor on its scale.
  const center = mean(raw); const size = standardDeviation(raw, { sample: true }) || 1;
  const r = raw.map((value) => (value - center) / size);
  const { point, value: nll } = bestGarchFit(garchLikelihood(r));
  const { mu, omega, alpha, beta } = garchOf(point);
  const persistence = alpha + beta;
  // Volatilité conditionnelle finale et prévisions.
  let variance = omega / Math.max(1 - persistence, 1e-6);
  let lastResidualSq = 0;
  for (let t = 0; t < n; t += 1) {
    if (t > 0) variance = omega + alpha * lastResidualSq + beta * variance;
    lastResidualSq = (r[t] - mu) ** 2;
  }
  const forecastVol = [];
  let h = omega + alpha * lastResidualSq + beta * variance;
  for (let step = 1; step <= horizon; step += 1) {
    forecastVol.push(size * Math.sqrt(Math.max(h, 0)));
    h = omega + persistence * h;
  }
  // AIC/BIC sur la vraisemblance finale.
  const llf = -nll - n * Math.log(size);
  const kParams = 4;
  return {
    omega: omega * size * size,
    alpha,
    beta,
    persistence,
    long_run_vol: persistence < 1 ? size * Math.sqrt(omega / (1 - persistence)) : NaN,
    current_vol: size * Math.sqrt(variance),
    forecast_vol: forecastVol,
    horizon,
    aic: -2 * llf + 2 * kParams,
    bic: -2 * llf + Math.log(n) * kParams,
  };
}

/**
 * Probability of each regime on each day. `filtered`: with what was known that day. `smoothed`: with the whole series, by a backward pass; the future of a day is used, never to be
 * taken for what was known then. The two are the same on the last day.
 */
function regimeProbabilities(r, { means, vols, transition }) {
  const share = (row) => { const total = Math.max(row.reduce((a, b) => a + b, 0), 1e-300); return row.map((value) => value / total); };
  // Only the ratio of the densities counts: taken as they are, two of them can be zero together, and so would be every day after.
  const emissions = r.map((value) => { const logs = means.map((mu, regime) => -Math.log(vols[regime]) - 0.5 * ((value - mu) / vols[regime]) ** 2); const largest = Math.max(...logs); return logs.map((log) => Math.exp(log - largest)); });
  const filtered = []; let state = means.map(() => 1 / means.length);
  for (const [t, emission] of emissions.entries()) {
    const expected = t === 0 ? state : means.map((_, j) => state.reduce((sum, p, i) => sum + p * transition[i][j], 0));
    state = share(expected.map((p, regime) => p * emission[regime])); filtered.push(state);
  }
  const smoothed = filtered.slice(); let after = means.map(() => 1);
  for (let t = r.length - 2; t >= 0; t -= 1) {
    after = share(transition.map((row) => row.reduce((sum, p, j) => sum + p * emissions[t + 1][j] * after[j], 0)));
    smoothed[t] = share(filtered[t].map((p, regime) => p * after[regime]));
  }
  const named = (rows) => rows.map((row) => Object.fromEntries(row.map((value, regime) => [`regime_${regime}`, value])));
  return { filtered: named(filtered), smoothed: named(smoothed) };
}

/**
 * Modèle de Markov à régimes (moyennes et variances commutantes) ajusté par
 * EM. Choix d'implémentation repris du module amont : les régimes sont
 * **reétiquetés par volatilité croissante** (régime 0 = toujours le plus calme)
 * pour rendre le résultat reproductible (problème classique du
 * « label switching »), et la matrice de transition est retournée
 * **stochastique par lignes** : `transition[i][j] = P(régime j demain | régime i aujourd'hui)`.
 * `filtered_probabilities` (known on the day) and `smoothed_probabilities` (with the whole series) are arrays of `{regime_0: p, regime_1: p}`; they are the same on the last day.
 */
export function fitMarkovRegime(returns, nRegimes = 2, switchingVariance = true) {
  if (nRegimes < 2) throw new RangeError(`fitMarkovRegime: nRegimes >= 2, received ${nRegimes}`);
  const r = Array.from(returns).filter((value) => Number.isFinite(value));
  if (r.length < 50) throw new RangeError(`fitMarkovRegime: at least 50 finite observations, got ${r.length}`);
  const n = r.length;
  const k = nRegimes;
  // Initialisation déterministe : quantiles de la volatilité locaux.
  const means = Array.from({ length: k }, (_, regime) => {
    const slice = r.filter((_, index) => index % k === regime);
    return mean(slice);
  });
  const vols = Array.from({ length: k }, (_, regime) => {
    const slice = r.filter((_, index) => index % k === regime);
    return Math.max(standardDeviation(slice, { sample: true }), 1e-6);
  });
  let transition = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => (i === j ? 0.85 : 0.15 / (k - 1))));
  let initial = new Array(k).fill(1 / k);
  let converged = false;
  let llf = 0;
  const MAX_ITER = 300;
  for (let iteration = 0; iteration < MAX_ITER; iteration += 1) {
    // E-step : forward-backward en espace log avec scaling.
    const logDensity = Array.from({ length: n }, (_, t) =>
      Array.from({ length: k }, (_, regime) => {
        const variance = switchingVariance ? vols[regime] * vols[regime] : vols[0] * vols[0];
        return -0.5 * (Math.log(2 * Math.PI * variance) + ((r[t] - means[regime]) ** 2) / variance);
      }));
    const alpha = Array.from({ length: n }, () => new Array(k).fill(0));
    const scales = new Array(n).fill(0);
    for (let regime = 0; regime < k; regime += 1) alpha[0][regime] = Math.log(Math.max(initial[regime], 1e-300)) + logDensity[0][regime];
    let maxA = Math.max(...alpha[0]);
    scales[0] = maxA;
    for (let regime = 0; regime < k; regime += 1) alpha[0][regime] -= maxA;
    for (let t = 1; t < n; t += 1) {
      for (let j = 0; j < k; j += 1) {
        let sum = -Infinity;
        for (let i = 0; i < k; i += 1) {
          sum = logAdd(sum, Math.log(Math.max(transition[i][j], 1e-300)) + alpha[t - 1][i]);
        }
        alpha[t][j] = sum + logDensity[t][j];
      }
      maxA = Math.max(...alpha[t]);
      scales[t] = maxA;
      for (let j = 0; j < k; j += 1) alpha[t][j] -= maxA;
    }
    const beta = Array.from({ length: n }, () => new Array(k).fill(0));
    for (let regime = 0; regime < k; regime += 1) beta[n - 1][regime] = 0;
    for (let t = n - 2; t >= 0; t -= 1) {
      for (let i = 0; i < k; i += 1) {
        let sum = -Infinity;
        for (let j = 0; j < k; j += 1) {
          sum = logAdd(sum, Math.log(Math.max(transition[i][j], 1e-300)) + logDensity[t + 1][j] + beta[t + 1][j]);
        }
        beta[t][i] = sum - scales[t + 1];
      }
    }
    const gamma = Array.from({ length: n }, (_, t) => {
      const row = Array.from({ length: k }, (_, regime) => alpha[t][regime] + beta[t][regime]);
      const maxG = Math.max(...row);
      const shifted = row.map((value) => Math.exp(value - maxG));
      const total = shifted.reduce((a, b) => a + b, 0);
      return shifted.map((value) => value / total);
    });
    const xi = Array.from({ length: n - 1 }, (_, t) => {
      const matrix = Array.from({ length: k }, (_, i) =>
        Array.from({ length: k }, (_, j) =>
          Math.exp(alpha[t][i] + Math.log(Math.max(transition[i][j], 1e-300)) + logDensity[t + 1][j] + beta[t + 1][j] - scales[t + 1])));
      const total = matrix.flat().reduce((a, b) => a + b, 0);
      return matrix.map((row) => row.map((value) => value / Math.max(total, 1e-300)));
    });
    // M-step.
    const newInitial = gamma[0].slice();
    const newTransition = Array.from({ length: k }, (_, i) =>
      Array.from({ length: k }, (_, j) => {
        let num = 0; let den = 0;
        for (let t = 0; t < n - 1; t += 1) { num += xi[t][i][j]; den += gamma[t][i]; }
        return den > 0 ? num / den : (i === j ? 0.85 : 0.15 / (k - 1));
      }));
    // Stochastique par lignes (sécurité numérique).
    for (let i = 0; i < k; i += 1) {
      const rowSum = newTransition[i].reduce((a, b) => a + b, 0);
      if (rowSum > 0) for (let j = 0; j < k; j += 1) newTransition[i][j] /= rowSum;
    }
    const newMeans = means.slice();
    const newVols = vols.slice();
    for (let regime = 0; regime < k; regime += 1) {
      let weight = 0; let weightedSum = 0;
      for (let t = 0; t < n; t += 1) { weight += gamma[t][regime]; weightedSum += gamma[t][regime] * r[t]; }
      if (weight > 1e-12) newMeans[regime] = weightedSum / weight;
      if (switchingVariance) {
        let sqSum = 0;
        for (let t = 0; t < n; t += 1) sqSum += gamma[t][regime] * (r[t] - newMeans[regime]) ** 2;
        if (weight > 1e-12) newVols[regime] = Math.max(Math.sqrt(sqSum / weight), 1e-8);
      }
    }
    if (!switchingVariance) {
      // Variance commune : pool pondéré par les poids de régimes.
      let sqSum = 0;
      let totalWeight = 0;
      for (let regime = 0; regime < k; regime += 1) {
        for (let t = 0; t < n; t += 1) {
          sqSum += gamma[t][regime] * (r[t] - newMeans[regime]) ** 2;
          totalWeight += gamma[t][regime];
        }
      }
      const pooled = Math.max(Math.sqrt(sqSum / Math.max(totalWeight, 1e-12)), 1e-8);
      for (let regime = 0; regime < k; regime += 1) newVols[regime] = pooled;
    }
    // Vraisemblance courante.
    let logLik = 0;
    for (let t = 0; t < n; t += 1) logLik += scales[t];
    const paramsChanged = Math.max(
      ...newMeans.map((value, index) => Math.abs(value - means[index])),
      ...newVols.map((value, index) => Math.abs(value - vols[index])),
      ...newTransition.flat().map((value, index) => Math.abs(value - transition.flat()[index])),
    );
    means.splice(0, k, ...newMeans);
    vols.splice(0, k, ...newVols);
    transition = newTransition;
    initial.splice(0, k, ...newInitial);
    llf = logLik;
    if (paramsChanged < 1e-9) { converged = true; break; }
  }
  // Reétiquetage canonique : volatilité croissante (régime 0 = plus calme).
  const order = vols.map((value, index) => index).sort((a, b) => vols[a] - vols[b]);
  const permutedMeans = order.map((index) => means[index]);
  const permutedVols = order.map((index) => vols[index]);
  const permutedTransition = order.map((from) => order.map((to) => transition[from][to]));
  const diagonal = permutedTransition.map((row, index) => Math.min(Math.max(row[index], 0), 1 - 1e-12));
  const expectedDurations = diagonal.map((value) => 1 / (1 - value));
  const { filtered, smoothed } = regimeProbabilities(r, { means: permutedMeans, vols: switchingVariance ? permutedVols : permutedVols.map(() => permutedVols[0]), transition: permutedTransition });
  const lastRow = filtered.at(-1);
  let currentRegime = 0;
  for (let regime = 1; regime < k; regime += 1) {
    if (lastRow[`regime_${regime}`] > lastRow[`regime_${currentRegime}`]) currentRegime = regime;
  }
  const kParams = k * (switchingVariance ? 2 : 1) + k * (k - 1) + 1;
  return {
    n_regimes: k,
    regime_means: permutedMeans,
    regime_vols: permutedVols,
    transition_matrix: permutedTransition,
    expected_durations: expectedDurations,
    filtered_probabilities: filtered,
    smoothed_probabilities: smoothed,
    current_regime: currentRegime,
    current_regime_probability: lastRow[`regime_${currentRegime}`],
    converged,
    llf,
    aic: -2 * llf + 2 * kParams,
    bic: -2 * llf + Math.log(n) * kParams,
  };
}

function logAdd(a, b) {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const max = Math.max(a, b);
  return max + Math.log(Math.exp(a - max) + Math.exp(b - max));
}

/**
 * Tests d'hétéroscédasticité des résidus de régression : White et
 * Breusch-Pagan studentisé (Koenker, n·R²). Les deux p-values sont des p de
 * multiplicateur de Lagrange. H0 : homo scédasticité.
 * `exog` inclut la constante du modèle si le modèle en a une.
 */
export function heteroscedasticityTest(residuals, exog, significance = 0.05) {
  const e = Array.from(residuals);
  const X = exog.map((row) => Array.from(row));
  if (e.length !== X.length) throw new RangeError('heteroscedasticityTest: residual/exog lengths differ');
  const n = e.length;
  const squared = e.map((value) => value * value);
  // White (statsmodels `het_white`) : colonnes = produits paires i ≤ j de l'exog.
  const k = X[0].length;
  const whiteDesign = X.map((row) => {
    const products = [];
    for (let i = 0; i < k; i += 1) {
      for (let j = i; j < k; j += 1) products.push(row[i] * row[j]);
    }
    return products;
  });
  const whiteFit = ols(squared, whiteDesign);
  const whiteLm = n * whiteFit.r2;
  const nAux = whiteDesign[0].length;
  const auxHasConstant = Array.from({ length: nAux }, (_, column) =>
    whiteDesign.every((row) => row[column] === 1)).some(Boolean);
  const whiteDf = nAux - (auxHasConstant ? 1 : 0);
  const whiteP = chi2Sf(whiteLm, Math.max(whiteDf, 1));
  // Koenker (studentisé) : régression des carrés sur l'exog d'origine,
  // df = nvars − 1 (constante comptée pour le dof, cf. statsmodels).
  const bpFit = ols(squared, X);
  const bpLm = n * bpFit.r2;
  const bpP = chi2Sf(bpLm, Math.max(k - 1, 1));
  const hasHet = whiteP < significance || bpP < significance;
  return {
    white_p: whiteP,
    bp_p: bpP,
    has_heteroscedasticity: hasHet,
    fix: hasHet ? 'Use HAC standard errors (Newey-West) or WLS' : 'No adjustment needed',
  };
}

/**
 * Tests de corrélation série des résidus : Durbin-Watson (lag 1) et
 * Ljung-Box (jusqu'à `lags`). Avertissement repris du module amont :
 * `has_autocorrelation` est `any(p < significance)` sur une **famille** de
 * tests — à `lags=10` sur bruit blanc pur il s'enclenche ~13 % du temps
 * (vs ~2 % à `lags=1`) ; lire `ljung_box_p` par lag, pas un drapeau isolé.
 */
export function autocorrelationTest(residuals, lags = 10, significance = 0.05) {
  if (lags < 1) throw new RangeError(`autocorrelationTest: lags >= 1, received ${lags}`);
  const e = Array.from(residuals).filter((value) => Number.isFinite(value));
  if (lags >= e.length) {
    throw new RangeError(`autocorrelationTest: lags must be < number of observations (${e.length})`);
  }
  const n = e.length;
  const eMean = mean(e);
  const centered = e.map((value) => value - eMean);
  const ssr = centered.reduce((sum, value) => sum + value * value, 0);
  // DW (statsmodels) : Σ(Δe)² / Σe² — dénominateur NON centré.
  let dwDenominator = e.reduce((sum, value) => sum + value * value, 0);
  let dwNumerator = 0;
  for (let t = 1; t < n; t += 1) dwNumerator += (e[t] - e[t - 1]) ** 2;
  if (dwDenominator <= 0) dwDenominator = 1e-300;
  const dw = dwNumerator / dwDenominator;
  const acfAt = (lag) => {
    let sum = 0;
    for (let t = lag; t < n; t += 1) sum += centered[t] * centered[t - lag];
    return ssr > 0 ? sum / ssr : 0;
  };
  const ljungBoxP = [];
  for (let h = 1; h <= lags; h += 1) {
    let q = 0;
    for (let k = 1; k <= h; k += 1) {
      const rho = acfAt(k);
      q += (rho * rho) / (n - k);
    }
    q *= n * (n + 2);
    ljungBoxP.push(chi2Sf(Math.max(q, 0), h));
  }
  let interpretation;
  if (dw < 1.5) interpretation = 'positive autocorrelation';
  else if (dw < 2.5) interpretation = 'no autocorrelation';
  else interpretation = 'negative autocorrelation';
  return {
    durbin_watson: dw,
    dw_interpretation: interpretation,
    ljung_box_p: ljungBoxP,
    has_autocorrelation: ljungBoxP.some((value) => value < significance),
    fix: 'Use Newey-West standard errors or include lag terms',
  };
}

/**
 * Facteurs d'inflation de la variance (VIF) par régresseur : VIF = 1/(1−R²)
 * de la régression de la colonne sur les autres. Inclure la constante du
 * modèle dans `X` si le modèle en a une. Seuils : strictement au-dessus de
 * `severeThreshold` → 'severe', de `watchThreshold` → 'watch'.
 */
export function vifTest(X, severeThreshold = 10.0, watchThreshold = 5.0) {
  if (!X.length || !X[0] || !X[0].length) throw new RangeError('vifTest: at least one column required');
  const nRows = X.length;
  const nCols = X[0].length;
  // Standardisation (défaut `standardize=True` de statsmodels ≥ 0.15) :
  // colonnes à écart-type > 1e-10 recentrées et réduites avant la régression
  // auxiliaire — stabilité numérique ; les colonnes constantes sont laissées.
  const standardized = X.map((row) => Array.from(row));
  for (let column = 0; column < nCols; column += 1) {
    const values = X.map((row) => row[column]);
    const columnMean = mean(values);
    const columnStd = Math.sqrt(mean(values.map((value) => (value - columnMean) ** 2)));
    if (columnStd > 1e-10) {
      for (let row = 0; row < nRows; row += 1) standardized[row][column] = (X[row][column] - columnMean) / columnStd;
    }
  }
  const columns = Array.from({ length: nCols }, (_, column) => standardized.map((row) => row[column]));
  const vifs = [];
  for (let column = 0; column < nCols; column += 1) {
    const others = columns.filter((_, index) => index !== column);
    if (!others.length) { vifs.push(Infinity); continue; }
    // Conforme à `variance_inflation_factor` : régression de la colonne sur
    // les AUTRES sans ajouter de constante (détection automatique du rang).
    const design = [];
    for (let row = 0; row < nRows; row += 1) {
      design.push(others.map((values) => values[row]));
    }
    let ssr;
    try {
      const fit = ols(columns[column], design);
      ssr = fit.residuals.reduce((sum, value) => sum + value * value, 0);
    } catch {
      // X'X singulier (collinéarité parfaite parmi les autres) → VIF infini.
      vifs.push(Infinity);
      continue;
    }
    const hasConstant = others.some((values) => values.every((value) => value === 1));
    const y = columns[column];
    const yMean = mean(y);
    const tss = hasConstant
      ? y.reduce((sum, value) => sum + (value - yMean) ** 2, 0)
      : y.reduce((sum, value) => sum + value * value, 0);
    let r2 = tss > 0 ? 1 - ssr / tss : 1;
    r2 = Math.min(Math.max(r2, 0), 1 - 1e-15); // clip conforme statsmodels
    vifs.push(1 / (1 - r2));
  }
  return vifs.map((vif, index) => ({
    feature: index,
    VIF: vif,
    concern: vif > severeThreshold ? 'severe' : vif > watchThreshold ? 'watch' : 'normal',
  }));
}

/**
 * Bootstrap percentile pour une statistique arbitraire : rééchantillonnage
 * avec remise, aucune hypothèse de distribution (les rendements financiers
 * ont des queues grasses).
 */
export function bootstrapStatistic(data, statisticFunc, { nBootstrap = 10000, confidence = 0.95, seed = null } = {}) {
  const sample = Array.from(data).filter((value) => Number.isFinite(value));
  if (!sample.length) throw new RangeError('bootstrapStatistic: empty sample');
  if (nBootstrap < 1) throw new RangeError(`bootstrapStatistic: nBootstrap >= 1, received ${nBootstrap}`);
  if (!(confidence > 0 && confidence < 1)) throw new RangeError(`bootstrapStatistic: confidence in (0,1), received ${confidence}`);
  const random = mulberry32(seed === null ? Math.floor(Math.random() * 2 ** 31) : seed);
  const n = sample.length;
  const bootstrapStats = [];
  for (let draw = 0; draw < nBootstrap; draw += 1) {
    const resample = Array.from({ length: n }, () => sample[Math.floor(random() * n)]);
    bootstrapStats.push(Number(statisticFunc(resample)));
  }
  const alpha = 1 - confidence;
  const bootstrapMean = mean(bootstrapStats);
  const bootstrapStd = Math.sqrt(mean(bootstrapStats.map((value) => (value - bootstrapMean) ** 2)));
  return {
    point_estimate: Number(statisticFunc(sample)),
    bootstrap_mean: bootstrapMean,
    bootstrap_std: bootstrapStd,
    ci_lower: quantile(bootstrapStats, alpha / 2),
    ci_upper: quantile(bootstrapStats, 1 - alpha / 2),
    confidence,
  };
}

/**
 * IC bootstrap d'un ratio de Sharpe annualisé : un Sharpe ponctuel sans
 * intervalle n'est pas une preuve — une intervalle qui travers zéro signifie
 * que la stratégie est statistiquement indistinguable du bruit.
 * Convention : dénominateur à l'écart-type **d'échantillon** (ddof=1) par
 * défaut ; passer `ddof: 0` pour réconcilier avec le moteur de backtest.
 */
export function bootstrapSharpe(returns, { nBootstrap = 10000, confidence = 0.95, periodsPerYear = 252, seed = null, ddof = 1 } = {}) {
  const clean = Array.from(returns).filter((value) => Number.isFinite(value));
  const sharpe = (sample) => {
    const std = sample.length > ddof
      ? (ddof === 1
        ? standardDeviation(sample, { sample: true })
        : standardDeviation(sample, { sample: false }))
      : 0;
    if (!std) return 0;
    return mean(sample) / std * Math.sqrt(periodsPerYear);
  };
  const result = bootstrapStatistic(clean, sharpe, { nBootstrap, confidence, seed });
  result.is_significant = result.ci_lower > 0;
  return result;
}
