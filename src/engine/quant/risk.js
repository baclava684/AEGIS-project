/**
 * Mesures de risque : VaR/CVaR, drawdown, Monte Carlo GBM et queue EVT (GPD).
 *
 * Port adaptatif de Vibe-Trading (**MIT**, `agent/src/quantlib/risk.py`),
 * « Copyright (c) 2026 Vibe-Trading Contributors ». Écarts d'adaptation
 * assumés : numpy/pandas → tableaux JS natifs ; `scipy.stats.genpareto.fit`
 * → MLE par profil de vraisemblance (Zhang & Stephens 2009) sans
 * dépendance ; `np.random.default_rng` → `mulberry32` déterministe ;
 * les étiquettes d'index pandas → positions numériques + tableau d' dates
 * optionnel.
 *
 * CONVENTION DE SIGNE — reprise du module amont : **une perte est un nombre
 * positif.** Toute grandeur de risque renvoyée est non négative et croît avec
 * le risque (`historical_var` 0,028 = perte de 2,8 %). Les quantités qui sont
 * des *rendements* gardent leur signe naturel et sont nommées `*_return`.
 * L'invariant `cvar >= var` est garanti par construction (même échantillon,
 * même niveau de confiance) — pas `cvar >= var >= 0` : une queue sans perte
 * réelle renvoie une « perte » négative, c'est-à-dire un gain, non rogné.
 *
 * Convention de quantile : ordre statistique non interpolant
 * `ceil((1 - confidence) * n) - 1` sur l'échantillon trié croissant ; la
 * CVaR moyenne l'ordre statistique et tout ce qui est pire (inclus).
 */

import {
  TRADING_DAYS_PER_YEAR,
  mean,
  mulberry32,
  normalQuantile,
  quantile,
  standardDeviation,
} from '../statistics.js';

export const GPD_SHAPE_SIGNIFICANCE_SIGMAS = 2.0;
/**
 * Écarts-types qu'une forme GPD doit franchir avant que `fit_gpd_tail`
 * classe la queue comme grasse ou bornée (mesuré sur 200 refits par cas dans
 * le module amont : à 2,0 une queue truly exponentielle est étiquetée
 * « exponential » 96,5 % du temps, tandis que xi = +0,40 et xi = −0,35 restent
 * classés correctement à 100 % ; à 1,0 l'exponentielle tombe à 70,5 %).
 */

function cleanReturns(returns) {
  if (!Array.isArray(returns) && !ArrayBuffer.isView(returns)) {
    throw new TypeError('returns doit être un tableau 1-D de nombres');
  }
  const values = Array.from(returns).filter((value) => Number.isFinite(value));
  if (!values.length) throw new RangeError('returns ne contient aucune observation finie');
  return values;
}

function validateConfidence(confidence) {
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError(`confidence doit être dans (0, 1), reçu ${confidence}`);
  }
}

function validateHorizon(horizon) {
  if (horizon < 1) throw new RangeError(`horizon doit être >= 1, reçu ${horizon}`);
}

/**
 * Position de l'ordre statistique de la VaR dans un échantillon trié
 * croissant : `ceil((1 - confidence) * n) - 1` borné dans `[0, n-1]`.
 *
 * L'epsilon reproduit la lecture décimale exacte du module amont
 * (`Decimal(1) - Decimal(str(confidence))`) : sans elle, l'annulation
 * binaire peut faire passer un rang entier exact au-dessus de lui-même
 * (ex. `(1 - 0.95) * 100 > 5`) et sélectionner une observation de trop.
 */
function tailIndex(n, confidence) {
  const rank = (1 - confidence) * n - 1e-9;
  return Math.min(Math.max(Math.ceil(rank) - 1, 0), n - 1);
}

function sortAscending(values) {
  return values.slice().sort((a, b) => a - b);
}

