/**
 * Which stocks does a sentence name, and which ones does it leave out? Only stocks of the database are recognised, from their symbol or their usual name.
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

const LEADING_FORM = /^(?:societe|ste|the)\s+/;
const LEGAL_FORM = /[\s,]+(?:s\.?a\.?(?:s\.?)?|s\.?e\.?|s\.?c\.?a\.?|n\.?v\.?|plc|ag|spa|s\.p\.a\.|inc\.?|corp(?:oration)?\.?|co\.?|company|ltd\.?)$/;
const GROUP = /[\s,]+(?:group|groupe|holdings?)$/;

/** Usual names of a company, without accents or capitals, the longest first: "Publicis Groupe SA" is also "publicis groupe" and "publicis". */
export function usualNames({ name, aliases_json: aliases }) {
  let known = [];
  try { known = JSON.parse(aliases || '[]'); } catch { /* unreadable aliases: the name alone */ }
  const found = new Set();
  for (const label of [name, ...(Array.isArray(known) ? known : [])]) {
    let short = norm(label || '').replaceAll('’', "'").trim();
    if (short) found.add(short);
    while (LEGAL_FORM.test(short)) short = short.replace(LEGAL_FORM, '');
    found.add(short);
    found.add(short.replace(GROUP, '').replace(LEADING_FORM, ''));
  }
  return [...found].filter((label) => label.length >= 3).sort((a, b) => b.length - a.length);
}

const ORDINARY = new Set(['total', 'orange', 'casino', 'leap', 'apple', 'meta', 'target', 'visa', 'block', 'square', 'shell', 'elis']);

/** The same text, letter for letter, without accents: a place found in it is the same place in the original. */
const flat = (text) => Array.from({ length: text.length }, (_, i) => text[i].normalize('NFD')[0]).join('').replaceAll('’', "'");

/**
 * Stocks named by their usual name. A name of one word can also be an ordinary one: it needs its capital letter, and a name of three letters, all of them. A stock on the
 * watchlist does not ("airbus", "lvmh"), except for the words that are really ordinary. The longest name wins: "Christian Dior" is not also LVMH, one of whose names is "Dior".
 */
export function stocksNamed(text, companies) {
  const letters = flat(text);
  const lower = letters.toLowerCase();
  const labels = companies.flatMap((company) => usualNames(company).map((label) => ({ label, ticker: company.ticker, followed: Boolean(company.watchlist) }))).sort((a, b) => b.label.length - a.label.length);
  const taken = [];
  const found = new Set();
  for (const { label, ticker, followed } of labels) {
    if (!lower.includes(label)) continue;
    for (const { index } of lower.matchAll(new RegExp(`(?<![\\p{L}\\p{N}.^_-])${escaped(label)}(?![\\p{L}\\p{N}^_-]|\\.[\\p{L}\\p{N}])`, 'gu'))) {
      const [end, written] = [index + label.length, letters.slice(index, index + label.length)];
      const ordinary = !/[\s'&.-]/.test(label) && !(followed && label.length >= 4 && !ORDINARY.has(label));
      if (ordinary && (label.length <= 3 ? written !== written.toUpperCase() : written[0] !== written[0].toUpperCase())) continue;
      if (taken.some((other) => index < other.end && end > other.index && other.label !== label)) continue;
      taken.push({ index, end, label });
      found.add(ticker);
    }
  }
  return found;
}

/** Up to `limit` stocks whose usual name holds what was given ("credit": "Crédit Agricole (ACA.PA)"), to put someone back on the way. The shortest names first. */
export function closeStocks(given, companies, limit = 5) {
  const wanted = norm(given).replaceAll('’', "'").trim(); if (wanted.length < 3) return [];
  return companies.filter((company) => usualNames(company).some((label) => label.includes(wanted))).sort((a, b) => a.name.length - b.name.length || a.ticker.localeCompare(b.ticker))
    .slice(0, limit).map(({ name, ticker }) => `${name} (${ticker})`);
}

/** Symbols of the stocks meant by an answer that holds nothing else: a symbol, a symbol without its exchange, or a usual name. The first way that finds something decides. */
export function stockGiven(given, companies) {
  const wanted = norm(given).replaceAll('’', "'").trim(); if (!wanted) return [];
  const among = (test) => companies.filter(test).map((company) => company.ticker);
  for (const test of [({ ticker }) => norm(ticker) === wanted, (company) => usualNames(company).includes(wanted), ({ ticker }) => norm(ticker).split('.')[0] === wanted]) { const found = among(test); if (found.length) return found; }
  return [];
}

const KEYWORD = /\b(?:sans|hors|exclure|excluding|without)\s+/g;
const ARTICLES = /^(?:(?:l['’]|\$|(?:les?|la|the|actions?|titres?)(?=\s))\s*)+/;
/** A word of its own: the "or" of "OR.PA" is not the English one. */
const SEPARATOR = /^\s*(?:(?:,|\/|(?:et|ou|ni|and|or)(?=\s))\s*)+/;

/** Stocks listed right after "sans", "hors"…: "hors AIR.PA et MC.PA". "Sans levier sur AIR.PA" leaves no stock out. */
export function excludedStocks(text, companies) {
  const sentence = norm(text).replaceAll('’', "'");
  const known = companies.flatMap((c) => [norm(c.ticker), ...usualNames(c)].map((label) => ({ ticker: c.ticker, label }))).sort((a, b) => b.label.length - a.label.length);
  const found = new Set();
  for (const match of sentence.matchAll(KEYWORD)) {
    let rest = sentence.slice(match.index + match[0].length);
    while (rest) {
      const starts = ({ label }) => rest.startsWith(label) && !/^[\p{L}\p{N}^_-]/u.test(rest.slice(label.length));
      let item = known.find((one) => ARTICLES.test(one.label) && starts(one)); // "L'Oréal" begins like an article
      if (!item) { rest = rest.replace(ARTICLES, ''); item = known.find(starts); }
      if (!item) break;
      found.add(item.ticker);
      const after = rest.slice(item.label.length);
      const next = SEPARATOR.exec(after);
      rest = next ? after.slice(next[0].length) : '';
    }
  }
  return [...found];
}
