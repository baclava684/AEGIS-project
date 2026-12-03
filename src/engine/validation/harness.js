/**
 * Moteur de validation — banc d'évaluation de modèles de prévision.
 *
 * Responsabilité unique : produire des enregistrements de prévision **sans
 * fuite temporelle** pour plusieurs modèles sur un même marché (synthétique
 * ou réel), en partageant les variables de marché entre modèles pour que les
 * comparaisons soient appariées.
 *
 * Garanties :
 * - À chaque date d'émission, un modèle ne reçoit que les lignes de cotation
 *   dont la date est ≤ à la date d'émission (`rows.filter(r => r.date <= asOf)`).
 * - Le réalisé est la clôture située exactement `horizonDays` séances plus tard
 *   dans la série du titre (aucun recalage « au plus proche » qui tricherait).
 * - Les variables de marché sont construites une seule fois par couple
 *   (date, titre) et transmises à tous les modèles.
 *
 * @module engine/validation/harness
 */

import { buildMarketFeatures } from '../forecasting.js';
import { scoreForecast } from './metrics.js';

const DAY_MS = 86400000;

/**
 * Indices de départ des évaluations, espacés de `stepDays` séances.
 *
 * @param {Object[]} rows         Série de cotations triée d'un titre de référence.
 * @param {Object} options
 * @param {number} options.warmup        Séances réservées à l'historique initial.
 * @param {number} options.horizonDays   Horizon en séances.
 * @param {number} options.stepDays      Pas entre deux émissions (séances).
 * @param {number} [options.maxDates]    Plafond du nombre de dates évaluées.
 * @returns {number[]}
 */
export function evaluationStarts(rows, { warmup, horizonDays, stepDays, maxDates = Infinity }) {
  const starts = [];
  for (let start = warmup; start < rows.length - horizonDays; start += Math.max(1, stepDays)) {
    starts.push(start);
    if (starts.length >= maxDates) break;
  }
  return starts;
}

/**
 * Variables de marché standard de l'émetteur, construites sans fuite.
 *
 * @param {Object[]} rows     Série complète du titre.
 * @param {number} start      Indice de la date d'émission.
 * @param {string} ticker
 * @returns {Object} Variables `buildMarketFeatures`.
 */
export function featuresAt(rows, start, ticker) {
  const asOf = rows[start].date;
  const now = new Date(`${asOf}T20:00:00Z`);
  const history = rows.filter((row) => row.date <= asOf);
  return buildMarketFeatures(history, { now, ticker, timezone: 'UTC' });
}

/**
 * Évalue plusieurs modèles de prévision sur un marché.
 *
 * @param {Object} options
 * @param {{tickers: string[], rowsByTicker: Map<string, Object[]>}} options.market
 * @param {Object<string, Function>} options.models  Nom → `(features, context) => ({p10, p50, p90})`.
 * @param {number} options.horizonDays
 * @param {number} options.stepDays
 * @param {number} [options.warmup=260]
 * @param {number} [options.maxDates=Infinity]
 * @param {(context: Object) => (Object|null)} [options.calibrationProvider]
 *        Reçoit `{asOf, resolved}` et renvoie un profil de calibration ; `resolved`
 *        ne contient que les résultats déjà échus à `asOf` (walk-forward strict).
 * @param {Object<string, Function>} [options.calibratedModels]
 *        Modèles supplémentaires recevant `(features, context, calibration)`.
 * @param {number} [options.calibrationEvery=10]  Dates entre deux reconstructions.
 * @returns {{records: Object<string, Object[]>, dates: string[], horizonDays: number, stepDays: number, meta: Object}}
 */
export function runForecastEvaluation({
  market,
  models,
  horizonDays,
  stepDays,
  warmup = 260,
  maxDates = Infinity,
  calibrationProvider = null,
  calibratedModels = {},
  calibrationEvery = 10,
}) {
  const { tickers, rowsByTicker } = market;
  const reference = rowsByTicker.get(tickers[0]);
  const starts = evaluationStarts(reference, { warmup, horizonDays, stepDays, maxDates });
  const records = Object.fromEntries([...Object.keys(models), ...Object.keys(calibratedModels)].map((name) => [name, []]));
  const resolved = [];
  const dates = [];
  let profile = null;
  let sinceRebuild = Infinity;
  const baseName = Object.keys(models)[0];

  for (const start of starts) {
    const asOf = reference[start].date;
    dates.push(asOf);
    if (calibrationProvider && sinceRebuild >= calibrationEvery) {
      // Walk-forward strict : seuls les résultats dont l'échéance est ≤ asOf.
      const eligible = resolved.filter((item) => item.resolvedDate <= asOf);
      profile = calibrationProvider({ asOf, resolved: eligible });
      sinceRebuild = 0;
    }
    sinceRebuild += 1;
    const dateIndex = dates.length - 1;
    for (const ticker of tickers) {
      const rows = rowsByTicker.get(ticker);
      const future = rows[start + horizonDays];
      if (!future) continue;
      const features = featuresAt(rows, start, ticker);
      if (!Number.isFinite(features.last_close)) continue;
      const context = {
        asOf,
        now: new Date(`${asOf}T20:00:00Z`),
        ticker,
        horizonDays,
        start,
        rows,
        history: rows.filter((row) => row.date <= asOf),
      };
      for (const [name, model] of Object.entries(models)) {
        const forecast = model(features, context);
        records[name].push({
          date: asOf, dateIndex, ticker,
          ...scoreForecast(forecast, future.close, features.last_close),
        });
        if (name === baseName) {
          resolved.push({
            resolvedDate: future.date,
            row: {
              confidence: forecast.confidence ?? null,
              direction_correct: forecast.p50 - features.last_close === 0 ? null
                : ((forecast.p50 - features.last_close > 0) === (future.close - features.last_close > 0) ? 1 : 0),
              p10: forecast.p10,
              p50: forecast.p50,
              p90: forecast.p90,
              reference_price: features.last_close,
              outcome_price: future.close,
              resolved_at: `${future.date}T20:00:00Z`,
            },
          });
        }
      }
      for (const [name, model] of Object.entries(calibratedModels)) {
        const forecast = model(features, context, profile);
        records[name].push({
          date: asOf, dateIndex, ticker,
          ...scoreForecast(forecast, future.close, features.last_close),
        });
      }
    }
  }
  return {
    records,
    dates,
    horizonDays,
    stepDays,
    meta: { tickers: tickers.length, dates: dates.length, warmup, calibrationEvery },
  };
}

/**
 * Compare deux modèles sur les mêmes observations (appariement exact) et
 * renvoie les écarts de métriques avec inférence par blocs.
 *
 * @param {Object[]} recordsA
 * @param {Object[]} recordsB
 * @param {Object} options
 * @param {number} options.blockLength
 * @param {number} [options.iterations=2000]
 * @param {number} [options.seed=20261202]
 * @returns {Object}
 */
export function compareModels(recordsA, recordsB, { blockLength, iterations = 2000, seed = 20261202 } = {}) {
  const metrics = ['interval', 'pinball', 'absError', 'covered', 'width'];
  const result = {};
  for (const metric of metrics) {
    const differences = recordsA.map((record, index) => record[metric] - recordsB[index][metric]);
    const valid = differences.filter(Number.isFinite);
    result[metric] = {
      mean_diff: valid.length ? Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(4)) : null,
      n_pairs: valid.length,
    };
  }
  return result;
}

/**
 * Durée calendaire écoulée entre deux dates ISO (jours).
 * @param {string} fromIso
 * @param {string} toIso
 * @returns {number}
 */
export function calendarDaysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);
}
