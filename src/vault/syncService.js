/**
 * Synchronisation automatique du vault Obsidian, pilotée depuis l'application (Paramètres → Obsidian).
 *
 * - Réglages persistés (src/vault/settings.js) appliqués à chaud : la MÊME instance `ObsidianVaultClient`
 *   est reconfigurée (`vault.reconfigure()`), donc routes, scheduler, pipeline et pont MCP suivent.
 * - Synchronisation périodique : intervalle du job `vault_sync` réglé via `scheduler.setJobSchedule()`.
 * - Synchronisation événementielle : prévisions, recommandations, rapports, leçons, stratégies et journal
 *   écrivent déjà leur note via `upsertNote()` au moment où ils sont produits.
 * - Éditions faites dans Obsidian (Mode 1) : `VaultWatcher` reconstruit l'index (lecture seule des notes),
 *   pour que `getCompanyContext()` voie les notes humaines. En Mode 2 (REST), l'intervalle sert de sondage
 *   (`syncAllFromDb()` reconstruit l'index à chaque passage).
 * - « Synchroniser maintenant » : même travail que `npm run vault:sync` (base → vault, mémoire technique,
 *   sauvegarde Git en Mode 1, contrôle d'intégrité), exécuté sous le verrou du job `vault_sync`.
 */
import { ObsidianVaultClient } from './vaultClient.js';
import { RestVaultStorage } from './storage.js';
import { syncTechnicalMemory } from './techMemory.js';
import { VaultWatcher } from './watcher.js';
import {
  effectiveMode, persistVaultSettings, previewVaultSettings, publicVaultSettings, resetVaultSettings,
  resolveVaultSettings, secretsStorageStatus, vaultClientOptions,
} from './settings.js';
import { httpError } from '../errors.js';

const JOB = 'vault_sync';

export class VaultSyncService {
  /**
   * @param {{ db: any, config: object, logger?: any, rootDir: string, watchDebounceMs?: number, watchImpl?: Function }} opts
   * `config` est la configuration du contexte : ses champs vault sont mis à jour avec les valeurs effectives
   * (les scripts lancés depuis l'application en héritent) ; une copie initiale sert de « configuration serveur ».
   */
  constructor({ db, config, logger = null, rootDir, watchDebounceMs = 2000, watchImpl = undefined }) {
    this.db = db;
    this.config = config;
    this.baseConfig = Object.freeze({ ...config });
    this.logger = logger;
    this.rootDir = rootDir;
    this.watchDebounceMs = watchDebounceMs;
    this.watchImpl = watchImpl;
    this.vault = null;
    this.scheduler = null;
    this.providers = null;
    this.watcher = null;
    this.started = false;
    this.lastError = null;
    this.lastFullSync = null;
    this.queue = Promise.resolve();
    this.integrityTimer = null;
    this.lastWatchIntegrityAt = 0;
    this.settings = resolveVaultSettings({ db, config: this.baseConfig });
  }

