/**
 * Work that must survive a restart, in SQLite: no broker to install. One row per subject; asking twice for the same work does nothing, and a newer version
 * replaces the one that waits. Used for slow work that can wait (local AI); the collectors keep their own calendar and retries.
 *
 * pending → running → done
 *    ↑         ├── fail: later, with a longer pause each time, then `dead` after `max_attempts`
 *    └─────────┴── postpone: later, without counting an attempt (model absent, computer busy)
 */
import crypto from 'node:crypto';
import { inTransaction } from '../db/transaction.js';

const FIRST_PAUSE_MS = 60_000;
const LONGEST_PAUSE_MS = 6 * 60 * 60_000;
const iso = (ms) => new Date(ms).toISOString();

export class WorkQueue {
  /** @param {import('node:sqlite').DatabaseSync} db @param {{ now?: () => number, random?: () => number, maxPending?: number, leaseMs?: number }} [options] */
  constructor(db, { now = Date.now, random = Math.random, maxPending = 1000, leaseMs = 60 * 60_000 } = {}) {
    Object.assign(this, { db, now, random, maxPending, leaseMs });
  }

  /**
   * @param {{ kind: string, key: string, version: string, payload?: object, priority?: number, maxAttempts?: number }} item `priority`: 0 first
   * @returns {'added' | 'replaced' | 'known' | 'full'} `full`: too much work waits already; the caller asks again at its next pass
   */
  add({ kind, key, version, payload = {}, priority = 50, maxAttempts = 4 }) {
    return inTransaction(this.db, () => {
      const known = this.db.prepare('SELECT id, version FROM work_items WHERE kind = ? AND key = ?').get(kind, key);
      if (known?.version === version) return 'known';
      if (!known && this.db.prepare("SELECT COUNT(*) AS n FROM work_items WHERE status = 'pending'").get().n >= this.maxPending) return 'full';
      const now = iso(this.now());
      // A replaced row loses its token: the worker that still runs the old version can no longer mark this one as done.
      this.db.prepare(`INSERT INTO work_items (kind, key, version, payload_json, priority, max_attempts, run_after, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (kind, key) DO UPDATE SET version = excluded.version, payload_json = excluded.payload_json, priority = excluded.priority, max_attempts = excluded.max_attempts,
          run_after = excluded.run_after, updated_at = excluded.updated_at, status = 'pending', attempts = 0, claim_token = NULL, lease_expires_at = NULL, last_error = NULL`)
        .run(kind, key, version, JSON.stringify(payload), priority, maxAttempts, now, now, now);
      return known ? 'replaced' : 'added';
    });
  }

  /** Items whose worker disappeared. The attempt was counted when it started: an item that kills the process ends up set aside instead of doing it for ever. */
  #recover(now) {
    this.db.prepare(`UPDATE work_items SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'pending' END, claim_token = NULL, lease_expires_at = NULL,
      last_error = 'INTERRUPTED', updated_at = ? WHERE status = 'running' AND lease_expires_at <= ?`).run(now, now);
  }

  /** Next item, or `null`. @param {string[]} kinds */
  claim(kinds) {
    return inTransaction(this.db, () => {
      const now = iso(this.now());
      this.#recover(now);
      const row = this.db.prepare(`SELECT * FROM work_items WHERE status = 'pending' AND run_after <= ? AND kind IN (SELECT value FROM json_each(?)) ORDER BY priority, run_after, id LIMIT 1`)
        .get(now, JSON.stringify(kinds));
      if (!row) return null;
      const token = crypto.randomUUID();
      this.db.prepare("UPDATE work_items SET status = 'running', attempts = attempts + 1, claim_token = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?")
        .run(token, iso(this.now() + this.leaseMs), now, row.id);
      return { id: row.id, kind: row.kind, key: row.key, version: row.version, payload: JSON.parse(row.payload_json), attempt: row.attempts + 1, maxAttempts: row.max_attempts, token };
    });
  }

  /** @returns {boolean} false when the item was replaced or taken by another worker in the meantime */
  #release(item, set, values) {
    return this.db.prepare(`UPDATE work_items SET ${set}, claim_token = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ? AND claim_token = ?`)
      .run(...values, iso(this.now()), item.id, item.token).changes === 1;
  }

  done(item) { return this.#release(item, "status = 'done', last_error = NULL", []); }

  postpone(item, delayMs) { return this.#release(item, "status = 'pending', attempts = attempts - 1, run_after = ?", [iso(this.now() + delayMs)]); }

  /** @param {string} code short code, never the text of an error @returns {'pending' | 'dead' | 'lost'} */
  fail(item, code, { retry = true } = {}) {
    const status = retry && item.attempt < item.maxAttempts ? 'pending' : 'dead';
    const pause = Math.min(FIRST_PAUSE_MS * 4 ** (item.attempt - 1), LONGEST_PAUSE_MS) * (0.75 + this.random() / 2);
    return this.#release(item, 'status = ?, last_error = ?, run_after = ?', [status, String(code).slice(0, 80), iso(this.now() + pause)]) ? status : 'lost';
  }

  /** Items set aside after too many failures. */
  dead(limit = 50) {
    return this.db.prepare("SELECT id, kind, key, attempts, last_error, updated_at FROM work_items WHERE status = 'dead' ORDER BY updated_at DESC, id DESC LIMIT ?").all(limit).map((row) => ({ ...row }));
  }

  /** Puts an item set aside back in the queue. */
  retry(id) {
    const now = iso(this.now());
    return this.db.prepare("UPDATE work_items SET status = 'pending', attempts = 0, run_after = ?, updated_at = ? WHERE id = ? AND status = 'dead'").run(now, now, id).changes === 1;
  }

  stats() {
    const counts = { pending: 0, running: 0, done: 0, dead: 0 };
    for (const { status, n } of this.db.prepare('SELECT status, COUNT(*) AS n FROM work_items GROUP BY status').all()) counts[status] = n;
    return { ...counts, oldest_pending_at: this.db.prepare("SELECT MIN(created_at) AS at FROM work_items WHERE status = 'pending'").get().at };
  }
}
