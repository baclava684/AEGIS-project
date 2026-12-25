/**
 * Room left on the drives AEGIS writes to. A full drive loses nothing here (SQLite and the notes are written whole or not at all), but nothing more is saved either, not even the
 * line that says that a task failed: the state has to be read from the drive itself, before that.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MB = 1_000_000;
/** Below this, a writing is tried to know whether the drive is full: some network drives announce no room at all, and take what they are given. */
const DOUBT_BYTES = 10 * MB;
/** Left free beside a backup, for the application and the rest of the computer. */
const MARGIN_BYTES = 100 * MB;

export const DRIVE_FULL_MESSAGE = 'The drive is full: nothing more can be saved. Free some space, then try again.';

/** SQLite says it with a number, the system with a code; an error that comes from another thread keeps only its message. */
export const isDriveFull = (err) => Boolean(err) && (err.code === 'ENOSPC' || err.code === 'EDQUOT' || err.code === 'DRIVE_FULL' || err.errcode === 13 || /database or disk is full/.test(String(err.message)));

/** The sentence for a person. A copy refused beforehand says how much it needed. */
export const driveMessage = (err) => (err.code === 'DRIVE_FULL' ? err.message : DRIVE_FULL_MESSAGE);
/** Whether a sentence kept in a journal is one of these. */
export const saysDriveFull = (text) => text === DRIVE_FULL_MESSAGE || /^Not enough room on the drive /.test(text ?? '');

/** First folder that exists, from this file or folder up. */
function existing(target) { let dir = path.resolve(target); while (!fs.existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir); return dir; }

/** Bytes free for this program on the drive of a file or folder, which may not exist yet. `null`: not known. */
export function freeBytes(target) {
  try { const s = fs.statfsSync(existing(target)); return Number(s.blocks) ? Number(s.bavail) * Number(s.bsize) : null; } catch { return null; }
}

/** Whether a megabyte is refused for lack of room. */
function refusesWriting(target) {
  const here = existing(target); const probe = path.join(fs.statSync(here).isDirectory() ? here : path.dirname(here), `.aegis-room-${crypto.randomBytes(6).toString('hex')}`);
  try { fs.writeFileSync(probe, Buffer.alloc(MB), { flag: 'wx', mode: 0o600 }); return false; } catch (err) { return isDriveFull(err); } finally { fs.rmSync(probe, { force: true }); }
}

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
const databaseBytes = (dbPath) => sizeOf(dbPath) + sizeOf(`${dbPath}-wal`);

/**
 * `low`: the next backup and its trial restoration would not fit with some margin. `full`: a writing beside the database or in the vault has just been refused.
 * @returns {{ state: 'ok' | 'low' | 'full' | 'unknown', free_mb: number | null, needed_mb: number }}
 */
export function driveRoom({ dbPath, vaultPath = null, backupDir = null }) {
  const needed = 2 * databaseBytes(dbPath) + MARGIN_BYTES;
  const drives = [dbPath, vaultPath, backupDir].filter(Boolean).map((target) => ({ target, free: freeBytes(target) })).filter((d) => d.free !== null);
  const free = drives.length ? Math.min(...drives.map((d) => d.free)) : null;
  const full = drives.some((d) => d.free < DOUBT_BYTES && d.target !== backupDir && refusesWriting(d.target));
  const state = full ? 'full' : !free ? 'unknown' : free < needed ? 'low' : 'ok';
  return { state, free_mb: free === null ? null : Math.floor(free / MB), needed_mb: Math.ceil(needed / MB) };
}

/** Refuses a copy that would fill the drive: while it is full, the application itself can save nothing. */
export function assertRoomFor(bytes, folder) {
  const free = freeBytes(folder);
  if (free && free < bytes + 2 * DOUBT_BYTES) throw Object.assign(new Error(`Not enough room on the drive for this copy: ${Math.ceil(bytes / MB)} MB to write, ${Math.floor(free / MB)} MB free. Free some space, then try again.`), { code: 'DRIVE_FULL' });
}

/** Room for a backup of this database, and for its trial restoration when both are on the same drive. */
export function assertRoomForBackup(db, backupDir) {
  const bytes = Number(db.prepare('PRAGMA page_count').get().page_count) * Number(db.prepare('PRAGMA page_size').get().page_size);
  assertRoomFor(fs.statSync(backupDir).dev === fs.statSync(os.tmpdir()).dev ? 2 * bytes : bytes, backupDir);
}
