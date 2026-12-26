import path from 'node:path';
import { loadConfig, productionConfigErrors, PUBLIC_ADMIN_KEY, ROOT_DIR } from './config.js';
import { Logger } from './logger.js';
import { openDatabase, closeDatabase } from './db/database.js';
import { migrateUp, pendingMigrations, writtenByNewer } from './db/migrator.js';
import { backupDatabase } from './db/backup.js';
import { snapshotBeforeLoss, snapshotDir } from './db/pendingRestore.js';
import { seedDatabase, hashApiKey, initializeLayerWeights, insertInitialAdminKey } from './db/seed.js';
import { countDemoRows, countUnverifiedLegacyRows } from './db/demoData.js';
import { seedDemoShowcase } from './db/demoShowcase.js';
import { initializeRealWorkspace, startBackgroundWork } from './db/realWorkspace.js';
import { syncTechnicalMemory } from './vault/techMemory.js';
import { isVaultTrouble } from './vault/trouble.js';
import { VaultSyncService } from './vault/syncService.js';
import { IngestionService } from './ingestion/connectors.js';
import { createLiveAdapters } from './ingestion/live.js';
import { ProviderRegistry } from './ingestion/providerRegistry.js';
import { createLlmRouter, resolveLlmProviders } from './engine/llm.js';
import { recordLlmCall } from './engine/aiUsage.js';
import { LocalIntelligence } from './ai/service.js';
import { AnalysisPipeline } from './engine/pipeline.js';
import { JobScheduler } from './scheduler/scheduler.js';
import { SecurityManager } from './security/auth.js';
import { generateWeeklyReport } from './engine/weeklyReport.js';
import { QuantResearchEngine } from './engine/research/engine.js';
import { IntelligenceService } from './engine/intelligence/service.js';
import { createDefaultRegistry } from './engine/intelligence/modules.js';
import { openPortfolio } from './paper/engine.js';
import { currentPolicy } from './risk/policy.js';

function seedDemo(db, cfg) {
  seedDatabase(db, { adminApiKey: cfg.defaultAdminApiKey });
  if (cfg.demoShowcase) seedDemoShowcase(db);
}

/**
 * Bootstrap lourd (seed, synchronisation vault, prévisions initiales, rapport
 * hebdo, intégrité, reprise des jobs). Extraite de `createAppContext` afin
 * de pouvoir être exécutée après que le serveur HTTP écoute, sans retarder
 * l'accès à l'application.
 */
