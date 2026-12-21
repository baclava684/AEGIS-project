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
 * - Aucune écriture de note : le rappel ne fait que reconstruire l'index (les blocs HUMAN restent intacts).
 */
import fs from 'node:fs';
import path from 'node:path';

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

export class VaultWatcher {
  /**
   * @param {{ rootPath: string, onChange: (paths: string[]) => Promise<unknown>, debounceMs?: number,
   *   maxWaitMs?: number, logger?: any, watchImpl?: typeof fs.watch }} opts
   */
  constructor({ rootPath, onChange, debounceMs = 2000, maxWaitMs = 15_000, logger = null, watchImpl = fs.watch }) {
    this.rootPath = path.resolve(rootPath);
    this.onChange = onChange;
    this.debounceMs = Math.max(10, debounceMs);
    this.maxWaitMs = Math.max(this.debounceMs, maxWaitMs);
    this.logger = logger;
    this.watchImpl = watchImpl;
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
    try {
      this.handle = this.watchImpl(this.rootPath, { recursive: true, persistent: false }, (_event, filename) => this.#onEvent(filename));
      this.handle.on?.('error', (err) => this.#fail(err));
      this.state = 'watching';
      this.lastError = null;
    } catch (err) {
      this.#fail(err);
    }
    return this.status();
  }

  #fail(err) {
    this.lastError = err?.code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM'
      ? 'Surveillance récursive indisponible sur cette plateforme : la synchronisation périodique reste active.'
      : `Surveillance interrompue (${err?.code || 'erreur'}) : la synchronisation périodique reste active.`;
    this.state = 'error';
    this.logger?.warn?.('Surveillance du vault interrompue', { job: 'vault_watch', errorClass: 'transient', context: { code: err?.code || null } });
    this.#closeHandle();
  }

  #onEvent(filename) {
    const rel = watchedRelPath(filename);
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
        this.lastError = 'Rafraîchissement de l’index impossible après une modification externe.';
        this.logger?.warn?.('Rafraîchissement du vault après modification externe impossible', { job: 'vault_watch', errorClass: 'transient', context: { code: err?.code || null } });
        return null;
      } finally {
        this.flushing = null;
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
