// @ts-check
/**
 * Erreur portant un code HTTP, respectée par le gestionnaire d'erreurs de `src/server.js`
 * (`err.statusCode || 500`). Permet aux modules moteur (learning, discord, vault…) de
 * signaler une entrée invalide sans connaître la couche HTTP.
 * @param {number} statusCode
 * @param {string} message
 * @param {string | null} [code]
 * @returns {Error & { statusCode: number, code?: string }}
 */
export function httpError(statusCode, message, code = null) {
  return Object.assign(new Error(message), { statusCode }, code ? { code } : {});
}

/**
 * Valide un prix observé (résolution de prévision) : nombre fini et strictement positif.
 * @param {unknown} value
 * @param {string} [label]
 */
export function assertOutcomePrice(value, label = 'outcome_price') {
  const price = Number(value);
  if (!Number.isFinite(price) || price <= 0) {
    throw httpError(400, `${label} must be a finite positive number (received: ${String(value)})`, 'INVALID_OUTCOME_PRICE');
  }
  return price;
}
