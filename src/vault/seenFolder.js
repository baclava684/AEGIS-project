import fs from 'node:fs';
import path from 'node:path';

/**
 * Remembers which notes folder has already been used, in a small file next to the database. Without it, "first start: make the folder" and "the drive is
 * unplugged" look the same, and AEGIS would make a second vault, without the text written by the user.
 * @param {string} dbPath
 */
export function seenFolder(dbPath) {
  const file = dbPath && dbPath !== ':memory:' ? `${dbPath}.vault-folder.json` : null;
  let seen = null;
  if (file) try { seen = JSON.parse(fs.readFileSync(file, 'utf8')).path ?? null; } catch { /* never used yet */ }
  const keep = (value) => {
    if (seen === value) return;
    seen = value;
    // Not being able to remember is not a reason to stop: the folder of this session stays known.
    if (file) try { fs.writeFileSync(file, JSON.stringify({ path: value }), { mode: 0o600 }); } catch { /* next time */ }
  };
  return { has: (folder) => seen === path.resolve(folder), remember: (folder) => keep(path.resolve(folder)), forget: () => keep(null) };
}