/** VaR historique : quantile empirique non interpolant, perte positive. */
export function historicalVar(returns, confidence = 0.95, horizon = 1) {
  validateConfidence(confidence);
  validateHorizon(horizon);
  const sorted = sortAscending(cleanReturns(returns));
  const quantileReturn = sorted[tailIndex(sorted.length, confidence)];
  return -quantileReturn * Math.sqrt(horizon);
}

/**
 * VaR paramétrique sous loi normale ajustée : `-(mu + z * sigma) * sqrt(horizon)`,
 * `z = Phi^-1(1 - confidence)`, mu/sigma sur l'échantillon (ddof=1).
 * Voir l'avertissement du module amont : sur queues épaisses, cette VaR lit
 * *au-dessus* de la VaR historique à 90–95 % et en dessous à 99 %.
 */
export function parametricVar(returns, confidence = 0.95, horizon = 1) {
  validateConfidence(confidence);
  validateHorizon(horizon);
  const values = cleanReturns(returns);
  if (values.length < 2) {
    throw new RangeError('parametricVar exige au moins 2 observations pour l\'estimation de sigma');
  }
  const mu = mean(values);
  const sigma = standardDeviation(values, { sample: true });
  const z = normalQuantile(1 - confidence);
  return -(mu + z * sigma) * Math.sqrt(horizon);
}

/**
 * CVaR (expected shortfall) historique : la perte moyenne *une fois* le seuil
 * de VaR franchi. Sous-additive, décomposable sur un portefeuille — la raison
 * du passage de Bâle III. Toujours `>= historicalVar` sur les mêmes entrées.
 */
export function historicalCvar(returns, confidence = 0.95, horizon = 1) {
  validateConfidence(confidence);
  validateHorizon(horizon);
  const sorted = sortAscending(cleanReturns(returns));
  const tail = sorted.slice(0, tailIndex(sorted.length, confidence) + 1);
  return -mean(tail) * Math.sqrt(horizon);
}

function cleanEquity(equity) {
  const values = Array.from(equity).filter((value) => Number.isFinite(value));
  if (!values.length) throw new RangeError('equity ne contient aucune observation finie');
  if (values.some((value) => value <= 0)) {
    throw new RangeError('equity doit être strictement positif pour exprimer le drawdown en fraction');
  }
  return values;
}

/**
 * Drawdown continu depuis le plus haut courant, en fraction de perte
 * positive : 0,0 au plus haut, 0,25 = 25 % sous le plus haut courant.
 */
export function drawdownSeries(equity) {
  const values = cleanEquity(equity);
  let peak = -Infinity;
  return values.map((value) => {
    peak = Math.max(peak, value);
    // `|| 0` normalise le -0 JavaScript : au pic, le drawdown vaut 0.
    return -(value / peak - 1) || 0;
  });
}

/** Ulcer Index de Peter Martin : écart-type quadratique moyen du drawdown. */
export function ulcerIndex(equity) {
  const dd = drawdownSeries(equity);
  return Math.sqrt(mean(dd.map((value) => value * value)));
}

/** Pain Index : drawdown moyen sur toute l'historique. */
export function painIndex(equity) {
  return mean(drawdownSeries(equity));
}

/**
 * Décompose une courbe d'equity en épisodes discrets de drawdown et agrège
 * les métriques de risque associées (max drawdown, durées, Ulcer, Pain).
 * Les positions sont des index numériques (0-based) ; `dates`, fourni,
 * étiquette chaque position.
 */
