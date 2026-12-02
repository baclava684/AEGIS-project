import { loadConfig, productionConfigErrors } from './config.js';
import { Logger } from './logger.js';
import { openDatabase, closeDatabase } from './db/database.js';
import { migrateUp } from './db/migrator.js';
import { seedDatabase, hashApiKey, initializeLayerWeights } from './db/seed.js';
import { countDemoRows, countUnverifiedLegacyRows } from './db/demoData.js';
import { ObsidianVaultClient } from './vault/vaultClient.js';
import { IngestionService } from './ingestion/connectors.js';
import { createLiveAdapters } from './ingestion/live.js';
import { createLlmRouter, resolveLlmProviders } from './engine/llm.js';
import { AnalysisPipeline } from './engine/pipeline.js';
import { JobScheduler } from './scheduler/scheduler.js';
import { SecurityManager } from './security/auth.js';
import { generateWeeklyReport } from './engine/weeklyReport.js';

export async function createAppContext(options = {}) {
  const cfg = loadConfig(options.configOverrides || {});
  const configErrors = productionConfigErrors(cfg);
  if (configErrors.length) throw new Error(`Configuration production refusée : ${configErrors.join(' ')}`);
  const logger = new Logger({ silent: Boolean(options.silentLogs) });
  const db = openDatabase(cfg.dbPath);
  logger.setDb(db);

  try {
  migrateUp(db);

  const companyCount = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  if (cfg.appEnv === 'production') {
    const demoCount = countDemoRows(db);
    const unverifiedLegacyCount = countUnverifiedLegacyRows(db);
    const unsafeKey = db.prepare('SELECT id FROM api_keys WHERE key_hash = ? AND active = 1').get(hashApiKey('mrd_dev_admin_key_replace_in_prod'));
    if (demoCount || unverifiedLegacyCount || unsafeKey) {
      throw new Error('Production refusée : base de démonstration, provenance historique à vérifier ou clé administrateur de développement encore active. Utiliser une base réelle vérifiée et révoquer la clé de développement.');
    }
    initializeLayerWeights(db);
    // Initialisation unique : ne jamais réactiver ni recréer une clé après révocation.
    if (db.prepare('SELECT COUNT(*) AS c FROM api_keys').get().c === 0) {
      db.prepare('INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES (?, ?, ?, ?, 1, ?)')
        .run('key_default_admin', 'Administrateur initial', hashApiKey(cfg.defaultAdminApiKey), JSON.stringify(['admin:jobs']), new Date().toISOString());
    }
  } else if (companyCount === 0 && options.skipSeed !== true) {
    seedDatabase(db, { adminApiKey: cfg.defaultAdminApiKey });
  }

  const vault = new ObsidianVaultClient({
    vaultPath: cfg.vaultPath,
    backupDir: cfg.vaultBackupDir,
    restUrl: cfg.obsidianRestUrl,
    restKey: cfg.obsidianRestKey,
    vaultMode: cfg.vaultMode,
    restTimeoutMs: cfg.obsidianRestTimeoutMs,
    restTlsVerify: cfg.obsidianRestTlsVerify,
    db,
    logger,
    engineId: cfg.engineId,
    timezone: cfg.timezone,
  });
  await vault.ensureStructure();

  const ingestion = new IngestionService({
    db,
    logger,
    enableLiveFetch: cfg.enableLiveFetch,
    timezone: cfg.timezone,
    configuredSources: {
      quotes_primary: Boolean(cfg.quotesPrimaryUrl), quotes_fallback: Boolean(cfg.quotesFallbackUrl),
      news_rss_1: Boolean(cfg.newsRssUrls[0]), news_rss_2: Boolean(cfg.newsRssUrls[1]), news_rss_3: Boolean(cfg.newsRssUrls[2]),
      dividends_feed: Boolean(cfg.dividendsFeedUrl), earnings_feed: Boolean(cfg.earningsFeedUrl),
    },
    // Adaptateurs réseau construits UNIQUEMENT si ENABLE_LIVE_FETCH=true (sinon base locale déterministe)
    liveAdapters: cfg.enableLiveFetch ? createLiveAdapters({ db, config: cfg, fetchImpl: options.fetchImpl || fetch }) : null,
    adapters: options.adapters || {},
  });

  // Moteur LLM multi-fournisseurs : enrichissement des 7 couches d'analyse.
  // Construit dès que ENABLE_LLM=true ; les fournisseurs keyless répondent sans clé,
  // les autres s'activent dès que leur clé est fournie dans l'environnement.
  const llm = cfg.enableLlm
    ? createLlmRouter({
      providers: resolveLlmProviders(cfg),
      fetchImpl: options.fetchImpl || fetch,
      timeoutMs: cfg.llmTimeoutMs,
      logger,
    })
    : null;

  const pipeline = new AnalysisPipeline({
    db,
    vault,
    ingestion,
    logger,
    llm,
    timezone: cfg.timezone,
  });

  const scheduler = new JobScheduler({
    db,
    vault,
    ingestion,
    pipeline,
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

  const security = new SecurityManager({
    db,
    sessionSecret: cfg.sessionSecret,
    sessionTtlMs: cfg.sessionTtlMs,
    cookieSecure: cfg.cookieSecure,
  });

  // Initialisation cohérente si base fraîchement seedée :
  // 1) synchroniser le vault, 2) produire au moins une prévision ouverte & un rapport hebdo vérifié
  if (options.skipBootstrapSync !== true) {
    await vault.syncAllFromDb(db);
    const openFcCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
    if (openFcCount === 0 && cfg.appEnv !== 'production') {
      const tickers = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 AND EXISTS (SELECT 1 FROM quotes_daily q WHERE q.ticker = companies.ticker) ORDER BY ticker LIMIT 5').all();
      for (const { ticker } of tickers) await pipeline.runForCompany(ticker);
    }
    const repCount = db.prepare('SELECT COUNT(*) AS c FROM weekly_reports').get().c;
    const actualCompanies = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
    if (repCount === 0 && cfg.appEnv !== 'production' && actualCompanies > 0) {
      await generateWeeklyReport(db, vault, { sourcesHealth: ingestion.getSourcesHealth(), timezone: cfg.timezone });
    }
    await vault.integrityCheck();
  }

  // Reprise automatique de tout job tué en cours avant redémarrage
  if (options.skipRecovery !== true) {
    await scheduler.recoverInterruptedJobs();
  }

  if (options.startScheduler !== false && cfg.enableScheduler) {
    scheduler.start();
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
    close() {
      scheduler.stop();
      closeDatabase(db);
    },
  };
  } catch (err) {
    closeDatabase(db);
    throw err;
  }
}
