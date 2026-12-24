/**
 * Réglages du vault Obsidian modifiables depuis l'application (Paramètres → Obsidian).
 *
 * Priorité, champ par champ : réglage enregistré (table `vault_settings`, migration 034)
 * > configuration serveur (`.env` : OBSIDIAN_VAULT_*, OBSIDIAN_REST_*, VAULT_SYNC_INTERVAL_MINUTES,
 * VAULT_AUTO_SYNC, VAULT_WATCH, VAULT_GIT_BACKUP, VAULT_AUTO_RELOCATE) > valeur par défaut de `src/config.js`. Un champ remis à `null` revient
 * à la configuration serveur.
 *
 * La clé de l'API REST est chiffrée (AES-256-GCM, `PROVIDER_SECRETS_KEY`) et ne sort jamais de ce module
 * autrement que vers le client vault côté serveur : l'API publique n'expose que `has_rest_key`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';
import { httpError } from '../errors.js';
import { SecretBox, masterKeyStatus } from '../security/secretBox.js';

export const SYNC_INTERVAL_MIN = 1;
export const SYNC_INTERVAL_MAX = 1440;
export const VAULT_MODES = Object.freeze(['auto', 'filesystem', 'rest']);
/** Historique Git du vault : `ask` ne crée jamais de dépôt sans accord explicite. */
export const GIT_BACKUP_MODES = Object.freeze(['ask', 'on', 'off']);
const SECRET_SCOPE = 'obsidian_vault_rest';
const FIELDS = ['vault_mode', 'vault_path', 'rest_url', 'rest_tls_verify', 'sync_interval_minutes', 'auto_sync', 'watch_changes', 'git_backup', 'auto_relocate'];

// Répertoires système : le vault ne peut ni y être, ni les contenir.
const SYSTEM_TREES = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/proc', '/run', '/sbin', '/sys', '/usr',
  '/System', '/Library', '/private/etc', '/private/var/db'];
// Racines trop larges : refusées telles quelles (un sous-dossier dédié reste possible).
const BROAD_ROOTS = ['/', '/home', '/root', '/var', '/tmp', '/mnt', '/media', '/opt', '/srv', '/Users', '/Volumes', '/private', '/private/tmp'];
// Sous-dossiers du dépôt qui ne doivent jamais recevoir de notes.
const REPO_PROTECTED = ['src', 'migrations', 'node_modules', '.git', 'scripts', 'tests', 'config', 'dist', 'bin', 'vendor', 'third_party', 'assets', 'docs', 'data'];

// Clés USB et disques externes de Fedora, Arch, openSUSE : `/run/media/<utilisateur>/<disque>`.
const REMOVABLE = /^\/run\/media\/[^/]+\/[^/]+(?:\/|$)/;

const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
const sameOrNested = (a, b) => isInside(a, b) || isInside(b, a);
const toBool = (v) => (v === null || v === undefined ? null : v === 1 || v === true);

export function readVaultSettingsRow(db) {
  try {
    return db.prepare('SELECT * FROM vault_settings WHERE id = 1').get() || null;
  } catch {
    return null; // base non migrée (outil hors ligne) : configuration serveur seule
  }
}

export function secretsStorageStatus(config) {
  return masterKeyStatus(config.providerSecretsKey);
}

function secretBox(config) {
  if (masterKeyStatus(config.providerSecretsKey) !== 'ok') return null;
  return new SecretBox({ masterKey: config.providerSecretsKey, keyVersion: config.providerSecretsKeyVersion || 1 });
}

/** Clé REST enregistrée, déchiffrée ; `null` si absente ; `{ error }` si illisible (clé maîtresse changée). */
function openStoredKey(row, config) {
  if (!row?.rest_key_ciphertext) return null;
  const box = secretBox(config);
  if (!box) return { error: 'PROVIDER_SECRETS_KEY missing or invalid: the stored REST key cannot be read.' };
  try {
    return {
      value: box.open({ key_version: row.rest_key_version, iv: row.rest_key_iv, ciphertext: row.rest_key_ciphertext, auth_tag: row.rest_key_auth_tag },
        { providerId: SECRET_SCOPE, credentialId: row.rest_key_id }),
    };
  } catch {
    return { error: 'Stored REST key cannot be read (different master key or altered data).' };
  }
}

