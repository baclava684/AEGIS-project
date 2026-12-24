/**
 * A price for a text, without the noise of its storage: Yahoo gives its prices in single precision, 207.4 arrives as 207.399994. Seven digits are what such a number
 * really holds; a number of decimals would turn a stock worth 0.00012 into 0. What is stored and computed does not change.
 * @template T
 * @param {T} value
 * @returns {T | number}
 */
export const readable = (value) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toPrecision(7)) : value);
