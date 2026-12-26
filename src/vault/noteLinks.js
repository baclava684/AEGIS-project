/**
 * The links of a note, read as Obsidian reads them. Both controls of the notes (integrity, audit) use it: each had its own reading, and both called broken links that Obsidian follows.
 */
import path from 'node:path';

/** A picture, a document or a canvas: a link may show it, and it is not among the notes. To ask only when no note has that name: “Plan.final” may be one. @param {string} name */
export const isAttachment = (name) => /\.[a-z][a-z0-9]{1,6}$/i.test(name);
/** On a computer, a name with an accent may be written in two ways, and Obsidian does not look at capitals. */
const fold = (name) => name.normalize('NFC').toLowerCase();

/**
 * Names of the notes that a note points to, each once. Examples in code are not links. In a table, the bar before the shown text is written `\|`.
 * @param {unknown} declared `links` of the front matter
 * @param {string} body
 * @returns {string[]}
 */
export function linkedNotes(declared, body) {
  const refs = Array.isArray(declared) ? declared.map(String) : [];
  for (const [, ref] of body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '').matchAll(/\[\[([^[\]]+)\]\]/g)) refs.push(ref);
  return [...new Set(refs.map((ref) => ref.split(/\\?[|#^]/)[0].trim().replace(/\.md$/i, '')).filter(Boolean))];
}

/** What a link can point to: a path without its extension, a file name, a declared alias. */
export class NoteTargets {
  #exact = new Map();

  #folded = new Map();

  /** @param {unknown} name @param {string} rel path of the note */
  add(name, rel) {
    const text = String(name).trim(); if (!text) return;
    for (const [map, key] of /** @type {Array<[Map<string, Set<string>>, string]>} */ ([[this.#exact, text], [this.#folded, fold(text)]])) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key)?.add(rel);
    }
  }

  /** @param {string} rel @param {unknown} aliases */
  addNote(rel, aliases) {
    this.add(rel.slice(0, -3), rel); this.add(path.posix.basename(rel, '.md'), rel);
    if (Array.isArray(aliases)) for (const alias of aliases) this.add(alias, rel);
  }

  /**
   * Notes that a link leads to: the same name first, then the same without capitals, then the path seen from the note that holds the link.
   * @param {string} name @param {string} from
   * @returns {Set<string> | null}
   */
  find(name, from) {
    return this.#exact.get(name) ?? this.#folded.get(fold(name)) ?? (name.includes('/') ? this.#folded.get(fold(path.posix.join(path.posix.dirname(from), name))) : null) ?? null;
  }
}
