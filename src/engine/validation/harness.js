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
 *   dont la date est ≤ à la date d'émission (`history`, copie figée).
 * - Le contexte ne contient **aucune série future** : une stratégie ne peut
 *   donc pas contourner le walk-forward en lisant `rows[start + horizon]`.
 * - Les titres sont alignés par **date effective**, jamais par indice de
 *   ligne. Une séance absente ou un calendrier incompatible entraîne une
 *   exclusion comptée, pas un appariement avec une date voisine.
 * - Le réalisé est la clôture de la date d'échéance du calendrier de
 *   référence, exactement `horizonDays` séances plus tard, et le nombre de
 *   séances du titre doit également correspondre.
 * - Les variables de marché sont construites une seule fois par couple
 *   (date, titre) et transmises à tous les modèles.
 *
 * @module engine/validation/harness
 */

import { buildMarketFeatures } from '../forecasting.js';
import { pairedBlockPermutation, scoreForecast } from './metrics.js';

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
  if (!Array.isArray(rows) || !rows[start]) throw new RangeError('featuresAt : indice de séance invalide.');
  const asOf = rows[start].date;
  const now = new Date(`${asOf}T20:00:00Z`);
  const history = rows.slice(0, start + 1);
  return buildMarketFeatures(history, { now, ticker, timezone: 'UTC' });
}

/**
 * Index date → position, en refusant les dates dupliquées et les séries non
 * strictement chronologiques. Cette seconde garde est indispensable :
 * `featuresAt` borne l'historique par position, ce qui ne serait pas causal
 * sur une série désordonnée.
 */
function datePositions(rows, ticker) {
  const positions = new Map();
  let previous = null;
  for (let index = 0; index < rows.length; index += 1) {
    const date = rows[index]?.date;
    if (typeof date !== 'string' || positions.has(date)) {
      throw new RangeError(`Série ${ticker} invalide : date absente ou dupliquée (${date}).`);
    }
    if (previous !== null && date <= previous) {
      throw new RangeError(`Série ${ticker} non chronologique : ${previous} puis ${date}.`);
    }
    positions.set(date, index);
    previous = date;
  }
  return positions;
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
  if (!Array.isArray(tickers) || !tickers.length) throw new RangeError('Le marché doit contenir au moins un titre.');
  if (new Set(tickers).size !== tickers.length) throw new RangeError('Le marché contient des tickers dupliqués.');
  const reference = rowsByTicker.get(tickers[0]);
  if (!Array.isArray(reference) || !reference.length) throw new RangeError(`Série de référence absente : ${tickers[0]}.`);
  const starts = evaluationStarts(reference, { warmup, horizonDays, stepDays, maxDates });
  const positionsByTicker = new Map(tickers.map((ticker) => {
    const rows = rowsByTicker.get(ticker);
    if (!Array.isArray(rows)) throw new RangeError(`Série absente : ${ticker}.`);
    return [ticker, datePositions(rows, ticker)];
  }));
  const records = Object.fromEntries([...Object.keys(models), ...Object.keys(calibratedModels)].map((name) => [name, []]));
  const resolved = [];
  const dates = [];
  const skipped = { missing_session: 0, insufficient_history: 0, missing_maturity: 0, horizon_mismatch: 0, invalid_features: 0 };
  let profile = null;
  let sinceRebuild = Infinity;
  const baseName = Object.keys(models)[0];
  if (!baseName) throw new RangeError('Au moins un modèle de référence est requis.');

  for (const start of starts) {
    const asOf = reference[start].date;
    const maturity = reference[start + horizonDays];
    if (!maturity) continue;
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
      const positions = positionsByTicker.get(ticker);
      // Alignement par date effective : aucune cotation d'un autre jour n'est
      // substituée, et aucun indice de la série de référence n'est supposé
      // correspondre à la même séance chez tous les titres.
      const tickerStart = positions.get(asOf);
      if (tickerStart === undefined) { skipped.missing_session += 1; continue; }
      if (tickerStart < warmup) { skipped.insufficient_history += 1; continue; }
      const futureIndex = positions.get(maturity.date);
      if (futureIndex === undefined) { skipped.missing_maturity += 1; continue; }
      if (futureIndex - tickerStart !== horizonDays) { skipped.horizon_mismatch += 1; continue; }
      const future = rows[futureIndex];
      const features = featuresAt(rows, tickerStart, ticker);
      if (!Number.isFinite(features.last_close)) { skipped.invalid_features += 1; continue; }
      // `history` est une copie bornée : le modèle ne reçoit ni la série
      // complète, ni l'indice permettant d'aller chercher le futur.
      const history = Object.freeze(rows.slice(0, tickerStart + 1).map((row) => Object.freeze({ ...row })));
      const context = Object.freeze({
        asOf,
        now: new Date(`${asOf}T20:00:00Z`),
        ticker,
        horizonDays,
        history,
      });
      for (const [name, model] of Object.entries(models)) {
        const forecast = model(features, context);
        records[name].push({
          date: asOf,
          dateIndex,
          ticker,
          resolved_date: future.date,
          reference_price: features.last_close,
          outcome_price: future.close,
          p10: forecast.p10,
          p50: forecast.p50,
          p90: forecast.p90,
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
          date: asOf,
          dateIndex,
          ticker,
          resolved_date: future.date,
          reference_price: features.last_close,
          outcome_price: future.close,
          p10: forecast.p10,
          p50: forecast.p50,
          p90: forecast.p90,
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
    meta: { tickers: tickers.length, dates: dates.length, warmup, calibrationEvery, skipped },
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
export function compareModels(recordsA, recordsB, { blockLength = 1, iterations = 2000, seed = 20261202 } = {}) {
  if (!Array.isArray(recordsA) || !Array.isArray(recordsB) || recordsA.length !== recordsB.length) {
    throw new RangeError('compareModels : les deux séries doivent avoir la même longueur.');
  }
  const metrics = ['interval', 'pinball', 'absError', 'covered', 'width', 'direction'];
  const result = {};
  for (const metric of metrics) {
    const differences = recordsA.map((record, index) => {
      if (metric === 'direction'
        && !((record.direction === 0 || record.direction === 1)
          && (recordsB[index].direction === 0 || recordsB[index].direction === 1))) return null;
      return record[metric] - recordsB[index][metric];
    });
    const valid = differences.filter(Number.isFinite);
    const inference = pairedBlockPermutation(recordsA, recordsB, { metric, blockLength, iterations, seed });
    result[metric] = {
      mean_diff: valid.length ? Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(4)) : null,
      n_pairs: valid.length,
      p_value: inference.p_value,
      min_p_value: inference.min_p_value,
      blocks: inference.blocks,
      dates: inference.dates,
      exact: inference.exact,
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
