// @ts-check
import { hasVerifiedOutcome } from '../engine/marketQuotes.js';

/**
 * Prévision exposée par l'API : Brier masqué tant que le résultat n'est pas attesté, modèle JSON décodé.
 * @template {{ brier: number | null, model_json: string | null }} T
 * @param {T} row ligne de la table forecasts
 */
export function publicForecast(row) {
  const outcomeVerified = hasVerifiedOutcome(row);
  /** @type {Record<string, unknown> | null} */
  let model = null;
  if (row.model_json) {
    try {
      const parsed = /** @type {unknown} */ (JSON.parse(row.model_json));
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) model = /** @type {Record<string, unknown>} */ (parsed);
    } catch { model = null; }
  }
  return { ...row, brier: outcomeVerified ? row.brier : null, outcome_verified: outcomeVerified, model };
}
