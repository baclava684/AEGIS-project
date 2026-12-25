/**
 * Search index, in its own SQLite file next to the database. Everything in it comes from the database and the notes: it is not backed up, a damaged or
 * older file is thrown away, and the next pass builds it again. No data can be lost here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { shareWithOtherProcesses } from '../db/database.js';
import { rollBack } from '../db/transaction.js';

/** Raise it when a table, the cutting of the texts or the documents read change: the index is then built again. */
const INDEX_VERSION = '1';

const SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE documents (id TEXT PRIMARY KEY, origin TEXT NOT NULL, kind TEXT NOT NULL, trust TEXT NOT NULL, private INTEGER NOT NULL, title TEXT NOT NULL,
    date TEXT, collected_at TEXT, source TEXT, url TEXT, hash TEXT NOT NULL, stamp TEXT, indexed_at TEXT NOT NULL);
  CREATE INDEX documents_origin ON documents(origin);
  CREATE TABLE document_tickers (document_id TEXT NOT NULL, ticker TEXT NOT NULL, PRIMARY KEY (ticker, document_id)) WITHOUT ROWID;
  CREATE INDEX document_tickers_document ON document_tickers(document_id);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY, document_id TEXT NOT NULL, position INTEGER NOT NULL, heading TEXT NOT NULL, text TEXT NOT NULL);
  CREATE INDEX chunks_document ON chunks(document_id);
  CREATE TABLE vectors (chunk_id INTEGER PRIMARY KEY, space TEXT NOT NULL, vector BLOB NOT NULL);
  CREATE VIRTUAL TABLE chunks_text USING fts5(title, heading, text, tokenize = 'unicode61 remove_diacritics 2');
