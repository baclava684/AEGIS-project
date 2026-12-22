/**
 * Erreur portant un code HTTP, respectée par le gestionnaire d'erreurs de `src/server.js`
 * (`err.statusCode || 500`). Permet aux modules moteur (learning, discord, vault…) de
 * signaler une entrée invalide sans connaître la couche HTTP.
 */
export function httpError(statusCode, message, code = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

/** Valide un prix observé (résolution de prévision) : nombre fini et strictement positif. */
export function assertOutcomePrice(value, label = 'outcome_price') {
  const price = Number(value);
  if (!Number.isFinite(price) || price <= 0) {
    throw httpError(400, `${label} must be a finite positive number (received: ${String(value)})`, 'INVALID_OUTCOME_PRICE');
  }
  return price;
}
