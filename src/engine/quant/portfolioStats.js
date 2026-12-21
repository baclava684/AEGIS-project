/**
 * Statistiques de portefeuille : relatives à un benchmark, ratios de risque
 * et statistiques au niveau des transactions (trades).
 *
 * Port adaptatif, en JavaScript sans dépendance, des définitions de
 * QuantConnect LEAN (**Apache-2.0**, « Copyright 2014 QuantConnect
 * Corporation ») : `Common/Statistics/PortfolioStatistics.cs`,
 * `Statistics.cs` et `TradeStatistics.cs`. Attribution complète dans
 * `THIRD_PARTY_NOTICES.md`. Les définitions manuelles (Sharpe, Sortino,
 * Martin, Pain, tail ratio, Common Sense Ratio, SQN, Kelly, moments) viennent
 * de la littérature ; les formules des projets sous licence AGPL ou
 * Commons Clause ont été consultées comme formules uniquement, sans code.
 *
 * Écarts d'adaptation assumés par rapport à LEAN :
 * - une valeur inconnue ou indéfinie est `null`, jamais `0` ni `Infinity` ;
 *   LEAN renvoie 0 (ratios dégénérés) ou plafonne à 10 (profit factor,
 *   profit/drawdown) : ici le plafond est supprimé, `null` si aucune perte ;
 * - covariance et variances en échantillon (ddof = 1) partout, comme LEAN
 *   le fait pour la bêta (MathNet `Covariance`/`Variance`) ;
 * - les rendements sont des décimales (0,01 = 1 %), les périodes par an
 *   valent 252 par défaut, le taux sans risque `rf` est exprimé PAR PÉRIODE.
 *
 * Règle de bord commune : toute métrique vaut `null` si n < 2, si les
 * longueurs diffèrent, si une entrée n'est pas un nombre fini, ou si la valeur
 * absolue du dénominateur est inférieure à 1e-12. Une entrée invalide ne lève
 * jamais d'exception : l'objet renvoyé garde toutes ses clés, à `null`.
 */

import { mean, median, maxDrawdown, quantile, standardDeviation } from '../statistics.js';
import { painIndex, ulcerIndex } from './risk.js';

export const DEFAULT_PERIODS_PER_YEAR = 252;
const EPSILON = 1e-12;
const MS_PER_DAY = 86_400_000;

// --------------------------------------------------------------------------
// Utilitaires internes
// --------------------------------------------------------------------------

function isFiniteSeries(values) {
  return Array.isArray(values) && values.every((value) => typeof value === 'number' && Number.isFinite(value));
}

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

/** Division sûre : `null` si dénominateur quasi nul ou résultat non fini. */
function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  if (Math.abs(denominator) < EPSILON) return null;
  return finiteOrNull(numerator / denominator);
}

function std1(values) {
  return values.length < 2 ? null : standardDeviation(values, { sample: true });
}

function covariance1(x, y) {
  const n = x.length;
  if (n < 2 || y.length !== n) return null;
  const mx = mean(x);
  const my = mean(y);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += (x[i] - mx) * (y[i] - my);
  return sum / (n - 1);
}

function resolvePeriods(value) {
  const periods = value === undefined ? DEFAULT_PERIODS_PER_YEAR : value;
  return Number.isFinite(periods) && periods > 0 ? periods : null;
}

function resolveRate(value) {
  const rate = value === undefined ? 0 : value;
  return Number.isFinite(rate) && rate > -1 ? rate : null;
}

/** Performance annualisée de LEAN : (1 + moyenne)^A − 1. */
function annualPerformance(values, periods) {
  const base = 1 + mean(values);
  return base > 0 ? finiteOrNull(base ** periods - 1) : null;
}

/** Rendement annualisé géométrique : produit(1 + x)^(A / n) − 1. */
function geometricAnnualReturn(values, periods) {
  if (!values.length) return null;
  let growth = 1;
  for (const value of values) {
    growth *= 1 + value;
    if (growth <= 0) return null;
  }
  return finiteOrNull(growth ** (periods / values.length) - 1);
}

function nullObject(keys, extra = {}) {
  const out = { ...extra };
  for (const key of keys) out[key] = null;
  return out;
}

// --------------------------------------------------------------------------
// 1. Statistiques relatives à un benchmark
// --------------------------------------------------------------------------

