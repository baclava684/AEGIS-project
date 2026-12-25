#!/usr/bin/env node
/**
 * Script CLI d'alimentation historique live (« npm run backfill »).
 * Exemples :
 *   npm run backfill -- --dry-run
 *   ENABLE_LIVE_FETCH=true npm run backfill -- --sections=quotes,macro,amf
 *   ENABLE_LIVE_FETCH=true npm run backfill -- --tickers=AIR.PA,AAPL --range=5y
 */
import { UsageError, runCommand } from '../src/cli/command.js';
import { loadConfig } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { Logger } from '../src/logger.js';
import { ProviderRegistry } from '../src/ingestion/providerRegistry.js';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { BACKFILL_SECTIONS, runLiveBackfill } from '../src/ingestion/backfill.js';
import { buildDataDiagnostics } from '../src/ingestion/dataDiagnostics.js';

const list = (text) => text?.split(',').map((item) => item.trim()).filter(Boolean) ?? null;
const string = { type: 'string' }; const boolean = { type: 'boolean' };

await runCommand({
  usage: `Usage: npm run backfill -- [--tickers=AIR.PA,MC.PA] [--sections=${BACKFILL_SECTIONS.join(',')}] [--range=5y] [--incremental] [--concurrency=4] [--dry-run | --diagnostics]
Without --tickers: every company of the watch list. Without --sections: all of them.`,
  options: { tickers: string, sections: string, range: string, concurrency: string, incremental: boolean, 'dry-run': boolean, diagnostics: boolean },
}, async (values) => {
  const tickers = list(values.tickers); const sections = list(values.sections) ?? BACKFILL_SECTIONS; const concurrency = values.concurrency === undefined ? null : Number(values.concurrency);
  if (tickers?.length === 0 || !sections.length) throw new UsageError('The list is empty.'); // to the collection, no share means all of them
  const unknown = sections.filter((s) => !BACKFILL_SECTIONS.includes(s));
  if (unknown.length) throw new UsageError(`Unknown section: ${unknown.join(', ')}.`);
  if (values.range && !/^(\d+(d|mo|y)|ytd|max)$/.test(values.range)) throw new UsageError(`Unknown range: ${values.range}. Write 5d, 6mo, 5y, ytd or max.`);
  if (concurrency !== null && !(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 16)) throw new UsageError('Concurrency goes from 1 to 16.');

  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  migrateUp(db);
  const logger = new Logger({ db });

  try {
    if (values.diagnostics) {
      console.log(JSON.stringify(buildDataDiagnostics(db, { ticker: values.tickers || null }), null, 2));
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
        tickers,
        sections,
        range: values.range || '5y',
        incremental: Boolean(values.incremental),
        concurrency,
        dryRun: Boolean(values['dry-run']),
        logger,
      });
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.status === 'error' ? 1 : 0;
    }
  } finally {
    closeDatabase(db);
  }
});