export function drawdownDistributionAnalysis(equity, { dates = null } = {}) {
  const values = cleanEquity(equity);
  const n = values.length;
  const dd = drawdownSeries(values);
  const label = (position) => (dates && dates[position] !== undefined ? dates[position] : position);

  const episodes = [];
  let inDrawdown = false;
  let currPeakIdx = 0;
  let currTroughIdx = 0;
  let currMaxDepth = 0;

  for (let i = 0; i < n; i += 1) {
    if (values[i] >= values[currPeakIdx]) {
      if (inDrawdown) {
        episodes.push({
          peak_index: label(currPeakIdx),
          trough_index: label(currTroughIdx),
          recovery_index: label(i),
          max_depth: currMaxDepth,
          duration: i - currPeakIdx,
          recovered: true,
        });
        inDrawdown = false;
      }
      currPeakIdx = i;
      currTroughIdx = i;
      currMaxDepth = 0;
    } else {
      inDrawdown = true;
      if (dd[i] > currMaxDepth) {
        currMaxDepth = dd[i];
        currTroughIdx = i;
      }
    }
  }
  if (inDrawdown) {
    episodes.push({
      peak_index: label(currPeakIdx),
      trough_index: label(currTroughIdx),
      recovery_index: null,
      max_depth: currMaxDepth,
      duration: (n - 1) - currPeakIdx,
      recovered: false,
    });
  }

  let maxDrawdown;
  let maxDuration;
  let avgDepth;
  let avgDuration;
  if (episodes.length) {
    maxDrawdown = Math.max(...episodes.map((episode) => episode.max_depth));
    maxDuration = Math.max(...episodes.map((episode) => episode.duration));
    avgDepth = mean(episodes.map((episode) => episode.max_depth));
    const completed = episodes.filter((episode) => episode.recovered).map((episode) => episode.duration);
    avgDuration = completed.length ? mean(completed) : 0;
  } else {
    maxDrawdown = 0;
    maxDuration = 0;
    avgDepth = 0;
    avgDuration = 0;
  }
  return {
    max_drawdown: maxDrawdown,
    max_drawdown_duration: maxDuration,
    avg_drawdown_depth: avgDepth,
    avg_drawdown_duration: avgDuration,
    ulcer_index: ulcerIndex(values),
    pain_index: painIndex(values),
    episode_count: episodes.length,
    episodes,
  };
}