/**
 * Réglages effectifs (usage serveur : contient la clé REST en clair dans `rest_key`).
 * `sources[champ]` vaut `app` (réglage enregistré) ou `server` (.env / défaut).
 */
export function resolveVaultSettings({ db, config }) {
  const row = readVaultSettingsRow(db);
  const server = {
    vault_mode: String(config.vaultMode || 'auto').toLowerCase(),
    vault_path: config.vaultPath,
    rest_url: config.obsidianRestUrl || '',
    rest_tls_verify: config.obsidianRestTlsVerify !== false,
    sync_interval_minutes: config.vaultSyncIntervalMinutes || 5,
    auto_sync: config.vaultAutoSync !== false,
    watch_changes: config.vaultWatch !== false,
    git_backup: GIT_BACKUP_MODES.includes(config.vaultGitBackup) ? config.vaultGitBackup : 'ask',
    auto_relocate: config.vaultAutoRelocate !== false,
  };
  const stored = row ? {
    vault_mode: row.vault_mode,
    vault_path: row.vault_path,
    rest_url: row.rest_url,
    rest_tls_verify: toBool(row.rest_tls_verify),
    sync_interval_minutes: row.sync_interval_minutes,
    auto_sync: toBool(row.auto_sync),
    watch_changes: toBool(row.watch_changes),
    git_backup: row.git_backup,
    auto_relocate: toBool(row.auto_relocate),
  } : {};
  const effective = {};
  const sources = {};
  for (const field of FIELDS) {
    const value = stored[field];
    effective[field] = value === null || value === undefined ? server[field] : value;
    sources[field] = value === null || value === undefined ? 'server' : 'app';
  }
  const storedKey = openStoredKey(row, config);
  let restKey = '';
  let keyOrigin = 'none';
  let keyError = null;
  if (storedKey?.value) { restKey = storedKey.value; keyOrigin = 'app'; }
  else if (storedKey?.error) { keyError = storedKey.error; keyOrigin = 'app_unreadable'; }
  else if (config.obsidianRestKey) { restKey = config.obsidianRestKey; keyOrigin = 'server'; }
  sources.rest_key = keyOrigin === 'app' || keyOrigin === 'app_unreadable' ? 'app' : 'server';
  return {
    ...effective,
    rest_key: restKey,
    rest_key_origin: keyOrigin,
    rest_key_fingerprint: row?.rest_key_fingerprint || null,
    rest_key_error: keyError,
    sources,
    server_defaults: server,
    updated_at: row?.updated_at || null,
    updated_by: row?.updated_by || null,
  };
}

/** Vue publique (API) : jamais de secret, seulement sa présence et son empreinte non réversible. */
export function publicVaultSettings(effective) {
  const { rest_key: _secret, rest_key_error: keyError, server_defaults: serverDefaults, ...rest } = effective;
  return {
    ...rest,
    has_rest_key: Boolean(_secret),
    rest_key_error: keyError,
    server_defaults: serverDefaults,
    effective_mode: effectiveMode(effective),
    limits: { sync_interval_minutes: { min: SYNC_INTERVAL_MIN, max: SYNC_INTERVAL_MAX } },
  };
}

/** Mode de stockage réellement utilisé (`auto` résolu). */
export function effectiveMode(settings) {
  const mode = settings.vault_mode;
  if (mode === 'rest') return 'rest';
  if (mode === 'filesystem') return 'filesystem';
  return settings.rest_url && settings.rest_key ? 'rest' : 'filesystem';
}

function expandHome(raw) {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

/** Nombre de notes `.md` (dossiers cachés exclus), parcours borné : `null` au-delà de la limite. */
function countMarkdown(root, limit = 20_000) {
  let count = 0;
  let visited = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (++visited > limit) return null;
      if (ent.name.startsWith('.')) continue;
      if (ent.isDirectory()) stack.push(path.join(dir, ent.name));
      else if (ent.isFile() && ent.name.endsWith('.md')) count += 1;
    }
  }
  return count;
}

