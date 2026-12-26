/**
 * Finds passages again: by words always, and by meaning when a local embedding model is available. Both lists are merged by rank (reciprocal rank fusion):
 * their scores have no common unit. Each result keeps its source, its dates and who wrote it.
 */
const CANDIDATES = 60;
const RANK_CONSTANT = 60;
const PER_DOCUMENT = 2;
export const KINDS = Object.freeze(['news', 'disclosure', 'report', 'journal', 'note']);

const EMPTY_WORDS = new Set(('a an and are as at be by did do does for from has have how in is it its of on or that the their this to was were what when which who why will with '
  + 'au aux avec ce ces cette dans de des du elle en est et il ils la le les leur mais ne ou par pas pour qu que quel quelle quels quelles qui sa se ses son sont sur un une y').split(' '));

/** Empty words that are also something: gold in French, and computing. They count when they are alone, in capitals in a sentence that is not, or after an article (“l’or”). */
const ALSO_NAMES = ['or', 'it'];
const meant = (query, words) => new Set(ALSO_NAMES.filter((name) => words.includes(name) && (words.every((w) => EMPTY_WORDS.has(w))
  || (query !== query.toUpperCase() && new RegExp(`\\b${name.toUpperCase()}\\b`).test(query)) || new RegExp(`[ld]['’]${name}\\b`, 'i').test(query))));

/** One word, in the singular and in the plural. From five letters on, its beginning is enough; shorter, the beginning of “bank” would also find “bankrupt”: only the two forms are searched. */
function forms(word) {
  if (!/^\p{L}+$/u.test(word) || word.length < 3) return `"${word}"`;
  if (word.length > 4) return `"${word.replace(/(?:s|x)$/, '')}"*`;
  return word.length > 3 && /[sx]$/.test(word) ? `"${word}" OR "${word.slice(0, -1)}"` : `"${word}" OR "${word}s"`;
}

/** Words of a question for FTS5. Each one is between quotes: a search is never read as an expression. @returns {string | null} */
export function matchExpression(query) {
  const text = String(query); const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])].filter((w) => w.length > 1); const kept = meant(text, words);
  const useful = words.filter((w) => !EMPTY_WORDS.has(w) || kept.has(w)).slice(0, 24);
  return useful.length ? useful.map(forms).join(' OR ') : null;
}

function mergeRanks(lists) {
  const scores = new Map();
  for (const ids of lists) ids.forEach((id, rank) => scores.set(id, (scores.get(id) || 0) + 1 / (RANK_CONSTANT + rank + 1)));
  return [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
}

function fewPerDocument(passages, limit) {
  const count = new Map(); const out = [];
  for (const p of passages) {
    const n = count.get(p.document_id) || 0;
    if (n >= PER_DOCUMENT) continue;
    count.set(p.document_id, n + 1); out.push(p);
    if (out.length === limit) break;
  }
  return out;
}

export class Retriever {
  /** @param {{ store: import('./store.js').KnowledgeStore, runtime: import('../ai/runtime.js').LocalAiRuntime }} parts */
  constructor({ store, runtime }) { this.store = store; this.runtime = runtime; }

  async #byMeaning(query, filter) {
    await this.runtime.refresh();
    if (!this.runtime.can('embed')) return null;
    try {
      const { vectors: [vector], space } = await this.runtime.embed([query], { kind: 'query', purpose: 'search', priority: 'interactive' });
      return this.store.searchVector(vector, space, filter, CANDIDATES);
    } catch { return null; } // the search by words is always there
  }

  /**
   * @param {string} query
   * @param {{ tickers?: string[], kinds?: string[], from?: string | null, to?: string | null, includePrivate?: boolean, limit?: number }} [options]
   * @returns {Promise<{ mode: 'words' | 'words_and_meaning', results: object[] }>}
   */
  async search(query, { limit = 10, ...filter } = {}) {
    const match = matchExpression(query);
    const byWords = match ? this.store.searchWords(match, filter, CANDIDATES) : [];
    const byMeaning = await this.#byMeaning(query, filter);
    const ids = mergeRanks([byWords, byMeaning || []]).slice(0, CANDIDATES);
    return { mode: byMeaning ? 'words_and_meaning' : 'words', results: ids.length ? fewPerDocument(this.store.passages(ids), limit) : [] };
  }
}
