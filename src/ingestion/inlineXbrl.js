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
const words = (html) => (html.length > 4_000 ? '' : decoded(html.replace(/<[^>]*>/g, '')).trim()); // a name, a date or a number, and its markup

/** Prefixes that a page gives to its vocabularies: "ix" and "ifrs-full" are habits, not rules. */
function prefixesOf(page) {
  const found = new Map();
  for (const [, prefix, , double, single] of page.matchAll(/\sxmlns:([\w.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) found.set(prefix, double ?? single);
  const named = (uri) => [...found].filter(([, value]) => value === uri).map(([prefix]) => prefix);
  return { ix: named(URI.ix), xbrli: named(URI.xbrli), ifrs: new Set([...found].filter(([, value]) => IFRS.test(value)).map(([prefix]) => prefix)), currency: new Set(named(CURRENCIES)) };
}

/** Longer than any figure or description: what is beyond is not one, and would take time to read. */
const LONGEST_TAG = 4_000;

/**
 * Everything between `<prefix:name …>` and its end, the opening tag apart, in one pass over the page. One element can hold another one of the same name: each end closes the last
 * one that is open. "unit" is not "unitNumerator".
 */
function* elements(page, prefix, name) {
  const open = [];
  for (const { 0: found, 1: closing, index } of page.matchAll(new RegExp(`<(/?)${prefix}:${name}(?=[\\s/>])`, 'g'))) {
    if (closing) { const last = open.pop(); if (last) yield { tag: last.tag, inside: page.slice(last.start, index) }; continue; }
    const end = page.indexOf('>', index + found.length); if (end === -1) return;
    const tag = end - index > LONGEST_TAG ? '' : page.slice(index, end);
    if (page[end - 1] === '/') yield { tag, inside: '' }; else open.push({ tag, start: end + 1 });
  }
}

/** A number as the report writes it: "938 787", "(1.234,5)", "–". Null when its way of writing is not one of those. */
export function writtenNumber(text, format) {
  const kind = String(format ?? '').replace(/^[^:]*:/, '').toLowerCase().replace(/[^a-z]/g, '');
  if (['fixedzero', 'zerodash', 'numdash'].includes(kind)) return 0;
  const bare = text.replace(/[\s\u00a0\u202f\u2009']/g, '');
  if (!kind) return /^\d+(?:\.\d+)?$/.test(bare) ? bare : null; // no format: written as a program writes it, and "1,72" is not
  const comma = ['numcommadecimal', 'numdotcomma', 'numspacecomma'].includes(kind); if (!comma && !['numdotdecimal', 'numcommadot', 'numspacedot'].includes(kind)) return null;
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

const FORBIDDEN = Symbol('two meanings');
/** Two descriptions under the same name on two pages mean nothing any more to a third one. */
function describe(own, shared, id, value) {
  own.set(id, own.has(id) && JSON.stringify(own.get(id)) !== JSON.stringify(value) ? FORBIDDEN : value);
  shared.set(id, shared.has(id) && JSON.stringify(shared.get(id)) !== JSON.stringify(value) ? FORBIDDEN : value);
}
/** What a page says of a name, else what the other pages of the report say of it, when they agree. */
const meaning = (own, shared, id) => { const found = own.has(id) ? own.get(id) : shared.get(id); return found === FORBIDDEN ? undefined : found; };

function contextsOf(page, prefixes, shared) {
  const own = new Map();
  for (const prefix of prefixes) for (const { tag, inside } of elements(page, prefix, 'context')) {
    const part = (name) => { const [found] = elements(inside, prefix, name); return found ? words(found.inside) : null; };
    const [start, end, instant] = [part('startDate'), part('endDate'), part('instant')]; const { id } = attributes(tag); if (!id) continue;
    describe(own, shared, id, { entity: part('identifier'), period: instant ?? (start && end ? `${start}/${end}` : null), detailed: /<[\w.-]+:(?:explicit|typed)Member[\s>]/.test(inside) });
  }
  return own;
}

/** "iso4217:EUR", or "iso4217:EUR/xbrli:shares" for an amount per share; nothing else is read. */
function unitsOf(page, { xbrli, currency }, shared) {
  const own = new Map(); const simple = (measure) => { const [prefix, name] = measure.split(':'); if (currency.has(prefix) && /^[A-Z]{3}$/.test(name)) return `iso4217:${name}`; return xbrli.includes(prefix) && name === 'shares' ? 'xbrli:shares' : null; };
  for (const prefix of xbrli) for (const { tag, inside } of elements(page, prefix, 'unit')) {
    const measures = [...elements(inside, prefix, 'measure')].map((measure) => simple(words(measure.inside))); const divided = [...elements(inside, prefix, 'divide')].length > 0; const { id } = attributes(tag); if (!id) continue;
    describe(own, shared, id, measures.includes(null) || measures.length !== (divided ? 2 : 1) ? null : measures.join('/'));
  }
  return own;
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
  const read = pages.filter((page) => page.includes(URI.ix)).map((page) => { const text = withoutComments(page); const prefixes = prefixesOf(text); return { text, prefixes, contexts: contextsOf(text, prefixes.xbrli, contexts), units: unitsOf(text, prefixes, units) }; });
  const facts = {}; let n = 0;
  for (const page of read) for (const ix of page.prefixes.ix) for (const { tag, inside } of elements(page.text, ix, 'nonFraction')) {
    const fact = attributes(tag); const [prefix, name] = String(fact.name ?? '').split(':'); const concept = page.prefixes.ifrs.has(prefix) ? `ifrs-full:${name}` : fact.name;
    if (!wanted.has(concept) || fact['xsi:nil'] === 'true' || fact.target) continue; // `target`: a figure for another document than the report
    const context = meaning(page.contexts, contexts, fact.contextRef); const unit = meaning(page.units, units, fact.unitRef); const value = valueOf(words(inside), fact);
    if (!context?.entity || !context.period || context.detailed || !unit || value === null) continue;
    n += 1; facts[`f${n}`] = { value, decimals: fact.decimals ?? null, dimensions: { concept, entity: context.entity, period: context.period, unit } };
  }
  return { facts };
}
