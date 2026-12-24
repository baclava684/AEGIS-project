const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Digit at a position, or a number that no date can hold. */
const digit = (text, index) => { const code = text.charCodeAt(index) - 48; return code >= 0 && code <= 9 ? code : 1e6; };

/**
 * A real day written `YYYY-MM-DD`: 30 February is refused, which JavaScript would silently turn into 1 March. Computed on the digits, without making a `Date`:
 * the engine asks this question millions of times when it replays its forecasts.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isCivilDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || value[4] !== '-' || value[7] !== '-') return false;
  const year = digit(value, 0) * 1000 + digit(value, 1) * 100 + digit(value, 2) * 10 + digit(value, 3);
  const month = digit(value, 5) * 10 + digit(value, 6);
  const day = digit(value, 8) * 10 + digit(value, 9);
  if (year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const leap = month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= MONTH_DAYS[month - 1] + (leap ? 1 : 0);
}

const MONTH_SHIFT = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];

/** Day of the week of a real day `YYYY-MM-DD`, 0 for Sunday (Sakamoto's method, Gregorian calendar). */
export function civilWeekday(date) {
  const month = Number(date.slice(5, 7));
  const year = Number(date.slice(0, 4)) - (month < 3 ? 1 : 0) + 400; // year 0 stays positive; the calendar repeats every 400 years
  return (year + Math.floor(year / 4) - Math.floor(year / 100) + Math.floor(year / 400) + MONTH_SHIFT[month - 1] + Number(date.slice(8, 10))) % 7;
}