`;

function connect(file) {
  const db = new DatabaseSync(file);
  try {
    shareWithOtherProcesses(db);
    db.exec('PRAGMA synchronous = NORMAL;');
    const isNew = () => !db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'meta'").get();
    if (isNew()) {
      db.exec('BEGIN IMMEDIATE'); // the server and the MCP bridge can start together: only one makes the tables
      if (isNew()) db.exec(`${SCHEMA} INSERT INTO meta (key, value) VALUES ('version', '${INDEX_VERSION}');`);
      db.exec('COMMIT');
    }
    if (db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value !== INDEX_VERSION) throw Object.assign(new Error('Index of another version.'), { code: 'INDEX_VERSION' });
    return db;
  } catch (err) { db.close(); throw err; }
}

function removeFile(file) { for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true }); }

/** SQLITE_CORRUPT and SQLITE_NOTADB. */
export const isDamaged = (err) => [11, 26].includes(err?.errcode & 0xff);

export function indexFile(dbPath) { return dbPath === ':memory:' ? ':memory:' : path.join(path.dirname(dbPath), 'knowledge-index.sqlite'); }

const placeholders = (list) => list.map(() => '?').join(', ');

export class KnowledgeStore {
  /** @param {string} file `:memory:` in the tests */
  constructor(file) {
    this.file = file;
    this.rebuilt = false;
    try { this.db = connect(file); } catch (err) {
      // Locked by another process, disk full, no right to write: the file is good, and must stay.
      if (!isDamaged(err) && err.code !== 'INDEX_VERSION') throw err;
      this.db = null; this.reset();
    }
  }

  /** Empty index, ready to be filled again. */
  reset() {
    this.db?.close();
    if (this.file !== ':memory:') removeFile(this.file);
    this.db = connect(this.file);
    this.rebuilt = true;
  }

  /** All or nothing: a text is never found without its document. */
  #atomic(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const out = work(); this.db.exec('COMMIT'); return out; } catch (err) { rollBack(this.db); throw err; }
  }

  /** What is known of the documents of one origin: id → fingerprint and stamp. */
  known(origin) {
    return new Map(this.db.prepare('SELECT id, hash, stamp FROM documents WHERE origin = ?').all(origin).map((row) => [row.id, row]));
  }

  #removeOne(id) {
    this.db.prepare('DELETE FROM chunks_text WHERE rowid IN (SELECT id FROM chunks WHERE document_id = ?)').run(id);
    this.db.prepare('DELETE FROM vectors WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id = ?)').run(id);
    this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(id);
    this.db.prepare('DELETE FROM document_tickers WHERE document_id = ?').run(id);
    return this.db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes;
  }

  /** Same text, but the file was touched: the next pass does not read it again. */
  restamp(id, stamp) { this.db.prepare('UPDATE documents SET stamp = ? WHERE id = ?').run(stamp, id); }

  put(doc, chunks) {
    this.#atomic(() => {
      this.#removeOne(doc.id);
      this.db.prepare('INSERT INTO documents (id, origin, kind, trust, private, title, date, collected_at, source, url, hash, stamp, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(doc.id, doc.origin, doc.kind, doc.trust, doc.private ? 1 : 0, doc.title, doc.date ?? null, doc.collected_at ?? null, doc.source ?? null, doc.url ?? null, doc.hash, doc.stamp ?? null, new Date().toISOString());
      const ticker = this.db.prepare('INSERT OR IGNORE INTO document_tickers (document_id, ticker) VALUES (?, ?)');
      for (const t of doc.tickers || []) ticker.run(doc.id, t);
      const chunk = this.db.prepare('INSERT INTO chunks (document_id, position, heading, text) VALUES (?, ?, ?, ?)');
      const words = this.db.prepare('INSERT INTO chunks_text (rowid, title, heading, text) VALUES (?, ?, ?, ?)');
      chunks.forEach(({ heading, text }, i) => { words.run(chunk.run(doc.id, i, heading, text).lastInsertRowid, doc.title, heading, text); });
    });
  }

  remove(ids) { return ids.length ? this.#atomic(() => ids.reduce((n, id) => n + Number(this.#removeOne(id)), 0)) : 0; }

  /** Conditions shared by both searches. `includePrivate`: personal notes and journal. */
  #filter({ tickers = [], kinds = [], from = null, to = null, includePrivate = false }) {
    const parts = [
      !includePrivate && ['d.private = 0', []],
      tickers.length && [`d.id IN (SELECT document_id FROM document_tickers WHERE ticker IN (${placeholders(tickers)}))`, tickers],
      kinds.length && [`d.kind IN (${placeholders(kinds)})`, kinds],
      from && ['d.date >= ?', [from]],
      to && ['substr(d.date, 1, 10) <= ?', [to]],
    ].filter(Boolean);
    return { where: parts.map(([sql]) => ` AND ${sql}`).join(''), values: parts.flatMap(([, values]) => values) };
  }

  /** @returns {number[]} identifiers of the best passages for these words. The title counts more than the text. */
  searchWords(match, filter, limit) {
    const { where, values } = this.#filter(filter);
    return this.db.prepare(`SELECT c.id FROM chunks_text JOIN chunks c ON c.id = chunks_text.rowid JOIN documents d ON d.id = c.document_id
      WHERE chunks_text MATCH ?${where} ORDER BY bm25(chunks_text, 4.0, 2.0, 1.0), d.date DESC, c.id LIMIT ?`).all(match, ...values, limit).map((row) => row.id);
  }

  /** Every vector is compared: exact, and enough for a personal index (measured in docs/local-ai-infrastructure/KNOWLEDGE_RETRIEVAL.md). */
  searchVector(vector, space, filter, limit) {
    const { where, values } = this.#filter(filter);
    const best = [];
    for (const row of this.db.prepare(`SELECT v.chunk_id AS id, v.vector FROM vectors v JOIN chunks c ON c.id = v.chunk_id JOIN documents d ON d.id = c.document_id WHERE v.space = ?${where}`).iterate(space, ...values)) {
      const score = dot(vector, row.vector);
      if (best.length === limit && score <= best[limit - 1].score) continue;
      const at = best.findIndex((other) => score > other.score);
      best.splice(at < 0 ? best.length : at, 0, { id: row.id, score });
      if (best.length > limit) best.pop();
    }
    return best.map((row) => row.id);
  }

  /** Passages with their document, in the order asked. */
  passages(ids) {
    const rows = new Map(this.db.prepare(`SELECT c.id AS chunk_id, c.position, c.heading, c.text, d.id AS document_id, d.kind, d.trust, d.private, d.title, d.date, d.collected_at, d.source, d.url
      FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.id IN (${placeholders(ids)})`).all(...ids).map((row) => [row.chunk_id, { ...row, private: row.private === 1 }]));
    return ids.map((id) => rows.get(id)).filter(Boolean);
  }

  /** Latest documents about a stock, for a summary: first passage of each. Personal notes are left out. */
  recentAbout(ticker, { since, kinds, limit }) {
    return this.db.prepare(`SELECT d.id AS document_id, d.hash, d.kind, d.title, d.date, d.source, d.url, c.text FROM documents d JOIN document_tickers t ON t.document_id = d.id JOIN chunks c ON c.document_id = d.id AND c.position = 0
      WHERE t.ticker = ? AND d.private = 0 AND d.date >= ? AND d.kind IN (${placeholders(kinds)}) ORDER BY d.kind = 'disclosure' DESC, d.date DESC, d.id LIMIT ?`).all(ticker, since, ...kinds, limit).map((row) => ({ ...row }));
  }

  /** Passages without a vector of this space. Vectors of another model are removed first: they can no longer be used. */
  withoutVector(space, limit) {
    this.db.prepare('DELETE FROM vectors WHERE space <> ?').run(space);
    return this.db.prepare('SELECT c.id, c.heading, c.text, d.title FROM chunks c JOIN documents d ON d.id = c.document_id LEFT JOIN vectors v ON v.chunk_id = c.id WHERE v.chunk_id IS NULL ORDER BY d.date DESC, c.id LIMIT ?').all(limit);
  }

  putVectors(rows, space) {
    this.#atomic(() => {
      // The passage may have changed while the model was working.
      const insert = this.db.prepare('INSERT OR REPLACE INTO vectors (chunk_id, space, vector) SELECT id, ?, ? FROM chunks WHERE id = ? AND text = ?');
      for (const { id, text, vector } of rows) insert.run(space, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), id, text);
    });
  }

  stats() {
    const n = (sql) => this.db.prepare(sql).get().n;
    return {
      documents: n('SELECT COUNT(*) AS n FROM documents'), passages: n('SELECT COUNT(*) AS n FROM chunks'), vectors: n('SELECT COUNT(*) AS n FROM vectors'),
      by_kind: Object.fromEntries(this.db.prepare('SELECT kind, COUNT(*) AS n FROM documents GROUP BY kind ORDER BY kind').all().map((row) => [row.kind, row.n])),
      last_pass_at: this.lastPassAt(),
      bytes: this.file === ':memory:' ? null : fs.statSync(this.file).size,
    };
  }

  lastPassAt() { return this.db.prepare("SELECT value FROM meta WHERE key = 'last_pass_at'").get()?.value ?? null; }

  passDone(at) { this.db.prepare("INSERT INTO meta (key, value) VALUES ('last_pass_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(at); }

  close() { this.db.close(); }
}

function dot(a, bytes) {
  if (bytes.byteLength !== a.byteLength) return -Infinity;
  const b = bytes.byteOffset % 4 === 0 ? new Float32Array(bytes.buffer, bytes.byteOffset, a.length) : new Float32Array(bytes.slice().buffer);
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}
