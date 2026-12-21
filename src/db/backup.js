import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync, backup } from 'node:sqlite';

function verifyDatabase(filename) {
  const check = new DatabaseSync(filename, { readOnly: true });
  try {
    const result = check.prepare('PRAGMA integrity_check').get();
    if (!result || Object.values(result)[0] !== 'ok') throw new Error('Vérification SQLite integrity_check en échec.');
    const foreignKeys = check.prepare('PRAGMA foreign_key_check').all();
    if (foreignKeys.length) throw new Error(`Vérification SQLite foreign_key_check en échec (${foreignKeys.length} lignes).`);
  } finally {
    check.close();
  }
}

/** La vérification en lecture seule d'une base WAL laisse des fichiers annexes vides : les retirer avec le temporaire. */
function removeTemporary(file) {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
}

/** Snapshot SQLite cohérent même en mode WAL, fichier privé et vérifié avant publication. */
export async function backupDatabase(db, backupDir, { now = new Date() } = {}) {
  const dir = path.resolve(backupDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const name = `meridien-${stamp}-${crypto.randomBytes(4).toString('hex')}.sqlite`;
  const dest = path.join(dir, name);
  const temp = `${dest}.part`;
  try {
    await backup(db, temp);
    fs.chmodSync(temp, 0o600);
    verifyDatabase(temp);
    fs.renameSync(temp, dest);
    removeTemporary(temp);
    return { created: true, path: dest, bytes: fs.statSync(dest).size, integrity: 'ok' };
  } catch (err) {
    removeTemporary(temp);
    throw err;
  }
}

/** Restauration hors service uniquement ; n'écrase jamais un fichier sans opt-in explicite. */
export function restoreDatabase(snapshotPath, dbPath, { overwrite = false, now = new Date() } = {}) {
  const src = path.resolve(snapshotPath);
  const dest = path.resolve(dbPath);
  if (src === dest) throw new Error('La source de restauration doit différer de la base active.');
  if (!fs.existsSync(src)) throw new Error('Snapshot SQLite introuvable.');
  if (fs.existsSync(dest) && !overwrite) throw new Error('La base existe déjà : --force est requis après arrêt du service.');
  if (fs.existsSync(`${dest}-wal`) || fs.existsSync(`${dest}-shm`)) {
    throw new Error('Fichiers WAL/SHM détectés : arrêter le service et vérifier la base avant restauration.');
  }
  verifyDatabase(src);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const tmp = `${dest}.restore-${crypto.randomBytes(6).toString('hex')}`;
  let previous = null;
  try {
    fs.copyFileSync(src, tmp, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(tmp, 0o600);
    verifyDatabase(tmp);
    if (fs.existsSync(dest)) {
      const stamp = now.toISOString().replace(/[:.]/g, '-');
      previous = `${dest}.before-restore-${stamp}-${crypto.randomBytes(4).toString('hex')}`;
      fs.copyFileSync(dest, previous, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(previous, 0o600);
    }
    fs.renameSync(tmp, dest);
    return { restored: true, path: dest, previous, integrity: 'ok' };
  } finally {
    removeTemporary(tmp);
  }
}

/** Fichiers produits par `backupDatabase` (jamais d'autre fichier du répertoire). */
export const SNAPSHOT_PATTERN = /^meridien-\d{4}-\d{2}-\d{2}T[\d-]+Z-[0-9a-f]{8}\.sqlite$/;

function tableCounts(filename) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    const counts = {};
    for (const table of tables) counts[table] = db.prepare(`SELECT COUNT(*) AS n FROM "${table.replace(/"/g, '""')}"`).get().n;
    let migrations = [];
    if (tables.includes('schema_migrations')) migrations = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
    return { counts, migrations };
  } finally {
    db.close();
  }
}

/**
 * Essai de restauration réel d'un snapshot : passe par `restoreDatabase` (même chemin qu'une restauration
 * d'urgence) vers un répertoire temporaire, puis vérifie intégrité, clés étrangères, version de schéma et
 * comptage de chaque table contre le snapshot. Le répertoire temporaire est toujours supprimé.
 *
 * @param {string} snapshotPath
 * @param {{expectedMigrations?: string[]|null, tmpRoot?: string}} [options]
 *   `expectedMigrations` : migrations attendues (celles de la base vivante) ; un snapshot d'un autre schéma échoue.
 * @returns {{restore_tested: true, tables: number, rows: number, migrations: number, duration_ms: number}}
 */
export function verifyRestore(snapshotPath, { expectedMigrations = null, tmpRoot = os.tmpdir() } = {}) {
  const started = Date.now();
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'meridien-restore-test-'));
  try {
    const target = path.join(dir, 'restored.sqlite');
    restoreDatabase(snapshotPath, target);
    const source = tableCounts(path.resolve(snapshotPath));
    const restored = tableCounts(target);
    const tables = Object.keys(source.counts);
    if (!tables.length) throw new Error('Essai de restauration : snapshot sans table.');
    for (const table of tables) {
      if (restored.counts[table] !== source.counts[table]) {
        throw new Error(`Essai de restauration : table ${table} — ${restored.counts[table] ?? 'absente'} lignes restaurées pour ${source.counts[table]} sauvegardées.`);
      }
    }
    if (expectedMigrations) {
      const missing = expectedMigrations.filter((v) => !restored.migrations.includes(v));
      if (missing.length) throw new Error(`Essai de restauration : schéma incomplet (${missing.length} migrations manquantes, dont ${missing[0]}).`);
    }
    return {
      restore_tested: true,
      tables: tables.length,
      rows: Object.values(source.counts).reduce((a, b) => a + b, 0),
      migrations: restored.migrations.length,
      duration_ms: Date.now() - started,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Rétention des snapshots SQLite : conserve les `keepLast` plus récents (et toujours `protect`), supprime
 * les autres ainsi que les fichiers `.part` de plus de 24 h (sauvegarde interrompue). Ne touche à aucun
 * fichier qui ne suit pas le nommage de `backupDatabase`.
 *
 * @param {string} backupDir
 * @param {{keepLast?: number, protect?: string|null, now?: Date}} [options]
 * @returns {{kept: number, removed: string[], removed_partial: string[]}}
 */
export function pruneBackups(backupDir, { keepLast = 14, protect = null, now = new Date() } = {}) {
  if (!Number.isInteger(keepLast) || keepLast < 1) throw new RangeError('keepLast doit être un entier ≥ 1.');
  const dir = path.resolve(backupDir);
  if (!fs.existsSync(dir)) return { kept: 0, removed: [], removed_partial: [] };
  const protectedName = protect ? path.basename(protect) : null;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile());
  const snapshots = entries.filter((e) => SNAPSHOT_PATTERN.test(e.name))
    .map((e) => ({ name: e.name, mtime: fs.statSync(path.join(dir, e.name)).mtimeMs }))
    // Le nom horodaté (ISO) trie chronologiquement ; la date de modification départage les égalités.
    .sort((a, b) => b.name.localeCompare(a.name) || b.mtime - a.mtime);
  const removed = [];
  snapshots.forEach((snap, index) => {
    if (index < keepLast || snap.name === protectedName) return;
    fs.rmSync(path.join(dir, snap.name), { force: true });
    removed.push(snap.name);
  });
  const removedPartial = [];
  for (const e of entries) {
    if (!e.name.endsWith('.sqlite.part') || !SNAPSHOT_PATTERN.test(e.name.slice(0, -'.part'.length))) continue;
    const age = now.getTime() - fs.statSync(path.join(dir, e.name)).mtimeMs;
    if (age > 86_400_000) { fs.rmSync(path.join(dir, e.name), { force: true }); removedPartial.push(e.name); }
  }
  return { kept: snapshots.length - removed.length, removed, removed_partial: removedPartial };
}