  /**
   * Crée le client vault avec les réglages effectifs. Si les réglages enregistrés sont inutilisables
   * (clé REST illisible, mode REST incomplet), repli sur la configuration serveur et erreur visible dans l'état.
   */
  createVaultClient(extra = {}) {
    if (this.settings.rest_key_error) this.lastError = this.settings.rest_key_error;
    try {
      if (this.settings.vault_mode === 'rest' && (!this.settings.rest_url || !this.settings.rest_key)) {
        throw new Error(this.settings.rest_key_error || 'mode REST sans URL ni clé utilisable');
      }
      const vault = new ObsidianVaultClient({ ...vaultClientOptions(this.settings, this.baseConfig), ...extra });
      this.#syncConfig();
      return vault;
    } catch (err) {
      this.#fallBackToServer(`Réglages du vault inutilisables (${err.message}) : configuration serveur appliquée.`);
      return new ObsidianVaultClient({ ...vaultClientOptions(this.#serverSettings(), this.baseConfig), ...extra });
    }
  }

  /** Réglages de stockage de la configuration serveur ; intervalle, activation et surveillance enregistrés conservés. */
  #serverSettings() {
    const server = this.settings.server_defaults;
    return {
      ...this.settings,
      vault_mode: server.vault_mode,
      vault_path: server.vault_path,
      rest_url: server.rest_url,
      rest_tls_verify: server.rest_tls_verify,
      rest_key: this.baseConfig.obsidianRestKey || '',
      // Un accord Git donné pour un autre dossier ne vaut pas pour celui de la configuration serveur.
      ...(this.settings.git_backup === 'on' && this.settings.vault_path !== server.vault_path
        ? { git_backup: server.git_backup, sources: { ...this.settings.sources, git_backup: 'server' } }
        : {}),
    };
  }

  #fallBackToServer(message) {
    this.lastError = message;
    this.logger?.warn?.('Réglages du vault inutilisables, repli sur la configuration serveur', { job: JOB, errorClass: 'permanent' });
    this.settings = { ...this.#serverSettings(), rest_key_origin: this.baseConfig.obsidianRestKey ? 'server' : 'none', fallback: true };
    this.#syncConfig();
  }

  /**
   * Structure initiale au démarrage. Si un réglage enregistré dans l'application rend le vault injoignable
   * (ex. mode REST alors qu'Obsidian est fermé), l'application démarre quand même sur la configuration
   * serveur : sinon le réglage fautif ne pourrait plus être corrigé depuis l'interface.
   */
  async ensureStartupStructure(vault) {
    try {
      await vault.ensureStructure();
    } catch (err) {
      const fromApp = Object.values(this.settings.sources || {}).includes('app');
      if (!fromApp || this.settings.fallback) throw err;
      this.#fallBackToServer(`Vault configuré dans l’application injoignable au démarrage (${safeMessage(err)}) : configuration serveur appliquée.`);
      vault.reconfigure(vaultClientOptions(this.settings, this.baseConfig));
      await vault.ensureStructure();
    }
  }

  attach({ vault, scheduler, providers = null }) {
    this.vault = vault;
    this.scheduler = scheduler;
    this.providers = providers;
    this.applySchedule();
    return this;
  }

  /** Démarre l'automatisation (appelé là où le scheduler démarre) : calendrier + surveillance. */
  start() {
    this.started = true;
    this.applySchedule();
    this.#restartWatcher();
  }

  /** Arrêt : ferme la surveillance (le scheduler est arrêté par son propriétaire). */
  async close() {
    this.started = false;
    clearTimeout(this.integrityTimer);
    this.integrityTimer = null;
    const watcher = this.watcher;
    this.watcher = null;
    if (watcher) await watcher.close();
  }

  applySchedule() {
    if (!this.scheduler?.setJobSchedule || !this.scheduler.specs.some((s) => s.name === JOB)) return;
    const minutes = this.settings.sync_interval_minutes;
    this.scheduler.setJobSchedule(JOB, this.settings.auto_sync ? { everyMs: minutes * 60_000 } : null,
      { window: this.settings.auto_sync ? `${minutes} min + événementiel` : 'manuel + événementiel' });
  }

  #syncConfig() {
    const s = this.settings;
    Object.assign(this.config, {
      vaultMode: s.vault_mode,
      vaultPath: s.vault_path,
      obsidianRestUrl: s.rest_url || '',
      obsidianRestKey: s.rest_key || '',
      obsidianRestTlsVerify: s.rest_tls_verify !== false,
      vaultSyncIntervalMinutes: s.sync_interval_minutes,
      vaultAutoSync: s.auto_sync,
      vaultWatch: s.watch_changes,
    });
  }

  #restartWatcher() {
    const previous = this.watcher;
    this.watcher = null;
    if (previous) previous.close().catch(() => {});
    if (!this.started || !this.vault || this.vault.mode !== 'filesystem' || !this.settings.watch_changes) return;
    this.watcher = new VaultWatcher({
      rootPath: this.vault.vaultPath,
      debounceMs: this.watchDebounceMs,
      logger: this.logger,
      ...(this.watchImpl ? { watchImpl: this.watchImpl } : {}),
      onChange: async (paths) => {
        const result = await this.vault.refreshFromExternalChanges(paths);
        if (result.rebuilt) {
          this.logger?.info?.('Modifications Obsidian détectées : index du vault reconstruit', { job: 'vault_watch', context: { external: result.external } });
          this.#scheduleIntegrity();
        }
        return result;
      },
    });
    this.watcher.start();
  }