function nearestExisting(target) {
  let current = target;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return current;
}

/**
 * Valide un chemin de vault (Mode 1) sans rien créer. Renvoie `{ path, errors, checks }`.
 * Règles : absolu (ou `~/…`), hors répertoires système et racines trop larges, ni le dépôt ni l'un de ses
 * dossiers de code/données, sans chevauchement avec VAULT_BACKUP_DIR ni avec la base SQLite, dossier existant
 * (non lien symbolique) ou créable, accessible en écriture. `countNotes: false` évite le comptage des notes
 * (contrôle périodique de relocalisation).
 */
export function validateVaultPath(raw, { config, rootDir = ROOT_DIR, countNotes = true } = {}) {
  const errors = [];
  const checks = { exists: false, is_directory: false, writable: false, will_create: false, looks_like_obsidian: false, markdown_files: null };
  if (typeof raw !== 'string' || !raw.trim()) return { path: null, errors: ['Vault path required.'], checks };
  const input = raw.trim().replace(/^(["'])(.*)\1$/, '$2').trim(); // "Copy as path" of Windows puts quotes around it
  if (input.length > 1024 || input.includes('\0')) return { path: null, errors: ['Invalid vault path.'], checks };
  const expanded = expandHome(input);
  if (!path.isAbsolute(expanded)) return { path: null, errors: ['The vault path must be absolute (e.g. /home/me/Obsidian/AEGIS or ~/Obsidian/AEGIS).'], checks };
  const resolved = path.resolve(expanded);

  const forbidden = (candidate) => {
    const out = [];
    const norm = path.resolve(candidate);
    if (BROAD_ROOTS.includes(norm) || norm === path.parse(norm).root || norm === path.resolve(os.homedir())) {
      out.push('This folder is too broad: choose a subfolder dedicated to the vault.');
    }
    if ((SYSTEM_TREES.some((dir) => isInside(norm, dir)) && !REMOVABLE.test(norm)) || /^[A-Za-z]:\\(Windows|Program Files)/i.test(norm)) {
      out.push('A system folder cannot host the vault.');
    }
    const repo = path.resolve(rootDir);
    if (isInside(repo, norm)) out.push('The vault cannot be the AEGIS repository or one of its parent folders.');
    else if (REPO_PROTECTED.some((dir) => isInside(norm, path.join(repo, dir)))) out.push('This repository folder is reserved for the application’s code or data.');
    if (config?.vaultBackupDir && sameOrNested(norm, path.resolve(config.vaultBackupDir))) {
      out.push('The vault and the backup folder (VAULT_BACKUP_DIR) must not overlap.');
    }
    if (config?.dbPath && config.dbPath !== ':memory:' && isInside(path.resolve(config.dbPath), norm)) {
      out.push('The SQLite database must not be inside the vault.');
    }
    return out;
  };
  errors.push(...forbidden(resolved));

  const existing = nearestExisting(resolved);
  if (!existing) errors.push('No accessible parent folder for this path.');
  else {
    // Même contrôle sur le chemin réel : un lien symbolique parent ne doit pas contourner les règles.
    let real = existing;
    try { real = fs.realpathSync(existing); } catch { /* inaccessible : signalé ci-dessous */ }
    const realTarget = path.join(real, path.relative(existing, resolved));
    if (realTarget !== resolved) for (const msg of forbidden(realTarget)) if (!errors.includes(msg)) errors.push(msg);

    if (existing === resolved) {
      checks.exists = true;
      let st = null;
      try { st = fs.lstatSync(resolved); } catch { /* signalé ci-dessous */ }
      if (st?.isSymbolicLink()) errors.push('The vault folder must not be a symbolic link.');
      else if (!st?.isDirectory()) errors.push('This path exists but is not a folder.');
      else {
        checks.is_directory = true;
        checks.looks_like_obsidian = fs.existsSync(path.join(resolved, '.obsidian'));
        if (!errors.length && countNotes) checks.markdown_files = countMarkdown(resolved);
      }
    } else {
      checks.will_create = true;
      try { if (!fs.statSync(existing).isDirectory()) errors.push('An element of the path exists but is not a folder.'); }
      catch { errors.push('Parent folder not accessible.'); }
    }
    try {
      fs.accessSync(existing, fs.constants.W_OK);
      checks.writable = true;
    } catch {
      errors.push(checks.exists ? 'The vault folder is not writable.' : 'The parent folder is not writable: the vault cannot be created.');
    }
  }
  return { path: resolved, errors, checks };
}

/** Valide l'URL du plugin Obsidian Local REST API (mêmes règles que `productionConfigErrors`). */
export function validateRestUrl(raw, { production = false, tlsVerify = true } = {}) {
  const errors = [];
  let url;
  try { url = new URL(String(raw || '')); } catch { return ['Invalid Obsidian REST API URL (e.g. https://127.0.0.1:27124).']; }
  if (!['http:', 'https:'].includes(url.protocol)) errors.push('The REST URL must use http or https.');
  if (url.username || url.password) errors.push('The REST URL must not contain credentials: use the key field.');
  if (!url.hostname) errors.push('The REST URL must include a host.');
  if (url.search || url.hash || (url.pathname && url.pathname !== '/')) errors.push('The REST URL must be an origin (scheme, host, port), without a path.');
  if (production && (url.protocol !== 'https:' || !tlsVerify)) errors.push('In production, the REST vault must use HTTPS with TLS verification.');
  return errors;
}

/**
 * Normalise une demande de modification. Champs acceptés : ceux de `FIELDS`, plus `rest_key` (chaîne,
 * remplace la clé) et `clear_rest_key` (booléen). `null` = revenir à la configuration serveur.
 * Renvoie `{ patch, restKey, clearRestKey }` ; lève 400 avec la liste des erreurs.
 */
export function parseVaultSettingsInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'JSON object expected.');
  const allowed = new Set([...FIELDS, 'rest_key', 'clear_rest_key']);
  const unknown = Object.keys(body).filter((k) => !allowed.has(k));
  if (unknown.length) throw httpError(400, `Champs inconnus : ${unknown.map((k) => String(k).slice(0, 40)).join(', ')}.`);
  const errors = [];
  const patch = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (has('vault_mode')) {
    if (body.vault_mode !== null && !VAULT_MODES.includes(body.vault_mode)) errors.push('Invalid mode: auto, filesystem or rest.');
    else patch.vault_mode = body.vault_mode;
  }
  if (has('vault_path')) {
    if (body.vault_path !== null && typeof body.vault_path !== 'string') errors.push('Vault path: string expected.');
    else patch.vault_path = body.vault_path === null || !body.vault_path.trim() ? null : body.vault_path.trim();
  }
  if (has('rest_url')) {
    if (body.rest_url !== null && typeof body.rest_url !== 'string') errors.push('REST URL: string expected.');
    else patch.rest_url = body.rest_url === null || !body.rest_url.trim() ? null : body.rest_url.trim().replace(/\/+$/, '');
  }
  if (has('git_backup')) {
    if (body.git_backup !== null && !GIT_BACKUP_MODES.includes(body.git_backup)) errors.push('Git history: ask, on or off.');
    else patch.git_backup = body.git_backup;
  }
  for (const field of ['rest_tls_verify', 'auto_sync', 'watch_changes', 'auto_relocate']) {
    if (!has(field)) continue;
    if (body[field] !== null && typeof body[field] !== 'boolean') errors.push(`${field}: boolean expected.`);
    else patch[field] = body[field];
  }
  if (has('sync_interval_minutes')) {
    const v = body.sync_interval_minutes;
    if (v !== null && (!Number.isInteger(v) || v < SYNC_INTERVAL_MIN || v > SYNC_INTERVAL_MAX)) {
      errors.push(`Synchronization interval: integer between ${SYNC_INTERVAL_MIN} and ${SYNC_INTERVAL_MAX} minutes.`);
    } else patch.sync_interval_minutes = v;
  }
  let restKey = null;
  if (has('rest_key') && body.rest_key !== null && body.rest_key !== '') {
    if (typeof body.rest_key !== 'string' || body.rest_key.length < 8 || body.rest_key.length > 512 || /\s/.test(body.rest_key)) {
      errors.push('REST key: token without spaces, 8 to 512 characters.');
    } else restKey = body.rest_key;
  }
  const clearRestKey = body.clear_rest_key === true;
  if (has('clear_rest_key') && typeof body.clear_rest_key !== 'boolean') errors.push('clear_rest_key: boolean expected.');
  if (restKey && clearRestKey) errors.push('Provide either a new key or its removal, not both.');
  if (errors.length) throw Object.assign(httpError(400, errors.join(' ')), { errors });
  return { patch, restKey, clearRestKey };
}

/**
 * Réglages candidats (sans écriture) : réglages enregistrés + modification demandée, résolus comme au
 * démarrage. Renvoie `{ candidate, errors, checks }` ; `candidate.rest_key` reste côté serveur.
 */
export function previewVaultSettings({ db, config, input }) {
  const { patch, restKey, clearRestKey } = parseVaultSettingsInput(input);
  const current = resolveVaultSettings({ db, config });
  const candidate = { ...current };
  for (const [field, value] of Object.entries(patch)) {
    candidate[field] = value === null ? current.server_defaults[field] : value;
    candidate.sources = { ...candidate.sources, [field]: value === null ? 'server' : 'app' };
  }
  if (restKey) { candidate.rest_key = restKey; candidate.rest_key_origin = 'app'; candidate.rest_key_error = null; }
  else if (clearRestKey) {
    candidate.rest_key = config.obsidianRestKey || '';
    candidate.rest_key_origin = config.obsidianRestKey ? 'server' : 'none';
    candidate.rest_key_error = null;
  }
  const errors = [];
  const checks = {};
  const production = config.appEnv === 'production';
  const mode = effectiveMode(candidate);
  if (restKey && secretsStorageStatus(config) !== 'ok') {
    errors.push(secretsStorageStatus(config) === 'invalid'
      ? 'Invalid PROVIDER_SECRETS_KEY: the REST key cannot be encrypted.'
      : 'Encrypted storage unavailable: set PROVIDER_SECRETS_KEY on the server to save the REST key from the application.');
  }
  if (mode === 'filesystem' || (patch.vault_path !== undefined && patch.vault_path !== null)) {
    const result = validateVaultPath(candidate.vault_path, { config });
    errors.push(...result.errors);
    Object.assign(checks, result.checks);
    if (result.path) candidate.vault_path = result.path;
  }
  if (mode === 'rest') {
    if (!candidate.rest_url) errors.push('REST mode requires the URL of the Obsidian Local REST API plugin.');
    else errors.push(...validateRestUrl(candidate.rest_url, { production, tlsVerify: candidate.rest_tls_verify }));
    if (!candidate.rest_key) errors.push(candidate.rest_key_error || 'REST mode requires the key of the Obsidian Local REST API plugin.');
  }
  if (candidate.rest_url && mode !== 'rest') {
    const urlErrors = validateRestUrl(candidate.rest_url, { production, tlsVerify: candidate.rest_tls_verify });
    errors.push(...urlErrors);
  }
  if (production && candidate.rest_tls_verify === false) errors.push('TLS verification can only be disabled in isolated development.');
  // L'accord « créer un historique Git » vaut pour le dossier pour lequel il a été donné : changer de vault
  // sans le redonner revient à la configuration serveur (par défaut : demander).
  if (patch.git_backup === undefined && current.sources.git_backup === 'app' && current.git_backup === 'on'
    && path.resolve(String(candidate.vault_path)) !== path.resolve(String(current.vault_path))) {
    patch.git_backup = null;
    candidate.git_backup = current.server_defaults.git_backup;
    candidate.sources = { ...candidate.sources, git_backup: 'server' };
  }
  return { candidate, mode, errors: [...new Set(errors)], checks, patch, restKey, clearRestKey };
}

/** Enregistre la modification (après validation par `previewVaultSettings`). */
export function persistVaultSettings({ db, config, preview, actor }) {
  const { patch, restKey, clearRestKey } = preview;
  const now = new Date().toISOString();
  const row = readVaultSettingsRow(db);
  const next = {};
  for (const field of FIELDS) {
    const value = Object.prototype.hasOwnProperty.call(patch, field) ? patch[field] : (row ? row[field] : null);
    next[field] = typeof value === 'boolean' ? (value ? 1 : 0) : (value ?? null);
  }
  // Chemin enregistré sous sa forme absolue résolue (« ~ » développé).
  if (next.vault_path !== null && patch.vault_path) next.vault_path = preview.candidate.vault_path;
  let key = row ? {
    rest_key_id: row.rest_key_id, rest_key_version: row.rest_key_version, rest_key_iv: row.rest_key_iv,
    rest_key_ciphertext: row.rest_key_ciphertext, rest_key_auth_tag: row.rest_key_auth_tag, rest_key_fingerprint: row.rest_key_fingerprint,
  } : { rest_key_id: null, rest_key_version: null, rest_key_iv: null, rest_key_ciphertext: null, rest_key_auth_tag: null, rest_key_fingerprint: null };
  if (clearRestKey) key = { rest_key_id: null, rest_key_version: null, rest_key_iv: null, rest_key_ciphertext: null, rest_key_auth_tag: null, rest_key_fingerprint: null };
  if (restKey) {
    const box = secretBox(config);
    if (!box) throw httpError(503, 'Encrypted storage unavailable: set PROVIDER_SECRETS_KEY on the server.', 'secrets_storage_unavailable');
    const id = `vrk_${crypto.randomBytes(8).toString('hex')}`;
    const sealed = box.seal(restKey, { providerId: SECRET_SCOPE, credentialId: id });
    key = { rest_key_id: id, rest_key_version: sealed.key_version, rest_key_iv: sealed.iv, rest_key_ciphertext: sealed.ciphertext,
      rest_key_auth_tag: sealed.auth_tag, rest_key_fingerprint: box.fingerprint(restKey) };
  }
  db.prepare(`
    INSERT INTO vault_settings (id, vault_mode, vault_path, rest_url, rest_tls_verify, sync_interval_minutes, auto_sync, watch_changes, git_backup, auto_relocate,
      rest_key_id, rest_key_version, rest_key_iv, rest_key_ciphertext, rest_key_auth_tag, rest_key_fingerprint, updated_at, updated_by)
    VALUES (1, @vault_mode, @vault_path, @rest_url, @rest_tls_verify, @sync_interval_minutes, @auto_sync, @watch_changes, @git_backup, @auto_relocate,
      @rest_key_id, @rest_key_version, @rest_key_iv, @rest_key_ciphertext, @rest_key_auth_tag, @rest_key_fingerprint, @updated_at, @updated_by)
    ON CONFLICT(id) DO UPDATE SET vault_mode = excluded.vault_mode, vault_path = excluded.vault_path, rest_url = excluded.rest_url,
      rest_tls_verify = excluded.rest_tls_verify, sync_interval_minutes = excluded.sync_interval_minutes, auto_sync = excluded.auto_sync,
      watch_changes = excluded.watch_changes, git_backup = excluded.git_backup, auto_relocate = excluded.auto_relocate, rest_key_id = excluded.rest_key_id, rest_key_version = excluded.rest_key_version,
      rest_key_iv = excluded.rest_key_iv, rest_key_ciphertext = excluded.rest_key_ciphertext, rest_key_auth_tag = excluded.rest_key_auth_tag,
      rest_key_fingerprint = excluded.rest_key_fingerprint, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `).run({ ...next, ...key, updated_at: now, updated_by: String(actor || 'unknown').slice(0, 200) });
}

/** Supprime tous les réglages enregistrés (retour intégral à la configuration serveur). */
export function resetVaultSettings(db) {
  db.prepare('DELETE FROM vault_settings WHERE id = 1').run();
}

/** Options du constructeur `ObsidianVaultClient` correspondant à des réglages effectifs. */
export function vaultClientOptions(settings, config) {
  return {
    vaultPath: settings.vault_path,
    backupDir: config.vaultBackupDir,
    restUrl: settings.rest_url || '',
    restKey: settings.rest_key || '',
    vaultMode: settings.vault_mode,
    restTimeoutMs: config.obsidianRestTimeoutMs,
    restTlsVerify: settings.rest_tls_verify !== false,
    gitBackupMode: settings.git_backup,
  };
}
