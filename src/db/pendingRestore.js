/**
 * Restauration différée : une base SQLite ne peut pas être remplacée pendant que le service l'utilise.
 * L'application enregistre la demande à côté de la base ; le serveur l'applique au démarrage, AVANT d'ouvrir la
 * base, par `restoreDatabase` (copie `.before-restore-*` de la base remplacée, refus si des fichiers WAL/SHM
 * subsistent). La demande est consommée une seule fois, réussie ou non.
 */
import fs from 'node:fs';
import path from 'node:path';
import { withPlainCopy } from './compressedCopy.js';
import { countOwnRows, lastBeforeLoss, restoreDatabase, SNAPSHOT_PATTERN } from './backup.js';
import { isDemoSnapshot } from './demoData.js';

const pendingPath = (config) => `${config.dbPath}.restore-pending.json`;
const resultPath = (config) => `${config.dbPath}.restore-result.json`;
export const snapshotDir = (config) => path.join(config.vaultBackupDir, 'sqlite');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** Sauvegardes produites par `backupDatabase`, les plus récentes d'abord. */
export function listSnapshots(config) {
  const dir = snapshotDir(config);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && SNAPSHOT_PATTERN.test(e.name))
    .map((e) => {
      const stat = fs.statSync(path.join(dir, e.name));
      return { name: e.name, bytes: stat.size, created_at: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * The backup that a command names: a path, or the name alone of a file of the backup folder. Not found, it says where it looked and what is there: whoever restores has just lost something.
 * @param {string} given @param {any} config
 */
export function locateSnapshot(given, config) {
  const dir = snapshotDir(config); const inside = path.join(dir, path.basename(given));
  if (fs.existsSync(given)) return given;
  if (path.basename(given) === given && fs.existsSync(inside)) return inside;
  const known = listSnapshots(config).map((snapshot) => snapshot.name);
  throw new Error(`Backup not found: ${given}. ${known.length ? `The most recent in ${dir}: ${known.slice(0, 5).join(', ')}` : `No backup in ${dir}`}.`);
}

/** Backup that holds much more of the user's own data than the present database, if there is one. The demonstration has nothing to lose. */
export const snapshotBeforeLoss = (config, db) => (isDemoSnapshot(db) ? null : lastBeforeLoss(snapshotDir(config), listSnapshots(config), countOwnRows(db)));

/** Nom strict (aucun chemin) d'une sauvegarde existante → chemin absolu. */
export function resolveSnapshot(config, name) {
  if (typeof name !== 'string' || !SNAPSHOT_PATTERN.test(name)) throw Object.assign(new Error('Unknown backup.'), { statusCode: 400 });
  // Listed, or chosen for the next start, before the night that compressed it.
  const file = [name, `${name}.gz`].map((candidate) => path.join(snapshotDir(config), candidate)).find((candidate) => fs.existsSync(candidate));
  if (!file) throw Object.assign(new Error('Backup not found.'), { statusCode: 404 });
  return file;
}

export function stagePendingRestore(config, name, { actor = 'system', now = new Date() } = {}) {
  resolveSnapshot(config, name);
  const request = { snapshot: name, requested_by: actor, requested_at: now.toISOString() };
  fs.writeFileSync(pendingPath(config), JSON.stringify(request), { mode: 0o600 });
  return request;
}

export const readPendingRestore = (config) => readJson(pendingPath(config));
export const readLastRestore = (config) => readJson(resultPath(config));

export function cancelPendingRestore(config) {
  const existed = fs.existsSync(pendingPath(config));
  fs.rmSync(pendingPath(config), { force: true });
  return existed;
}

/** À appeler uniquement avant l'ouverture de la base par le serveur. Renvoie `null` sans demande en attente. */
export async function applyPendingRestore(config, { now = new Date() } = {}) {
  if (!fs.existsSync(pendingPath(config))) return null;
  const request = readPendingRestore(config) || {};
  cancelPendingRestore(config);
  const outcome = {
    applied: false, snapshot: request.snapshot ?? null, requested_by: request.requested_by ?? null,
    at: now.toISOString(), previous: null, error: null,
  };
  try {
    const restored = await withPlainCopy(resolveSnapshot(config, request.snapshot), (file) => restoreDatabase(file, config.dbPath, { overwrite: true, now }),
      { tmpRoot: path.dirname(path.resolve(config.dbPath)) });
    outcome.applied = true;
    outcome.previous = restored.previous ? path.basename(restored.previous) : null;
  } catch (err) {
    outcome.error = String(err.message).slice(0, 300);
  }
  fs.writeFileSync(resultPath(config), JSON.stringify(outcome), { mode: 0o600 });
  return outcome;
}
