/**
 * Moteur prévisionnel robuste d’AEGIS — modèle v2.
 *
 * Principes :
 * - rendements logarithmiques, volatilité EWMA et estimation winsorisée ;
 * - distribution de Student-t (queues épaisses) plutôt qu'une normale fixe ;
 * - prise en compte explicite de la qualité/provenance et de la couverture des couches ;
 * - corrections de calibration estimées uniquement sur des résultats déjà résolus ;
 * - aucune valeur de marché absente n'est présentée comme observée.
 */

import { hasVerifiedClose, isDemoSource, isUntrustedSource, marketDate, marketSchedule } from './marketQuotes.js';
import { applyCalibration, calibrationDiagnostics } from './calibration.js';
import {
  TRADING_DAYS_PER_YEAR,
  autocorrelation,
  clamp,
  ewmaVariance,
  logReturns,
  mean,
  median,
  regularityMetrics,
  standardDeviation,
  studentTCdf,
  studentTQuantile,
  trendRegression,
  winsorize,
} from './statistics.js';
import { isCivilDate } from '../civilDate.js';

export const FORECAST_MODEL = Object.freeze({
  name: 'aegis-robust-logreturn',
  version: '2.0.0',
  distribution: 'student_t_logreturn',
  volatility: 'ewma_winsorized_blend',
});

const DAY_MS = 86400000;

