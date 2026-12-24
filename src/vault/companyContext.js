/**
 * What the notes say about a company, sorted into lists (latest first). No access to the vault here: `vaultClient.js` reads the files.
 */

const RECENT_NEWS_DAYS = 30;
const LATEST = 10;

/** Does a link name this symbol? As a whole: "fc_x_AIR_PA" does not name "A", "AIR.PA" does not name "PA". */
export function linkNames(ticker) {
  const whole = new RegExp(`(?<![\\w.])${String(ticker).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w|\\.(?!md\\b)\\w)`);
  return (link) => whole.test(String(link));
}

/** Day of what a note is about: the one in its file name, otherwise its creation. `updated` only says when the file was last written. */
function noteDay(note) {
  return /--(\d{4}-\d{2}-\d{2})(?:--|\.md$)/.exec(note.path ?? '')?.[1] ?? String(note.meta?.created ?? note.updated ?? '').slice(0, 10);
}

/** Sorts the notes read for a company. A news item without any date is kept: a person may have written it. */
export function sortNotes(notes, now = new Date()) {
  const dated = notes.map((note) => ({ note, day: noteDay(note) })).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const only = (keep) => dated.filter(keep).map(({ note }) => note);
  const since = new Date(now.getTime() - RECENT_NEWS_DAYS * 86_400_000).toISOString().slice(0, 10);
  const company = only(({ note }) => note.type === 'company');
  return {
    analyses: [...company, ...only(({ note }) => note.type === 'forecast' || note.type === 'earnings')].slice(0, 5),
    open_recommendations: only(({ note }) => note.type === 'recommendation' && (note.status === 'open' || note.status === 'en_cours')),
    open_forecasts: only(({ note }) => note.type === 'forecast' && note.status === 'open'),
    resolved_forecasts: only(({ note }) => note.type === 'forecast' && note.status === 'resolved'),
    lessons: only(({ note }) => note.type === 'lesson'),
    recent_news: only(({ note, day }) => note.type === 'news' && (!day || day >= since)),
  };
}

/** The same context for a page or an assistant: the latest notes of each list and every one that a person wrote in, with the full counts. */
export function latestNotes(context) {
  const lists = Object.entries(context).filter(([, value]) => Array.isArray(value));
  return {
    ...context,
    counts: Object.fromEntries(lists.map(([key, notes]) => [key, notes.length])),
    ...Object.fromEntries(lists.map(([key, notes]) => [key, notes.filter((note, i) => i < LATEST || note.human_notes)])),
  };
}

/** What goes out of AEGIS: the latest notes, and for someone without the right to read them (`read:vault`), their number, names and dates only. */
export const notesFor = (context, mayRead) => (mayRead ? latestNotes(context) : withoutNotes(latestNotes(context)));

/** Counts and links stay; the text of the notes goes, excerpts included: they can contain the HUMAN block. */
function withoutNotes(context) {
  const strip = (note) => ({ ...note, meta: null, human_notes: null, excerpt: null });
  return { ...Object.fromEntries(Object.entries(context).map(([key, value]) => [key, Array.isArray(value) ? value.map(strip) : value])), vault_path: null };
}
