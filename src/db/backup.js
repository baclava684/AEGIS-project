import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { assertRoomForBackup } from './driveRoom.js';
import { compressOlder, isCompressed, readNote } from './compressedCopy.js';
import { isDemoSnapshot } from './demoData.js';
import { settleNow } from '../durableFile.js';
import { finishCopy, finishCopyNow } from '../heldFiles.js';

/**
 * Runs a check of this file in a separate thread, on finished files only, never on the live database.
 * @param {'verifyDatabase' | 'verifyRestore'} task
 * @param {...any} args
 */
function aside(task, ...args) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./checkWorker.js', import.meta.url), { workerData: { task, args } });
    worker.once('message', resolve);
    worker.once('error', reject); // the error of the check itself, with its message
    worker.once('exit', (code) => reject(new Error(`Check of the backup stopped (${code}).`))); // without effect once it has answered
  });
}

/** `verifyRestore` without freezing the server. @param {string} snapshotPath @param {{ expectedMigrations?: string[] | null, tmpRoot?: string }} [options] */
export const verifyRestoreAside = (snapshotPath, options = {}) => aside('verifyRestore', snapshotPath, options);

export function verifyDatabase(filename) {
  const check = openCopy(filename);
  try {
    const result = check.prepare('PRAGMA integrity_check').get();
    if (!result || Object.values(result)[0] !== 'ok') throw new Error('SQLite integrity_check verification failed.');
    const foreignKeys = check.prepare('PRAGMA foreign_key_check').all();
    if (foreignKeys.length) throw new Error(`SQLite foreign_key_check verification failed (${foreignKeys.length} rows).`);
  } finally {
    check.close();
  }
}

