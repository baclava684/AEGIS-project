/**
 * Registre des vaults d'Obsidian (`obsidian.json`) et détection d'un vault déplacé.
 *
 * Obsidian tient la liste des vaults ouverts sur la machine dans son propre fichier de configuration :
 * `{ "vaults": { "<id>": { "path": "...", "ts": <ms>, "open": true? } } }`. Méridien le LIT seulement (jamais
 * d'écriture) pour retrouver un vault déplacé — typiquement sorti d'un dossier OneDrive vers un dossier local —
 * sans console ni saisie manuelle.
 *
 * Emplacements (le premier lisible de chaque famille est fusionné) :
 * - Windows : `%APPDATA%\obsidian\obsidian.json`
 * - macOS   : `~/Library/Application Support/obsidian/obsidian.json`
 * - Linux   : `$XDG_CONFIG_HOME/obsidian/obsidian.json` (défaut `~/.config`), Flatpak
 *   `~/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json`, Snap `~/snap/obsidian/current/.config/obsidian/obsidian.json`
 * `OBSIDIAN_CONFIG_PATH` remplace cette recherche (chemin d'un fichier) ou la coupe (`off`).
 *
 * Défensif : fichier absent, illisible, trop gros ou corrompu → liste vide, jamais d'exception.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REGISTRY_MAX_BYTES = 1024 * 1024;
export const REGISTRY_MAX_VAULTS = 200;
/** Acteur enregistré (réglages, audit) pour un changement d'emplacement décidé par Méridien. */
export const AUTO_RELOCATE_ACTOR = 'system:auto-relocate';

// Fichiers que seul Méridien crée à la racine d'un vault (voir src/vault/vaultClient.js).
const MARKER_TEMPLATE = path.join('13_Templates', 'TEMPLATE--note-meridien.md');
const MARKER_INDEX = 'vault_index.json';
const MARKER_INDEX_FOLDER = '01_Entreprises';

const DISABLED_VALUES = new Set(['off', 'none', 'false', '0', 'disabled']);

/**
 * Segments de chemin propres aux dossiers synchronisés par un service cloud (comparaison insensible à la casse).
 * OneDrive : « OneDrive », « OneDrive - Entreprise », « OneDrive-Personal » (macOS CloudStorage).
 */
const CLOUD_SEGMENT_PATTERNS = [
  /^onedrive(\b|[\s_-])/i,
  /^dropbox(\b|[\s_-])/i,
  /^icloud\s?drive$/i,
  /^iclouddrive$/i,
  /^mobile documents$/i,
  /^com~apple~clouddocs$/i,
  /^google\s?drive(\b|[\s_-])/i,
  /^googledrive(\b|[\s_-])/i,
  /^my drive$/i,
  /^mon drive$/i,
  /^cloudstorage$/i,
];

/** Découpe un chemin Windows ou POSIX en segments (indépendant de la plateforme d'exécution). */
export function pathSegments(raw) {
  return String(raw || '').split(/[\\/]+/).map((s) => s.trim()).filter(Boolean);
}

/** Vrai si un segment du chemin désigne un dossier synchronisé (OneDrive, Dropbox, iCloud Drive, Google Drive). */
export function isCloudSyncedPath(raw) {
  return pathSegments(raw).some((segment) => CLOUD_SEGMENT_PATTERNS.some((re) => re.test(segment.normalize('NFC'))));
}

const looksWindows = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');

/**
 * Forme comparable d'un chemin : séparateurs unifiés, sans séparateur final, NFC ; insensible à la casse pour un
 * chemin Windows (lettre de lecteur ou UNC) ou si Méridien tourne sous Windows.
 */
export function comparablePath(raw) {
  let p = String(raw || '').trim().normalize('NFC');
  if (!p) return '';
  const windows = looksWindows(p) || process.platform === 'win32';
  p = p.replace(/[\\/]+/g, '/');
  if (p.length > 1 && p.endsWith('/') && !/^[A-Za-z]:\/$/.test(p)) p = p.replace(/\/+$/, '');
  return windows ? p.toLowerCase() : p;
}