const BENCHMARK_KEYS = [
  'beta', 'correlation', 'rSquared', 'alpha', 'trackingError', 'informationRatio',
  'informationRatioPerPeriod', 'treynor', 'upCapture', 'downCapture', 'captureRatio', 'm2',
];

/**
 * Statistiques relatives à un benchmark.
 *
 * - `beta` = cov(r, b) / var(b), ddof = 1 (LEAN) ;
 * - `correlation` (Pearson), `rSquared` = corrélation² ;
 * - `alpha` (LEAN / Jensen) = annPerf(r) − (rfAnn + beta × (annPerf(b) − rfAnn)),
 *   annPerf(x) = (1 + moyenne(x))^A − 1, rfAnn = (1 + rf)^A − 1 ;
 * - `trackingError` = sqrt(var1(r − b) × A) ;
 * - `informationRatio` (forme LEAN) = (annPerf(r) − annPerf(b)) / trackingError ;
 *   `informationRatioPerPeriod` = moyenne(r − b) / écart-type1(r − b) ;
 * - `treynor` = (annPerf(r) − rfAnn) / beta ;
 * - `upCapture` / `downCapture` = ann(r | b>0) / ann(b | b>0) et idem pour b<0,
 *   ann(x) = produit(1 + x)^(A / len(x)) − 1 ; `captureRatio` = ann(r) / ann(b)
 *   sur l'ensemble des périodes (ce n'est PAS up/down) ;
 * - `m2` (Modigliani) = sharpeAnn × sigmaB_ann + rfAnn.
 *
 * @param {number[]} returns rendements périodiques du portefeuille
 * @param {number[]} benchmark rendements alignés du benchmark
 * @param {{A?: number, rf?: number}} [options] périodes par an, taux sans risque par période
 */
export function benchmarkStats(returns, benchmark, { A, rf } = {}) {
  const empty = nullObject(BENCHMARK_KEYS, { n: null });
  const periods = resolvePeriods(A);
  const rate = resolveRate(rf);
  if (periods === null || rate === null) return empty;
  if (!isFiniteSeries(returns) || !isFiniteSeries(benchmark)) return empty;
  if (returns.length !== benchmark.length || returns.length < 2) return empty;
  const n = returns.length;
  const out = nullObject(BENCHMARK_KEYS, { n });

  const rfAnn = (1 + rate) ** periods - 1;
  const annR = annualPerformance(returns, periods);
  const annB = annualPerformance(benchmark, periods);
  const varB = standardDeviation(benchmark, { sample: true }) ** 2;
  const sdR = std1(returns);
  const sdB = std1(benchmark);
  const cov = covariance1(returns, benchmark);

  out.beta = safeDivide(cov, varB);
  const corr = safeDivide(cov, sdR * sdB);
  out.correlation = corr === null ? null : Math.max(-1, Math.min(1, corr));
  out.rSquared = out.correlation === null ? null : out.correlation ** 2;
  if (out.beta !== null && annR !== null && annB !== null) {
    out.alpha = finiteOrNull(annR - (rfAnn + out.beta * (annB - rfAnn)));
    out.treynor = safeDivide(annR - rfAnn, out.beta);
  }

  const diffs = returns.map((value, index) => value - benchmark[index]);
  const sdDiff = std1(diffs);
  out.trackingError = finiteOrNull(sdDiff * Math.sqrt(periods));
  if (annR !== null && annB !== null) out.informationRatio = safeDivide(annR - annB, out.trackingError);
  out.informationRatioPerPeriod = safeDivide(mean(diffs), sdDiff);

  const subset = (predicate) => {
    const r = [];
    const b = [];
    benchmark.forEach((value, index) => {
      if (predicate(value)) {
        r.push(returns[index]);
        b.push(value);
      }
    });
    return [r, b];
  };
  const captureOf = (r, b) => {
    if (!r.length) return null;
    return safeDivide(geometricAnnualReturn(r, periods), geometricAnnualReturn(b, periods));
  };
  out.upCapture = captureOf(...subset((value) => value > 0));
  out.downCapture = captureOf(...subset((value) => value < 0));
  out.captureRatio = captureOf(returns, benchmark);

  const sharpeAnn = safeDivide(mean(returns) - rate, sdR);
  if (sharpeAnn !== null && sdB !== null) {
    out.m2 = finiteOrNull(sharpeAnn * Math.sqrt(periods) * (sdB * Math.sqrt(periods)) + rfAnn);
  }
  return out;
}