/** La vérification en lecture seule d'une base WAL laisse des fichiers annexes vides : les retirer avec le temporaire. */
function removeTemporary(file) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${file}${suffix}`, { force: true });
}

/** Snapshot SQLite cohérent même en mode WAL, fichier privé et vérifié avant publication. */
export async function backupDatabase(db, backupDir, { now = new Date() } = {}) {
  const dir = path.resolve(backupDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const name = `aegis-${stamp}-${crypto.randomBytes(4).toString('hex')}.sqlite`;
  const dest = path.join(dir, name);
  const temp = `${dest}.part`;
  assertRoomForBackup(db, dir);
  try {
    await backup(db, temp);
    fs.chmodSync(temp, 0o600);
    await aside('verifyDatabase', temp);
    await finishCopy(temp, dest);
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
  if (src === dest) throw new Error('The restore source must differ from the active database.');
  if (!fs.existsSync(src)) throw new Error('SQLite snapshot not found.');
  if (fs.existsSync(dest) && !overwrite) throw new Error('The database already exists: --force is required after stopping the service. A copy of it is kept beside it.');
  if (fs.existsSync(`${dest}-wal`) || fs.existsSync(`${dest}-shm`)) {
    throw new Error('WAL/SHM files detected: stop the service and check the database before restoring.');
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
      settleNow(previous); // the only copy of what the restoration replaces
    }
    finishCopyNow(tmp, dest);
    return { restored: true, path: dest, previous, integrity: 'ok' };
  } finally {
    removeTemporary(tmp);
  }
}

/**
 * Files written by `backupDatabase`, and no other file of the directory. The timestamp and the random suffix identify
 * them, not the name prefix: snapshots taken under another prefix stay listed, restorable and rotated.
 */
export const SNAPSHOT_PATTERN = /^[a-z]+-\d{4}-\d{2}-\d{2}T[\d-]+Z-[0-9a-f]{8}\.sqlite(?:\.gz)?$/;

/** Opens a finished copy, which nobody writes to any more. A simple read-only opening leaves two empty files (-wal, -shm) next to it, each time. */
function openCopy(file) {
  const url = pathToFileURL(path.resolve(file)); url.searchParams.set('mode', 'ro'); url.searchParams.set('immutable', '1');
  return new DatabaseSync(url, { readOnly: true });
}

/** What nobody can download again. Prices, dividends and news come back by themselves after a loss, and would hide it. */
const OWN_TABLES = ['forecasts', 'recommendations', 'lessons', 'weekly_reports', 'journal_posts', 'strategies', 'discord_forecasts', 'paper_portfolios',
  'paper_orders', 'paper_equity', 'alert_rules', 'assistant_messages'];

export function countOwnRows(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  return OWN_TABLES.filter((table) => tables.has(table)).reduce((sum, table) => sum + db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n, 0);
}

/** The demonstration writes its backups in the same folder: its fictitious orders are nobody's data. A copy older than the simulated portfolio is not one. */
const isDemo = (db) => { try { return isDemoSnapshot(db); } catch { return false; } };

const counted = new Map(); // a backup never changes once it has its name
function ownRowsOf(file) {
  if (isCompressed(file)) return readNote(file)?.own_rows ?? 0;
  if (!counted.has(file)) {
    let rows = 0; // an unreadable backup has nothing to give back
    try { const db = openCopy(file); try { rows = isDemo(db) ? 0 : countOwnRows(db); } finally { db.close(); } } catch { /* 0 */ }
    counted.set(file, rows);
  }
  return counted.get(file);
}

/**
 * Last backup made before the user lost data: it holds at least twice as much of what cannot be downloaded again. A file emptied by a power cut or by a
 * synchronisation conflict starts AEGIS without any error, on a new database.
 * @template {{ name: string }} T
 * @param {string} dir
 * @param {T[]} snapshots most recent first
 * @param {number} rows what the database holds now
 * @returns {T | null}
 */
export const lastBeforeLoss = (dir, snapshots, rows) => snapshots.find(({ name }) => { const saved = ownRowsOf(path.join(dir, name)); return saved >= 2 * rows && saved - rows >= 10; }) ?? null;

function tableCounts(filename) {
  const db = openCopy(filename);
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
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'aegis-restore-test-'));
  try {
    const target = path.join(dir, 'restored.sqlite');
    restoreDatabase(snapshotPath, target);
    const source = tableCounts(path.resolve(snapshotPath));
    const restored = tableCounts(target);
    const tables = Object.keys(source.counts);
    if (!tables.length) throw new Error('Restore test: snapshot without any table.');
    for (const table of tables) {
      if (restored.counts[table] !== source.counts[table]) {
        throw new Error(`Restore test: table ${table} — ${restored.counts[table] ?? 'absent'} rows restored for ${source.counts[table]} backed up.`);
      }
    }
    if (expectedMigrations) {
      const missing = expectedMigrations.filter((v) => !restored.migrations.includes(v));
      if (missing.length) throw new Error(`Restore test: incomplete schema (${missing.length} migrations missing, including ${missing[0]}).`);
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

/** Copies of a folder, most recent first: the ISO date of the name sorts them. */
export const snapshotNames = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => SNAPSHOT_PATTERN.test(name)).sort().reverse() : []);

/** The copies before the two last ones, compressed. @param {string} dir @param {{ budgetMs?: number }} [options] */
export const compressBackups = (dir, options = {}) => compressOlder(dir, snapshotNames(dir), { ownRows: ownRowsOf, ...options });

/**
 * Rétention des snapshots SQLite : conserve les `keepLast` plus récents (et toujours `protect`), supprime
 * les autres ainsi que les fichiers `.part` de plus de 24 h (sauvegarde interrompue). Ne touche à aucun
 * fichier qui ne suit pas le nommage de `backupDatabase`. The last backup made before a loss is always kept: without this, a
 * database emptied by accident would have replaced every good backup after `keepLast` days.
 *
 * @param {string} backupDir
 * @param {{keepLast?: number, protect?: string|null|(string|null|undefined)[], now?: Date}} [options] `protect`: copies never removed, by name or path, compressed since or not
 * @returns {{kept: number, removed: string[], removed_partial: string[]}}
 */
export function pruneBackups(backupDir, { keepLast = 14, protect = null, now = new Date() } = {}) {
  if (!Number.isInteger(keepLast) || keepLast < 1) throw new RangeError('keepLast must be an integer ≥ 1.');
  const dir = path.resolve(backupDir);
  if (!fs.existsSync(dir)) return { kept: 0, removed: [], removed_partial: [] };
  const plainName = (file) => path.basename(file).replace(/\.gz$/, '');
  const kept = new Set([protect].flat().filter(Boolean).map(plainName));
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile());
  const snapshots = entries.filter((e) => SNAPSHOT_PATTERN.test(e.name))
    .map((e) => ({ name: e.name, mtime: fs.statSync(path.join(dir, e.name)).mtimeMs }))
    // Le nom horodaté (ISO) trie chronologiquement ; la date de modification départage les égalités.
    .sort((a, b) => b.name.localeCompare(a.name) || b.mtime - a.mtime);
  const beforeLoss = snapshots.length > keepLast ? lastBeforeLoss(dir, snapshots, ownRowsOf(path.join(dir, snapshots[0].name))) : null;
  const removed = [];
  snapshots.forEach((snap, index) => {
    if (index < keepLast || kept.has(plainName(snap.name)) || snap === beforeLoss) return;
    fs.rmSync(path.join(dir, snap.name), { force: true });
    removed.push(snap.name);
  });
  const removedPartial = [];
  for (const e of entries) {
    const partial = e.name.match(/^(.+)\.part(?:-journal)?$/)?.[1]; // the journal of a copy that the drive could not hold
    if (!partial || !SNAPSHOT_PATTERN.test(partial)) continue;
    const age = now.getTime() - fs.statSync(path.join(dir, e.name)).mtimeMs;
    if (age > 86_400_000) { fs.rmSync(path.join(dir, e.name), { force: true }); removedPartial.push(e.name); }
  }
  // Left by the readings of earlier versions. A `-wal` file that is not empty holds data: it stays.
  for (const e of entries) {
    const base = e.name.replace(/-(?:wal|shm)$/, '');
    if (base === e.name || !SNAPSHOT_PATTERN.test(base)) continue;
    const wal = path.join(dir, `${base}-wal`);
    if (!fs.existsSync(wal) || fs.statSync(wal).size === 0) for (const suffix of ['-wal', '-shm']) fs.rmSync(path.join(dir, `${base}${suffix}`), { force: true });
  }
  return { kept: snapshots.length - removed.length, removed, removed_partial: removedPartial };
}