export function samePath(a, b) {
  const ca = comparablePath(a);
  return Boolean(ca) && ca === comparablePath(b);
}

/** Nom du dossier final, comparable (NFC, insensible à la casse). */
export function folderName(raw) {
  const segments = pathSegments(raw);
  return (segments.at(-1) || '').normalize('NFC').toLowerCase();
}

/** Normalise un chemin du registre : chaîne bornée, sans caractère nul, séparateur final retiré. */
export function normaliseRegistryPath(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024 || trimmed.includes('\0')) return null;
  if (looksWindows(trimmed) && process.platform !== 'win32') {
    // Chemin Windows lu ailleurs (tests, partage) : conservé tel quel, sans séparateur final.
    return trimmed.length > 3 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
  }
  if (!path.isAbsolute(trimmed)) return null;
  return path.resolve(trimmed);
}

/** Fichiers `obsidian.json` candidats pour la plateforme (ou l'override). `null` = recherche désactivée. */
export function registryLocations({ env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  const override = env.OBSIDIAN_CONFIG_PATH;
  if (override !== undefined && override !== null && String(override).trim() !== '') {
    const value = String(override).trim();
    if (DISABLED_VALUES.has(value.toLowerCase())) return null;
    return [value];
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
    return [path.join(appData, 'obsidian', 'obsidian.json')];
  }
  if (platform === 'darwin') {
    return [path.join(homedir, 'Library', 'Application Support', 'obsidian', 'obsidian.json')];
  }
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(homedir, '.config');
  return [
    path.join(xdg, 'obsidian', 'obsidian.json'),
    path.join(homedir, '.var', 'app', 'md.obsidian.Obsidian', 'config', 'obsidian', 'obsidian.json'),
    path.join(homedir, 'snap', 'obsidian', 'current', '.config', 'obsidian', 'obsidian.json'),
  ];
}

function readJsonCapped(file) {
  let fd = null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > REGISTRY_MAX_BYTES) return null;
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(st.size);
    const read = fs.readSync(fd, buf, 0, st.size, 0);
    return JSON.parse(buf.subarray(0, read).toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* déjà fermé */ }
  }
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/** Vrai si le dossier contient les fichiers que Méridien écrit à la racine d'un vault. */
export function hasMeridienMarker(dir) {
  if (!dir) return false;
  if (isFile(path.join(dir, MARKER_TEMPLATE))) return true;
  return isFile(path.join(dir, MARKER_INDEX)) && isDir(path.join(dir, MARKER_INDEX_FOLDER));
}

/** Faits observables sur un dossier de vault (aucune écriture). */
export function inspectVaultFolder(rawPath) {
  const p = normaliseRegistryPath(rawPath) ?? (typeof rawPath === 'string' ? rawPath : null);
  let exists = false;
  try { exists = Boolean(p) && fs.lstatSync(p).isDirectory(); } catch { exists = false; }
  return {
    path: p,
    exists,
    has_obsidian_dir: exists && isDir(path.join(p, '.obsidian')),
    is_cloud_synced: isCloudSyncedPath(p),
    has_meridien_marker: exists && hasMeridienMarker(p),
  };
}

/**
 * Lit le registre d'Obsidian. Renvoie `{ found, enabled, files, vaults }` ; chaque vault :
 * `{ id, path, ts, open, exists, has_obsidian_dir, is_cloud_synced, has_meridien_marker }`, du plus récent au plus ancien.
 */