/** Jours civils entiers de `earlier` à `later` (pas de blocs de 24 h). */
function civilDays(later, earlier) {
  const parse = (value) => (value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00Z`));
  const laterDate = parse(later);
  const earlierDate = parse(earlier);
  if (Number.isNaN(laterDate.getTime()) || Number.isNaN(earlierDate.getTime())) return null;
  return Math.round((laterDate.getTime() - earlierDate.getTime()) / 86400000);
}

/**
 * Localise la pire dégradation pic→creux d'une courbe d'equity et sa
 * récupération. `max_drawdown` est une fraction **positive** (0,25 = chute de
 * 25 %). `peak_date`/`trough_date`/`recovery_date` portent les étiquettes de
 * `dates` si fournies, sinon les positions numériques ; les champs `*_days`
 * ne sont calculés que si `dates` sont des dates ISO.
 */
export function maxDrawdownAnalysis(equity, { dates = null } = {}) {
  const values = cleanEquity(equity);
  const n = values.length;
  // Pic courant et drawdown <= 0 calculés ensemble.
  const runningPeak = [];
  const dd = [];
  let peak = -Infinity;
  for (let i = 0; i < n; i += 1) {
    peak = Math.max(peak, values[i]);
    runningPeak.push(peak);
    dd.push(values[i] / peak - 1);
  }
  let troughPos = 0;
  for (let i = 1; i < n; i += 1) if (dd[i] < dd[troughPos]) troughPos = i;
  // Une revisitation clôt le drawdown précédent : partir de la dernière fois
  // où le pic courant du creux a été atteint (running_peak[trough_pos]).
  const peakValue = runningPeak[troughPos];
  let peakPos = 0;
  for (let i = 0; i <= troughPos; i += 1) if (values[i] === peakValue) peakPos = i;
  let recoveryPos = null;
  for (let i = troughPos; i < n; i += 1) {
    if (values[i] >= values[peakPos]) { recoveryPos = i; break; }
  }
  const label = (position) => (position === null ? null : (dates && dates[position] !== undefined ? dates[position] : position));
  const isDated = Boolean(dates) && dates.some((value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value));
  return {
    max_drawdown: -dd[troughPos] || 0, // normalise le -0 au pic
    peak_date: label(peakPos),
    trough_date: label(troughPos),
    recovery_date: label(recoveryPos),
    recovered: recoveryPos !== null,
    peak_to_trough_periods: troughPos - peakPos,
    trough_to_recovery_periods: recoveryPos === null ? null : recoveryPos - troughPos,
    underwater_days: isDated ? civilDays(dates[troughPos], dates[peakPos]) : null,
    recovery_days: isDated && recoveryPos !== null ? civilDays(dates[recoveryPos], dates[troughPos]) : null,
  };
}

/**
 * Simule des trajectoires de prix sous mouvement brownien géométrique :
 * chaque pas applique `(mu - 0,5 sigma²) dt + sigma sqrt(dt) Z` en espace
 * logarithmique, si bien que l'espérance terminale vaut
 * `s0 * exp(mu * n_steps / steps_per_year)`.
 * Colonne 0 strictement `s0` sur chaque trajectoire.
 */
export function monteCarloGbm(s0, mu, sigma, nSteps = TRADING_DAYS_PER_YEAR, nPaths = 10000, { seed = null, stepsPerYear = TRADING_DAYS_PER_YEAR } = {}) {
  if (!(s0 > 0)) throw new RangeError(`s0 doit être > 0, reçu ${s0}`);
  if (sigma < 0) throw new RangeError(`sigma doit être >= 0, reçu ${sigma}`);
  if (nSteps < 1 || nPaths < 1) throw new RangeError('nSteps et nPaths doivent être >= 1');
  if (stepsPerYear < 1) throw new RangeError('stepsPerYear doit être >= 1');
  const dt = 1 / stepsPerYear;
  const random = mulberry32(seed === null ? Math.floor(Math.random() * 2 ** 31) : seed);
  const gaussian = () => {
    const u1 = Math.max(random(), 1e-12);
    const u2 = random();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  const paths = [];
  const drift = (mu - 0.5 * sigma * sigma) * dt;
  const diffusion = sigma * Math.sqrt(dt);
  for (let path = 0; path < nPaths; path += 1) {
    const row = new Array(nSteps + 1);
    row[0] = s0;
    let logValue = Math.log(s0);
    for (let step = 1; step <= nSteps; step += 1) {
      logValue += drift + diffusion * gaussian();
      row[step] = Math.exp(logValue);
    }
    paths.push(row);
  }
  return paths;
}

/**
 * Résume la distribution terminale d'une matrice de trajectoires simulées :
 * rendements signés `*_return`, pertes `var`/`cvar` positives (même
 * convention d'ordre statistique que `historicalVar`/`historicalCvar`),
 * probabilité de perte et percentiles 5/95 linéaires.
 */
export function analyzeMcResults(paths, confidence = 0.95) {
  validateConfidence(confidence);
  if (!Array.isArray(paths) || paths.length === 0 || paths[0].length < 2) {
    throw new RangeError('paths doit être une matrice 2-D avec >= 2 colonnes');
  }
  const start = paths.map((row) => row[0]);
  if (start.some((value) => !(value > 0))) {
    throw new RangeError('la colonne 0 de paths (prix de départ) doit être strictement positive');
  }
  const last = paths.map((row) => row[row.length - 1]);
  const returns = last.map((value, index) => value / start[index] - 1);
  const sorted = sortAscending(returns);
  return {
    mean_return: mean(returns),
    median_return: quantile(returns, 0.5),
    std_return: returns.length > 1 ? standardDeviation(returns, { sample: true }) : 0,
    var: historicalVar(returns, confidence),
    cvar: historicalCvar(returns, confidence),
    prob_loss: returns.filter((value) => value < 0).length / returns.length,
    worst_5pct_return: quantile(sorted, 0.05),
    best_5pct_return: quantile(sorted, 0.95),
  };
}

/**
 * Simule un GBM et renvoie les statistiques de risque sans transférer la
 * matrice des trajectoires. `seed` est **obligatoire** (reproductibilité).
 */
export function monteCarloSummary(s0, mu, sigma, nSteps = TRADING_DAYS_PER_YEAR, nPaths = 10000, { seed, stepsPerYear = TRADING_DAYS_PER_YEAR, confidence = 0.95 } = {}) {
  validateConfidence(confidence);
  if (typeof seed !== 'number' || !Number.isInteger(seed)) {
    throw new RangeError('seed doit être un entier explicite pour la reproductibilité');
  }
  const paths = monteCarloGbm(s0, mu, sigma, nSteps, nPaths, { seed, stepsPerYear });
  return {
    method: 'geometric_brownian_motion',
    s0,
    mu,
    sigma,
    n_steps: nSteps,
    n_paths: nPaths,
    seed,
    steps_per_year: stepsPerYear,
    confidence,
    statistics: analyzeMcResults(paths, confidence),
  };
}

/**
 * MLE de la forme et de l'échelle d'une GPD à localisation nulle (méthode
 * par profil de vraisemblance de Zhang & Stephens 2009, port sans scipy) :
 * pour chaque candidat xi, la vraisemblance profile donne
 * `sigma = mean(u / (1 + xi * u))` ; on maximise sur une grille logarithmique
 * de xi puis on affine par recherche de Brent sur la forme.
 */
function fitGpdMle(exceedances) {
  const n = exceedances.length;
  const u = exceedances.slice();
  const maxU = Math.max(...u);
  // Profil de la vraisemblance GPD (localisation 0) : pour une forme xi
  // fixée, l'échelle profile σ̂(xi) résout la condition de stationarité
  //   n = (1 + xi) * Σ x_i / (σ + xi x_i)
  // (dérivée de log L = -n log σ - (1 + 1/xi) Σ log(1 + xi x_i/σ)),
  // strictement décroissante en σ sur le domaine admissible → bissection.
  // En xi -> 0, σ̂ = moyenne(x) (loi exponentielle).
  const sigmaProfile = (xi) => {
    if (Math.abs(xi) < 1e-12) return mean(u);
    const lower = xi < 0 ? Math.max(1e-12, -xi * maxU * (1 + 1e-12)) : 1e-12;
    const stationarity = (sigma) => (1 + xi) * u.reduce((total, value) => total + value / (sigma + xi * value), 0) - n;
    let hi = Math.max(mean(u), maxU);
    while (stationarity(hi) > 0 && hi < 1e12) hi *= 2;
    let lo = lower;
    for (let i = 0; i < 120; i += 1) {
      const mid = (lo + hi) / 2;
      if (stationarity(mid) > 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const negLogLikelihood = (xi) => {
    if (xi <= -1) return Infinity;
    if (Math.abs(xi) < 1e-5) {
      // Limite xi -> 0 (loi exponentielle) + premier ordre de la série :
      // log L = -n log(beta) - n - xi * sum(u/beta - u^2/(2 beta^2)) + O(xi^2)
      const beta = mean(u);
      if (!(beta > 0)) return Infinity;
      const series = u.reduce((total, value) => total + value / beta - (value * value) / (2 * beta * beta), 0);
      return n * Math.log(beta) + n + xi * series;
    }
    const sigma = sigmaProfile(xi);
    if (!(sigma > 0)) return Infinity;
    const terms = u.map((value) => 1 + (xi * value) / sigma);
    if (terms.some((value) => !(value > 0))) return Infinity;
    const sumLogTerm = terms.reduce((total, value) => total + Math.log(value), 0);
    // -log L = n log σ + (1 + 1/xi) Σ log(1 + xi x_i/σ)
    return n * Math.log(sigma) + (1 + 1 / xi) * sumLogTerm;
  };
  // Grille dense sur [-0.5+ ; 1] (bornes usuelles de la forme GPD).
  let bestXi = 0;
  let bestNll = Infinity;
  for (let i = 0; i < 200; i += 1) {
    const xi = -0.5 + (1.5 * i) / 199;
    const nll = negLogLikelihood(xi);
    if (nll < bestNll) { bestNll = nll; bestXi = xi; }
  }
  // Affinement par section d'or autour du meilleur xi de la grille.
  let left = Math.max(-0.4999, bestXi - 0.02);
  let right = Math.min(0.999, bestXi + 0.02);
  const golden = (Math.sqrt(5) - 1) / 2;
  let x1 = right - golden * (right - left);
  let x2 = left + golden * (right - left);
  let f1 = negLogLikelihood(x1);
  let f2 = negLogLikelihood(x2);
  for (let i = 0; i < 80; i += 1) {
    if (f1 < f2) {
      right = x2; x2 = x1; f2 = f1;
      x1 = right - golden * (right - left);
      f1 = negLogLikelihood(x1);
    } else {
      left = x1; x1 = x2; f1 = f2;
      x2 = left + golden * (right - left);
      f2 = negLogLikelihood(x2);
    }
  }
  const shape = (left + right) / 2;
  const scale = sigmaProfile(shape);
  return { shape, scale };
}

/**
 * Ajuste la queue des pertes par une loi de Pareto généralisée (méthode POT).
 * L'excès au-dessus d'un seuil haut converge vers une GPD quelle que soit la
 * loi mère (théorie des valeurs extrêmes) — là où un ajustement normal
 * échoue. La localisation est fixée à 0 par construction (les excès sont non
 * négatifs).
 *
 * `tail_type` est décidé contre `shape_stderr` et non contre le zéro exact :
 * une forme MLE est un flottant et n'est jamais exactement 0,0 ; un test dur
 * `shape > 0` étiqueterait une queue exponentielle comme « grasse » sur le
 * bruit d'estimation seul.
 */
export function fitGpdTail(returns, thresholdPct = 5.0) {
  if (!(thresholdPct > 0 && thresholdPct < 100)) {
    throw new RangeError(`thresholdPct doit être dans (0, 100), reçu ${thresholdPct}`);
  }
  const values = cleanReturns(returns);
  const threshold = quantile(sortAscending(values), thresholdPct / 100);
  const exceedances = values.filter((value) => value < threshold).map((value) => threshold - value);
  if (exceedances.length < 2) {
    throw new RangeError(`au moins 2 excès sont nécessaires pour ajuster une GPD, obtenu ${exceedances.length} à thresholdPct=${thresholdPct}`);
  }
  const { shape, scale } = fitGpdMle(exceedances);
  const shapeStderr = Math.abs(1 + shape) / Math.sqrt(exceedances.length);
  const band = GPD_SHAPE_SIGNIFICANCE_SIGMAS * shapeStderr;
  let tailType;
  if (shape > band) tailType = 'fat';
  else if (shape < -band) tailType = 'bounded';
  else tailType = 'exponential';
  return {
    threshold,
    n_exceedances: exceedances.length,
    exceedance_rate: exceedances.length / values.length,
    shape_xi: shape,
    shape_stderr: shapeStderr,
    scale_sigma: scale,
    sample_mean_excess: mean(exceedances),
    fitted_mean_excess: shape < 1 ? scale / (1 - shape) : Infinity,
    n_observations: values.length,
    units: {
      threshold: 'signed_return_fraction',
      scale_sigma: 'excess_loss_fraction (GPD scale, not mean)',
      sample_mean_excess: 'excess_loss_fraction (sample mean)',
      fitted_mean_excess: 'excess_loss_fraction (fitted distribution mean)',
    },
    tail_type: tailType,
  };
}
