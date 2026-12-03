/**
 * Validation hors échantillon du modèle de risque (VaR).
 *
 * Un chiffre de VaR n'a de valeur que s'il est **vérifié** : un modèle qui
 * annonce 95 % de confiance et se fait dépasser 12 % du temps n'est pas un
 * modèle à 95 %. Ce module produit des VaR *prévues* (fenêtre glissante,
 * strictement antérieure à chaque observation), puis les confronte aux
 * rendements réalisés avec les tests de Kupiec (couverture inconditionnelle),
 * de Christoffersen (indépendance) et de couverture conditionnelle.
 *
 * Il s'appuie sur la bibliothèque quantique interne (`quant/risk.js`,
 * `quant/varbacktest.js` — ports MIT attribués, voir `THIRD_PARTY_NOTICES.md`).
 *
 * Convention de signe : `returns` sont des rendements simples (décimaux) ;
 * une perte est un nombre positif dans les grandeurs de risque renvoyées.
 *
 * @module engine/riskModel
 */

import { historicalVar } from './quant/risk.js';
import { varBacktest } from './quant/varbacktest.js';

/** Nombre minimal d'observations hors échantillon pour une validation exploitable. */
export const MIN_VAR_BACKTEST_OBSERVATIONS = 60;

function finiteOrNull(value, digits = 6) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

/**
 * Valide une VaR historique glissante sur des rendements journaliers.
 *
 * À chaque date `t`, la VaR est estimée sur les `window` rendements **précédents**
 * uniquement, puis comparée au rendement réalisé en `t`. Aucune information
 * future n'entre dans l'estimation : c'est un vrai test hors échantillon.
 *
 * @param {number[]} returns Rendements simples journaliers (décimaux).
 * @param {Object} [options]
 * @param {number} [options.confidence=0.95] Niveau de confiance de la VaR.
 * @param {number} [options.window=250] Fenêtre d'estimation (séances).
 * @param {number} [options.significance=0.05] Seuil des tests.
 * @returns {Object} Rapport de validation ; `status: 'insufficient_data'` si l'échantillon est trop court.
 */
export function rollingVarBacktest(returns, { confidence = 0.95, window = 250, significance = 0.05 } = {}) {
  const clean = (returns || []).filter(Number.isFinite);
  const available = clean.length - window;
  const base = {
    method: 'rolling_historical_var',
    confidence,
    window,
    significance,
    observations: 0,
    violations: null,
    expected_violations: null,
    violation_rate: null,
    expected_violation_rate: null,
    kupiec: null,
    independence: null,
    conditional_coverage: null,
    traffic_light: null,
    traffic_light_scaling_factor: null,
    status: 'insufficient_data',
    reason: null,
  };
  if (!Number.isFinite(window) || window < 30) {
    return { ...base, reason: `Fenêtre invalide (${window}) : au moins 30 séances requises.` };
  }
  if (available < MIN_VAR_BACKTEST_OBSERVATIONS) {
    return { ...base, reason: `${available} observation(s) hors échantillon, ${MIN_VAR_BACKTEST_OBSERVATIONS} requises.` };
  }
  const realized = [];
  const forecasts = [];
  for (let index = window; index < clean.length; index += 1) {
    forecasts.push(historicalVar(clean.slice(index - window, index), confidence));
    realized.push(clean[index]);
  }
  let result;
  try {
    result = varBacktest(realized, forecasts, { confidence, significance });
  } catch (error) {
    return { ...base, status: 'error', reason: `Validation impossible : ${error.message}` };
  }
  const expectedRate = 1 - confidence;
  return {
    ...base,
    status: 'calculated',
    observations: result.observations,
    violations: result.violations,
    expected_violations: finiteOrNull(result.observations * expectedRate, 2),
    violation_rate: finiteOrNull(result.violations / result.observations, 4),
    expected_violation_rate: finiteOrNull(expectedRate, 4),
    kupiec: {
      statistic: finiteOrNull(result.kupiec?.statistic),
      p_value: finiteOrNull(result.kupiec?.pValue),
      rejected: result.kupiec?.rejected ?? null,
    },
    independence: {
      statistic: finiteOrNull(result.independence?.statistic),
      p_value: finiteOrNull(result.independence?.pValue),
      rejected: result.independence?.rejected ?? null,
    },
    conditional_coverage: {
      statistic: finiteOrNull(result.conditionalCoverage?.statistic),
      p_value: finiteOrNull(result.conditionalCoverage?.pValue),
      rejected: result.conditionalCoverage?.rejected ?? null,
    },
    // Zone supervisée (forme générale, valable pour tout n). Le facteur de
    // scaling de Bâle n'est tabulé que pour 250 observations à 99 % : il n'est
    // pas rapporté ici (confiance 95 % par défaut).
    traffic_light: result.trafficLight?.zone ?? null,
    traffic_light_scaling_factor: result.trafficLight?.scalingFactor ?? null,
  };
}
