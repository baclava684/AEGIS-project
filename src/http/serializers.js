import { hasVerifiedOutcome } from '../engine/marketQuotes.js';

/** Prévision exposée par l'API : Brier masqué tant que le résultat n'est pas attesté, modèle JSON décodé. */
export function publicForecast(row, timezone) {
  const outcomeVerified = hasVerifiedOutcome(row, { timezone });
  let model = null;
  if (row.model_json) {
    try {
      const parsed = JSON.parse(row.model_json);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) model = parsed;
    } catch { model = null; }
  }
  return { ...row, brier: outcomeVerified ? row.brier : null, outcome_verified: outcomeVerified, model };
}
