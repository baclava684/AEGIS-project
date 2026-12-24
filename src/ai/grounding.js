/**
 * Checks each statement of a model against the documents it cites, without a model. It catches an invented source, an invented figure and advice.
 * It does not prove that a statement is true, nor that it says the same thing as its source: the reader still has the link.
 */
const ADVICE = /\b(?:you should|we recommend|i recommend|investors should|time to|strong)\s+(?:buy|sell|hold)|\b(?:il faut|vous devriez|nous recommandons de|je recommande de)\s+(?:acheter|vendre|conserver)/i;

/** Possible values of the figures of a text: "1 234,5", "1,234.5" and "1234.50" are one number. Single digits are ordinary words. @returns {number[][]} */
export function figures(text) {
  const found = String(text).match(/\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)*/g) || [];
  return found.filter((raw) => raw.length > 1).map(numberReadings);
}

/** "1,234" is 1234 in English and 1.234 in French: both are kept. "4.5" has one reading only: taken for 45, it would let an invented figure through. */
function numberReadings(raw) {
  const compact = raw.replace(/[ \u00a0\u202f]/g, '');
  const marks = compact.match(/[.,]/g) || [];
  const whole = Number(compact.replace(/[.,]/g, ''));
  if (!marks.length) return [whole];
  const last = Math.max(compact.lastIndexOf('.'), compact.lastIndexOf(','));
  const decimal = Number(`${compact.slice(0, last).replace(/[.,]/g, '')}.${compact.slice(last + 1)}`);
  if (marks.length > 1) return [marks.at(-1) === marks[0] ? whole : decimal];
  return compact.length - last === 4 ? [whole, decimal] : [decimal];
}

/** Text of a model, safe in a note and in a page: no HTML comment (it would close the AUTO block of a note), no link, no Markdown. */
export function plainText(text) {
  return String(text).replace(/https?:\/\/\S+/gi, '').replace(/[<>[\]`|*#\\]|%%/g, '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function refusal(claim, cited) {
  if (!claim.text) return 'empty';
  if (!cited.length || cited.includes(undefined)) return 'unknown_source';
  if (ADVICE.test(claim.text)) return 'advice';
  const known = new Set(cited.flatMap((doc) => figures(`${doc.title} ${doc.date} ${doc.text}`)).flat());
  return figures(claim.text).every((readings) => readings.some((n) => known.has(n))) ? null : 'unknown_figure';
}

/**
 * @param {Array<{ text: string, sources: string[] }>} claims @param {Array<{ ref: string, title: string, date: string, text: string }>} documents
 * @returns {{ accepted: Array<{ text: string, sources: string[] }>, refused: Array<{ reason: string }> }} the text of a refused statement is not kept
 */
export function checkClaims(claims, documents) {
  const byRef = new Map(documents.map((doc) => [doc.ref, doc]));
  const accepted = []; const refused = [];
  for (const raw of claims) {
    const claim = { text: plainText(raw.text), sources: [...new Set(raw.sources.map((ref) => ref.replace(/[[\]\s]/g, '').toUpperCase()))] };
    const reason = refusal(claim, claim.sources.map((ref) => byRef.get(ref)));
    if (reason) refused.push({ reason }); else accepted.push(claim);
  }
  return { accepted, refused };
}
