// @ts-check
/**
 * Vrai pour un nombre fini : ni null, ni NaN, ni texte. Comme `Number.isFinite`, mais TypeScript sait ensuite que c'est un nombre.
 * @param {unknown} value
 * @returns {value is number}
 */
export const isNumber = (value) => Number.isFinite(value);

/**
 * Arrondi d'affichage ; une mesure absente reste `null`, jamais zéro.
 * @param {number | null | undefined} value
 * @param {number} [digits]
 */
export const round = (value, digits = 4) => (isNumber(value) ? Number(value.toFixed(digits)) : null);