// --------------------------------------------------------------------------
// 2. Ratios de risque
// --------------------------------------------------------------------------

const RATIO_KEYS = [
  'annualReturn', 'annualVolatility', 'sharpe', 'sortino', 'ulcerIndex', 'painIndex',
  'martinRatio', 'painRatio', 'tailRatio', 'commonSenseRatio', 'skewness', 'excessKurtosis',
];

/**
 * Ratios de risque d'une série de rendements.
 *
 * - `sharpe` = moyenne(r − rf) / écart-type1 × sqrt(A) (arithmétique) ;
 * - `sortino` = moyenne(r − mar) × A / (sqrt(moyenne(min(r − mar, 0)²)) × sqrt(A)) ;
 * - `ulcerIndex`, `painIndex` : courbe d'equity cumprod(1 + r) démarrant à 1
 *   (point initial inclus), exprimés en fraction ;
 * - `martinRatio` = (annRet − rfAnn) / ulcerIndex ; `painRatio` idem / painIndex ;
 * - `tailRatio` = |p95| / |p5| (quantile linéaire de numpy) ;
 * - `commonSenseRatio` = tailRatio × (1 + annRet), annRet géométrique ;
 * - `skewness`, `excessKurtosis` : moments centrés de population.
 *
 * @param {number[]} returns rendements périodiques
 * @param {{A?: number, rf?: number, mar?: number}} [options]
 */
export function ratioStats(returns, { A, rf, mar } = {}) {
  const empty = nullObject(RATIO_KEYS, { n: null });
  const periods = resolvePeriods(A);
  const rate = resolveRate(rf);
  const threshold = mar === undefined ? 0 : mar;
  if (periods === null || rate === null || !Number.isFinite(threshold)) return empty;
  if (!isFiniteSeries(returns) || returns.length < 2) return empty;
  const n = returns.length;
  const out = nullObject(RATIO_KEYS, { n });

  const rfAnn = (1 + rate) ** periods - 1;
  const avg = mean(returns);
  const sd = std1(returns);
  const annRet = geometricAnnualReturn(returns, periods);
  out.annualReturn = annRet;
  out.annualVolatility = sd === null ? null : finiteOrNull(sd * Math.sqrt(periods));
  const sharpePerPeriod = safeDivide(avg - rate, sd);
  out.sharpe = sharpePerPeriod === null ? null : finiteOrNull(sharpePerPeriod * Math.sqrt(periods));

  const downside = Math.sqrt(mean(returns.map((value) => Math.min(value - threshold, 0) ** 2)));
  const sortino = safeDivide((avg - threshold) * periods, downside * Math.sqrt(periods));
  out.sortino = sortino;

  if (returns.every((value) => value > -1)) {
    const equity = [1];
    for (const value of returns) equity.push(equity.at(-1) * (1 + value));
    out.ulcerIndex = finiteOrNull(ulcerIndex(equity));
    out.painIndex = finiteOrNull(painIndex(equity));
    if (annRet !== null) {
      out.martinRatio = safeDivide(annRet - rfAnn, out.ulcerIndex);
      out.painRatio = safeDivide(annRet - rfAnn, out.painIndex);
    }
  }

  out.tailRatio = safeDivide(Math.abs(quantile(returns, 0.95)), Math.abs(quantile(returns, 0.05)));
  if (out.tailRatio !== null && annRet !== null) out.commonSenseRatio = finiteOrNull(out.tailRatio * (1 + annRet));

  const m2 = mean(returns.map((value) => (value - avg) ** 2));
  if (Math.sqrt(m2) >= EPSILON) {
    const m3 = mean(returns.map((value) => (value - avg) ** 3));
    const m4 = mean(returns.map((value) => (value - avg) ** 4));
    out.skewness = finiteOrNull(m3 / m2 ** 1.5);
    out.excessKurtosis = finiteOrNull(m4 / (m2 * m2) - 3);
  }
  return out;
}

// --------------------------------------------------------------------------
// 3. Statistiques de transactions
// --------------------------------------------------------------------------

