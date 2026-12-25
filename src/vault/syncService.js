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
 * - Vault déplacé (Mode 1) : au démarrage, puis au plus toutes les 10 min au passage du job `vault_sync`, le
 *   registre d'Obsidian (`obsidian.json`) est relu. Si le vault configuré est périmé (dossier OneDrive/Dropbox/
 *   iCloud, absent, sans `.obsidian`) et qu'un seul vault déclaré correspond (marque AEGIS, sinon même nom de
 *   dossier), AEGIS s'y rattache seul : réglage enregistré (`system:auto-relocate`), audit, synchronisation
 *   complète. L'ancien dossier n'est jamais modifié ni supprimé, aucun fichier n'est copié.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { ObsidianVaultClient } from './vaultClient.js';
import { RestVaultStorage } from './storage.js';
import { syncTechnicalMemory } from './techMemory.js';
import { VaultWatcher } from './watcher.js';
import {
  effectiveMode, persistVaultSettings, previewVaultSettings, publicVaultSettings, resetVaultSettings,
  resolveVaultSettings, secretsStorageStatus, validateVaultPath, vaultClientOptions,
} from './settings.js';
import { httpError } from '../errors.js';
import { HOME_DIR } from '../config.js';
import { seenFolder } from './seenFolder.js';
import { isVaultTrouble } from './trouble.js';
import {
  AUTO_RELOCATE_ACTOR, detectVaultRelocation, inspectVaultFolder, readObsidianRegistry, samePath,
} from './obsidianRegistry.js';

const JOB = 'vault_sync';
const RELOCATION_CHECK_EVERY_MS = 10 * 60_000;
const DETECTION_CACHE_MS = 15_000;

export class VaultSyncService {
  /**
   * @param {{ db: any, config: object, logger?: any, rootDir: string, watchDebounceMs?: number, watchImpl?: Function,
   *   relocationCheckEveryMs?: number, registryReader?: Function }} opts
   * `config` est la configuration du contexte : ses champs vault sont mis à jour avec les valeurs effectives
   * (les scripts lancés depuis l'application en héritent) ; une copie initiale sert de « configuration serveur ».
   */
  constructor({ db, config, logger = null, rootDir, watchDebounceMs = 2000, watchImpl = undefined,
    relocationCheckEveryMs = RELOCATION_CHECK_EVERY_MS, registryReader = readObsidianRegistry }) {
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
    this.relocationCheckEveryMs = relocationCheckEveryMs;
    this.registryReader = registryReader;
    this.lastRelocationCheckAt = 0;
    this.lastRelocation = null;
    this.detectionCache = null;
    this.settings = resolveVaultSettings({ db, config: this.baseConfig });
    this.seen = seenFolder(config.dbPath);
  }

