/** Letters and punctuation that French, English and German feeds write as named entities. Any other name is left as it is. */
const NAMED = Object.freeze({
  lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  agrave: 'à', acirc: 'â', auml: 'ä', aelig: 'æ', ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', oelig: 'œ', ugrave: 'ù', ucirc: 'û', uuml: 'ü', szlig: 'ß', ntilde: 'ñ',
  Agrave: 'À', Acirc: 'Â', Auml: 'Ä', AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë', Icirc: 'Î', Iuml: 'Ï', Ocirc: 'Ô', Ouml: 'Ö', OElig: 'Œ', Ugrave: 'Ù', Ucirc: 'Û', Uuml: 'Ü',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·',
  euro: '€', pound: '£', yen: '¥', cent: '¢', copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', frac12: '½', sect: '§',
});
/**
 * Characters 128 to 159 do not exist in HTML: browsers read them as Windows-1252, and many feeds rely on it (`&#146;` is an apostrophe).
 * Written out, with a space for the five unused codes: the `TextDecoder` of Node 22.16 reads this range as Latin-1.
 */
const WINDOWS_1252 = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ';

function character(code) {
  if (code >= 0x80 && code <= 0x9f) return WINDOWS_1252[code - 0x80].trim();
  const control = code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d;
  return control || code === 0x7f || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '' : String.fromCodePoint(code);
}

/**
 * Decodes the entities of a text, in a single pass: `&amp;lt;` gives `&lt;`, never `<`.
 * @param {unknown} text
 */
export function decodeEntities(text) {
  return String(text).replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z]+\d*));/g, (whole, decimal, hexadecimal, name) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : whole;
    return character(decimal ? Number(decimal) : Number.parseInt(hexadecimal, 16));
  });
}
