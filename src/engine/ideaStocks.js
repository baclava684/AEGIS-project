/**
 * Which stocks does a sentence name, and which ones does it leave out? Only stocks of the database are recognised, from their symbol; the ones left out, from their name too.
 */

const norm = (text) => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Not a piece of another word: "société" is not the symbol T, nor "L’Oréal" the symbol L. */
const alone = (text) => `(?<![\\p{L}\\p{N}.^_-])${escaped(text)}(?![\\p{L}\\p{N}^_'’-]|\\.[\\p{L}\\p{N}])`;

/** A short symbol without an exchange is also an ordinary word ("all", "a"): it has to be in capitals, and a single letter after a "$". */
export function namesStock(text, ticker) {
  if (ticker.length === 1) return new RegExp(`\\$${escaped(ticker)}(?![\\p{L}\\p{N}])`, 'u').test(text);
  return new RegExp(alone(ticker), ticker.includes('.') || ticker.length > 4 ? 'iu' : 'u').test(text);
}

const KEYWORD = /\b(?:sans|hors|exclure|excluding|without)\s+/g;
const ARTICLES = /^(?:(?:l['’]|\$|(?:les?|la|the|actions?|titres?)(?=\s))\s*)+/;
/** A word of its own: the "or" of "OR.PA" is not the English one. */
const SEPARATOR = /^\s*(?:(?:,|\/|(?:et|ou|ni|and|or)(?=\s))\s*)+/;

/** Stocks listed right after "sans", "hors"…: "hors AIR.PA et MC.PA". "Sans levier sur AIR.PA" leaves no stock out. */
export function excludedStocks(text, companies) {
  const sentence = norm(text);
  const known = companies.flatMap((c) => [c.ticker, c.name].filter(Boolean).map((label) => ({ ticker: c.ticker, label: norm(label) }))).sort((a, b) => b.label.length - a.label.length);
  const found = new Set();
  for (const match of sentence.matchAll(KEYWORD)) {
    let rest = sentence.slice(match.index + match[0].length);
    while (rest) {
      rest = rest.replace(ARTICLES, '');
      const item = known.find(({ label }) => rest.startsWith(label) && !/^[\p{L}\p{N}^_-]/u.test(rest.slice(label.length)));
      if (!item) break;
      found.add(item.ticker);
      const after = rest.slice(item.label.length);
      const next = SEPARATOR.exec(after);
      rest = next ? after.slice(next[0].length) : '';
    }
  }
  return [...found];
}