export async function runBootstrap({
  db,
  vault,
  pipeline,
  ingestion,
  logger,
  config,
  scheduler,
  providers = null,
  skipSeed = false,
  skipRecovery = false,
  bootstrapSignal = null,
}) {
  // 1) Base vide : jeu de démonstration seulement sur demande explicite (SEED_DEMO_DATA=true, hors
  // production) ; sinon espace réel (liste de suivi déclarée, aucune donnée de marché inventée).
  const companyCount = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  if (companyCount === 0 && !skipSeed) {
    if (config.seedDemoData && config.appEnv !== 'production') seedDemo(db, config);
    else initializeRealWorkspace(db, { adminApiKey: config.defaultAdminApiKey });
  }

  // 2) Synchronisation vault, 3) prévisions initiales & rapport hebdo, 4) intégrité
  let vaultProblem = null;
  try {
    await vault.batch(async () => {
      await vault.syncAllFromDb(db);
      // Mémoire technique (ADR versionnés + fournisseurs d'API, sans secret) — idempotente.
      await syncTechnicalMemory(vault, { rootDir: ROOT_DIR, providers });
      const openFcCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
      if (openFcCount === 0 && config.appEnv !== 'production') {
        const tickers = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 AND EXISTS (SELECT 1 FROM quotes_daily q WHERE q.ticker = companies.ticker) ORDER BY ticker LIMIT 5').all();
        for (const { ticker } of tickers) {
          try { await pipeline.runForCompany(ticker); } catch (err) {
            // One stock without a usable price (a computer whose clock is late, for example) must not prevent AEGIS from starting.
            if (isVaultTrouble(err) || err?.statusCode !== 422) throw err;
            logger?.warn(`No first forecast for ${ticker}`, { job: 'bootstrap', errorClass: 'transient', context: { ticker, error: err.message } });
          }
        }
      }
      const repCount = db.prepare('SELECT COUNT(*) AS c FROM weekly_reports').get().c;
      const actualCompanies = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
      // Pas de rapport sur une base réelle encore sans cours : il serait vide (généré en fin de première collecte).
      const quoteCount = db.prepare('SELECT COUNT(*) AS c FROM quotes_daily').get().c;
      if (repCount === 0 && config.appEnv !== 'production' && actualCompanies > 0 && quoteCount > 0) {
        await generateWeeklyReport(db, vault, { sourcesHealth: ingestion.getSourcesHealth(), timezone: config.timezone });
      }
      // Cartes de contenu à jour des prévisions et du rapport produits ci-dessus (sans réécriture si inchangées).
      await vault.buildNavigation();
      await vault.integrityCheck();
    }, { signal: bootstrapSignal, exclusive: true });
  } catch (err) {
    if (!isVaultTrouble(err)) throw err;
    // Le vault est une projection de la base : verrouillé par un arrêt brutal, déplacé ou en lecture seule, il ne doit
    // pas rendre l'application inutilisable. L'état le signale et la synchronisation est retentée (`server.js`).
    vaultProblem = err.code;
    logger?.warn('Vault not synchronized at startup: automatic retry', { job: 'bootstrap', errorClass: 'transient', context: { code: err.code } });
  }

  // Reprise automatique de tout job tué en cours avant redémarrage
  if (!skipRecovery) {
    // Les verrous sont libérés avant l'ouverture ; relancer une longue collecte interrompue se fait ensuite, en arrière-plan.
    await scheduler.recoverInterruptedJobs({ background: true });
  }
  return { vaultProblem };
}

/** An update changes the structure of the database: a backup first. Without room for it, the update goes on, since each migration is undone if it fails. */
async function backupBeforeUpdate(db, cfg, logger) {
  const pending = pendingMigrations(db);
  if (!pending.length || cfg.dbPath === ':memory:') return;
  try {
    const { path: file, bytes } = await backupDatabase(db, snapshotDir(cfg));
    logger.info('Database backed up before the update', { job: 'startup', context: { file: path.basename(file), bytes, migrations: pending.length } });
  } catch (err) {
    logger.warn('No backup before the update of the database', { job: 'startup', errorClass: 'transient', context: { error: err.code || err.message, migrations: pending.length } });
  }
}

/** A database that was emptied starts like a new one: without a word, the user would only see that everything is gone. One that a newer version used is said to be so. */
function warnAboutDatabase(db, cfg, logger) {
  const saved = snapshotBeforeLoss(cfg, db);
  if (writtenByNewer(db)) logger.warn('The database was used by a newer version of AEGIS: update this one', { job: 'startup', errorClass: 'permanent', context: { version: cfg.version } });
  if (saved) logger.warn('A backup holds much more data than the database', { job: 'startup', errorClass: 'permanent', context: { backup: saved.name } });
}

