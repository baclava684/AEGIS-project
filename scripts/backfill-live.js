#!/usr/bin/env node
/**
 * Script CLI d'alimentation historique live (« npm run backfill »).
 * Exemples :
 *   npm run backfill -- --dry-run
 *   ENABLE_LIVE_FETCH=true npm run backfill -- --sections=quotes,macro,amf
 *   ENABLE_LIVE_FETCH=true npm run backfill -- --tickers=AIR.PA,AAPL --range=5y
 */
import { loadConfig } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createLogger } from '../src/observability/logger.js';
import { ProviderRegistry } from '../src/ingestion/providerRegistry.js';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { BACKFILL_SECTIONS, runLiveBackfill } from '../src/ingestion/backfill.js';
import { buildDataDiagnostics } from '../src/ingestion/dataDiagnostics.js';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const dryRun = args.includes('--dry-run');
const diagOnly = args.includes('--diagnostics');
const tickersArg = flag('tickers');
const sectionsArg = flag('sections');
const range = flag('range') || '5y';
const incremental = args.includes('--incremental');
const concurrency = flag('concurrency') ? Math.max(1, Math.min(16, Number(flag('concurrency')) || 4)) : null;

const config = loadConfig();
const db = openDatabase(config.dbPath);
migrateUp(db);
const logger = createLogger({ db });

try {
  if (diagOnly) {
    console.log(JSON.stringify(buildDataDiagnostics(db, { ticker: tickersArg || null }), null, 2));
  } else {
    const providerRegistry = new ProviderRegistry({ db, config, logger });
    const liveAdapters = config.enableLiveFetch
      ? createLiveAdapters({ db, config, resolveSecret: (id) => providerRegistry.resolveSecret(id) })
      : null;
    const configuredSources = new Proxy({}, { get: (_t, prop) => (typeof prop === 'string' ? providerRegistry.isSourceEnabled(prop) : true) });
    const ingestion = new IngestionService({
      db,
      logger,
      enableLiveFetch: config.enableLiveFetch,
      liveAdapters,
      configuredSources,
      timezone: config.timezone,
      quoteFetchMode: config.quoteFetchMode,
      quoteOutlierBps: config.quoteOutlierBps,
      quotaReserveRatio: config.quotaReserveRatio,
    });

    const report = await runLiveBackfill({
      db,
      ingestion,
      config,
      tickers: tickersArg ? tickersArg.split(',') : null,
      sections: sectionsArg ? sectionsArg.split(',').map((s) => s.trim()) : BACKFILL_SECTIONS,
      range,
      incremental,
      concurrency,
      dryRun,
      logger,
    });
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.status === 'error' ? 1 : 0;
  }
} finally {
  closeDatabase(db);
}
