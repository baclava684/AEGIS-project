/**
 * Figures of an annual report written for people and for programs at once (inline XBRL, the format that listed companies of the Union must use, ESEF).
 *
 * The report is a web page of several tens of megabytes in which each figure carries its name (`ifrs-full:Revenue`), its period, its unit and its scale. This module only reads
 * the figures that are asked for, and gives them as the site filings.xbrl.org does (xBRL-JSON), so that both sources go through the same calculation (`extractEsefFundamentals`).
 * What is not understood is left out, never guessed: an unknown way of writing numbers, a unit that is not simple, a period that is not there.
 */
const URI = { ix: 'http://www.xbrl.org/2013/inlineXBRL', xbrli: 'http://www.xbrl.org/2003/instance' };
const IFRS = /^https?:\/\/xbrl\.ifrs\.org\/taxonomy\/[\d-]+\/ifrs-full\/?$/;
const CURRENCIES = 'http://www.xbrl.org/2003/iso4217';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decoded = (text) => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex, dec, name) => {
  const code = hex ? Number.parseInt(hex, 16) : dec ? Number(dec) : null;
  if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  return ENTITIES[name.toLowerCase()] ?? whole;
});
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, double, single]) => [name, decoded(double ?? single)]));
const words = (html) => decoded(html.replace(/<[^>]*>/g, '')).trim();

