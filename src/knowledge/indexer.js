/**
 * Keeps the index identical to the database and the notes. Each pass compares fingerprints: only what changed is written, what disappeared is removed.
 * An interrupted pass loses nothing: what it wrote is recognised by the next one. Nothing here uses a model.
 */
import { databaseDocuments, DATABASE_ORIGINS, noteDocuments, SKIPPED_FOLDERS } from './documents.js';
import { toPassages } from './passages.js';
import { isDamaged } from './store.js';
import { sha256 } from '../vault/managedNote.js';

const YIELD_MS = 12;
/** Through the REST API of Obsidian, every note is a request: the notes are then read less often. */
const REST_EVERY_MS = 6 * 60 * 60_000;
/** What concerns one file only: a symbolic link (refused, it may lead outside), a file without the right to read it, a folder named like a note. The others can still be read. */
const ONE_FILE_ONLY = new Set(['VAULT_PATH_ESCAPE', 'EACCES', 'EPERM', 'EISDIR', 'ELOOP']);

class Pass {
  constructor(store, origin) {
    this.store = store; this.origin = origin; this.known = store.known(origin); this.seen = new Set(); this.counts = { added: 0, updated: 0, unchanged: 0, removed: 0 };
  }

  apply(doc) {
    const { text, stamp = null, ...rest } = doc;
    const hash = sha256(JSON.stringify([rest, text]));
    const before = this.known.get(doc.id);
    this.seen.add(doc.id);
    if (before?.hash === hash) {
      if (before.stamp !== stamp) this.store.restamp(doc.id, stamp);
      this.counts.unchanged += 1; return;
    }
    const passages = toPassages(text);
    this.store.put({ ...rest, origin: this.origin, hash, stamp }, passages.length ? passages : [{ heading: '', text: doc.title }]);
    this.counts[before ? 'updated' : 'added'] += 1;
  }

  /** Only after everything was read: a list cut short must never look like deletions. */
  finish() { this.counts.removed = this.store.remove([...this.known.keys()].filter((id) => !this.seen.has(id))); return this.counts; }
}

export class KnowledgeIndexer {
  /** @param {{ db: object, vault: object, store: import('./store.js').KnowledgeStore, now?: () => number }} parts */
  constructor({ db, vault, store, now = Date.now }) { Object.assign(this, { db, vault, store, now }); this.lastYield = 0; this.notesReadAt = -Infinity; }

  /** Starts again from nothing: the notes too, however recently they were read. */
  reset() { this.store.reset(); this.notesReadAt = -Infinity; }

  /** The interface stays responsive during a long pass. */
  async #breathe() {
    if (performance.now() - this.lastYield < YIELD_MS) return;
    await new Promise((resolve) => { setImmediate(resolve); });
    this.lastYield = performance.now();
  }

  async #database(origin, deadline) {
    const pass = new Pass(this.store, origin);
    // Read before the pauses: a cursor left open would keep the write-ahead log of the database from being emptied.
    for (const doc of [...databaseDocuments(this.db, origin)]) {
      if (this.now() > deadline) return { ...pass.counts, incomplete: true };
      pass.apply(doc); await this.#breathe();
    }
    return pass.finish();
  }

  async #notes(deadline) {
    const { storage } = this.vault;
    if (this.vault.getStatus().missing) return { skipped: 'folder_missing' };
    if (storage.kind === 'rest' && this.now() - this.notesReadAt < REST_EVERY_MS) return { skipped: 'read_recently' };
    const files = (await storage.list({ excludeDirs: [...SKIPPED_FOLDERS] })).filter((rel) => rel.endsWith('.md') && !rel.endsWith('/_Index.md')); // a list of links
    const pass = new Pass(this.store, 'notes');
    const parts = Map.groupBy(pass.known.values(), (doc) => doc.id.replace(/#personal$/, ''));
    let unread = 0;
    for (const rel of files) {
      if (this.now() > deadline) return { ...pass.counts, incomplete: true };
      const before = parts.get(`note:${rel}`);
      const keep = () => { for (const doc of before ?? []) pass.seen.add(doc.id); pass.counts.unchanged += before?.length ?? 0; };
      try {
        const stamp = await storage.signature?.(rel) ?? null;
        if (stamp && before?.every((doc) => doc.stamp === stamp)) { keep(); continue; }
        const content = await storage.read(rel);
        if (content !== null) for (const doc of noteDocuments(rel, content)) pass.apply({ ...doc, stamp });
      } catch (err) {
        if (!ONE_FILE_ONLY.has(err.code)) throw err;
        keep(); unread += 1;
      }
      await this.#breathe();
    }
    const counts = unread ? { ...pass.finish(), unread } : pass.finish();
    this.notesReadAt = this.now();
    return counts;
  }

  /** @param {{ budgetMs?: number }} [options] @returns {Promise<{ changed: number, complete: boolean, origins: Record<string, object> }>} */
  async run({ budgetMs = 60_000 } = {}) {
    const deadline = this.now() + budgetMs;
    const origins = {};
    try {
      for (const origin of Object.keys(DATABASE_ORIGINS)) origins[origin] = await this.#database(origin, deadline);
      // The notes can be out of reach (Obsidian closed, disk unplugged): the rest of the index is still up to date.
      try { origins.notes = await this.#notes(deadline); } catch (err) {
        if (isDamaged(err)) throw err;
        origins.notes = { skipped: 'unavailable' };
      }
    } catch (err) {
      if (!isDamaged(err)) throw err;
      this.reset();
      return { changed: 0, complete: false, rebuilt: true, origins: {} };
    }
    const all = Object.values(origins);
    const complete = all.every((o) => !o.incomplete);
    if (complete) this.store.passDone(new Date(this.now()).toISOString());
    return { changed: all.reduce((n, o) => n + (o.added || 0) + (o.updated || 0) + (o.removed || 0), 0), complete, origins };
  }
}
