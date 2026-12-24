/** Reads the filters of a search, the same for the API and for MCP. A wrong filter is refused: ignored, it would give results that look right. */
import { isCivilDate } from '../civilDate.js';
import { TICKER_RE } from '../operations/catalogue.js';
import { KINDS } from './retriever.js';

const refuse = (message) => Object.assign(new Error(message), { statusCode: 400 });

function date(value, name) {
  if (value === undefined || value === null || value === '') return null;
  if (!isCivilDate(value)) throw refuse(`${name}: YYYY-MM-DD date expected.`);
  return value;
}

export function readQuestion(value) {
  const text = String(value ?? '').trim();
  if (text.length < 2 || text.length > 500) throw refuse('A question or words from 2 to 500 characters are expected.');
  return text;
}

/** @param {Record<string, any>} input @param {{ includePrivate: boolean }} rights @returns {[string, object]} arguments of `LocalIntelligence.search` and `ask` */
export function searchRequest(input, { includePrivate }) {
  const ticker = String(input.ticker ?? '').trim().toUpperCase();
  if (ticker && !TICKER_RE.test(ticker)) throw refuse('Invalid ticker.');
  if (input.kind && !KINDS.includes(input.kind)) throw refuse(`kind: ${KINDS.join(', ')}.`);
  const limit = input.limit === undefined || input.limit === null || input.limit === '' ? 10 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw refuse('limit: whole number from 1 to 50.');
  return [readQuestion(input.q), { tickers: ticker ? [ticker] : [], kinds: input.kind ? [input.kind] : [], from: date(input.from, 'from'), to: date(input.to, 'to'), limit, includePrivate }];
}