export function readObsidianRegistry(options = {}) {
  const locations = registryLocations(options);
  if (!locations) return { found: false, enabled: false, files: [], vaults: [] };
  const files = [];
  const byPath = new Map();
  for (const file of locations) {
    const json = readJsonCapped(file);
    if (!json || typeof json !== 'object' || Array.isArray(json)) continue;
    files.push(file);
    const vaults = json.vaults && typeof json.vaults === 'object' && !Array.isArray(json.vaults) ? json.vaults : {};
    for (const [id, entry] of Object.entries(vaults).slice(0, REGISTRY_MAX_VAULTS)) {
      if (!entry || typeof entry !== 'object') continue;
      const p = normaliseRegistryPath(entry.path);
      if (!p) continue;
      const key = comparablePath(p);
      const ts = Number.isFinite(entry.ts) ? entry.ts : null;
      const previous = byPath.get(key);
      if (previous && (previous.ts ?? 0) >= (ts ?? 0)) { previous.open = previous.open || entry.open === true; continue; }
      byPath.set(key, { id: String(id).slice(0, 64), ...inspectVaultFolder(p), path: p, ts, open: entry.open === true || previous?.open === true });
    }
  }
  const vaults = [...byPath.values()].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
  return { found: files.length > 0, enabled: true, files, vaults };
}

/**
 * Décision pure : faut-il changer d'emplacement ?
 *
 * @param {{
 *   current: { path: string, exists: boolean, has_obsidian_dir: boolean, is_cloud_synced: boolean, is_default?: boolean, explicit?: boolean },
 *   registry: { found: boolean, vaults: Array<{ path: string, exists: boolean, has_obsidian_dir: boolean, is_cloud_synced: boolean, has_meridien_marker: boolean, open?: boolean, valid?: boolean }> },
 * }} input
 *   `is_default` : chemin par défaut du dépôt (jamais réglé) ; `explicit` : chemin choisi par une personne dans l'application.
 * @returns {{ stale: boolean, reason: string|null, reasons: string[], candidates: object[], suggested: string|null, signal: string|null, switch: boolean, ambiguous: boolean }}
 */
export function detectVaultRelocation({ current, registry }) {
  const vaults = registry?.found ? (registry.vaults || []) : [];
  const listed = vaults.some((v) => samePath(v.path, current.path));
  const candidates = vaults.filter((v) => v.exists && v.has_obsidian_dir && !v.is_cloud_synced && v.valid !== false && !samePath(v.path, current.path));
  const markerMatches = candidates.filter((v) => v.has_meridien_marker);

  const reasons = [];
  if (current.is_cloud_synced) reasons.push('cloud_synced');
  if (!current.exists) reasons.push('missing');
  // Sans registre lisible (Obsidian absent du serveur, détection coupée), l'absence de `.obsidian` ne dit rien.
  else if (!current.has_obsidian_dir && registry?.found) reasons.push('not_obsidian');
  if (registry?.found && !listed) reasons.push('not_registered');

  let staleReasons = reasons;
  if (current.is_default) {
    // Vault par défaut du dépôt : normal qu'Obsidian ne le connaisse pas. Périmé seulement si Obsidian connaît
    // un vault portant la marque Méridien (le vrai vault est ailleurs).
    staleReasons = markerMatches.length ? ['default_with_meridien_vault'] : [];
  } else if (current.explicit) {
    // Choix fait par une personne dans l'application : on ne le remet en cause que s'il a disparu ou est
    // dans un dossier cloud (un dossier neuf non encore ouvert dans Obsidian reste respecté).
    staleReasons = reasons.filter((r) => r === 'cloud_synced' || r === 'missing');
  }
  const stale = staleReasons.length > 0;

  let pool = [];
  let signal = null;
  if (markerMatches.length) { pool = markerMatches; signal = 'marker'; }
  else if (!current.is_default) {
    const name = folderName(current.path);
    pool = name ? candidates.filter((v) => folderName(v.path) === name) : [];
    if (pool.length) signal = 'basename';
  }
  let pick = pool.length === 1 ? pool[0] : null;
  if (!pick && pool.length > 1) {
    const open = pool.filter((v) => v.open);
    if (open.length === 1) pick = open[0];
  }
  return {
    stale,
    reason: staleReasons[0] || null,
    reasons: staleReasons,
    candidates: candidates.map((v) => ({
      path: v.path, open: v.open === true, has_meridien_marker: v.has_meridien_marker === true,
      same_name: folderName(v.path) === folderName(current.path),
    })),
    suggested: pick ? pick.path : null,
    signal: pick ? signal : null,
    switch: stale && Boolean(pick),
    ambiguous: stale && !pick && pool.length > 1,
  };
}
