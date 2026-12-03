/**
 * Benchmark déterministe du moteur prévisionnel et de l'allocation.
 *
 * Objectif : objectiver les améliorations de l'algorithme v2 face aux règles
 * historiques (bande normale fixe à ±1,28 σ, volatilité sur échantillon
 * complet, allocation équipondérée gloutonne), sur des séries synthétiques
 * reproductibles à queues épaisses et corrélations en blocs.
 *
 * Ce script ne prétend pas démontrer une performance de marché : il mesure
 * uniquement la qualité statistique des intervalles et la dispersion du risque
 * d'allocation sur une population de scénarios contrôlés.
 *
 * Usage : node scripts/benchmark-algorithm.js [--json]
 */

import {
  clamp,
  downsideDeviation,
  intervalScore,
  logReturns,
  maxDrawdown,
  mean,
  mulberry32,
  pinballLoss,
  standardDeviation,
  studentTQuantile,
} from '../src/engine/statistics.js';
import { buildMarketFeatures, projectForecastDistribution } from '../src/engine/forecasting.js';
import { buildCalibrationProfile } from '../src/engine/calibration.js';
import {
  constrainedScoreTiltedHrp,
  covarianceFromReturns,
  riskContributions,
} from '../src/engine/portfolio.js';

const TRADING_DAYS = 252;
const HORIZON_DAYS = 90;
const WARMUP = 280;
const DAY_MS = 86400000;
/** Début et longueur du marché synthétique — partagés avec `regimeOf()`. */
const SYNTHETIC_START = Date.parse('2020-01-02T00:00:00Z');
const SYNTHETIC_DAYS = 1500;

/**
 * Régime de volatilité d'une date sur le marché synthétique : mêmes bornes
 * (40 % / 70 % du calendrier) que `volatilityPath` dans `syntheticMarket`.
 */
function regimeOf(dateIso) {
  const dayIndex = Math.floor((Date.parse(`${dateIso}T00:00:00Z`) - SYNTHETIC_START) / DAY_MS);
  if (dayIndex < SYNTHETIC_DAYS * 0.4) return 'calme';
  if (dayIndex < SYNTHETIC_DAYS * 0.7) return 'modere';
  return 'stress';
}

/** Générateur de Student-t standardisé (variance 1) par transformée inverse. */
function standardizedStudentT(random, degreesOfFreedom) {
  const probability = clamp(random(), 1e-6, 1 - 1e-6);
  const raw = studentTQuantile(probability, degreesOfFreedom);
  return raw / Math.sqrt(degreesOfFreedom / (degreesOfFreedom - 2));
}

function syntheticMarket({ seed = 20261202, assets = 6, days = SYNTHETIC_DAYS } = {}) {
  const random = mulberry32(seed);
  const tickers = Array.from({ length: assets }, (_, index) => `SYN${index + 1}`);
  const sectorOf = (index) => `Secteur${Math.floor(index / 2)}`;
  const sectors = Object.fromEntries(tickers.map((ticker, index) => [ticker, sectorOf(index)]));
  const marketShock = [];
  const sectorShocks = new Map();
  for (let index = 0; index < 20; index += 1) sectorShocks.set(`Secteur${index}`, []);
  // Trois régimes de volatilité persistants, sans annonce : le modèle ne les
  // connaît pas. Le choc marché de chaque séance est `volatilityPath[dayIndex]`
  // (volatilité du régime en cours) × Student-t standardisé — la volatilité
  // conditionnelle du régime est donc réellement injectée dans les prix.
  const volatilityPath = Array.from({ length: days }, (_, index) => {
    if (index < days * 0.4) return 0.010;
    if (index < days * 0.7) return 0.016;
    return 0.024;
  });
  const rowsByTicker = new Map(tickers.map((ticker) => [ticker, []]));
  const prices = new Map(tickers.map((ticker) => [ticker, 100 + random() * 40]));
  // Hétérogénéité volontaire : bêta, chargement sectoriel et risque spécifique
  // différents, sinon la parité de risque serait indiscernable d'une équipondération.
  const profiles = Object.fromEntries(tickers.map((ticker, index) => [ticker, {
    beta: 0.55 + 0.15 * index,
    sectorLoad: 0.20 + 0.06 * (index % 3),
    idiosyncraticVol: 0.005 + 0.0015 * (index % 4),
    drift: 0.00012 + 0.00004 * index,
  }]));
  const start = SYNTHETIC_START;
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const date = new Date(start + dayIndex * DAY_MS);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const iso = date.toISOString().slice(0, 10);
    marketShock.push(volatilityPath[dayIndex] * standardizedStudentT(random, 5));
    for (const key of sectorShocks.keys()) sectorShocks.get(key).push(0.008 * standardizedStudentT(random, 4));
    tickers.forEach((ticker) => {
      const sector = sectors[ticker];
      const profile = profiles[ticker];
      const idiosyncratic = profile.idiosyncraticVol * standardizedStudentT(random, 5);
      const dailyReturn = profile.drift + profile.beta * marketShock.at(-1) +
        profile.sectorLoad * sectorShocks.get(sector).at(-1) + idiosyncratic;
      prices.set(ticker, prices.get(ticker) * Math.exp(dailyReturn));
      rowsByTicker.get(ticker).push({
        ticker,
        date: iso,
        close: Number(prices.get(ticker).toFixed(4)),
        source: 'synthetic:benchmark',
        close_verified_at: `${iso}T19:00:00Z`,
        close_verification: 'Benchmark synthétique',
      });
    });
  }
  return { tickers, sectors, rowsByTicker };
}

