import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_DB_NAME = 'aegis.db';

/** True for an AEGIS database that holds companies and no demo row. Read as immutable: nothing is written next to it. */
function holdsRealData(file) {
  let db = null;
  try {
    const url = pathToFileURL(file); url.search = '?immutable=1';
    db = new DatabaseSync(url, { readOnly: true });
    if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version LIKE '001_%'").get()) return false;
    const n = (sql) => db.prepare(sql).get().n;
    return n('SELECT COUNT(*) AS n FROM companies') > 0 && n("SELECT COUNT(*) AS n FROM companies WHERE source LIKE 'seed:%'") === 0;
  } catch { return false; } finally { try { db?.close(); } catch { /* already closed */ } }
}

/** Other AEGIS databases with real data in the folder where the default database is about to be created. */
export function findStrayDatabases(dbPath) {
  if (path.basename(dbPath) !== DEFAULT_DB_NAME || fs.existsSync(dbPath)) return [];
  const dir = path.dirname(dbPath);
  let names = [];
  try { names = fs.readdirSync(dir).filter((name) => name.endsWith('.db')); } catch { return []; }
  return names.map((name) => path.join(dir, name)).filter(holdsRealData).sort();
}

/** Refuses to create an empty default database beside existing data: the operator would believe that the data is lost. */
export function assertNoStrayDatabase(dbPath) {
  const found = findStrayDatabases(dbPath);
  if (!found.length) return;
  throw Object.assign(new Error(`Your data is in ${found.join(', ')}, but AEGIS now uses ${dbPath}. Nothing was created or changed. `
    + `Stop AEGIS and rename that file to ${DEFAULT_DB_NAME} (with its -wal and -shm files, if any), or set DB_PATH to it. `
    + 'If your vault folder does not have the default name AEGIS-Vault, rename it too, or set OBSIDIAN_VAULT_PATH.'), { code: 'STRAY_DATABASE' });
}