  /**
   * Crée le client vault avec les réglages effectifs. Si les réglages enregistrés sont inutilisables
   * (clé REST illisible, mode REST incomplet), repli sur la configuration serveur et erreur visible dans l'état.
   */
  createVaultClient(extra = {}) {
    if (this.settings.rest_key_error) this.lastError = this.settings.rest_key_error;
    // Avant la première écriture : un vault déplacé hors de OneDrive est retrouvé avant de recréer l'ancien dossier.
    this.#startupRelocation();
    try {
      if (this.settings.vault_mode === 'rest' && (!this.settings.rest_url || !this.settings.rest_key)) {
        throw new Error(this.settings.rest_key_error || 'REST mode without a usable URL or key');
      }
      const vault = new ObsidianVaultClient({ ...vaultClientOptions(this.settings, this.baseConfig), seen: this.seen, ...extra });
      this.#syncConfig();
      return vault;
    } catch (err) {
      this.#fallBackToServer(`Unusable vault settings (${err.message}): server configuration applied.`);
      return new ObsidianVaultClient({ ...vaultClientOptions(this.#serverSettings(), this.baseConfig), seen: this.seen, ...extra });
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
    this.logger?.warn?.('Unusable vault settings, falling back to the server configuration', { job: JOB, errorClass: 'permanent' });
    this.settings = { ...this.#serverSettings(), rest_key_origin: this.baseConfig.obsidianRestKey ? 'server' : 'none', fallback: true };
    this.#syncConfig();
  }

  /**
   * First look at the notes. When they do not answer (Obsidian not open yet, folder that cannot be written), AEGIS starts without them: they wait in the queue, and the
   * synchronisation is tried again every minute (`retryVaultSync`). It never writes them in another folder in the meantime: a setting chosen in the application used to
   * give way to the one of the server for the whole session, and the notes of the day were then in two places. Prices, forecasts and the settings page do not need them.
   */
  async ensureStartupStructure(vault) {
    try {
      await vault.ensureStructure();
    } catch (err) {
      if (vault.getStatus().missing) this.lastError = err.message; // unplugged drive
      else {
        this.#startWithoutNotes(err);
        if (vault.mode === 'rest') this.lastError = await restProblem(vault.storage);
      }
    }
  }

  #startWithoutNotes(err) {
    if (!isVaultTrouble(err)) throw err;
    this.lastError = safeMessage(err);
    this.logger?.warn?.('Notes unavailable at startup: AEGIS starts without them and tries again', { job: JOB, errorClass: 'transient', context: { code: err.code } });
  }

  attach({ vault, scheduler, providers = null }) {
    this.vault = vault;
    this.scheduler = scheduler;
    this.providers = providers;
    this.#wrapScheduledSync();
    this.applySchedule();
    return this;
  }

  /**
   * Contrôle de relocalisation au passage du job `vault_sync` (verrou du job déjà détenu) : si AEGIS change
   * d'emplacement, le passage devient une synchronisation complète du nouveau vault.
   */
  #wrapScheduledSync() {
    const handlers = this.scheduler?.handlers;
    const original = handlers?.[JOB];
    if (typeof original !== 'function' || original.vaultRelocation) return;
    const wrapped = async () => {
      const moved = await this.#scheduledRelocation();
      return moved ? this.#fullSync({ trigger: 'relocation', git: false }) : original();
    };
    wrapped.vaultRelocation = true;
    handlers[JOB] = wrapped;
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
      { window: this.settings.auto_sync ? `${minutes} min + event-driven` : 'manual + event-driven' });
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
          this.logger?.info?.('Obsidian changes detected: vault index rebuilt', { job: 'vault_watch', context: { external: result.external } });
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
      if (!rest.reachable) preview.errors.push(rest.error || 'Obsidian Local REST API plugin unreachable.');
      else if (!rest.authenticated) preview.errors.push('REST key refused by the Obsidian Local REST API plugin.');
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
        const message = !ping.reachable ? (ping.error || 'Obsidian Local REST API plugin unreachable.')
          : !ping.authenticated ? 'REST key refused by the Obsidian Local REST API plugin.' : ping.error;
        throw Object.assign(httpError(400, `${message} Settings not saved.`), { errors: [message] });
      }
    }
    // Aucune synchronisation planifiée ne doit écrire pendant le changement d'emplacement.
    if (!this.scheduler.acquireLock(JOB, 120_000)) throw httpError(409, 'Vault synchronization in progress: try again in a few moments.', 'VAULT_SYNC_RUNNING');
    const lease = this.db.prepare('SELECT acquired_at FROM job_locks WHERE job = ?').get(JOB);
    let warning = null;
    try {
      warning = await this.#switchLocked({ preview, reset, actor });
    } finally {
      this.scheduler.releaseLock(JOB, lease?.acquired_at ?? null);
    }
    this.applySchedule();
    this.#restartWatcher();
    // L'accord vient d'être donné : la première version est enregistrée tout de suite.
    const sync = warning ? null : await this.#runSync({ trigger: reset ? 'reset' : 'settings', git: preview?.patch.git_backup === 'on' });
    return { ...this.getSettings(), status: this.status(), sync, warning };
  }

