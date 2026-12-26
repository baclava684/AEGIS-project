/**
 * Surveillance du vault (Mode 1 uniquement) : détecte les éditions faites dans Obsidian et rafraîchit
 * l'index pour que `getCompanyContext()` voie les notes humaines créées, renommées ou modifiées.
 *
 * - `fs.watch` récursif (Linux : Node ≥ 20 ; macOS/Windows natifs), non persistant : il ne retient jamais
 *   le processus ouvert.
 * - Anti-rebond (2 s par défaut, plafonné) : une rafale d'enregistrements Obsidian donne un seul rafraîchissement.
 * - Ignorés : `.obsidian/`, `.git/`, `.trash/`, tout segment caché, le verrou, l'index, les fichiers temporaires
 *   d'écriture atomique et tout ce qui n'est pas une note `.md`.
 * - Les écritures du moteur lui-même sont filtrées en aval par `refreshFromExternalChanges()` (empreinte de l'index).
 * - A folder that is renamed, moved or thrown away gives one event, with its own name and nothing of its notes: everything is read again.
 * - The notes folder itself may leave and come back (a drive, a synchronized folder put back): the system then says nothing more, so its identity is looked at from time to time.
 * - macOS begins to follow a folder a few milliseconds after `fs.watch` has returned, and never announces what was written in between (5 notes of 60 written at that
 *   instant, none of 240 written 20 ms later or more, measured on macOS 15): everything is read once more a second later.
 * - Aucune écriture de note : le rappel ne fait que reconstruire l'index (les blocs HUMAN restent intacts).
 */
import fs from 'node:fs';
import path from 'node:path';

/** Long after macOS has begun to follow the folder, and soon enough for the person. */
const LOOK_AGAIN_MS = 1000;
const IGNORED_FILES = new Set(['vault_index.json', '.vault.lock', '.vault.lock.reclaim']);

/** Chemin relatif POSIX à traiter, ou `null` s'il doit être ignoré. */
export function watchedRelPath(filename) {
  if (filename === null || filename === undefined) return '';
  const rel = String(filename).split(path.sep).join('/').replace(/^\/+/, '');
  if (!rel) return '';
  const parts = rel.split('/');
  if (parts.some((part) => part.startsWith('.'))) return null; // .obsidian, .git, .trash, fichiers cachés
  const base = parts.at(-1);
  if (IGNORED_FILES.has(base) || /\.tmp-[0-9a-f]+$/i.test(base) || /\.md\.tmp/i.test(base)) return null;
  if (!base.toLowerCase().endsWith('.md')) return null;
  return rel;
}

/** Path below the notes folder, when it may be the one of a folder; `null` for a hidden one, or a file of AEGIS. */
function possibleFolder(filename) {
  const parts = String(filename).split(path.sep).join('/').replace(/^\/+/, '').split('/');
  return parts.some((part) => part.startsWith('.')) || IGNORED_FILES.has(parts.at(-1)) || /\.md$|\.tmp/i.test(parts.at(-1)) ? null : parts.join('/');
}

/** Tells a folder from another one put in its place; `null` when there is none. */
function identityOf(folder) {
  try { const { dev, ino } = fs.statSync(folder, { bigint: true }); return `${dev}:${ino}`; } catch { return null; }
}

export class VaultWatcher {
  /**
   * @param {{ rootPath: string, onChange: (paths: string[]) => Promise<unknown>, debounceMs?: number,
   *   maxWaitMs?: number, folderCheckMs?: number, logger?: any, watchImpl?: typeof fs.watch, platform?: string }} opts
   */
  constructor({ rootPath, onChange, debounceMs = 2000, maxWaitMs = 15_000, folderCheckMs = 15_000, logger = null, watchImpl = fs.watch, platform = process.platform }) {
    this.rootPath = path.resolve(rootPath);
    this.onChange = onChange;
    this.debounceMs = Math.max(10, debounceMs);
    this.maxWaitMs = Math.max(this.debounceMs, maxWaitMs);
    this.logger = logger;
    this.watchImpl = watchImpl;
    this.platform = platform;
    this.folderCheckMs = folderCheckMs;
    this.folderTimer = null;
    this.folder = null;
    this.handle = null;
    this.timer = null;
    this.firstPendingAt = null;
    this.pending = new Set();
    this.fullScan = false;
    this.flushing = null;
    this.state = 'stopped';
    this.lastEventAt = null;
    this.lastRefreshAt = null;
    this.lastResult = null;
    this.lastError = null;
    this.events = 0;
    this.refreshes = 0;
  }