/** Prefixes that a page gives to its vocabularies: "ix" and "ifrs-full" are habits, not rules. */
function prefixesOf(page) {
  const found = new Map();
  for (const [, prefix, , double, single] of page.matchAll(/\sxmlns:([\w.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) found.set(prefix, double ?? single);
  const named = (uri) => [...found].filter(([, value]) => value === uri).map(([prefix]) => prefix);
  return { ix: named(URI.ix), xbrli: named(URI.xbrli), ifrs: new Set([...found].filter(([, value]) => IFRS.test(value)).map(([prefix]) => prefix)), currency: new Set(named(CURRENCIES)) };
}

/** Next `<name` or `</name` that is this element and not a longer name ("unit", not "unitNumerator"); -1 when there is none. */
function nextTag(page, tag, from) {
  for (let at = page.indexOf(tag, from); at !== -1; at = page.indexOf(tag, at + tag.length)) if (/[\s/>]/.test(page[at + tag.length] ?? '')) return at;
  return -1;
}

/** Everything between `<prefix:name …>` and its end, the opening tag apart, in one pass. A figure can hold another one: the ends are counted. */
function* elements(page, prefix, name) {
  const open = `<${prefix}:${name}`; const close = `</${prefix}:${name}`;
  for (let at = nextTag(page, open, 0); at !== -1; at = nextTag(page, open, at + open.length)) {
    const start = page.indexOf('>', at); if (start === -1) return;
    const tag = page.slice(at, start); if (tag.endsWith('/')) { yield { tag, inside: '' }; continue; }
    let depth = 1; let from = start + 1; let end = -1;
    while (depth > 0) {
      end = nextTag(page, close, from); if (end === -1) return;
      for (let inner = nextTag(page, open, from); inner !== -1 && inner < end; inner = nextTag(page, open, inner + open.length)) if (page[page.indexOf('>', inner) - 1] !== '/') depth += 1;
      depth -= 1; from = end + close.length;
    }
    yield { tag, inside: page.slice(start + 1, end) };
  }
}

/** A number as the report writes it: "938 787", "(1.234,5)", "–". Null when its way of writing is not one of those. */
export function writtenNumber(text, format) {
  const kind = String(format ?? '').replace(/^[^:]*:/, '').toLowerCase().replace(/[^a-z]/g, '');
  if (['fixedzero', 'zerodash', 'numdash'].includes(kind)) return 0;
  const bare = text.replace(/[\s\u00a0\u202f\u2009']/g, '');
  const comma = ['numcommadecimal', 'numdotcomma', 'numspacecomma'].includes(kind); const dot = ['numdotdecimal', 'numcommadot', 'numspacedot', ''].includes(kind);
  if (!comma && !dot) return null;
  const plain = comma ? bare.replaceAll('.', '').replace(',', '.') : bare.replaceAll(',', '');
  return /^\d+(?:\.\d+)?$|^\.\d+$/.test(plain) ? plain : null;
}

/** 312747 in thousands: 312747000, exactly. */
function valueOf(text, { format, scale = '0', sign }) {
  const number = writtenNumber(text, format);
  if (number === null || !/^[+-]?\d{1,2}$/.test(scale.trim())) return null;
  const value = Number(`${number}e${Number(scale)}`);
  return sign === '-' ? -value : value;
}

function contextsOf(page, prefixes, into) {
  for (const prefix of prefixes) for (const { tag, inside } of elements(page, prefix, 'context')) {
    const part = (name) => { const [found] = elements(inside, prefix, name); return found ? words(found.inside) : null; };
    const [start, end, instant] = [part('startDate'), part('endDate'), part('instant')]; const { id } = attributes(tag); if (!id) continue;
    into.set(id, { entity: part('identifier'), period: instant ?? (start && end ? `${start}/${end}` : null), detailed: /<[\w.-]+:(?:explicit|typed)Member[\s>]/.test(inside) });
  }
}

/** "iso4217:EUR", or "iso4217:EUR/xbrli:shares" for an amount per share; nothing else is read. */
function unitsOf(page, { xbrli, currency }, into) {
  const simple = (measure) => { const [prefix, name] = measure.split(':'); if (currency.has(prefix) && /^[A-Z]{3}$/.test(name)) return `iso4217:${name}`; return xbrli.includes(prefix) && name === 'shares' ? 'xbrli:shares' : null; };
  for (const prefix of xbrli) for (const { tag, inside } of elements(page, prefix, 'unit')) {
    const measures = [...elements(inside, prefix, 'measure')].map((measure) => simple(words(measure.inside))); const divided = [...elements(inside, prefix, 'divide')].length > 0; const { id } = attributes(tag); if (!id || measures.includes(null)) continue;
    if (!divided && measures.length === 1) into.set(id, measures[0]); else if (divided && measures.length === 2) into.set(id, measures.join('/'));
  }
}

/** Text without the parts that a browser does not read. */
function withoutComments(page) {
  if (!page.includes('<!--')) return page;
  const kept = []; let from = 0;
  for (let at = page.indexOf('<!--'); at !== -1; at = page.indexOf('<!--', from)) { kept.push(page.slice(from, at)); const end = page.indexOf('-->', at + 4); if (end === -1) { from = page.length; break; } from = end + 3; }
  kept.push(page.slice(from)); return kept.join('');
}

/**
 * The figures named in `concepts` (`ifrs-full:Revenue`…), for the whole group only: a figure for one segment, or for one part of the equity, is left out.
 * `pages`: every page of the report, since the periods can be described in one and used in another.
 * @returns {{ facts: Record<string, { value: number, decimals: string | null, dimensions: { concept: string, entity: string, period: string, unit: string } }> }}
 */
export function readInlineReport(pages, concepts) {
  const wanted = new Set(concepts); const contexts = new Map(); const units = new Map();
  const read = pages.filter((page) => page.includes(URI.ix)).map((page) => { const text = withoutComments(page); const prefixes = prefixesOf(text); contextsOf(text, prefixes.xbrli, contexts); unitsOf(text, prefixes, units); return { text, prefixes }; });
  const facts = {}; let n = 0;
  for (const { text, prefixes } of read) for (const ix of prefixes.ix) for (const { tag, inside } of elements(text, ix, 'nonFraction')) {
    const fact = attributes(tag); const [prefix, name] = String(fact.name ?? '').split(':'); const concept = prefixes.ifrs.has(prefix) ? `ifrs-full:${name}` : fact.name;
    if (!wanted.has(concept) || fact['xsi:nil'] === 'true') continue;
    const context = contexts.get(fact.contextRef); const unit = units.get(fact.unitRef); const value = valueOf(words(inside), fact);
    if (!context?.entity || !context.period || context.detailed || !unit || value === null) continue;
    n += 1; facts[`f${n}`] = { value, decimals: fact.decimals ?? null, dimensions: { concept, entity: context.entity, period: context.period, unit } };
  }
  return { facts };
}