  /**
   * Bascule à chaud (verrou `vault_sync` détenu par l'appelant) : surveillance fermée, client reconfiguré,
   * réglages enregistrés (ou effacés), structure créée. Renvoie un avertissement si la structure n'a pas pu être créée.
   */
  async #switchLocked({ preview, reset = false, actor }) {
    const previousSettings = this.settings;
    const nextSettings = reset
      ? { ...this.settings.server_defaults, rest_key: this.baseConfig.obsidianRestKey || '' }
      : preview.candidate;
    if (this.watcher) { await this.watcher.close(); this.watcher = null; }
    // Only a folder chosen in Settings is made when it is not there. Another setting saved while the drive is unplugged must not make an empty one in its place.
    const chosen = Boolean(preview?.patch.vault_path);
    const wasSeen = chosen && this.seen.has(previousSettings.vault_path);
    if (chosen) this.seen.forget();
    this.vault.reconfigure(vaultClientOptions(nextSettings, this.baseConfig));
    try {
      if (reset) resetVaultSettings(this.db);
      else persistVaultSettings({ db: this.db, config: this.baseConfig, preview, actor });
    } catch (err) {
      if (wasSeen) this.seen.remember(previousSettings.vault_path);
      this.vault.reconfigure(vaultClientOptions(previousSettings, this.baseConfig));
      throw err;
    }
    this.settings = resolveVaultSettings({ db: this.db, config: this.baseConfig });
    this.detectionCache = null;
    this.#syncConfig();
    this.lastError = this.settings.rest_key_error || null;
    if (this.vault.getStatus().missing) return null; // nothing to make: the synchronization says that the folder is awaited
    try {
      await this.vault.ensureStructure();
      return null;
    } catch (err) {
      const warning = `Vault reconfigured but structure not created: ${safeMessage(err)}`;
      this.lastError = warning;
      return warning;
    }
  }

  // ---------------------------------------------------------------------------------------------------------
  // Vault déplacé : registre d'Obsidian et relocalisation automatique
  // ---------------------------------------------------------------------------------------------------------

  #registryOptions() {
    const override = this.baseConfig.obsidianConfigPath || process.env.OBSIDIAN_CONFIG_PATH || '';
    return { env: { ...process.env, OBSIDIAN_CONFIG_PATH: override } };
  }

  #readRegistry() {
    try {
      return this.registryReader(this.#registryOptions());
    } catch {
      return { found: false, enabled: true, files: [], vaults: [] };
    }
  }

  /**
   * Registre d'Obsidian + décision de relocalisation pour les réglages courants. `null` hors Mode 1.
   * Les candidats sont validés comme une saisie manuelle (dossiers système, dépôt, sauvegardes refusés).
   */
  #detect(settings = this.settings) {
    const registry = this.#readRegistry();
    if (effectiveMode(settings) !== 'filesystem') return { registry, detection: null, current: null };
    const currentPath = settings.vault_path;
    const current = {
      ...inspectVaultFolder(currentPath),
      path: currentPath,
      is_default: samePath(path.resolve(String(currentPath || '')), path.resolve(HOME_DIR, 'AEGIS-Vault')),
      explicit: settings.sources?.vault_path === 'app' && settings.updated_by !== AUTO_RELOCATE_ACTOR,
    };
    const vaults = registry.vaults.map((v) => {
      const eligible = v.exists && v.has_obsidian_dir && !v.is_cloud_synced && !samePath(v.path, currentPath);
      return eligible ? { ...v, valid: validateVaultPath(v.path, { config: this.baseConfig, rootDir: this.rootDir, countNotes: false }).errors.length === 0 } : v;
    });
    const detection = detectVaultRelocation({ current, registry: { ...registry, vaults } });
    return { registry: { ...registry, vaults }, detection, current };
  }

  #detectCached() {
    const now = Date.now();
    if (this.detectionCache && now - this.detectionCache.at < DETECTION_CACHE_MS) return this.detectionCache.value;
    const value = this.#detect();
    this.detectionCache = { at: now, value };
    return value;
  }

  /** Décision automatique possible ? Relocalisation activée, Mode 1, pas en repli sur la configuration serveur. */
  #autoRelocationAllowed() {
    return this.settings.auto_relocate !== false && !this.settings.fallback && effectiveMode(this.settings) === 'filesystem';
  }

  /** Prévisualise le nouvel emplacement comme une saisie manuelle ; `null` si refusé. */
  #relocationPreview(target) {
    try {
      const preview = previewVaultSettings({ db: this.db, config: this.baseConfig, input: { vault_path: target } });
      return preview.errors.length ? null : preview;
    } catch {
      return null;
    }
  }

  #recordRelocation({ from, to, reason, signal, phase }) {
    const at = new Date().toISOString();
    this.lastRelocation = { from, to, at, reason, signal, phase };
    try {
      this.db.prepare('INSERT INTO audit_log (id, ts, actor, action, resource, correlation_id, details_json) VALUES (?, ?, ?, ?, ?, NULL, ?)')
        .run(`aud_${crypto.randomBytes(6).toString('hex')}`, at, AUTO_RELOCATE_ACTOR, 'vault_auto_relocate', 'vault',
          JSON.stringify({ from, to, reason, signal, phase }));
    } catch { /* journal d'audit absent (outil hors ligne) : l'état et le journal applicatif restent */ }
    this.logger?.warn?.('Obsidian vault moved: AEGIS is reattaching to the vault declared in Obsidian', {
      job: JOB, context: { from, to, reason, signal, phase },
    });
  }

  /** Démarrage : aucun client ni verrou encore, l'emplacement est corrigé avant toute écriture. */
  #startupRelocation() {
    if (!this.#autoRelocationAllowed()) return;
    let found;
    try { found = this.#detect(); } catch { return; }
    const { detection } = found;
    if (!detection?.switch) return;
    const preview = this.#relocationPreview(detection.suggested);
    if (!preview) return;
    const from = this.settings.vault_path;
    try {
      persistVaultSettings({ db: this.db, config: this.baseConfig, preview, actor: AUTO_RELOCATE_ACTOR });
    } catch {
      return;
    }
    this.settings = resolveVaultSettings({ db: this.db, config: this.baseConfig });
    this.detectionCache = null;
    this.#recordRelocation({ from, to: this.settings.vault_path, reason: detection.reason, signal: detection.signal, phase: 'startup' });
  }

  /** Passage planifié (verrou du job détenu) : contrôle au plus toutes les `relocationCheckEveryMs`. */
  async #scheduledRelocation() {
    const now = Date.now();
    if (!this.vault || !this.#autoRelocationAllowed() || now - this.lastRelocationCheckAt < this.relocationCheckEveryMs) return false;
    this.lastRelocationCheckAt = now;
    let found;
    try { found = this.#detect(); } catch { return false; }
    this.detectionCache = { at: now, value: found };
    const { detection } = found;
    if (!detection?.switch) return false;
    const preview = this.#relocationPreview(detection.suggested);
    if (!preview) return false;
    const from = this.settings.vault_path;
    try {
      const warning = await this.#switchLocked({ preview, actor: AUTO_RELOCATE_ACTOR });
      this.#recordRelocation({ from, to: this.settings.vault_path, reason: detection.reason, signal: detection.signal, phase: 'scheduled' });
      this.#restartWatcher();
      return !warning;
    } catch {
      // Écriture en cours (VAULT_LOCKED) ou base indisponible : nouvel essai au prochain passage.
      this.lastRelocationCheckAt = 0;
      return false;
    }
  }

  /**
   * Choix explicite d'un vault déclaré dans Obsidian (« Utiliser ce vault »). Le dossier doit figurer dans le
   * registre, exister et contenir `.obsidian` ; l'application passe par le même chemin qu'un enregistrement.
   */
  relocate(rawPath, { actor }) {
    if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 1024) {
      return Promise.reject(Object.assign(httpError(400, 'Vault path required.'), { errors: ['Vault path required.'] }));
    }
    const registry = this.#readRegistry();
    const match = registry.vaults.find((v) => samePath(v.path, rawPath.trim()));
    if (!match || !match.exists || !match.has_obsidian_dir) {
      const message = 'This folder is not a vault declared in Obsidian on this computer (or it cannot be found).';
      return Promise.reject(Object.assign(httpError(400, message), { errors: [message] }));
    }
    const input = { vault_path: match.path };
    if (effectiveMode(this.settings) !== 'filesystem') input.vault_mode = 'filesystem';
    return this.apply(input, { actor });
  }

  /** Registre et relocalisation, pour l'état public (administrateur). */
  #relocationStatus() {
    let found;
    try { found = this.#detectCached(); } catch { found = { registry: { found: false, enabled: true, files: [], vaults: [] }, detection: null }; }
    const { registry, detection } = found;
    const inUse = this.vault?.mode === 'filesystem' ? this.vault.vaultPath : null;
    return {
      auto_relocate: this.settings.auto_relocate !== false,
      auto_relocate_source: this.settings.sources?.auto_relocate || 'server',
      obsidian_registry: {
        enabled: registry.enabled !== false,
        found: registry.found === true,
        path_hint: registry.files?.[0] || null,
        vaults: registry.vaults.map((v) => ({
          path: v.path,
          open: v.open === true,
          exists: v.exists === true,
          has_obsidian_dir: v.has_obsidian_dir === true,
          is_cloud_synced: v.is_cloud_synced === true,
          has_aegis_marker: v.has_aegis_marker === true,
          in_use: Boolean(inUse) && samePath(v.path, inUse),
          last_opened_at: Number.isFinite(v.ts) ? new Date(v.ts).toISOString() : null,
        })),
      },
      relocation: detection
        ? { stale: detection.stale, reason: detection.reason, reasons: detection.reasons, candidates: detection.candidates,
          suggested: detection.suggested, ambiguous: detection.ambiguous }
        : null,
      last_relocation: this.lastRelocation || this.#lastRelocationFromAudit(),
    };
  }

  #lastRelocationFromAudit() {
    try {
      const row = this.db.prepare("SELECT ts, details_json FROM audit_log WHERE action = 'vault_auto_relocate' ORDER BY ts DESC LIMIT 1").get();
      if (!row) return null;
      const d = JSON.parse(row.details_json || '{}');
      return { from: d.from ?? null, to: d.to ?? null, at: row.ts, reason: d.reason ?? null, signal: d.signal ?? null, phase: d.phase ?? null };
    } catch {
      return null;
    }
  }

  /** « Synchroniser maintenant » : base → vault, mémoire technique, sauvegarde Git (Mode 1), intégrité. */
  syncNow({ git = true } = {}) {
    return this.#exclusive(() => this.#runSync({ trigger: 'manual', git }));
  }

  async #runSync({ trigger, git }) {
    const failed = (error) => { this.lastError = `Synchronization failed: ${error || 'unknown error'}`; };
    let late = false; // the answer was given before the end: what comes after is only seen in the state
    const work = () => this.#fullSync({ trigger, git }).catch((err) => { if (late) failed(err?.message); throw err; });
    const out = await this.scheduler.runJob(JOB, { customHandler: work });
    if (out?.skipped) return { status: 'skipped', reason: out.reason, message: 'A synchronization is already in progress.' };
    // Thousands of notes to write take more than the minute of the job. It goes on: saying that it failed would be false.
    if (out?.in_flight) { late = true; this.lastError = this.settings.rest_key_error || null; return { status: 'running', run_id: out.id || null, rows: 0, error: null, details: null }; }
    if (out?.status === 'failed') failed(out.error);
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
      catch (err) { gitResult = { committed: false, files: 0, error: err?.code === 'ENOENT' ? 'git not found on the server' : 'Git backup failed' }; }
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
      notes_refused: (sync.errors || []).slice(0, 20).map(({ id, code }) => ({ id, code })),
      duration_ms: Date.now() - startedAt,
    };
    return { rows: sync.written, degraded: pending > 0 || !integrity.ok || Boolean(gitResult.error) || this.lastFullSync.notes_refused.length > 0, details: this.lastFullSync };
  }

  /** État complet pour la carte « Obsidian » des Paramètres. */
  status() {
    /** @type {Record<string, any>} */
    const vaultStatus = this.vault?.getStatus() ?? {};
    const last = this.db.prepare('SELECT status, started_at, ended_at, rows, error FROM job_runs WHERE job = ? ORDER BY started_at DESC LIMIT 1').get(JOB) || null;
    const spec = this.scheduler?.specs.find((s) => s.name === JOB) || null;
    let watcher;
    if (this.watcher) watcher = this.watcher.status();
    else if (this.vault?.mode === 'rest') watcher = { state: 'not_applicable' };
    else if (!this.settings.watch_changes) watcher = { state: 'disabled' };
    else watcher = { state: 'stopped' };
    return {
      mode: vaultStatus.mode ?? null,
      configured_mode: this.settings.vault_mode,
      path: this.vault?.mode === 'filesystem' ? this.vault.vaultPath : null,
      rest_origin: this.vault?.mode === 'rest' ? safeOrigin(this.vault.restUrl) : null,
      available: vaultStatus.available ?? false,
      folder_missing: Boolean(vaultStatus.missing),
      pending_writes: vaultStatus.pending_writes ?? null,
      integrity: vaultStatus.integrity ?? 'unchecked',
      last_note_written_at: vaultStatus.synced_at ?? null,
      notes_refused: (this.vault?.lastSyncErrors || []).slice(0, 20).map(({ id, code }) => ({ id, code })),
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
      ...this.#relocationStatus(),
    };
  }
}

function safeOrigin(url) {
  try { return new URL(url).origin; } catch { return null; }
}

/** Message d'erreur sans chemin système ni détail interne. */
/** Why Obsidian gave nothing: closed, or open with a key that it refuses. Only what it answered is asked again, so that a computer that is off is not waited for twice. */
async function restProblem(storage) {
  if (storage.unreachable()) return 'Obsidian does not answer: open it, and the notes that wait are written there.';
  const { authenticated, error } = await storage.ping();
  return authenticated ? error || 'Obsidian did not accept the notes.' : 'REST key refused by the Obsidian Local REST API plugin.';
}

function safeMessage(err) {
  if (err?.code === 'VAULT_UNAVAILABLE') return 'vault unavailable';
  if (err?.code === 'VAULT_LOCKED') return 'vault locked';
  if (err?.code === 'VAULT_PATH_ESCAPE') return 'path refused (symbolic link or outside the vault)';
  if (err?.code === 'EACCES' || err?.code === 'EPERM') return 'insufficient permissions';
  return 'vault access error';
}
