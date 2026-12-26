// @ts-check
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_ADMIN_KEY } from '../config.js';
import { hashApiKey, INITIAL_ADMIN_SCOPES, insertInitialAdminKey } from '../db/seed.js';
import { inTransaction } from '../db/transaction.js';
import { settleNow } from '../durableFile.js';

/**
 * Administrator key of an installation where nobody chose one: drawn at random, given once, never logged.
 * Earlier versions used the key published in the repository; it is replaced in the databases that still have it.
 */
const INITIAL_KEY_ID = 'key_default_admin';

/**
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {'created' | 'replaced' | 'reset'} Reason
 * @typedef {{ file: string | null, configured?: boolean }} Delivery where the key went; never the key itself
 * @typedef {(key: string, context: { reason: Reason }) => Delivery} Deliver
 */

const randomKey = () => `mrd_${crypto.randomBytes(24).toString('hex')}`;
/** @param {Database} db @param {string} key */
const known = (db, key) => Boolean(db.prepare('SELECT 1 FROM api_keys WHERE key_hash = ?').get(hashApiKey(key)));

/**
 * New secret for an existing key. Its identifier stays, because alerts and conversations belong to it; its sessions are closed.
 * @param {Database} db @param {string} id @param {string} key
 */
function replaceSecret(db, id, key) {
  db.prepare('UPDATE api_keys SET key_hash = ?, last_used_at = NULL WHERE id = ?').run(hashApiKey(key), id);
  db.prepare("UPDATE web_sessions SET revoked_at = ?, revoked_reason = 'key_revoked' WHERE key_id = ? AND revoked_at IS NULL").run(new Date().toISOString(), id);
}

/**
 * Called at each start. Creates the first key, or replaces the published one; otherwise changes nothing and returns null.
 * Keys revoked on purpose are never created again. If `deliver` fails, nothing is saved.
 * @param {Database} db
 * @param {{ configured?: string, deliver: Deliver }} options
 * @returns {(Delivery & { reason: Reason }) | null}
 */
export function ensureAdminKey(db, { configured = '', deliver }) {
  return inTransaction(db, () => {
    const published = /** @type {{ id: string } | undefined} */ (db.prepare('SELECT id FROM api_keys WHERE key_hash = ? AND active = 1').get(hashApiKey(PUBLIC_ADMIN_KEY)));
    if (!published && db.prepare('SELECT 1 FROM api_keys LIMIT 1').get()) return null;
    const reason = published ? 'replaced' : 'created';
    const own = configured && !known(db, configured) ? configured : null; const key = own || randomKey();
    if (published) replaceSecret(db, published.id, key); else insertInitialAdminKey(db, key);
    return { reason, ...(own ? { file: null, configured: true } : deliver(key, { reason })) };
  });
}

/**
 * Local command for a lost key: whoever can write to the database already controls it.
 * @param {Database} db
 * @param {{ deliver: Deliver }} options
 */
export function resetAdminKey(db, { deliver }) {
  return inTransaction(db, () => {
    const key = randomKey();
    if (db.prepare('SELECT 1 FROM api_keys WHERE id = ? AND active = 1').get(INITIAL_KEY_ID)) {
      replaceSecret(db, INITIAL_KEY_ID, key);
      // Another owner may have made a reader of it: a new administrator key that cannot administer would leave everyone outside.
      db.prepare("UPDATE api_keys SET scopes_json = ?, role = 'owner' WHERE id = ?").run(JSON.stringify(INITIAL_ADMIN_SCOPES), INITIAL_KEY_ID);
    } else insertInitialAdminKey(db, key, { id: db.prepare('SELECT 1 FROM api_keys WHERE id = ?').get(INITIAL_KEY_ID) ? `key_${crypto.randomBytes(6).toString('hex')}` : INITIAL_KEY_ID });
    return deliver(key, { reason: 'reset' });
  });
}

const WHY = {
  created: 'Administrator key of this installation, created now.',
  replaced: 'The administrator key published with earlier versions no longer works. This one replaces it.',
  reset: 'New administrator key. The previous one no longer works.',
};

/**
 * On a terminal: shown once. Elsewhere (container, service, desktop application), the output is a log: a private file is written instead.
 * @param {string} key
 * @param {{ reason: Reason, dir: string, out?: { isTTY?: boolean, write: (text: string) => unknown } }} options
 * @returns {Delivery}
 */
export function deliverAdminKey(key, { reason, dir, out = process.stdout }) {
  if (out.isTTY) {
    out.write(`\n  ${WHY[reason]}\n\n      ${key}\n\n  Copy it now: it is not shown again. It opens a session in System > Administration.\n  Lost? Run: npm run admin:key\n\n`);
    return { file: null };
  }
  const file = path.join(dir, 'admin-key.txt');
  fs.rmSync(file, { force: true }); // the rights below only apply to a new file
  fs.writeFileSync(file, `${WHY[reason]}\nCopy it, then delete this file.\n\n${key}\n`, { mode: 0o600, flag: 'wx' });
  settleNow(file); // shown nowhere else
  return { file };
}
