import { loadConfig } from './config.js';
import { Logger } from './logger.js';
import { openDatabase, closeDatabase } from './db/database.js';
import { migrateUp } from './db/migrator.js';
import { seedDatabase } from './db/seed.js';
import { ObsidianVaultClient } from './vault/vaultClient.js';
import { IngestionService } from './ingestion/connectors.js';
import { AnalysisPipeline } from './engine/pipeline.js';
import { JobScheduler } from './scheduler/scheduler.js';
import { SecurityManager } from './security/auth.js';
import { generateWeeklyReport } from './engine/weeklyReport.js';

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
    db,
    logger,
    engineId: cfg.engineId,
  });
  vault.ensureStructure();

  const ingestion = new IngestionService({
    db,
    logger,
    enableLiveFetch: cfg.enableLiveFetch,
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
  });

  const security = new SecurityManager({
    db,
    sessionSecret: cfg.sessionSecret,
  });

  // Initialisation cohérente si base fraîchement seedée :
  // 1) synchroniser le vault, 2) produire au moins une prévision ouverte & un rapport hebdo vérifié
  if (options.skipBootstrapSync !== true) {
    vault.syncAllFromDb(db);
    const openFcCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
    if (openFcCount === 0) {
      for (const t of ['AIR.PA', 'MC.PA', 'TTE.PA', 'SU.PA', 'SAN.PA']) {
        await pipeline.runForCompany(t);
      }
    }
    const repCount = db.prepare('SELECT COUNT(*) AS c FROM weekly_reports').get().c;
    if (repCount === 0) {
      generateWeeklyReport(db, vault, { sourcesHealth: ingestion.getSourcesHealth() });
    }
    vault.integrityCheck();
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
    pipeline,
    scheduler,
    security,
    close() {
      scheduler.stop();
      closeDatabase(db);
    },
  };
}