  /**
   * La reconstruction de l'index invalide le dernier contrôle d'intégrité (/health passerait en « dégradé ») :
   * nouveau contrôle en lecture seule, au plus une fois toutes les 30 s pendant une session d'édition.
   */
  #scheduleIntegrity(minGapMs = 30_000) {
    if (this.integrityTimer) return;
    const wait = Math.max(0, (this.lastWatchIntegrityAt || 0) + minGapMs - Date.now());
    this.integrityTimer = setTimeout(() => {
      this.integrityTimer = null;
      if (!this.watcher) return;
      this.lastWatchIntegrityAt = Date.now();
      this.vault.integrityCheck().catch((err) => {
        // Verrou pris par une synchronisation : elle contrôlera ou un prochain passage le fera.
        if (err?.code === 'VAULT_LOCKED') this.lastWatchIntegrityAt = 0;
      });
    }, wait);
    this.integrityTimer.unref?.();
  }

  /** Sérialise les opérations de configuration et de synchronisation manuelle. */
  #exclusive(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async #ping(candidate) {
    const storage = new RestVaultStorage({
      baseUrl: candidate.rest_url,
      apiKey: candidate.rest_key,
      timeoutMs: Math.min(this.baseConfig.obsidianRestTimeoutMs || 10_000, 10_000),
      rejectUnauthorized: candidate.rest_tls_verify !== false,
    });
    return storage.ping();
  }

  /** Choix effectif, présence d'un dépôt dans le vault et besoin d'un accord avant d'en créer un. */
  #gitState() {
    const repository = this.vault?.hasGitRepository() === true;
    return {
      git_backup: this.settings.git_backup,
      git_backup_source: this.settings.sources?.git_backup || 'server',
      git_repository: repository,
      git_consent_required: this.vault?.mode === 'filesystem' && !repository && this.settings.git_backup === 'ask',
    };
  }

  /** Vue publique des réglages (aucun secret). */
  getSettings() {
    return {
      settings: publicVaultSettings(this.settings),
      secrets_storage: secretsStorageStatus(this.baseConfig),
      production: this.baseConfig.appEnv === 'production',
    };
  }

  /** Test de connexion (aucune écriture, aucun changement d'état). */
  async test(input = {}) {
    const preview = previewVaultSettings({ db: this.db, config: this.baseConfig, input });
    let rest = null;
    if (preview.mode === 'rest' && preview.candidate.rest_url && preview.candidate.rest_key && !preview.errors.length) {
      rest = await this.#ping(preview.candidate);
      if (!rest.reachable) preview.errors.push(rest.error || 'Plugin Obsidian Local REST API injoignable.');
      else if (!rest.authenticated) preview.errors.push('Clé REST refusée par le plugin Obsidian Local REST API.');
      else if (rest.http_status >= 400) preview.errors.push(rest.error);
    }
    return {
      ok: preview.errors.length === 0,
      mode: preview.mode,
      path: preview.mode === 'filesystem' ? preview.candidate.vault_path : null,
      rest_origin: preview.mode === 'rest' ? safeOrigin(preview.candidate.rest_url) : null,
      errors: preview.errors,
      checks: preview.checks,
      rest,
    };
  }

  /**
   * Enregistre et applique de nouveaux réglages : validation, test REST, reconfiguration à chaud sous le verrou
   * du job `vault_sync`, création de la structure, calendrier, surveillance, puis synchronisation complète immédiate.
   */
  apply(input, { actor }) {
    return this.#exclusive(() => this.#apply(input, { actor, reset: false }));
  }

  /** Supprime les réglages enregistrés et revient à la configuration serveur (.env / défauts). */
  reset({ actor }) {
    return this.#exclusive(() => this.#apply({}, { actor, reset: true }));
  }

  async #apply(input, { actor, reset }) {
    const preview = reset ? null : previewVaultSettings({ db: this.db, config: this.baseConfig, input });
    if (preview?.errors.length) throw Object.assign(httpError(400, preview.errors.join(' ')), { errors: preview.errors });
    if (preview?.mode === 'rest') {
      const ping = await this.#ping(preview.candidate);
      if (!ping.reachable || !ping.authenticated || ping.http_status >= 400) {
        const message = !ping.reachable ? (ping.error || 'Plugin Obsidian Local REST API injoignable.')
          : !ping.authenticated ? 'Clé REST refusée par le plugin Obsidian Local REST API.' : ping.error;
        throw Object.assign(httpError(400, `${message} Réglages non enregistrés.`), { errors: [message] });
      }
    }
    // Aucune synchronisation planifiée ne doit écrire pendant le changement d'emplacement.
    if (!this.scheduler.acquireLock(JOB, 120_000)) throw httpError(409, 'Synchronisation du vault en cours : réessayez dans quelques instants.', 'VAULT_SYNC_RUNNING');
    const lease = this.db.prepare('SELECT acquired_at FROM job_locks WHERE job = ?').get(JOB);
    let warning = null;
    try {
      const previousSettings = this.settings;
      const nextSettings = reset
        ? { ...this.settings.server_defaults, rest_key: this.baseConfig.obsidianRestKey || '' }
        : preview.candidate;
      if (this.watcher) { await this.watcher.close(); this.watcher = null; }
      this.vault.reconfigure(vaultClientOptions(nextSettings, this.baseConfig));
      try {
        if (reset) resetVaultSettings(this.db);
        else persistVaultSettings({ db: this.db, config: this.baseConfig, preview, actor });
      } catch (err) {
        this.vault.reconfigure(vaultClientOptions(previousSettings, this.baseConfig));
        throw err;
      }
      this.settings = resolveVaultSettings({ db: this.db, config: this.baseConfig });
      this.#syncConfig();
      this.lastError = this.settings.rest_key_error || null;
      try {
        await this.vault.ensureStructure();
      } catch (err) {
        warning = `Vault reconfiguré mais structure non créée : ${safeMessage(err)}`;
        this.lastError = warning;
      }
    } finally {
      this.scheduler.releaseLock(JOB, lease?.acquired_at ?? null);
    }
    this.applySchedule();
    this.#restartWatcher();
    // L'accord vient d'être donné : la première version est enregistrée tout de suite.
    const sync = warning ? null : await this.#runSync({ trigger: reset ? 'reset' : 'settings', git: preview?.patch.git_backup === 'on' });
    return { ...this.getSettings(), status: this.status(), sync, warning };
  }

  /** « Synchroniser maintenant » : base → vault, mémoire technique, sauvegarde Git (Mode 1), intégrité. */
  syncNow({ git = true } = {}) {
    return this.#exclusive(() => this.#runSync({ trigger: 'manual', git }));
  }

  async #runSync({ trigger, git }) {
    const out = await this.scheduler.runJob(JOB, { customHandler: () => this.#fullSync({ trigger, git }) });
    if (out?.skipped) return { status: 'skipped', reason: out.reason, message: 'Une synchronisation est déjà en cours.' };
    if (out?.status === 'failed') this.lastError = `Synchronisation échouée : ${out.error || 'erreur inconnue'}`;
    else this.lastError = this.settings.rest_key_error || null;
    return { status: out.status, run_id: out.id || null, rows: out.rows ?? 0, error: out.error || null, details: out.details || null };
  }

  async #fullSync({ trigger, git }) {
    const startedAt = Date.now();
    const sync = await this.vault.syncAllFromDb(this.db);
    const technical = await syncTechnicalMemory(this.vault, { rootDir: this.rootDir, providers: this.providers });
    let gitResult = { committed: false, files: 0, skipped: 'not_requested' };
    if (git) {
      try { gitResult = await this.vault.gitBackup(); }
      catch (err) { gitResult = { committed: false, files: 0, error: err?.code === 'ENOENT' ? 'git introuvable sur le serveur' : 'sauvegarde Git impossible' }; }
    }
    const integrity = await this.vault.integrityCheck();
    const pending = this.vault.getStatus().pending_writes;
    this.lastFullSync = {
      at: new Date().toISOString(),
      trigger,
      written: sync.written,
      technical,
      git: gitResult,
      integrity_ok: integrity.ok,
      integrity_total_files: integrity.total_files,
      pending_writes: pending,
      duration_ms: Date.now() - startedAt,
    };
    return { rows: sync.written, degraded: pending > 0 || !integrity.ok || Boolean(gitResult.error), details: this.lastFullSync };
  }

  /** État complet pour la carte « Obsidian » des Paramètres. */
  status() {
    const vaultStatus = this.vault ? this.vault.getStatus() : null;
    const last = this.db.prepare('SELECT status, started_at, ended_at, rows, error FROM job_runs WHERE job = ? ORDER BY started_at DESC LIMIT 1').get(JOB) || null;
    const spec = this.scheduler?.specs.find((s) => s.name === JOB) || null;
    let watcher;
    if (this.watcher) watcher = this.watcher.status();
    else if (this.vault?.mode === 'rest') watcher = { state: 'not_applicable' };
    else if (!this.settings.watch_changes) watcher = { state: 'disabled' };
    else watcher = { state: 'stopped' };
    return {
      mode: vaultStatus?.mode ?? null,
      configured_mode: this.settings.vault_mode,
      path: this.vault?.mode === 'filesystem' ? this.vault.vaultPath : null,
      rest_origin: this.vault?.mode === 'rest' ? safeOrigin(this.vault.restUrl) : null,
      available: vaultStatus?.available ?? false,
      pending_writes: vaultStatus?.pending_writes ?? null,
      integrity: vaultStatus?.integrity ?? 'unchecked',
      last_note_written_at: vaultStatus?.synced_at ?? null,
      last_sync: last ? { status: last.status, started_at: last.started_at, ended_at: last.ended_at, rows: last.rows, error: last.error } : null,
      last_full_sync: this.lastFullSync,
      auto_sync: {
        enabled: this.settings.auto_sync,
        interval_minutes: this.settings.sync_interval_minutes,
        scheduler_running: Boolean(this.scheduler?.running),
        next_run_at: this.scheduler?.nextRuns?.[JOB] || null,
        paused: spec ? spec.paused === true : null,
      },
      watcher,
      last_error: this.lastError,
      fallback_to_server_config: this.settings.fallback === true,
      settings_updated_at: this.settings.updated_at,
      settings_updated_by: this.settings.updated_by,
      effective_mode: effectiveMode(this.settings),
      ...this.#gitState(),
    };
  }
}

function safeOrigin(url) {
  try { return new URL(url).origin; } catch { return null; }
}

/** Message d'erreur sans chemin système ni détail interne. */
function safeMessage(err) {
  if (err?.code === 'VAULT_UNAVAILABLE') return 'vault indisponible';
  if (err?.code === 'VAULT_LOCKED') return 'vault verrouillé';
  if (err?.code === 'VAULT_PATH_ESCAPE') return 'chemin refusé (lien symbolique ou sortie du vault)';
  if (err?.code === 'EACCES' || err?.code === 'EPERM') return 'permissions insuffisantes';
  return 'erreur d’accès au vault';
}