function subsetUntil(rows, date) {
  return rows.filter((row) => row.date <= date);
}

function oldReferenceBand(features, referencePrice) {
  const returns = logReturns(subsetUntil(features.rows, features.last_date).map((row) => row.close));
  const sigma = (standardDeviation(returns) || 0.2) * Math.sqrt(TRADING_DAYS);
  const horizonSigma = sigma * Math.sqrt(HORIZON_DAYS / TRADING_DAYS);
  // Règle historique : bande normale fixe de ±1,28 écart-type, cible P10/P90.
  return {
    p10: referencePrice * Math.exp(-1.2815515655446004 * horizonSigma),
    p50: referencePrice,
    p90: referencePrice * Math.exp(1.2815515655446004 * horizonSigma),
  };
}

function scoreInterval(forecast, actual, referencePrice) {
  const scale = referencePrice;
  const pinball = (pinballLoss(actual, forecast.p10, 0.1) +
    pinballLoss(actual, forecast.p50, 0.5) + pinballLoss(actual, forecast.p90, 0.9)) / 3 / scale * 100;
  const interval = intervalScore(actual, forecast.p10, forecast.p90, 0.2) / scale * 100;
  const predictedMove = forecast.p50 - referencePrice;
  const actualMove = actual - referencePrice;
  const absErrorPct = Math.abs(forecast.p50 - actual) / scale * 100;
  return {
    covered: actual >= forecast.p10 && actual <= forecast.p90 ? 1 : 0,
    pinball,
    interval,
    width: (forecast.p90 - forecast.p10) / scale * 100,
    abs_error_pct: absErrorPct,
    sq_error_pct: absErrorPct * absErrorPct,
    // P50 = référence → aucun appel directionnel (null, jamais 0) : le taux de
    // réussite n'est calculé que sur les périodes où le modèle tranche.
    direction_correct: predictedMove === 0 ? null : ((predictedMove > 0) === (actualMove > 0) ? 1 : 0),
  };
}