function deduplicateQuotes(quotes) {
  const byDate = new Map();
  for (const quote of quotes || []) {
    if (!quote || !isCivilDate(quote.date) || !Number.isFinite(quote.close) || quote.close <= 0) continue;
    byDate.set(quote.date, { ...quote });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function safeExponentialAnnualReturn(dailyLogSlope) {
  if (!Number.isFinite(dailyLogSlope)) return null;
  return clamp(Math.exp(clamp(dailyLogSlope * TRADING_DAYS_PER_YEAR, -1.5, 1.5)) - 1, -0.8, 3);
}

function excessKurtosis(values) {
  if (!values || values.length < 4) return null;
  const avg = mean(values);
  const second = mean(values.map((value) => (value - avg) ** 2));
  if (!(second > 1e-16)) return null;
  return mean(values.map((value) => (value - avg) ** 4)) / (second * second) - 3;
}

/**
 * Construit les variables de marché à partir de cotations journalières.
 * Les clôtures attestées priment dès qu'un échantillon suffisant existe ; à
 * défaut, les autres cours ne servent qu'à une estimation dégradée et étiquetée.
 */
export function buildMarketFeatures(quotes, {
  now = new Date(),
  ticker = '',
  timezone = 'Europe/Paris',
  lookback = 260,
} = {}) {
  const marketTimezone = marketSchedule(ticker)?.timezone || timezone;
  const today = marketDate(now, marketTimezone);
  const all = deduplicateQuotes(quotes).filter((quote) => quote.date <= today).slice(-lookback);
  const verified = all.filter((quote) => hasVerifiedClose({ ...quote, ticker }, { now }));
  const estimation = verified.length >= 20 ? verified : all;
  const source = verified.length >= 20 ? 'verified_closes' : 'all_available_degraded';
  const closes = estimation.map((quote) => quote.close);
  const dates = estimation.map((quote) => quote.date);
  const returns = logReturns(closes);
  const winsorized = winsorize(returns, 0.025, 0.975);
  const regularity = regularityMetrics(dates);
  const latest = estimation.at(-1) || null;
  const latestAgeDays = latest ? Math.max(0, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${latest.date}T00:00:00Z`)) / DAY_MS) : null;
  const measured = returns.length >= 20 && regularity.regular;
  const longRun = standardDeviation(winsorize(returns, 0.01, 0.99));
  // EWMA λ long (0.965) pour l'horizon de plusieurs mois : on évite une
  // réaction excessive à un unique gap tout en conservant les chocs dans les
  // queues. Calcul délégué au socle statistique (source de vérité unique).
  const ewmaVarianceValue = ewmaVariance(returns, { lambda: 0.965 });
  const ewmaVol = ewmaVarianceValue === null ? null : Math.sqrt(ewmaVarianceValue) * Math.sqrt(TRADING_DAYS_PER_YEAR);
  const longRunVol = longRun === null ? null : longRun * Math.sqrt(TRADING_DAYS_PER_YEAR);
  // Médiane calculée une seule fois : l'appel précédent la recalculait pour
  // chaque élément (259 tris de 259 valeurs par appel, ~11 ms). Le résultat
  // est identique bit à bit, le coût devient linéaire.
  const winsorizedMedian = median(winsorized) ?? 0;
  const robustSigma = median(winsorized.map((value) => Math.abs(value - winsorizedMedian))) * 1.482602218505602;
  const robustVol = robustSigma === null || !winsorized.length ? null : robustSigma * Math.sqrt(TRADING_DAYS_PER_YEAR);
  let annualizedVolatility = null;
  if (measured) {
    annualizedVolatility = 0.55 * (ewmaVol ?? longRunVol) + 0.30 * (longRunVol ?? ewmaVol) + 0.15 * (robustVol ?? longRunVol);
  } else if (returns.length >= 2) {
    const observed = 0.6 * (ewmaVol ?? longRunVol ?? 0.2) + 0.4 * (longRunVol ?? ewmaVol ?? 0.2);
    annualizedVolatility = 0.5 * observed + 0.5 * 0.2;
  } else {
    annualizedVolatility = 0.2;
  }
  annualizedVolatility = clamp(annualizedVolatility, 0.05, 1.5);

  const trendWindow = closes.slice(-Math.min(63, closes.length));
  const trend = trendRegression(trendWindow.map((close) => Math.log(close)));
  const trendAnnual = safeExponentialAnnualReturn(trend.slope);
  const priceAt = (lookbackDays) => closes.length > lookbackDays ? closes.at(-(lookbackDays + 1)) : null;
  const closeNow = closes.at(-1) ?? null;
  const momentum = (lookbackDays) => {
    const previous = priceAt(lookbackDays);
    return closeNow && previous ? closeNow / previous - 1 : null;
  };
  const momentum21 = momentum(21);
  const momentum63 = momentum(63);
  const momentum126 = momentum(126);
  const peak = closes.length ? Math.max(...closes) : null;
  const drawdown = peak && closeNow ? closeNow / peak - 1 : null;
  const attestationRatio = all.length ? verified.length / all.length : 0;
  const trustedRatio = all.length ? all.filter((quote) => !isUntrustedSource(quote.source)).length / all.length : 0;
  const freshness = latestAgeDays === null ? 0 : clamp(Math.exp(-Math.max(0, latestAgeDays) / 10), 0, 1);
  const sampleScore = clamp(estimation.length / 80, 0, 1);
  let quality = 0.25 * sampleScore + 0.25 * attestationRatio + 0.20 * trustedRatio +
    0.15 * freshness + 0.15 * clamp(regularity.coverage, 0, 1);
  if (all.some((quote) => isDemoSource(quote.source))) quality *= 0.45;
  else if (all.some((quote) => isUntrustedSource(quote.source))) quality *= 0.65;
  if (!measured) quality *= 0.75;
  quality = clamp(quality, 0, 1);
  const qualityStatus = verified.length >= 20 && attestationRatio >= 0.95 && freshness >= 0.5
    ? 'attested'
    : verified.length ? 'mixed' : all.length ? 'unverified' : 'insufficient';

  return {
    ticker,
    observations: estimation.length,
    total_observations: all.length,
    verified_observations: verified.length,
    estimation_source: source,
    first_date: estimation[0]?.date || null,
    last_date: latest?.date || null,
    last_close: closeNow,
    last_age_days: latestAgeDays,
    returns,
    winsorized_returns: winsorized,
    regularity,
    volatility: {
      annualized: Number(annualizedVolatility.toFixed(6)),
      measured,
      ewma: ewmaVol === null ? null : Number(ewmaVol.toFixed(6)),
      long_run: longRunVol === null ? null : Number(longRunVol.toFixed(6)),
      robust: robustVol === null ? null : Number(robustVol.toFixed(6)),
      source: measured ? FORECAST_MODEL.volatility : 'prior_20pct_blended_insufficient_history',
    },
    trend: {
      daily_log_slope: trend.slope,
      annualized_return: trendAnnual,
      r_squared: trend.r_squared,
      observations: trend.observations,
    },
    momentum: {
      m21: momentum21,
      m63: momentum63,
      m126: momentum126,
      risk_adjusted_63: momentum63 !== null && annualizedVolatility > 0
        ? momentum63 / (annualizedVolatility * Math.sqrt(Math.min(63, Math.max(1, closes.length - 1)) / TRADING_DAYS_PER_YEAR))
        : null,
    },
    autocorrelation_1: autocorrelation(returns, 1),
    excess_kurtosis: excessKurtosis(returns),
    drawdown_from_peak: drawdown,
    attestation_ratio: Number(attestationRatio.toFixed(4)),
    trusted_source_ratio: Number(trustedRatio.toFixed(4)),
    quality: {
      score: Number(quality.toFixed(4)),
      status: qualityStatus,
      measured_volatility: measured,
      sample_score: Number(sampleScore.toFixed(4)),
      freshness: Number(freshness.toFixed(4)),
    },
  };
}

function priceDecimals(referencePrice) {
  // Below a tenth of a cent, four decimals leave no room for three different levels: a stock at 0.0001 would be expected at 0.0002, that is +100 %.
  if (referencePrice < 0.001) return 6;
  if (referencePrice < 1) return 4;
  if (referencePrice < 20) return 3;
  return 2;
}

function roundPrice(value, decimals) {
  return Number(Math.max(0.000001, value).toFixed(decimals));
}

/** Garantit des niveaux strictement ordonnés même sur les très petits prix. */
function orderedPriceLevels(referencePrice, logLower, logMedian, logUpper) {
  const decimals = priceDecimals(referencePrice);
  const step = Number((10 ** -decimals).toFixed(decimals)); // 10 ** -4 is 0.00009999999999999999 in Node 22, and 0.0001 in Node 24
  let p50 = roundPrice(referencePrice * Math.exp(logMedian), decimals);
  let p10 = roundPrice(referencePrice * Math.exp(logLower), decimals);
  let p90 = roundPrice(referencePrice * Math.exp(logUpper), decimals);
  p10 = Math.min(p10, Number((p50 - step).toFixed(decimals)));
  p90 = Math.max(p90, Number((p50 + step).toFixed(decimals)));
  if (p10 < step) {
    p10 = step;
    if (p10 >= p50) p50 = Number((p10 + step).toFixed(decimals));
    if (p90 <= p50) p90 = Number((p50 + step).toFixed(decimals));
  }
  return { p10, p50, p90 };
}

function scenarioProbabilities(mu, scale, degreesOfFreedom, compositeScore, quality) {
  const probabilityUp = 1 - studentTCdf((0 - mu) / Math.max(scale, 1e-8), degreesOfFreedom);
  const directionalStrength = Math.abs(Math.tanh(compositeScore * 1.5));
  const tailWeight = 0.55 + 0.20 * (1 - quality);
  let bull = clamp(probabilityUp * tailWeight, 0.05, 0.60);
  let bear = clamp((1 - probabilityUp) * tailWeight, 0.05, 0.60);
  let base = Math.max(0.10, 1 - bull - bear);
  const total = bull + bear + base;
  bull /= total;
  bear /= total;
  base /= total;
  const roundedBull = Number(bull.toFixed(2));
  const roundedBear = Number(bear.toFixed(2));
  const roundedBase = Number((1 - roundedBull - roundedBear).toFixed(2));
  return {
    probability_up: Number(probabilityUp.toFixed(4)),
    probability_down: Number((1 - probabilityUp).toFixed(4)),
    directional_strength: Number(directionalStrength.toFixed(4)),
    base: roundedBase,
    bull: roundedBull,
    bear: roundedBear,
  };
}

/**
 * Projette une distribution de prix à l'horizon demandé.
 * `calibration` est facultatif : sans historique attesté, le modèle conserve
 * des corrections neutres et réduit la confiance au lieu d'inventer un edge.
 */
export function projectForecastDistribution(features, {
  compositeScore = 0,
  signalCoverage = 1,
  horizonDays = 90,
  regime = 'neutre',
  calibration = null,
  lessonPenalty = 0,
  now = new Date(),
} = {}) {
  const referencePrice = features?.last_close;
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) throw new Error('Invalid reference price for the projection.');
  const quality = clamp(features?.quality?.score ?? 0, 0, 1);
  const coverage = clamp(signalCoverage, 0, 1);
  const horizon = clamp(horizonDays, 5, 365 * 5);
  const horizonFraction = horizon / TRADING_DAYS_PER_YEAR;
  const annualVolatility = clamp(features?.volatility?.annualized ?? 0.2, 0.05, 1.5);
  const horizonVolatility = annualVolatility * Math.sqrt(horizonFraction);

  const directionalSignal = Math.tanh(clamp(compositeScore, -1, 1) * 1.6);
  const signalAlpha = directionalSignal * 0.11 * Math.pow(horizon / 90, 0.72);
  const trendAnnual = features?.trend?.annualized_return;
  const trendWeight = 0.25 * clamp(features?.trend?.r_squared ?? 0, 0, 1) * (0.35 + 0.65 * quality);
  const trendAlpha = Number.isFinite(trendAnnual) ? clamp(trendAnnual, -0.5, 0.8) * (horizon / 365.25) * trendWeight : 0;
  const lastReturn = features?.returns?.at(-1) ?? 0;
  const rho = clamp(features?.autocorrelation_1 ?? 0, -0.5, 0.5);
  const meanReversion = clamp(-rho * lastReturn * 0.25, -0.03, 0.03);
  // Le régime reste descriptif (ADR-010) : il n'entre dans aucune formule de
  // dérive. Un multiplicateur testait autrefois 'crise'/'expansion', valeurs
  // que `detectMarketRegime` ne produit jamais — code mort supprimé le
  // 2026-12-03 plutôt que réactivé sans validation expérimentale.
  const rawDrift = signalAlpha + trendAlpha + meanReversion;
  const informationShrinkage = (0.30 + 0.70 * quality) * (0.45 + 0.55 * coverage);
  const locationBias = clamp(calibration?.intervals?.location_bias ?? 0, -0.05, 0.05);
  const volatilityDrag = 0.5 * horizonVolatility * horizonVolatility * (0.5 + 0.5 * quality);
  const mu = rawDrift * informationShrinkage + Math.log1p(locationBias) - volatilityDrag;

  const excess = clamp(features?.excess_kurtosis ?? 0, 0, 12);
  // Les queues épaisses sont estimées sur les rendements journaliers. Sur un
  // horizon de plusieurs séances, l'agrégation temporelle rapproche les
  // quantiles centraux de la loi normale : on augmente donc les degrés de
  // liberté avec l'horizon, sans gommer l'excès de kurtosis résiduel.
  const dailyDegreesOfFreedom = clamp(12 - 1.5 * excess, 4, 24);
  const aggregationDegreesOfFreedom = 6 + 1.6 * Math.sqrt(Math.max(1, horizon));
  const degreesOfFreedom = clamp(Math.max(dailyDegreesOfFreedom, aggregationDegreesOfFreedom), 4, 60);
  const studentScale = horizonVolatility * Math.sqrt((degreesOfFreedom - 2) / degreesOfFreedom);
  const parameterVariance = horizonVolatility * horizonVolatility *
    (0.04 + 0.32 * (1 - quality) + 0.18 * (1 - coverage) + (features?.volatility?.measured ? 0 : 0.15));
  const intervalScale = clamp(calibration?.intervals?.interval_scale ?? 1, 0.5, 3);
  const totalScale = Math.sqrt(studentScale * studentScale + parameterVariance) * intervalScale;
  const lowerInnovation = studentTQuantile(0.10, degreesOfFreedom) * totalScale;
  const upperInnovation = studentTQuantile(0.90, degreesOfFreedom) * totalScale;
  const { p10, p50, p90 } = orderedPriceLevels(referencePrice, mu + lowerInnovation, mu, mu + upperInnovation);
  const expectedReturn = p50 / referencePrice - 1;
  // Moment moyen log-normale apparié (e^(mu+σ²/2)−1) — PAS l'espérance
  // exacte de la Student-t prédictive, dont la fonction génératrice n'existe
  // pas (queues plus lourdes que la log-normale). Utile pour comparer une
  // prime de risque ; le P50 reste la trajectoire centrale affichée.
  const meanReturn = Math.exp(mu + 0.5 * totalScale * totalScale) - 1;
  const scenarios = scenarioProbabilities(mu, totalScale, degreesOfFreedom, compositeScore, quality);

  const directionStrength = Math.abs(directionalSignal);
  const trendAgreement = Math.sign(compositeScore) !== 0 && Math.sign(compositeScore) === Math.sign(trendAnnual ?? 0)
    ? clamp(features?.trend?.r_squared ?? 0, 0, 1)
    : 0;
  let rawConfidence = 0.5 + 0.30 * directionStrength * (0.45 + 0.55 * quality) * (0.50 + 0.50 * coverage) +
    0.04 * trendAgreement * quality;
  rawConfidence -= 0.05 * (1 - quality) + 0.03 * (1 - coverage) + clamp(lessonPenalty, 0, 0.2);
  rawConfidence = clamp(rawConfidence, 0.35, 0.84);
  // Probabilité directionnelle issue de la distribution prédictive elle-même :
  // P(signe du rendement = signe de la dérive) pour une Student-t décalée.
  const distributionDirectionProbability = clamp(
    studentTCdf(Math.abs(mu) / Math.max(totalScale, 1e-8), degreesOfFreedom),
    0.5,
    0.95,
  );
  // La confiance finale combine la lecture heuristique (qualité, couverture,
  // leçons) et la probabilité distributionnelle, puis la calibration empirique.
  let baseConfidence = 0.40 * rawConfidence + 0.60 * distributionDirectionProbability;
  baseConfidence -= clamp(lessonPenalty, 0, 0.2) * 0.5;
  baseConfidence = clamp(baseConfidence, 0.35, 0.88);
  const calibrationWeight = calibration?.n_directional >= 20
    ? clamp(calibration.n_directional / (calibration.n_directional + 40), 0, 0.65)
    : 0;
  const calibrated = applyCalibration(calibration, baseConfidence);
  let confidence = baseConfidence * (1 - calibrationWeight) + calibrated * calibrationWeight;
  if (Number.isFinite(calibration?.brier_skill_score) && calibration.brier_skill_score < 0) confidence -= 0.04;
  confidence = clamp(confidence, 0.35, 0.85);

  return {
    p10,
    p50,
    p90,
    expected_return: expectedReturn,
    expected_return_pct: Number((expectedReturn * 100).toFixed(2)),
    mean_return_pct: Number((meanReturn * 100).toFixed(2)),
    confidence: Number(confidence.toFixed(2)),
    annualized_volatility: annualVolatility,
    horizon_volatility: horizonVolatility,
    scenarios: {
      base: scenarios.base,
      bull: scenarios.bull,
      bear: scenarios.bear,
    },
    probability_up: scenarios.probability_up,
    probability_down: scenarios.probability_down,
    model: {
      ...FORECAST_MODEL,
      horizon_days: horizon,
      regime,
      generated_at: now.toISOString(),
      reference_price: referencePrice,
      log_drift: Number(mu.toFixed(6)),
      log_scale: Number(totalScale.toFixed(6)),
      degrees_of_freedom: Number(degreesOfFreedom.toFixed(2)),
      signal_alpha: Number(signalAlpha.toFixed(6)),
      trend_alpha: Number(trendAlpha.toFixed(6)),
      mean_reversion: Number(meanReversion.toFixed(6)),
      information_shrinkage: Number(informationShrinkage.toFixed(4)),
      volatility_drag: Number(volatilityDrag.toFixed(6)),
      signal_coverage: Number(coverage.toFixed(4)),
      data_quality: Number(quality.toFixed(4)),
      volatility_measured: Boolean(features?.volatility?.measured),
      interval_scale_applied: intervalScale,
      location_bias_applied: locationBias,
      calibration_weight: Number(calibrationWeight.toFixed(4)),
      raw_confidence: Number(baseConfidence.toFixed(4)),
      heuristic_confidence: Number(rawConfidence.toFixed(4)),
      distribution_direction_probability: Number(distributionDirectionProbability.toFixed(4)),
      calibration: calibrationDiagnostics(calibration),
      scenario_probabilities: scenarios,
    },
  };
}

/** Régime descriptif, non utilisé comme vérité : il accompagne l'analyse. */
/**
 * Lissage causal (moyenne rétrograde) d'un chemin de volatilité — jamais
 * centré : une fenêtre centrée lirait le futur (leçon Vibe-Trading, MIT,
 * agent/backtest/regime.py `detect_regimes`).
 */
function trailingMean(values, window = 5) {
  const smoothed = [];
  for (let index = 0; index < values.length; index += 1) {
    const from = Math.max(0, index - window + 1);
    const slice = values.slice(from, index + 1).filter(Number.isFinite);
    smoothed.push(slice.length ? mean(slice) : null);
  }
  return smoothed;
}

/**
 * Chemin de volatilité annualisée glissant (fenêtre `window` séances) lissé
 * rétrograde. Renvoie [] si l'historique est trop court pour mesurer.
 */
function annualizedVolPath(returns, { window = 20, smooth = 5 } = {}) {
  if (!Array.isArray(returns) || returns.length < window) return [];
  const raw = [];
  for (let end = window; end <= returns.length; end += 1) {
    const deviation = standardDeviation(returns.slice(end - window, end));
    raw.push(deviation === null ? null : deviation * Math.sqrt(TRADING_DAYS_PER_YEAR));
  }
  return trailingMean(raw, smooth).filter(Number.isFinite);
}

/**
 * Déclencheur de Schmitt (hystérésis) sur le chemin de volatilité :
 * entrée en stress dès `enter`, sortie seulement sous `exit` — la bande
 * morte [exit, enter[ supprime le va-et-vient sur le seuil. Renvoie l'état
 * final du chemin. Concept adapté de Vibe-Trading (MIT), regime.py.
 */
function hysteresisStress(volPath, { enter = 0.38, exit = 0.30 } = {}) {
  let stress = false;
  for (const value of volPath) {
    if (!stress && value >= enter) stress = true;
    else if (stress && value <= exit) stress = false;
  }
  return stress;
}

export function detectMarketRegime(features) {
  const annualizedVol = features?.volatility?.annualized ?? null;
  const trend = features?.trend?.annualized_return ?? null;
  const drawdown = features?.drawdown_from_peak ?? null;
  if (!features?.volatility?.measured || !Number.isFinite(annualizedVol) || !Number.isFinite(trend)) {
    return { regime: 'indetermine', confidence: 0, reason: 'Volatility not measured or insufficient history: no regime is asserted.' };
  }
  // Hystérésis : l'état du chemin (entrée 38 %, sortie 30 %) recouvre le
  // seuil ponctuel — jamais substitutif, jamais descendant : un stress
  // détecté à l'instant t reste détecté, un chemin entré puis refroidi
  // dans la bande morte reste en stress jusqu'à la sortie franchie.
  const volPath = annualizedVolPath(features.returns);
  const pathStress = hysteresisStress(volPath);
  if (pathStress || annualizedVol >= 0.38 || (drawdown !== null && drawdown <= -0.20)) {
    const hysteresisOnly = pathStress && annualizedVol < 0.38 && !(drawdown !== null && drawdown <= -0.20);
    return {
      regime: 'stress',
      confidence: Number(clamp(0.5 + annualizedVol, 0.5, 0.9).toFixed(2)),
      reason: hysteresisOnly
        ? 'Volatility hysteresis: entry threshold crossed within the window, exit (30%) not yet reached.'
        : 'High volatility or drawdown above 20%.',
    };
  }
  if (trend >= 0.08) return { regime: 'haussier', confidence: Number(clamp(0.5 + (features.trend.r_squared || 0) * 0.4, 0.5, 0.9).toFixed(2)), reason: 'Positive and structured annualized trend.' };
  if (trend <= -0.08) return { regime: 'baissier', confidence: Number(clamp(0.5 + (features.trend.r_squared || 0) * 0.4, 0.5, 0.9).toFixed(2)), reason: 'Negative and structured annualized trend.' };
  return { regime: 'neutre', confidence: 0.55, reason: 'Trend and risk with no dominant signal.' };
}

export function modelExplanation(projection, features) {
  const quality = features?.quality || {};
  const calibration = projection?.model?.calibration || {};
  const volatilityMeasured = features?.volatility?.measured;
  const volText = volatilityMeasured
    ? `Robust/EWMA volatility ${(projection.annualized_volatility * 100).toFixed(1)}%`
    : `Volatility not reliably measured, fallback assumption ${(projection.annualized_volatility * 100).toFixed(1)}%`;
  return [
    `Composite score ${projection.model.signal_coverage < 1 ? 'and layer coverage' : ''} → log drift ${projection.model.log_drift.toFixed(4)}, P50 target ${projection.p50}.`,
    `${volText}; Student-t distribution with ${projection.model.degrees_of_freedom.toFixed(1)} degrees of freedom → P10 ${projection.p10}, P90 ${projection.p90}.`,
    `Data quality ${(Number(quality.score || 0) * 100).toFixed(0)}% (${quality.status || 'undetermined'}), ${features?.verified_observations || 0} attested close(s) out of ${features?.total_observations || 0}.`,
    calibration?.n
      ? `Rolling calibration on ${calibration.n} attested outcome(s), weight ${(projection.model.calibration_weight * 100).toFixed(0)}%, interval scale ${projection.model.interval_scale_applied}.`
      : 'No usable attested historical calibration: neutral corrections and cautious confidence.',
  ];
}