const TRADE_KEYS = [
  'winRate', 'lossRate', 'avgWin', 'avgLoss', 'payoff', 'profitFactor', 'expectancy',
  'expectancyR', 'sqn', 'kelly', 'largestWin', 'largestLoss', 'maxConsecutiveWins',
  'maxConsecutiveLosses', 'avgDurationDays', 'medianDurationDays', 'maxClosedTradeDrawdown',
  'profitToMaxDrawdown', 'netProfit', 'tradeSharpe', 'tradeSortino', 'avgMae', 'largestMae',
  'avgMfe', 'largestMfe',
];

function toMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Date.parse(value);
  return Number.NaN;
}

function largestMagnitude(values) {
  return values.reduce((best, value) => (Math.abs(value) > Math.abs(best) ? value : best), values[0]);
}

/** Plus longue suite de transactions vérifiant `predicate` ; un pnl nul rompt les deux séries. */
function longestRun(pnls, predicate) {
  let best = 0;
  let current = 0;
  for (const value of pnls) {
    current = predicate(value) ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return best;
}

/**
 * Statistiques de transactions closes.
 *
 * Chaque trade : `{ pnl, entryTime?, exitTime?, mae?, mfe? }` (temps : `Date`,
 * ms epoch ou chaîne ISO). Si tous les trades portent un `exitTime` valide ils
 * sont triés par sortie (ordre stable) avant les statistiques séquentielles
 * (séries consécutives, drawdown) ; sinon l'ordre d'entrée est conservé.
 *
 * - `winRate` = part de pnl > 0, `lossRate` = part de pnl < 0 (un pnl nul n'est ni l'un ni l'autre) ;
 * - `payoff` = avgWin / |avgLoss| ; `profitFactor` = somme des gains / |somme des pertes|
 *   (`null` sans perte : pas de plafond à 10 comme dans LEAN) ;
 * - `expectancy` = pnl moyen (monnaie) ; `expectancyR` (LEAN) = winRate × payoff − lossRate ;
 * - `sqn` = sqrt(N) × moyenne / écart-type1 ; `kelly` = w − (1 − w) / payoff ;
 * - `maxClosedTradeDrawdown` ≤ 0 : pnl cumulé, pic initial à 0 ;
 *   `profitToMaxDrawdown` = pnl total / |drawdown| ;
 * - `tradeSharpe` = moyenne / écart-type1 ; `tradeSortino` = moyenne / écart-type1 des pnl perdants ;
 * - `avgMae`/`avgMfe` : moyennes des valeurs fournies ; `largestMae`/`largestMfe` :
 *   valeur de plus grande amplitude (signe conservé).
 *
 * Vide : `count` = 0, le reste `null`. Un pnl non fini invalide tout l'objet.
 */
export function tradeStats(trades) {
  const invalid = nullObject(TRADE_KEYS, { count: null });
  if (!Array.isArray(trades)) return invalid;
  if (!trades.every((trade) => trade && typeof trade.pnl === 'number' && Number.isFinite(trade.pnl))) return invalid;
  const out = nullObject(TRADE_KEYS, { count: trades.length });
  if (!trades.length) return out;

  let ordered = trades;
  const exits = trades.map((trade) => toMillis(trade.exitTime));
  if (trades.every((_, index) => Number.isFinite(exits[index]))) {
    ordered = trades.map((trade, index) => ({ trade, exit: exits[index], index }))
      .sort((a, b) => a.exit - b.exit || a.index - b.index)
      .map((entry) => entry.trade);
  }
  const pnls = ordered.map((trade) => trade.pnl);
  const n = pnls.length;
  const wins = pnls.filter((value) => value > 0);
  const losses = pnls.filter((value) => value < 0);
  const total = pnls.reduce((sum, value) => sum + value, 0);

  out.winRate = wins.length / n;
  out.lossRate = losses.length / n;
  out.avgWin = wins.length ? mean(wins) : null;
  out.avgLoss = losses.length ? mean(losses) : null;
  if (out.avgWin !== null && out.avgLoss !== null) out.payoff = safeDivide(out.avgWin, Math.abs(out.avgLoss));
  if (wins.length && losses.length) {
    out.profitFactor = safeDivide(wins.reduce((s, v) => s + v, 0), Math.abs(losses.reduce((s, v) => s + v, 0)));
  }
  out.expectancy = total / n;
  out.netProfit = total;
  if (out.payoff !== null) {
    out.expectancyR = out.winRate * out.payoff - out.lossRate;
    out.kelly = out.winRate - (1 - out.winRate) / out.payoff;
  }
  const sd = std1(pnls);
  if (sd !== null) {
    out.sqn = safeDivide(Math.sqrt(n) * out.expectancy, sd);
    out.tradeSharpe = safeDivide(out.expectancy, sd);
  }
  const downsideSd = std1(losses);
  if (downsideSd !== null) out.tradeSortino = safeDivide(out.expectancy, downsideSd);

  out.largestWin = wins.length ? Math.max(...wins) : null;
  out.largestLoss = losses.length ? Math.min(...losses) : null;
  out.maxConsecutiveWins = longestRun(pnls, (value) => value > 0);
  out.maxConsecutiveLosses = longestRun(pnls, (value) => value < 0);

  let cumulative = 0;
  let peak = 0;
  let worst = 0;
  for (const value of pnls) {
    cumulative += value;
    peak = Math.max(peak, cumulative);
    worst = Math.min(worst, cumulative - peak);
  }
  out.maxClosedTradeDrawdown = worst;
  out.profitToMaxDrawdown = safeDivide(total, Math.abs(worst));

  const durations = ordered
    .map((trade) => (toMillis(trade.exitTime) - toMillis(trade.entryTime)) / MS_PER_DAY)
    .filter((days) => Number.isFinite(days) && days >= 0);
  if (durations.length) {
    out.avgDurationDays = mean(durations);
    out.medianDurationDays = median(durations);
  }
  const maes = ordered.map((trade) => trade.mae).filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (maes.length) {
    out.avgMae = mean(maes);
    out.largestMae = largestMagnitude(maes);
  }
  const mfes = ordered.map((trade) => trade.mfe).filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (mfes.length) {
    out.avgMfe = mean(mfes);
    out.largestMfe = largestMagnitude(mfes);
  }
  return out;
}

// --------------------------------------------------------------------------
// 4. Statistiques glissantes
// --------------------------------------------------------------------------

/**
 * Statistiques sur fenêtre glissante. Chaque série a la longueur de `returns` ;
 * `null` tant que la fenêtre n'est pas pleine (indices < window − 1).
 *
 * - `sharpe` : Sharpe annualisé de la fenêtre ; `volatility` : écart-type1 × sqrt(A) ;
 * - `beta` : bêta de la fenêtre contre `benchmark` (`null` si benchmark absent/invalide) ;
 * - `maxDrawdown` ≤ 0 : drawdown max de la courbe cumprod(1 + r) partant de 1 dans la fenêtre.
 *
 * @param {number[]} returns
 * @param {number[]|null} benchmark
 * @param {number} window entier ≥ 2
 * @param {{A?: number, rf?: number}} [options]
 */
export function rollingStats(returns, benchmark, window, { A, rf } = {}) {
  const length = Array.isArray(returns) ? returns.length : 0;
  const blank = () => Array.from({ length }, () => null);
  const out = { window: Number.isInteger(window) ? window : null, sharpe: blank(), volatility: blank(), beta: blank(), maxDrawdown: blank() };
  const periods = resolvePeriods(A);
  const rate = resolveRate(rf);
  if (periods === null || rate === null || !isFiniteSeries(returns)) return out;
  if (!Number.isInteger(window) || window < 2 || window > length) return out;
  const benchOk = isFiniteSeries(benchmark) && benchmark.length === length;

  for (let end = window - 1; end < length; end += 1) {
    const slice = returns.slice(end - window + 1, end + 1);
    const sd = std1(slice);
    out.volatility[end] = sd === null ? null : finiteOrNull(sd * Math.sqrt(periods));
    const sharpe = safeDivide(mean(slice) - rate, sd);
    out.sharpe[end] = sharpe === null ? null : finiteOrNull(sharpe * Math.sqrt(periods));
    if (benchOk) {
      const bSlice = benchmark.slice(end - window + 1, end + 1);
      out.beta[end] = safeDivide(covariance1(slice, bSlice), std1(bSlice) ** 2);
    }
    if (slice.every((value) => value > -1)) {
      const equity = [1];
      for (const value of slice) equity.push(equity.at(-1) * (1 + value));
      out.maxDrawdown[end] = maxDrawdown(equity).max_drawdown;
    }
  }
  return out;
}
