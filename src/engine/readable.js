/**
 * A number for a text, without the noise of its storage: Yahoo gives its prices in single precision, 207.4 arrives as 207.399994.
 * Two decimals, four below 10, where the third one matters. What is stored and computed does not change.
 * @template T
 * @param {T} value
 * @returns {T | number}
 */
export const readable = (value) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(Math.abs(value) < 10 ? 4 : 2)) : value);