  start() {
    if (this.handle) return this.status();
    if (!this.folderTimer) { this.folderTimer = setInterval(() => this.checkFolder(), this.folderCheckMs); this.folderTimer.unref?.(); }
    this.folder = identityOf(this.rootPath);
    try {
      this.handle = this.watchImpl(this.rootPath, { recursive: true, persistent: false }, (event, filename) => this.#onEvent(event, filename));
      this.handle.on?.('error', (err) => this.#fail(err));
      this.state = 'watching';
      this.lastError = null;
      if (this.platform === 'darwin') { this.fullScan = true; this.#schedule(LOOK_AGAIN_MS); }
    } catch (err) {
      this.#fail(err);
    }
    return this.status();
  }

  /** The notes folder left, came back, or was replaced: watched again, and read in full since nothing was said in the meantime. */
  checkFolder() {
    const now = identityOf(this.rootPath);
    if (this.state === 'stopped' || now === this.folder) return;
    this.#closeHandle();
    this.folder = now;
    if (now === null) {
      this.state = 'error';
      this.lastError = 'The notes folder is not there: watching starts again when it is back.';
      this.logger?.warn?.('Vault folder missing: watching stopped until it is back', { job: 'vault_watch', errorClass: 'transient' });
      return;
    }
    if (this.start().state !== 'watching') return;
    this.fullScan = true;
    this.#schedule();
  }

  #fail(err) {
    this.lastError = err?.code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM'
      ? 'Recursive watching is unavailable on this platform: periodic synchronization stays active.'
      : `Watching interrupted (${err?.code || 'error'}): periodic synchronization stays active.`;
    this.state = 'error';
    this.logger?.warn?.('Vault watching interrupted', { job: 'vault_watch', errorClass: 'transient', context: { code: err?.code || null } });
    this.#closeHandle();
  }

  #onEvent(event, filename) {
    let rel = watchedRelPath(filename);
    // Only `rename`: on Windows, a folder also says `change` each time one of its files is written.
    if (rel === null && event === 'rename') {
      const folder = possibleFolder(filename); if (folder === null) return;
      const found = fs.statSync(path.join(this.rootPath, folder), { throwIfNoEntry: false }); if (!found || found.isDirectory()) rel = '';
    }
    if (rel === null) return;
    this.events += 1;
    this.lastEventAt = new Date().toISOString();
    if (rel === '') this.fullScan = true;
    else this.pending.add(rel);
    this.#schedule();
  }

  #schedule(delay = this.debounceMs) {
    if (this.state === 'stopped') return;
    const now = Date.now();
    if (this.firstPendingAt === null) this.firstPendingAt = now;
    // Plafond : une édition continue ne repousse jamais le rafraîchissement indéfiniment.
    const remaining = this.maxWaitMs - (now - this.firstPendingAt);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.flush().catch(() => {}); }, Math.max(0, Math.min(delay, remaining)));
    this.timer.unref?.();
  }

  /** Traite immédiatement les changements en attente (utilisé par l'anti-rebond et par les tests). */
  async flush() {
    if (this.flushing) return this.flushing;
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.pending.size && !this.fullScan) return null;
    const paths = this.fullScan ? [] : [...this.pending];
    this.pending.clear();
    this.fullScan = false;
    this.firstPendingAt = null;
    this.flushing = (async () => {
      try {
        const result = await this.onChange(paths);
        this.refreshes += 1;
        this.lastRefreshAt = new Date().toISOString();
        this.lastResult = result ?? null;
        if (this.state === 'watching') this.lastError = null;
        return result;
      } catch (err) {
        if (err?.code === 'VAULT_LOCKED') {
          // Synchronisation en cours : on réessaie plus tard sans perdre les chemins signalés.
          for (const p of paths) this.pending.add(p);
          if (!paths.length) this.fullScan = true;
          this.#schedule();
          return null;
        }
        this.lastError = 'Unable to refresh the index after an external change.';
        this.logger?.warn?.('Vault refresh after an external change failed', { job: 'vault_watch', errorClass: 'transient', context: { code: err?.code || null } });
        return null;
      } finally {
        this.flushing = null;
        // What was saved in the meantime: its timer found this refresh still going on, and did nothing.
        if (this.pending.size || this.fullScan) this.#schedule();
      }
    })();
    return this.flushing;
  }

  #closeHandle() {
    try { this.handle?.close(); } catch { /* déjà fermé */ }
    this.handle = null;
  }

  /** Arrêt propre (arrêt serveur, reconfiguration, tests) : attend un rafraîchissement en cours. */
  async close() {
    this.state = 'stopped';
    clearInterval(this.folderTimer);
    this.folderTimer = null;
    clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    this.fullScan = false;
    this.firstPendingAt = null;
    this.#closeHandle();
    if (this.flushing) await this.flushing.catch(() => {});
  }

  status() {
    return {
      state: this.state,
      path: this.rootPath,
      events: this.events,
      refreshes: this.refreshes,
      pending_changes: this.pending.size + (this.fullScan ? 1 : 0),
      last_event_at: this.lastEventAt,
      last_refresh_at: this.lastRefreshAt,
      last_result: this.lastResult,
      last_error: this.lastError,
    };
  }
}