function summarize(records) {
  const avg = (key) => mean(records.map((record) => record[key]));
  // Moyenne sur les valeurs finies uniquement ; null si aucune (jamais 0).
  const finiteAvg = (key) => {
    const values = records.map((record) => record[key]).filter((value) => Number.isFinite(value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const coverageOf = (rows) => (rows.length
    ? Number((mean(rows.map((row) => row.covered)) * 100).toFixed(2))
    : null);
  const directional = records.map((record) => record.direction_correct).filter((value) => value === 0 || value === 1);
  const mae = finiteAvg('abs_error_pct');
  const mse = finiteAvg('sq_error_pct');
  // Stabilité par moitié chronologique : les records sont poussés dans
  // l'ordre des dates d'évaluation.
  const half = Math.floor(records.length / 2);
  const firstHalf = records.slice(0, half);
  const secondHalf = records.slice(half);
  const firstCoverage = coverageOf(firstHalf);
  const secondCoverage = coverageOf(secondHalf);
  const byRegime = {};
  for (const regime of ['calme', 'modere', 'stress']) {
    const subset = records.filter((record) => record.regime === regime);
    byRegime[regime] = subset.length
      ? {
        n: subset.length,
        coverage_pct: Number((mean(subset.map((row) => row.covered)) * 100).toFixed(2)),
        interval_score_pct: Number(mean(subset.map((row) => row.interval)).toFixed(4)),
      }
      : { n: 0, coverage_pct: null, interval_score_pct: null };
  }
  return {
    n: records.length,
    coverage_pct: Number((avg('covered') * 100).toFixed(2)),
    pinball_pct: Number(avg('pinball').toFixed(4)),
    interval_score_pct: Number(avg('interval').toFixed(4)),
    width_pct: Number(avg('width').toFixed(4)),
    mae_pct: mae === null ? null : Number(mae.toFixed(4)),
    rmse_pct: mse === null ? null : Number(Math.sqrt(mse).toFixed(4)),
    hit_rate_pct: directional.length ? Number((mean(directional) * 100).toFixed(2)) : null,
    directional_calls: directional.length,
    stability: {
      first_half_n: firstHalf.length,
      second_half_n: secondHalf.length,
      first_half_coverage_pct: firstCoverage,
      second_half_coverage_pct: secondCoverage,
      coverage_gap_pts: firstCoverage !== null && secondCoverage !== null
        ? Number(Math.abs(firstCoverage - secondCoverage).toFixed(2))
        : null,
    },
    by_regime: byRegime,
  };
}

function forecastBenchmark(market, { evaluations = 120 } = {}) {
  const { tickers, rowsByTicker } = market;
  const oldRecords = [];
  const newRecords = [];
  const calibratedRecords = [];
  const realized = [];
  let profile = buildCalibrationProfile([]);
  let batchesSinceRebuild = Infinity;
  const dates = rowsByTicker.get(tickers[0]).map((row) => row.date);
  const step = Math.max(1, Math.floor((dates.length - WARMUP - HORIZON_DAYS) / evaluations));
  for (let start = WARMUP; start < dates.length - HORIZON_DAYS; start += step) {
    const asOf = dates[start];
    // Calibration walk-forward : uniquement les résultats dont l'échéance est
    // antérieure ou égale à la date d'évaluation (aucune fuite temporelle).
    if (batchesSinceRebuild >= 10) {
      const eligible = realized.filter((item) => item.resolved_date <= asOf).map((item) => item.row);
      const probe = buildMarketFeatures(subsetUntil(rowsByTicker.get(tickers[0]), asOf), {
        now: new Date(`${asOf}T20:00:00Z`),
        ticker: tickers[0],
        timezone: 'UTC',
      });
      profile = buildCalibrationProfile(eligible, {
        now: new Date(`${asOf}T20:00:00Z`),
        regimeVolatility: probe.volatility.measured ? probe.volatility.annualized : null,
        intervalOptions: {
          targetCoverage: Number(process.env.CAL_TARGET || 0.8),
          regimeBandwidth: Number(process.env.CAL_BANDWIDTH || 0.45),
          halfLifeDays: Number(process.env.CAL_HALFLIFE || 240),
        },
        halfLifeDays: Number(process.env.CAL_HALFLIFE || 240),
      });
      batchesSinceRebuild = 0;
    }
    batchesSinceRebuild += 1;
    for (const ticker of tickers) {
      const rows = rowsByTicker.get(ticker);
      const future = rows[start + HORIZON_DAYS];
      if (!future) continue;
      // Aucune information postérieure à `asOf` n'entre dans les variables.
      const now = new Date(`${asOf}T20:00:00Z`);
      const features = buildMarketFeatures(subsetUntil(rows, asOf), { now, ticker, timezone: 'UTC' });
      if (!Number.isFinite(features.last_close)) continue;
      const oldForecast = oldReferenceBand({ ...features, rows }, features.last_close);
      const options = {
        compositeScore: 0,
        signalCoverage: 1,
        horizonDays: HORIZON_DAYS,
        regime: 'neutre',
        calibration: null,
        now,
      };
      const projection = projectForecastDistribution(features, options);
      const calibratedProfile = {
        ...profile,
        intervals: {
          ...profile.intervals,
          location_bias: (profile.intervals?.location_bias ?? 0) * Number(process.env.CAL_LOCATION_MULT ?? 1),
          interval_scale: 1 + ((profile.intervals?.interval_scale ?? 1) - 1) * Number(process.env.CAL_SCALE_MULT ?? 1),
        },
      };
      const calibratedProjection = projectForecastDistribution(features, { ...options, calibration: calibratedProfile });
      const asOfRegime = regimeOf(asOf);
      oldRecords.push({ ...scoreInterval(oldForecast, future.close, features.last_close), regime: asOfRegime });
      newRecords.push({ ...scoreInterval(projection, future.close, features.last_close), regime: asOfRegime });
      calibratedRecords.push({ ...scoreInterval(calibratedProjection, future.close, features.last_close), regime: asOfRegime });
      const predictedMove = projection.p50 - features.last_close;
      const actualMove = future.close - features.last_close;
      realized.push({
        resolved_date: future.date,
        row: {
          confidence: projection.confidence,
          direction_correct: (predictedMove >= 0) === (actualMove >= 0) ? 1 : 0,
          p10: projection.p10,
          p50: projection.p50,
          p90: projection.p90,
          reference_price: features.last_close,
          outcome_price: future.close,
          resolved_at: `${future.date}T20:00:00Z`,
        },
      });
    }
  }
  return {
    horizon_days: HORIZON_DAYS,
    evaluations: oldRecords.length,
    old_normal_1_28_sigma: summarize(oldRecords),
    new_student_t_ewma: summarize(newRecords),
    new_student_t_ewma_calibrated: summarize(calibratedRecords),
  };
}

function allocationBenchmark(market, { windows = 40, lookback = 260 } = {}) {
  const { tickers, sectors, rowsByTicker } = market;
  const oldResults = [];
  const equalWeightResults = [];
  const newResults = [];
  const selectedHrpResults = [];
  const lastIndex = rowsByTicker.get(tickers[0]).length - HORIZON_DAYS - 1;
  const step = Math.max(1, Math.floor((lastIndex - lookback) / windows));
  for (let end = lookback; end < lastIndex; end += step) {
    const asOf = rowsByTicker.get(tickers[0])[end].date;
    const returnsByTicker = new Map();
    const momentum = {};
    for (const ticker of tickers) {
      const history = rowsByTicker.get(ticker).slice(0, end + 1).slice(-lookback);
      const closes = history.map((row) => row.close);
      returnsByTicker.set(ticker, logReturns(closes));
      momentum[ticker] = closes.at(-1) / closes.at(-64) - 1;
    }
    // Règle historique : classement momentum puis équipondération des 4 premiers.
    const ranked = [...tickers].sort((a, b) => momentum[b] - momentum[a]).slice(0, 4);
    const greedyWeights = tickers.map((ticker) => ranked.includes(ticker) ? 1 / ranked.length : 0);
    // Même sélection, équipondérée : isole l'effet de l'allocation seule.
    const scores = Object.fromEntries(tickers.map((ticker) => [ticker, 50 + 400 * momentum[ticker]]));
    const topSelection = [...tickers].sort((a, b) => scores[b] - scores[a]).slice(0, 4);
    const equalWeights = tickers.map((ticker) => topSelection.includes(ticker) ? 1 / topSelection.length : 0);
    const hrp = constrainedScoreTiltedHrp({
      returnsByTicker,
      tickers,
      scores,
      sectors,
      positionCap: 0.35,
      sectorCap: 0.55,
      riskLevel: 'moderee',
    });
    const selectedHrp = constrainedScoreTiltedHrp({
      returnsByTicker,
      tickers: topSelection,
      scores,
      sectors,
      positionCap: 0.4,
      sectorCap: 0.7,
      riskLevel: 'moderee',
    });
    const selectedHrpWeights = tickers.map((ticker) => {
      const index = topSelection.indexOf(ticker);
      return index === -1 ? 0 : selectedHrp.weights[index];
    });
    const covariance = covarianceFromReturns(returnsByTicker, tickers);
    const realized = (weights) => {
      const paths = tickers.map((ticker) => {
        const rows = rowsByTicker.get(ticker);
        const startIndex = rows.findIndex((row) => row.date === asOf);
        return rows.slice(startIndex, startIndex + HORIZON_DAYS + 1).map((row) => row.close);
      });
      const values = paths[0].map((_, dayIndex) => paths.reduce((sum, path, assetIndex) =>
        sum + weights[assetIndex] * path[dayIndex] / path[0], 0));
      const daily = values.slice(1).map((value, index) => value / values[index] - 1);
      const contributions = riskContributions(weights, covariance, tickers)
        .filter((item) => item.weight > 0).map((item) => item.contribution_pct);
      const meanDaily = mean(daily);
      const stdDaily = standardDeviation(daily);
      const annualizedReturn = meanDaily === null ? null : meanDaily * TRADING_DAYS;
      const downside = downsideDeviation(daily, 0, TRADING_DAYS);
      const maxDrawdownValue = maxDrawdown(values).max_drawdown;
      return {
        volatility: stdDaily === null ? null : stdDaily * Math.sqrt(TRADING_DAYS) * 100,
        drawdown: maxDrawdownValue * 100,
        risk_dispersion: contributions.length < 2 ? 0 : standardDeviation(contributions, { sample: true }) ?? 0,
        max_risk_contribution: contributions.length ? Math.max(...contributions) : 0,
        annualized_return_pct: annualizedReturn === null ? null : annualizedReturn * 100,
        // Sans taux sans risque (0) : moyenne / volatilité annualisées.
        sharpe: annualizedReturn !== null && stdDaily > 0
          ? Number((annualizedReturn / (stdDaily * Math.sqrt(TRADING_DAYS))).toFixed(4))
          : null,
        // MAR = 0 : rendement annualisé / volatilité baissière annualisée.
        sortino: annualizedReturn !== null && downside > 0
          ? Number((annualizedReturn / downside).toFixed(4))
          : null,
        // Rendement annualisé / drawdown maximal (magnitude positive).
        calmar: annualizedReturn !== null && maxDrawdownValue < 0
          ? Number((annualizedReturn / Math.abs(maxDrawdownValue)).toFixed(4))
          : null,
      };
    };
    oldResults.push(realized(greedyWeights));
    equalWeightResults.push(realized(equalWeights));
    newResults.push(realized(hrp.weights));
    selectedHrpResults.push(realized(selectedHrpWeights));
  }
  // Moyenne sur les valeurs finies uniquement ; null si aucune (jamais 0).
  const average = (rows, key) => {
    const values = rows.map((row) => row[key]).filter((value) => Number.isFinite(value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const avg3 = (rows, key) => {
    const value = average(rows, key);
    return value === null ? null : Number(value.toFixed(3));
  };
  const summarizeAllocation = (rows) => ({
    realized_volatility_pct: avg3(rows, 'volatility'),
    realized_max_drawdown_pct: avg3(rows, 'drawdown'),
    risk_contribution_dispersion: avg3(rows, 'risk_dispersion'),
    max_risk_contribution_pct: avg3(rows, 'max_risk_contribution'),
    annualized_return_pct: avg3(rows, 'annualized_return_pct'),
    sharpe: avg3(rows, 'sharpe'),
    sortino: avg3(rows, 'sortino'),
    calmar: avg3(rows, 'calmar'),
  });
  return {
    windows: oldResults.length,
    horizon_days: HORIZON_DAYS,
    old_greedy_equal_weight: summarizeAllocation(oldResults),
    equal_weight_same_selection: summarizeAllocation(equalWeightResults),
    hrp_same_selection: summarizeAllocation(selectedHrpResults),
    new_hrp_constrained: summarizeAllocation(newResults),
  };
}

function main() {
  const json = process.argv.includes('--json');
  const market = syntheticMarket();
  const forecast = forecastBenchmark(market);
  const allocation = allocationBenchmark(market);
  const report = {
    generated_at: new Date().toISOString(),
    seed: 20261202,
    synthetic_data: true,
    disclaimer: 'Séries synthétiques déterministes, sans prétention de performance réelle ; mesure de qualité statistique uniquement.',
    forecast,
    allocation,
  };
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  const delta = (next, previous, key, lowerIsBetter = true) => {
    if (!Number.isFinite(next[key]) || !Number.isFinite(previous[key])) {
      return `${previous[key] ?? 'n/a'} → ${next[key] ?? 'n/a'} (non comparable)`;
    }
    const change = next[key] - previous[key];
    const relative = previous[key] !== 0 ? change / Math.abs(previous[key]) * 100 : null;
    const verdict = lowerIsBetter ? (change < 0 ? 'amélioration' : 'dégradation') : (change > 0 ? 'amélioration' : 'dégradation');
    return `${previous[key]} → ${next[key]} (${relative === null ? 'n/a' : `${relative >= 0 ? '+' : ''}${relative.toFixed(1)} %`}, ${verdict})`;
  };
  const coverageDelta = () => {
    const previous = forecast.old_normal_1_28_sigma.coverage_pct;
    const next = forecast.new_student_t_ewma.coverage_pct;
    const previousGap = Math.abs(previous - 80);
    const nextGap = Math.abs(next - 80);
    return `${previous} % → ${next} % (écart à la cible 80 % : ${previousGap.toFixed(1)} → ${nextGap.toFixed(1)} pts, ${nextGap < previousGap ? 'amélioration' : 'dégradation'})`;
  };
  console.log('Benchmark Méridien — moteur v2 (données synthétiques déterministes)');
  console.log(`Forecast : ${forecast.evaluations} prévisions à horizon ${forecast.horizon_days} séances`);
  console.log(`  Couverture P10–P90 (cible 80 %) : ${coverageDelta()}`);
  console.log(`  Pinball normalisé              : ${delta(forecast.new_student_t_ewma, forecast.old_normal_1_28_sigma, 'pinball_pct')}`);
  console.log(`  Interval score normalisé       : ${delta(forecast.new_student_t_ewma, forecast.old_normal_1_28_sigma, 'interval_score_pct')}`);
  console.log(`  Largeur moyenne P10–P90        : ${delta(forecast.new_student_t_ewma, forecast.old_normal_1_28_sigma, 'width_pct')}`);
  console.log(`  MAE sur P50                    : ${delta(forecast.new_student_t_ewma, forecast.old_normal_1_28_sigma, 'mae_pct')}`);
  console.log(`  RMSE sur P50                   : ${delta(forecast.new_student_t_ewma, forecast.old_normal_1_28_sigma, 'rmse_pct')}`);
  const hitOld = forecast.old_normal_1_28_sigma.hit_rate_pct;
  const hitNew = forecast.new_student_t_ewma.hit_rate_pct;
  console.log(`  Taux de direction (P50)        : ${hitOld ?? 'n/a'} % → ${hitNew ?? 'n/a'} % (${forecast.new_student_t_ewma.directional_calls} appels directionnels)`);
  const stability = forecast.new_student_t_ewma.stability;
  console.log(`  Stabilité demi-échantillon    : couverture ${stability.first_half_coverage_pct} % → ${stability.second_half_coverage_pct} % (écart ${stability.coverage_gap_pts} pts)`);
  const regimes = forecast.new_student_t_ewma.by_regime;
  console.log(`  Couverture par régime (v2)     : calme ${regimes.calme.coverage_pct} %, modéré ${regimes.modere.coverage_pct} %, stress ${regimes.stress.coverage_pct} %`);
  console.log(`  + calibration walk-forward    : couverture ${forecast.new_student_t_ewma_calibrated.coverage_pct} %, pinball ${forecast.new_student_t_ewma_calibrated.pinball_pct}, interval score ${forecast.new_student_t_ewma_calibrated.interval_score_pct}`);
  console.log(`Allocation : ${allocation.windows} fenêtres de ${allocation.horizon_days} séances`);
  console.log(`  Volatilité réalisée moyenne    : ${delta(allocation.new_hrp_constrained, allocation.old_greedy_equal_weight, 'realized_volatility_pct')}`);
  console.log(`  Drawdown maximal moyen         : ${delta(allocation.new_hrp_constrained, allocation.old_greedy_equal_weight, 'realized_max_drawdown_pct', false)}`);
  console.log(`  Rendement annualisé moyen      : ${delta(allocation.new_hrp_constrained, allocation.old_greedy_equal_weight, 'annualized_return_pct', false)}`);
  console.log(`  Sharpe moyen                   : ${delta(allocation.new_hrp_constrained, allocation.old_greedy_equal_weight, 'sharpe', false)}`);
  console.log(`  Sortino moyen                  : ${delta(allocation.new_hrp_constrained, allocation.old_greedy_equal_weight, 'sortino', false)}`);
  console.log(`  Calmar moyen                   : ${delta(allocation.new_hrp_constrained, allocation.old_greedy_equal_weight, 'calmar', false)}`);
  console.log(`  Équipondération même sélection : ${JSON.stringify(allocation.equal_weight_same_selection)}`);
  console.log(`  HRP contraint                  : ${JSON.stringify(allocation.new_hrp_constrained)}`);
  console.log(`  Contribution au risque max     : ${delta(allocation.new_hrp_constrained, allocation.equal_weight_same_selection, 'max_risk_contribution_pct')}`);
  console.log(`  Dispersion des contributions   : ${delta(allocation.new_hrp_constrained, allocation.equal_weight_same_selection, 'risk_contribution_dispersion')}`);
}

main();
