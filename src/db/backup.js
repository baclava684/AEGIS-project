import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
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
    return { created: true, path: dest, bytes: fs.statSync(dest).size, integrity: 'ok' };
  } catch (err) {
    fs.rmSync(temp, { force: true });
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
    fs.rmSync(tmp, { force: true });
  }
}
