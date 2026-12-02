import { loadConfig } from './config.js';
import { Logger } from './logger.js';
import { openDatabase, closeDatabase } from './db/database.js';
import { migrateUp } from './db/migrator.js';
import { seedDatabase } from './db/seed.js';
import { ObsidianVaultClient } from './vault/vaultClient.js';
import { IngestionService } from './ingestion/connectors.js';
import { createLiveAdapters } from './ingestion/live.js';
import { AnalysisPipeline } from './engine/pipeline.js';
import { JobScheduler } from './scheduler/scheduler.js';
import { SecurityManager } from './security/auth.js';
import { generateWeeklyReport } from './engine/weeklyReport.js';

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
  skipSeed = false,
  skipRecovery = false,
}) {
  // 1) Jeu de démonstration si la base est vide
  const companyCount = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  if (companyCount === 0 && !skipSeed) {
    seedDatabase(db, { adminApiKey: config.defaultAdminApiKey });
  }

  // 2) Synchronisation vault, 3) prévisions initiales & rapport hebdo, 4) intégrité
  await vault.syncAllFromDb(db);
  const openFcCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
  if (openFcCount === 0) {
    for (const t of ['AIR.PA', 'MC.PA', 'TTE.PA', 'SU.PA', 'SAN.PA']) {
      await pipeline.runForCompany(t);
    }
  }
  const repCount = db.prepare('SELECT COUNT(*) AS c FROM weekly_reports').get().c;
  if (repCount === 0) {
    await generateWeeklyReport(db, vault, { sourcesHealth: ingestion.getSourcesHealth() });
  }
  await vault.integrityCheck();

  // Reprise automatique de tout job tué en cours avant redémarrage
  if (!skipRecovery) {
    await scheduler.recoverInterruptedJobs();
  }
}

export async function createAppContext(options = {}) {
  const cfg = loadConfig(options.configOverrides || {});
  const logger = new Logger({ silent: Boolean(options.silentLogs) });
  const db = openDatabase(cfg.dbPath);
  logger.setDb(db);

  migrateUp(db);

  const companyCount = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  if (companyCount === 0 && options.skipSeed !== true) {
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
  });
  await vault.ensureStructure();

  const ingestion = new IngestionService({
    db,
    logger,
    enableLiveFetch: cfg.enableLiveFetch,
    // Adaptateurs réseau construits UNIQUEMENT si ENABLE_LIVE_FETCH=true (sinon base locale déterministe)
    liveAdapters: cfg.enableLiveFetch ? createLiveAdapters({ db, config: cfg, fetchImpl: options.fetchImpl || fetch }) : null,
    adapters: options.adapters || {},
  });

  const pipeline = new AnalysisPipeline({
    db,
    vault,
    ingestion,
    logger,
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
    await runBootstrap({ db, vault, pipeline, ingestion, logger, config: cfg, scheduler, skipSeed: options.skipSeed, skipRecovery: options.skipRecovery });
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
    pipeline,
    scheduler,
    security,
    close() {
      scheduler.stop();
      closeDatabase(db);
    },
  };
}