export async function createAppContext(options = {}) {
  const cfg = loadConfig(options.configOverrides || {});
  const configErrors = productionConfigErrors(cfg);
  if (configErrors.length) throw new Error(`Production configuration refused: ${configErrors.join(' ')}`);
  const logger = new Logger({ silent: Boolean(options.silentLogs) });
  // Étapes réelles du démarrage, pour l'écran de lancement : chaque appel suit le travail terminé, jamais avant.
  const phase = options.onPhase || (() => {});
  const db = openDatabase(cfg.dbPath);
  logger.setDb(db);

  try {
  await backupBeforeUpdate(db, cfg, logger);
  const applied = migrateUp(db);
  warnAboutDatabase(db, cfg, logger);
  phase('database', { migrations_applied: applied.length });

  const companyCount = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  if (cfg.appEnv === 'production') {
    const demoCount = countDemoRows(db);
    const unverifiedLegacyCount = countUnverifiedLegacyRows(db);
    const unsafeKey = db.prepare('SELECT id FROM api_keys WHERE key_hash = ? AND active = 1').get(hashApiKey(PUBLIC_ADMIN_KEY));
    if (demoCount || unverifiedLegacyCount || unsafeKey) {
      throw new Error('Production refused: demo database, historical provenance to verify, or development administrator key still active. Use a verified real database, and replace the development key with npm run admin:key.');
    }
    initializeLayerWeights(db);
    // Initialisation unique : ne jamais réactiver ni recréer une clé après révocation.
    if (db.prepare('SELECT COUNT(*) AS c FROM api_keys').get().c === 0) insertInitialAdminKey(db, cfg.defaultAdminApiKey);
  } else if (companyCount === 0 && options.skipSeed !== true) {
    if (cfg.seedDemoData) seedDemo(db, cfg);
    else initializeRealWorkspace(db, { adminApiKey: cfg.defaultAdminApiKey });
  }
  if (cfg.appEnv === 'production' && companyCount === 0 && options.skipSeed !== true) {
    initializeRealWorkspace(db, { adminApiKey: cfg.defaultAdminApiKey });
  }

  // Réglages du vault : enregistrés dans l'application (Paramètres → Obsidian) > .env > défaut (src/vault/settings.js).
  const vaultSync = new VaultSyncService({ db, config: cfg, logger, rootDir: ROOT_DIR, ...(options.vaultWatchDebounceMs ? { watchDebounceMs: options.vaultWatchDebounceMs } : {}) });
  const vault = vaultSync.createVaultClient({
    db,
    logger,
    engineId: cfg.engineId,
    timezone: cfg.timezone,
  });
  await vaultSync.ensureStartupStructure(vault);
  phase('memory', { mode: vault.getStatus().mode });

  // Registre fournisseurs : activation admin et clés chiffrées relues à chaque usage (migration 015).
  const providers = new ProviderRegistry({ db, config: cfg, logger, fetchImpl: options.fetchImpl || fetch });
  const resolveSecret = (id) => providers.resolveSecret(id);
  // Getters : une désactivation ou une nouvelle clé dans l'admin s'applique sans redémarrage.
  const staticSources = {
    political_hatvp: Boolean(cfg.enablePoliticalFetch),
    political_house_clerk: Boolean(cfg.enablePoliticalFetch),
    quotes_primary: Boolean(cfg.quotesPrimaryUrl), quotes_fallback: Boolean(cfg.quotesFallbackUrl || cfg.yahooChartUrls?.length),
    news_rss_1: Boolean(cfg.newsRssUrls[0]), news_rss_2: Boolean(cfg.newsRssUrls[1]), news_rss_3: Boolean(cfg.newsRssUrls[2]),
    news_rss_4: Boolean(cfg.newsRssUrls[3]), news_rss_5: Boolean(cfg.newsRssUrls[4]),
    dividends_feed: Boolean(cfg.dividendsFeedUrl), dividends_yahoo: Boolean(cfg.quotesFallbackUrl || cfg.yahooChartUrls?.length),
    quotes_history: true, fundamentals_dila: Boolean(cfg.amfInfoFinanciereUrl), fundamentals_esef: true, universe_paris: Boolean(cfg.enableUniverse), macro_series: true, reference_identifiers: true, news_gdelt: Boolean(cfg.enableGdelt),
    regulatory_amf: Boolean(cfg.amfInfoFinanciereUrl),
    // Change de référence BCE (EXR, source primaire) puis Frankfurter (repli) ; `macro_ecb` = séries BCE (taux, HICP).
    macro_ecb_fx: Boolean(cfg.ecbDataApiUrl),
    macro_frankfurter: Boolean(cfg.frankfurterBaseUrl),
    macro_ecb: Boolean(cfg.ecbDataApiBase),
    macro_us_treasury: Boolean(cfg.usTreasuryCsvBase),
    macro_fred: Boolean(cfg.fredCsvBase),
    macro_eurostat: Boolean(cfg.eurostatApiBase),
    macro_global: true,
    macro_eia: Boolean(cfg.eiaApiKey),
    quotes_polygon: Boolean(cfg.polygonApiKey),
    amf_bdif: Boolean(cfg.amfBdifApiBase),
  };
  const defaultConfiguredSources = {};
  // Chaque source : valeur de configuration (remplaçable à chaud, ex. opt-in HATVP) ET activation admin.
  const defineSource = (name, initial) => {
    let configured = initial;
    Object.defineProperty(defaultConfiguredSources, name, {
      enumerable: true,
      get: () => Boolean(typeof configured === 'function' ? configured() : configured) && providers.isSourceEnabled(name),
      set: (value) => { configured = Boolean(value); },
    });
  };
  for (const [name, configured] of Object.entries(staticSources)) defineSource(name, configured);
  defineSource('quotes_fmp', () => Boolean(resolveSecret('fmp')));
  // Cours à clé gratuite : actifs seulement quand une clé existe (aucune requête sinon).
  defineSource('quotes_tiingo', () => Boolean(resolveSecret('tiingo')));
  defineSource('quotes_eodhd', () => Boolean(resolveSecret('eodhd')));
  defineSource('quotes_alpha_vantage', () => Boolean(resolveSecret('alpha_vantage')));
  defineSource('quotes_finnhub', () => Boolean(resolveSecret('finnhub')));
  defineSource('quotes_twelve_data', () => Boolean(resolveSecret('twelve_data')));
  // Flux de résultats sous licence prioritaire ; sinon FMP, soumis à son activation et à sa clé.
  defineSource('earnings_feed', () => Boolean(cfg.earningsFeedUrl) || Boolean(resolveSecret('fmp')));
  // SEC EDGAR exige un contact réel (User-Agent) : sans SEC_CONTACT_EMAIL, source en attente (désactivée), pas en panne.
  defineSource('insider_edgar', () => Boolean(cfg.secContactEmail));
  // Second uses of the same keys. Without them, these sources would wait for ever for an answer to a request that is never sent, and AEGIS would never say that all is well.
  defineSource('sec_companyfacts', () => Boolean(cfg.secContactEmail));
  defineSource('dividends_twelve_data', () => Boolean(resolveSecret('twelve_data')));
  defineSource('earnings_alpha_vantage', () => Boolean(resolveSecret('alpha_vantage')));
  for (const name of ['earnings_finnhub', 'news_finnhub']) defineSource(name, () => Boolean(resolveSecret('finnhub')));

  const ingestion = new IngestionService({
    db,
    logger,
    enableLiveFetch: cfg.enableLiveFetch,
    timezone: cfg.timezone,
    configuredSources: options.configuredSources || defaultConfiguredSources,
    // Adaptateurs réseau construits UNIQUEMENT si ENABLE_LIVE_FETCH=true (sinon base locale déterministe)
    liveAdapters: cfg.enableLiveFetch ? createLiveAdapters({ db, config: cfg, fetchImpl: options.fetchImpl || fetch, resolveSecret }) : null,
    adapters: options.adapters || {},
    quoteFetchMode: cfg.quoteFetchMode,
    quoteOutlierBps: cfg.quoteOutlierBps,
    quotaReserveRatio: cfg.quotaReserveRatio,
  });

  phase('sources', { configured: Object.values(options.configuredSources || defaultConfiguredSources).filter(Boolean).length, live: cfg.enableLiveFetch });

  // Dernier contact réel de chaque source, restauré depuis l'historique des jobs (redémarrage).
  if (cfg.enableLiveFetch) ingestion.restoreSourceState();

  // Moteur LLM multi-fournisseurs : enrichissement des 7 couches d'analyse.
  // Construit dès que ENABLE_LLM=true ; les fournisseurs keyless répondent sans clé,
  // les autres s'activent dès que leur clé est fournie dans l'environnement.
  const llm = cfg.enableLlm
    ? createLlmRouter({
      providers: resolveLlmProviders(cfg),
      fetchImpl: options.fetchImpl || fetch,
      timeoutMs: cfg.llmTimeoutMs,
      logger,
      // Journal d'usage LLM (migration 031) : métadonnées d'appel uniquement, best-effort.
      usageRecorder: (entry) => recordLlmCall(db, entry),
    })
    : null;

  const pipeline = new AnalysisPipeline({
    db,
    vault,
    ingestion,
    logger,
    llm,
    timezone: cfg.timezone,
    directionalSignalValidated: cfg.directionalSignalValidated,
  });

  const research = new QuantResearchEngine({ db, logger });
  // Décisions, régime et étude de validation : calcul dans un fil séparé, connexion en lecture seule.
  const intelligence = new IntelligenceService({ db, dbPath: cfg.dbPath });
  // Model on this computer and search index. It receives neither the pipeline nor the risk engine: a generated text cannot change a forecast or an order.
  const localIntelligence = new LocalIntelligence({ db, vault, config: cfg, logger, fetchImpl: options.fetchImpl, provider: options.localAiProvider });
  phase('analysis', { modules: createDefaultRegistry().list().length });
  const scheduler = new JobScheduler({
    db,
    vault,
    ingestion,
    pipeline,
    research,
    intelligence,
    extraJobs: localIntelligence.jobs(),
    researchAutoRun: cfg.enableResearchAutoRun,
    production: cfg.appEnv === 'production',
    alertsAllowDemoOwner: cfg.requireAuthForWrites === false,
    config: cfg,
    fetchImpl: options.fetchImpl || fetch,
    logger,
    backoffMs: options.backoffMs || [2000, 8000, 30000],
    discord: {
      botToken: cfg.discordBotToken,
      exportPath: cfg.discordExportPath,
      apiBase: cfg.discordApiBase,
    },
    timezone: cfg.timezone,
    ...(options.schedulerSpecs ? { specs: options.schedulerSpecs } : {}),
  });

  // Intervalle et activation de `vault_sync` selon les réglages, avant le démarrage du scheduler.
  vaultSync.attach({ vault, scheduler, providers });

  const security = new SecurityManager({
    db,
    sessionSecret: cfg.sessionSecret,
    sessionTtlMs: cfg.sessionTtlMs,
    cookieSecure: cfg.cookieSecure,
  });

  const portfolio = openPortfolio(db);
  phase('risk', { policy_version: currentPolicy(db).version, portfolio: Boolean(portfolio), protection: portfolio?.protection ?? null });

  // Initialisation cohérente si base fraîchement seedée : bootstrap lourd
  if (options.skipBootstrapSync !== true) {
    await runBootstrap({ db, vault, pipeline, ingestion, logger, config: cfg, scheduler, providers, skipSeed: options.skipSeed, skipRecovery: options.skipRecovery });
  }

  if (options.startScheduler !== false && cfg.enableScheduler) {
    scheduler.start();
    vaultSync.start();
    setImmediate(() => { startBackgroundWork({ db, scheduler, config: cfg, logger }); });
  }

  return {
    config: cfg,
    logger,
    db,
    vault,
    ingestion,
    llm,
    pipeline,
    scheduler,
    security,
    research,
    intelligence,
    localIntelligence,
    providers,
    vaultSync,
    close() {
      scheduler.stop();
      vaultSync.close().catch(() => {});
      localIntelligence.close();
      closeDatabase(db);
    },
  };
  } catch (err) {
    closeDatabase(db);
    throw err;
  }
}
