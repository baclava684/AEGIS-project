import fs from 'node:fs';
import path from 'node:path';

/** Names given by `createSnapshot`. Nothing else in the folder is ever touched. */
const SNAPSHOT = /^vault-snapshot-(\d{4}-\d{2}-\d{2})T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}$/;
/** A copy being made. Its name differs until the end: interrupted, it is never taken for a complete copy. */
export const PART_PREFIX = '.part-';
const RECENT_DAYS = 14;
const WEEKS = 8;

/** Monday of the week of a day `YYYY-MM-DD`. */
function weekOf(day) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/**
 * Copies to keep: all those of the 14 last days, the first of each of the 8 last weeks, and the first of each month, without limit. Days and weeks are
 * those that HAVE a copy: a computer left off for three months loses nothing when it starts again.
 * @param {string[]} names
 * @returns {Set<string>}
 */
export function snapshotsToKeep(names) {
  const copies = names.filter((name) => SNAPSHOT.test(name)).sort().map((name) => ({ name, day: SNAPSHOT.exec(name)[1] }));
  const firstOf = (key) => { const first = new Map(); for (const copy of copies) if (!first.has(key(copy.day))) first.set(key(copy.day), copy.name); return [...first.values()]; };
  const days = new Set([...new Set(copies.map((copy) => copy.day))].slice(-RECENT_DAYS));
  return new Set([
    ...copies.filter((copy) => days.has(copy.day)).map((copy) => copy.name),
    ...firstOf(weekOf).slice(-WEEKS),
    ...firstOf((day) => day.slice(0, 7)),
  ]);
}

/**
 * Removes the copies that are not to be kept, and what a copy interrupted more than a day ago left. A folder that cannot be removed is not a failure of the
 * backup: it is counted, and tried again the next time.
 * @param {string} backupRoot
 * @param {Date} [now]
 */
export function pruneSnapshots(backupRoot, now = new Date()) {
  const names = fs.readdirSync(backupRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const all = names.filter((name) => SNAPSHOT.test(name));
  const keep = snapshotsToKeep(all);
  const interrupted = names.filter((name) => name.startsWith(PART_PREFIX) && SNAPSHOT.test(name.slice(PART_PREFIX.length))
    && now.getTime() - fs.statSync(path.join(backupRoot, name)).mtimeMs > 86_400_000);
  let removed = 0;
  let failed = 0;
  for (const name of [...all.filter((item) => !keep.has(item)), ...interrupted]) {
    try { fs.rmSync(path.join(backupRoot, name), { recursive: true, force: true }); removed += 1; } catch { failed += 1; }
  }
  return { kept: keep.size, removed, ...(failed ? { failed } : {}) };
}

/** Nothing that a person or AEGIS wrote: what a power cut leaves of a note whose text had not reached the disk. @param {string | null} text */
export const isWiped = (text) => text !== null && /^[\0\s]*$/.test(text);

/**
 * Text of a note in the latest copy that holds one.
 * @param {string | null | undefined} backupRoot
 * @param {string} rel path in the folder of the notes, already checked
 * @returns {string | null}
 */
export function lastCopyOf(backupRoot, rel) {
  let names;
  try { names = fs.readdirSync(String(backupRoot)).filter((name) => SNAPSHOT.test(name)).sort().reverse(); } catch { return null; }
  for (const name of names) {
    try { const text = fs.readFileSync(path.join(String(backupRoot), name, rel), 'utf8'); if (!isWiped(text)) return text; } catch { /* the note is younger than this copy */ }
  }
  return null;
}
