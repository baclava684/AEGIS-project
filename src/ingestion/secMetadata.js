import { isValidCivilDate } from '../engine/marketQuotes.js';

/** Ne jamais interpréter une heure sans fuseau dans le fuseau de la machine. */
export function normalizeSecTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !isValidCivilDate(value.slice(0,10)) || Number(value.slice(11,13)) > 23
    || Number(value.slice(14,16)) > 59 || Number(value.slice(17,19)) > 59
    || !Number.isFinite(Date.parse(value))) throw new Error('Invalid SEC timestamp.');
  return new Date(value).toISOString();
}

export function normalizeSecForm(value) {
  if (value === undefined || value === null) return null;
  if (!['4','4/A'].includes(value)) throw new Error('Invalid SEC ownership form.');
  return value;
}
