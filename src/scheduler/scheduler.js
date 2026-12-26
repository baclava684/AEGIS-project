import { processPortfolio } from '../paper/engine.js';
import { isDemoSnapshot } from '../db/demoData.js';
import { runWalkForwardValidation } from '../engine/walkForward.js';
import { evaluateAlerts, recordJobHealthEvents } from '../engine/alerts.js';
import { dispatchAlertWebhooks } from '../engine/alertNotify.js';
import crypto from 'node:crypto';
import { installJobWriteFence, runWithJobLease } from './writeFence.js';
import fs from 'node:fs';
import path from 'node:path';
import { backupDatabase, compressBackups, pruneBackups, verifyRestoreAside } from '../db/backup.js';
import { readPendingRestore } from '../db/pendingRestore.js';
import { newCorrelationId } from '../logger.js';
import { resolveForecast, recalibrateWeights, computeCalibrationScorecard } from '../engine/learning.js';
import { generateWeeklyReport } from '../engine/weeklyReport.js';
import { attestableFrom, expectedClosingDate, findClosingQuote, marketDate, hasVerifiedClose, hasVerifiedOutcome } from '../engine/marketQuotes.js';
import { pricesNeeded } from '../engine/research/engine.js';
import { ingestDiscordExport, pollDiscordBot, resolveDueDiscordForecasts } from '../engine/discordSync.js';
import { nextRunAt, describeSchedule } from './calendar.js';
import { degradedReasons } from './jobReasons.js';
import { hasFixedTime, sameWork } from './catchUp.js';
import { driveMessage, isDriveFull, saysDriveFull } from '../db/driveRoom.js';
import { stoppedFollowed } from '../engine/stoppedStocks.js';
import { rollBack } from '../db/transaction.js';

function safeJobError(err) {
  if (err?.code === 'JOB_TIMEOUT') return 'Job timeout exceeded; still running, lock kept.';
  if (isDriveFull(err)) return driveMessage(err);
  const safeCodes = new Set(['VAULT_LOCKED', 'VAULT_UNAVAILABLE', 'VAULT_DUPLICATE_ID', 'VAULT_FILENAME_COLLISION', 'VAULT_HUMAN_BLOCK_INVALID', 'VAULT_PATH_ESCAPE', 'ERR_SQLITE_ERROR']);
  const code = safeCodes.has(err?.code) ? ` (${err.code})` : '';
  return `Job failed${code}; sensitive details hidden.`;
}

/** The demo is a fixed snapshot: these jobs would replace it with refusals, since the engines never use demo prices. */
const DEMO_SKIPPED = Object.freeze({ rows: 0, details: { skipped: 'demo_snapshot' } });

export const JOB_SPECS = [
  { name: 'ingest_quotes', schedule: { everyMs: 60_000, days: [1, 2, 3, 4, 5], from: '09:00', to: '17:35' }, timeoutMs: 60_000, window: '09:00-17:35 CET business days', retries: 3 },
  { name: 'ingest_news', schedule: { everyMs: 15 * 60_000 }, timeoutMs: 60_000, window: '24/7', retries: 3 },
  { name: 'ingest_dividends', schedule: { dailyAt: '06:10' }, timeoutMs: 15 * 60_000, window: '06:10 CET', retries: 3 },
  { name: 'ingest_earnings', schedule: { dailyAt: '06:20' }, timeoutMs: 120_000, window: '06:20 CET', retries: 3 },
  { name: 'ingest_political', schedule: { weeklyAt: { weekday: 1, at: '06:40' } }, timeoutMs: 60_000, window: 'Monday 06:40', retries: 2 },
  { name: 'ingest_insider', schedule: { dailyAt: '06:30' }, timeoutMs: 180_000, window: '06:30 CET', retries: 3 },
  { name: 'ingest_regulatory', schedule: { everyMs: 60 * 60_000, from: '06:00', to: '22:00' }, timeoutMs: 120_000, window: '06:00-22:00 CET, hourly', retries: 2 },
  { name: 'ingest_universe', schedule: { weeklyAt: { weekday: 6, at: '06:30' } }, timeoutMs: 15 * 60_000, window: 'Saturday 06:30', retries: 1 },
  { name: 'model_validation', schedule: { weeklyAt: { weekday: 0, at: '19:40' } }, timeoutMs: 45 * 60_000, window: 'Sunday 19:40', retries: 1 },
  { name: 'forecast_daily', schedule: { dailyAt: '19:05', days: [1, 2, 3, 4, 5] }, timeoutMs: 30 * 60_000, window: '19:05 CET business days (after close and history)', retries: 1 },
  { name: 'ingest_quote_history', schedule: { dailyAt: '18:45' }, timeoutMs: 15 * 60_000, window: '18:45 CET (after close + 1 h)', retries: 2 },
  { name: 'ingest_fundamentals', schedule: { dailyAt: '07:10' }, timeoutMs: 20 * 60_000, window: '07:10 CET', retries: 2 },
  { name: 'ingest_macro_series', schedule: { everyMs: 6 * 60 * 60_000 }, timeoutMs: 15 * 60_000, window: '24/7, every 6 h', retries: 2 },
  { name: 'ingest_reference', schedule: { weeklyAt: { weekday: 0, at: '05:10' } }, timeoutMs: 20 * 60_000, window: 'Sunday 05:10', retries: 2 },
  { name: 'ingest_news_gdelt', schedule: { everyMs: 60 * 60_000, from: '06:00', to: '23:00' }, timeoutMs: 10 * 60_000, window: '06:00-23:00 CET, hourly', retries: 1 },
  { name: 'ingest_macro', schedule: { everyMs: 30 * 60_000 }, timeoutMs: 120_000, window: '24/7', retries: 3 },
  { name: 'discord_ingest', schedule: { everyMs: 30 * 60_000, from: '07:00', to: '23:00' }, timeoutMs: 90_000, window: '07:00-23:00 CET', retries: 2 },
  { name: 'forecast_run', schedule: { weeklyAt: { weekday: 0, at: '18:00' } }, timeoutMs: 15 * 60_000, window: 'Sunday 18:00 CET', retries: 2 },
  { name: 'llm_analyze', schedule: { everyMs: 15 * 60_000, days: [1, 2, 3, 4, 5], from: '09:00', to: '17:35' }, timeoutMs: 20 * 60_000, window: '09:00-17:35 CET business days', retries: 2 },
  // After the collection of the closes, and before the forecasts of the day, which are calibrated on the resolved ones.
  { name: 'resolve_forecasts', schedule: { dailyAt: '19:00' }, timeoutMs: 5 * 60_000, window: '19:00 CET (after close and history)', retries: 3 },
  { name: 'score_and_learn', schedule: { weeklyAt: { weekday: 1, at: '05:30' } }, timeoutMs: 10 * 60_000, window: 'Monday 05:30 CET', retries: 2 },
  { name: 'weekly_report', schedule: { weeklyAt: { weekday: 1, at: '07:00' } }, timeoutMs: 10 * 60_000, window: 'Monday 07:00 CET', retries: 1 },
  { name: 'vault_sync', schedule: { everyMs: 5 * 60_000 }, timeoutMs: 60_000, window: '5 min + event-driven', retries: 3 },
  { name: 'vault_backup', schedule: { dailyAt: '03:00' }, timeoutMs: 5 * 60_000, window: '03:00 CET', retries: 2 },
  { name: 'integrity_check', schedule: { weeklyAt: { weekday: 0, at: '04:00' } }, timeoutMs: 10 * 60_000, window: 'Sunday 04:00 CET', retries: 1 },
  { name: 'healthcheck', schedule: { everyMs: 60_000 }, timeoutMs: 5_000, window: '1 min', retries: 1 },
  // Alertes de marché : après les cours, sur les seules observations locales éligibles (idempotent).
  // Portefeuille SIMULÉ puis décisions : après la collecte de l'historique du jour (18:45). Aucun ordre n'est créé seul.
  { name: 'paper_process', schedule: { dailyAt: '19:20', days: [1, 2, 3, 4, 5] }, timeoutMs: 120_000, window: '19:20 CET business days (simulation)', retries: 2 },
  { name: 'intelligence_refresh', schedule: { dailyAt: '19:35', days: [1, 2, 3, 4, 5] }, timeoutMs: 5 * 60_000, window: '19:35 CET business days', retries: 1 },
  { name: 'strategy_validation', schedule: { weeklyAt: { weekday: 0, at: '20:40' } }, timeoutMs: 15 * 60_000, window: 'Sunday 20:40', retries: 1 },
  // Well after the collection of the closes (18:45) and of the publications (until 22:00): otherwise an alert on the session of a Friday arrives on Monday. A few milliseconds each time.
  { name: 'evaluate_alerts', schedule: { everyMs: 5 * 60_000, from: '07:00', to: '23:00' }, timeoutMs: 30_000, window: '07:00-23:00 CET, every 5 min', retries: 2 },
];

/** Beyond this delay, a timer did not fire late because AEGIS was busy: the computer was asleep. */
const LATE_MS = 5 * 60_000;

/** Job de recherche autonome volontairement séparé et désactivé par défaut. */
export const RESEARCH_JOB_SPEC = {
  name: 'research_discovery',
  schedule: { weeklyAt: { weekday: 0, at: '22:00' } },
  timeoutMs: 15 * 60_000,
  window: 'Sunday 22:00 (TIMEZONE time zone, opt-in)',
  retries: 1,
};

export class JobScheduler {
  constructor({ db, vault, ingestion, pipeline, logger, backoffMs = [2000, 8000, 30000], discord = {}, timezone = 'Europe/Paris', specs = JOB_SPECS, research = null, intelligence = null, researchAutoRun = false, production = false, alertsAllowDemoOwner = false, config = null, fetchImpl = fetch, extraJobs = [] }) {
    this.db = db;
    installJobWriteFence(db);
    this.vault = vault;
    this.ingestion = ingestion;
    this.pipeline = pipeline;
    this.logger = logger;
    this.backoffMs = backoffMs;
    this.discord = discord;
    this.timezone = timezone;
    this.research = research;
    this.intelligence = intelligence;
    this.researchAutoRun = researchAutoRun === true;
    // Règles « local-demo » évaluées seulement si l'instance est explicitement en démonstration.
    this.alertsAllowDemoOwner = alertsAllowDemoOwner === true;
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.production = production === true;
    this.specs = this.researchAutoRun && !specs.some((spec) => spec.name === RESEARCH_JOB_SPEC.name)
      ? [...specs, RESEARCH_JOB_SPEC]
      : specs;
    // Opt-in jobs brought by a module (`src/ai/service.js`): absent from the list, and not only paused, while it is turned off.
    if (extraJobs.length) this.specs = [...this.specs, ...extraJobs.map((job) => job.spec)];
    this.ownerId = `worker_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;
    this.timers = [];
    // Minuterie armée par job : permet de replanifier un job à chaud (`setJobSchedule`).
    this.armedTimers = new Map();
    /** Collection under way, step by step (`runInitialLoad`). */
    this.sequence = null;
    /** Called when the computer wakes up after the time of a daily or weekly job (`startBackgroundWork`). */
    this.onMissed = null;
    this.clock = null;
    this.lastCheck = 0;
    /** Runs found cut whose lease still held, looked at again once it has ended: `#checkClock`. */
    this.leftBehind = { ids: new Set(), until: Infinity };
    this.activeJobs = new Set();
    this.activeHandlers = new Set();
    this.nextRuns = {};
    this.running = false;
    this.handlers = { ...this.#buildHandlers(), ...Object.fromEntries(extraJobs.map((job) => [job.spec.name, job.run])) };
  }

  #buildHandlers() {
    return {
      ingest_quotes: async () => {
        const tickers = this.db.prepare('SELECT ticker FROM companies WHERE watchlist = 1').all().map((r) => r.ticker);
        let rows = 0;
        let degraded = false;
        const failed = [];
        const down = new Set(); let disputed = 0; // why a collection that brought every price is still incomplete
        // Par paquets de 4 en parallèle : une source principale indisponible (délai par titre) ne doit pas
        // faire dépasser le délai du job à toute la liste.
        for (let i = 0; i < tickers.length; i += 4) {
          const results = await Promise.allSettled(tickers.slice(i, i + 4).map((t) => this.ingestion.fetchQuote(t)));
          results.forEach((res, k) => {
            if (res.status === 'rejected') { degraded = true; failed.push(tickers[i + k]); return; }
            if (res.value.degraded) degraded = true;
            for (const source of res.value.sourcesDown || []) down.add(source);
            if (res.value.consensus?.status === 'disputed') disputed += 1;
            rows += 1;
          });
        }
        if (failed.length === tickers.length && tickers.length) throw new Error('No price obtained (all sources failed).');
        return { rows, degraded, details: { failed_tickers: failed, sources_down: [...down], disputed } };
      },
      ingest_news: async () => {
        const res = await this.ingestion.fetchNews();
        const persisted = this.ingestion.persistNews(res.items);
        return { rows: persisted, degraded: res.degraded, details: { fetched: res.items.length, sources_down: res.sourcesDown, sources_incomplete: res.sourcesIncomplete } };
      },
      ingest_dividends: async () => {
        const result = await this.ingestion.fetchDividends();
        const persisted = this.ingestion.persistDividends(result.items);
        return { rows: persisted, degraded: result.degraded, details: { fetched: result.items.length, sources_down: result.sourcesDown, sources_incomplete: result.sourcesIncomplete } };
      },
      ingest_earnings: async () => {
        const result = await this.ingestion.fetchEarnings();
        const persisted = this.ingestion.persistEarnings(result.items);
        return { rows: persisted, degraded: result.degraded, details: { fetched: result.items.length, sources_down: result.sourcesDown } };
      },
      ingest_political: async () => {
        const result = await this.ingestion.fetchPolitical();
        const rows = this.ingestion.persistPolitical(result.items, { catalogSnapshot: result.snapshot_complete === true });
        let houseRows = 0;
        let houseDegraded = false;
        const houseDown = [];
        if (typeof this.ingestion.fetchHouseClerk === 'function' && this.ingestion.enableLiveFetch) {
          const hc = await this.ingestion.fetchHouseClerk();
          if (hc.items?.length) houseRows = this.ingestion.persistPolitical(hc.items);
          houseDegraded = Boolean(hc.degraded);
          if (hc.sourcesDown?.length) houseDown.push(...hc.sourcesDown);
        }
        return {
          rows: rows + houseRows,
          degraded: Boolean(result.degraded || houseDegraded),
          details: {
            disabled: result.disabled || false,
            local_only: result.local_only || false,
            skipped: result.skipped || 0,
            house_clerk_rows: houseRows,
            sources_down: [...(result.sourcesDown || []), ...houseDown],
          },
        };
      },
      ingest_insider: async () => {
        const result = await this.ingestion.fetchInsider();
        const persisted = this.ingestion.persistInsider(result.items, { observations: result.observations || [] });
        let amfWritten = 0;
        let amfDegraded = false;
        if (typeof this.ingestion.fetchAmfBdif === 'function' && this.ingestion.enableLiveFetch) {
          const amf = await this.ingestion.fetchAmfBdif();
          amfWritten = amf.written || 0;
          amfDegraded = Boolean(amf.degraded);
        }
        return {
          rows: persisted + amfWritten,
          degraded: Boolean(result.degraded || amfDegraded),
          details: {
            fetched: result.items.length,
            amf_bdif_written: amfWritten,
            filing_observations: result.observations?.length || 0,
            sources_down: [...(result.sourcesDown || []), ...(amfDegraded ? ['amf_bdif'] : [])],
            sources_incomplete: result.sourcesIncomplete || [],
          },
        };
      },
      ingest_regulatory: async () => {
        const result = await this.ingestion.fetchRegulatory();
        return { rows: result.written, degraded: result.degraded, details: { fetched: result.items.length, total: result.total ?? null, truncated: result.truncated || false, disabled: result.disabled || false, local_only: result.local_only || false, skipped: result.skipped || null, sources_down: result.sourcesDown } };
      },
      ingest_universe: async () => {
        const r = await this.ingestion.fetchUniverse();
        return { rows: r.written, degraded: r.degraded, details: { fetched: r.fetched ?? 0, rejected: r.rejected || {}, skipped_existing: r.skipped_existing ?? 0, disabled: r.disabled || false, local_only: r.local_only || false, sources_down: r.sourcesDown } };
      },
      // Validation walk-forward du modèle sur l'historique réel ; calibre les intervalles des prévisions.
      model_validation: async () => {
        if (isDemoSnapshot(this.db)) return DEMO_SKIPPED;
        const r = await runWalkForwardValidation(this.db, { timezone: this.timezone });
        return { rows: r.n, degraded: r.n === 0, details: { run_id: r.run_id, tickers: r.tickers, coverage_p10_p90: r.coverage_p10_p90, brier_skill_score: r.brier_skill_score, pinball_mean: r.pinball_mean, interval_scale: r.interval_calibration?.interval_scale ?? null, duration_ms: r.duration_ms } };
      },
      paper_process: async () => {
        if (isDemoSnapshot(this.db)) return DEMO_SKIPPED;
        const r = processPortfolio(this.db);
        return { rows: r.sessions, degraded: r.status === 'waiting_for_data' || r.reconciliation?.ok === false, details: { status: r.status, waiting_for: r.waiting_for, reconciled: r.reconciliation?.ok ?? null } };
      },
      intelligence_refresh: async () => {
        if (isDemoSnapshot(this.db)) return DEMO_SKIPPED;
        if (!this.intelligence) return { rows: 0, details: { skipped: 'service_unavailable' } };
        const r = await this.intelligence.refresh();
        return { rows: r.new_records, details: { as_of: r.as_of, regime: r.regime, decisions: r.decisions } };
      },
      // Étude walk-forward des stratégies et du régime : met à jour le registre, n'active jamais un modèle.
      strategy_validation: async () => {
        if (isDemoSnapshot(this.db)) return DEMO_SKIPPED;
        if (!this.intelligence) return { rows: 0, details: { skipped: 'service_unavailable' } };
        const r = await this.intelligence.study();
        return { rows: r.recorded, degraded: r.status !== 'completed', details: { status: r.status, demoted: r.demoted ?? [] } };
      },
      // Prévisions quotidiennes de la liste de suivi, après la collecte de l'historique du jour.
      forecast_daily: async () => this.handlers.forecast_run(),
      ingest_quote_history: async () => {
        const r = await this.ingestion.fetchQuoteHistory();
        return { rows: r.written, degraded: r.degraded, details: { attested: r.attested, providers: r.providers || {}, failed_tickers: r.failed, disabled: r.disabled || false, local_only: r.local_only || false, sources_down: r.sourcesDown } };
      },
      ingest_fundamentals: async () => {
        const r = await this.ingestion.fetchFundamentals();
        return { rows: r.written, degraded: r.degraded, details: { fetched: r.fetched ?? 0, skipped_known_filings: r.skipped ?? 0, postponed: r.postponed ?? 0, failed_tickers: r.failed || [], disabled: r.disabled || false, local_only: r.local_only || false, sources_down: r.sourcesDown } };
      },
      ingest_macro_series: async () => {
        const r = await this.ingestion.fetchMacroSeries();
        return { rows: r.written, degraded: r.degraded, details: { fetched: r.fetched ?? 0, failed_series: r.failed || [], disabled: r.disabled || false, local_only: r.local_only || false, sources_down: r.sourcesDown } };
      },
      ingest_reference: async () => {
        const r = await this.ingestion.fetchReferenceIdentifiers();
        return { rows: r.written, degraded: r.degraded, details: { failed: r.failed || [], disabled: r.disabled || false, local_only: r.local_only || false, sources_down: r.sourcesDown } };
      },
      ingest_news_gdelt: async () => {
        const r = await this.ingestion.fetchGdelt();
        return { rows: r.written, degraded: r.degraded, details: { fetched: r.fetched ?? 0, postponed: r.postponed ?? 0, failed_tickers: r.failed || [], disabled: r.disabled || false, local_only: r.local_only || false, sources_down: r.sourcesDown } };
      },
      ingest_macro: async () => {
        // At the same time: they do not depend on each other. One after the other, a slow ECB was enough to go over the time of the job, once every value had arrived.
        const others = this.ingestion.enableLiveFetch ? ['fetchEcbMacro', 'fetchUsTreasuryMacro', 'fetchFredMacro', 'fetchEurostatMacro'].filter((method) => typeof this.ingestion[method] === 'function') : [];
        const [result, ...extra] = await Promise.all([this.ingestion.fetchMacro(), ...others.map((method) => this.ingestion[method]())]);
        const extraWritten = extra.reduce((sum, res) => sum + (res.written || 0), 0);
        const extraDegraded = extra.some((res) => res.degraded);
        const extraDown = extra.flatMap((res) => res.sourcesDown || []);
        return {
          rows: result.items.length + extraWritten,
          degraded: Boolean(result.degraded || extraDegraded),
          details: { fetched: result.items.length, extra_written: extraWritten, sources_down: [...(result.sourcesDown || []), ...extraDown] },
        };
      },
      discord_ingest: async () => {
        // Deux modes autorisés (ADR-005) : export JSON local et/ou bot officiel. Sans configuration,
        // le job reste silencieux (arbitrage A5) mais résout toujours les signaux arrivés à échéance.
        const details = {};
        let rows = 0;
        let degraded = false;
        if (this.discord.exportPath) {
          try {
            details.export = ingestDiscordExport(this.db, { exportPath: this.discord.exportPath });
            rows += details.export.accepted;
          } catch (err) {
            degraded = true;
            details.export_error = 'Discord export unavailable or invalid.';
            this.logger?.warn('Discord export ingestion failed', { job: 'discord_ingest', errorClass: 'transient', context: { error: details.export_error } });
          }
        }
        if (this.discord.botToken) {
          try {
            details.bot = await pollDiscordBot(this.db, { token: this.discord.botToken, apiBase: this.discord.apiBase });
            rows += details.bot.accepted;
            if (details.bot.errors.length > 0) degraded = true;
          } catch (err) {
            degraded = true;
            details.bot_error = 'Discord synchronisation unavailable.';
            this.logger?.warn('Discord bot synchronization failed', { job: 'discord_ingest', errorClass: 'transient', context: { error: details.bot_error } });
          }
        }
        if (!this.discord.exportPath && !this.discord.botToken) {
          details.note = 'No Discord source configured (DISCORD_EXPORT_PATH / DISCORD_BOT_TOKEN).';
        }
        const { pending, ...resolution } = resolveDueDiscordForecasts(this.db, { timezone: this.timezone });
        const now = new Date();
        const late = pending.filter((row) => this.#closeExpectedAt(row) <= now);
        Object.assign(details, { resolution, pending: late });
        rows += resolution.resolved;
        if (late.length) degraded = true;
        return { rows, degraded, details };
      },
      forecast_run: async () => {
        const { rows, degraded, failed, stopped, missingLayers } = await this.#analyzeFollowed('forecast_run');
        // Nothing worked: probably a general cause, so the whole job is tried again.
        if (failed.length && !rows) throw new Error('No forecast made (every stock failed).');
        return { rows, degraded, details: { failed_tickers: failed, stopped_tickers: stopped, missing_layers: missingLayers } };
      },
      llm_analyze: async () => {
        // Analyse temps réel multi-actions en heures de marché : le pipeline déterministe
        // + enrichissement LLM multi-fournisseurs (rotation des clés gratuites).
        let llmDegraded = false;
        const llmProviders = this.pipeline.llm ? Object.keys(this.pipeline.llm.getHealth().sources) : [];
        const { rows, degraded, failed, stopped, missingLayers } = await this.#analyzeFollowed('llm_analyze');
        if (llmProviders.length > 0 && this.pipeline.llm) {
          const llmHealth = this.pipeline.llm.getHealth();
          llmDegraded = llmHealth.sourcesDown.length > 0; // a provider kept in reserve and never needed is not a failure
        }
        return { rows, degraded: degraded || llmDegraded, details: { tickers: rows, failed_tickers: failed, stopped_tickers: stopped, missing_layers: missingLayers, llm_providers: llmProviders, sources_down: llmDegraded ? this.pipeline.llm.getHealth().sourcesDown : [] } };
      },
      resolve_forecasts: async () => {
        const now = new Date();
        const today = marketDate(now, this.timezone);
        const due = this.db.prepare("SELECT * FROM forecasts WHERE status = 'open' AND target_date <= ?").all(today);
        let rows = 0;
        const pending = [];
        let notYet = 0;
        const vaultPending = [];
        const failed = [];
        for (const fc of due) {
          const q = findClosingQuote(this.db, fc.ticker, fc.target_date, { now, timezone: this.timezone });
          if (!q || !hasVerifiedOutcome({ ...fc, resolved_at: now.toISOString(), outcome_price: q.close, outcome_quote_date: q.date,
            outcome_quote_source: q.source, outcome_quote_verified_at: q.close_verified_at, outcome_quote_verification: q.close_verification },
          { now, timezone: this.timezone })) {
            // New York closes after the collection of the evening: its close comes with the one of the next day, and nothing is wrong until then.
            if (this.#closeExpectedAt(fc) > now) notYet += 1;
            else pending.push({ id: fc.id, ticker: fc.ticker, target_date: fc.target_date });
            continue;
          }
          try {
            const outcome = await resolveForecast(this.db, this.vault, fc.id, q.close, { resolvedAt: now.toISOString(), quoteDate: q.date, quoteSource: q.source,
              quoteVerifiedAt: q.close_verified_at, quoteVerification: q.close_verification, timezone: this.timezone });
            if (outcome.vault_queued) vaultPending.push(fc.id);
            rows += 1;
          } catch (err) {
            // It stays open, and is tried again tomorrow.
            this.#itemFailed(`Resolution failed for ${fc.id}`, 'resolve_forecasts', err);
            failed.push({ id: fc.id, ticker: fc.ticker });
          }
        }
        if (failed.length && !rows) throw new Error('No forecast resolved (every resolution failed).');
        return { rows, degraded: pending.length > 0 || vaultPending.length > 0 || failed.length > 0, details: { due: due.length, pending, not_yet_closed: notYet, vault_pending: vaultPending, failed } };
      },
      score_and_learn: async () => {
        const recal = recalibrateWeights(this.db, { timezone: this.timezone });
        const card = await computeCalibrationScorecard(this.db, this.vault, { timezone: this.timezone });
        return { rows: card.n_resolved, degraded: Boolean(card.brier_alert_3w), details: {
          recalibrated: recal.recalibrated, n_observations: recal.n_observations, reason: recal.reason ?? null,
          brier_alert_3w: card.brier_alert_3w, coverage_p10_p90: card.coverage_p10_p90,
        } };
      },
      weekly_report: async () => {
        // Dépend de score_and_learn : ne publie pas si le dernier score_and_learn a échoué
        const lastLearn = this.db.prepare("SELECT status FROM job_runs WHERE job = 'score_and_learn' ORDER BY started_at DESC LIMIT 1").get();
        if (lastLearn && lastLearn.status === 'failed') {
          throw new Error('Publication blocked: score_and_learn failed.');
        }
        const rep = await generateWeeklyReport(this.db, this.vault, { sourcesHealth: this.ingestion.getSourcesHealth(), timezone: this.timezone });
        if (!rep.validation.valid) {
          throw new Error(`Report rejected by the validator: ${rep.validation.errors.join(' | ')}`);
        }
        return { rows: 1, degraded: rep.status === 'incomplet', details: { report_gaps: rep.issues.length } };
      },
      vault_sync: async () => {
        const res = await this.vault.syncAllFromDb(this.db);
        const pending = this.vault.getStatus().pending_writes;
        const refused = (res.errors || []).slice(0, 20).map(({ id, code }) => ({ id, code }));
        return { rows: res.written, degraded: pending > 0 || refused.length > 0, details: { pending_writes: pending, ...(refused.length ? { notes_refused: refused } : {}) } };
      },
      vault_backup: async () => {
        if (!this.vault.backupDir) throw new Error('VAULT_BACKUP_DIR required to back up SQLite.');
        const sqliteDir = path.join(this.vault.backupDir, 'sqlite');
        const database = await backupDatabase(this.db, sqliteDir);
        // Une sauvegarde n'existe que si elle se restaure : essai réel à chaque exécution. Un échec fait
        // échouer le job (et déclenche les alertes de santé), sans supprimer aucun snapshot antérieur.
        const expectedMigrations = this.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
        let restoreTest;
        try {
          restoreTest = await verifyRestoreAside(database.path, { expectedMigrations });
        } catch (err) {
          // Snapshot non restaurable : mis en quarantaine (hors rétention, jamais pris pour une sauvegarde valide).
          try { fs.renameSync(database.path, `${database.path}.restore-failed`); } catch { /* déjà absent */ }
          throw err;
        }
        // The copy that the owner asked to restore at the next start stays, even if AEGIS runs for days before that.
        const awaited = this.config?.dbPath ? readPendingRestore(this.config)?.snapshot : null;
        const retention = pruneBackups(sqliteDir, { keepLast: this.config?.sqliteBackupRetention ?? 14, protect: [database.path, awaited] });
        const older = await compressBackups(sqliteDir);
        const saved = { ...database, restore_test: restoreTest, retention, older };
        // The notes folder is gone: the database is saved all the same. A failure would start the job again, and use up the kept backups.
        if (this.vault.getStatus?.().missing) return { rows: 1, degraded: true, details: { database: saved, vault: { created: false, skipped: 'folder_missing' } } };
        const gitRes = await this.vault.gitBackup();
        const snap = await this.vault.createSnapshot();
        return { rows: gitRes.files + (snap.created ? 1 : 0) + 1, degraded: !snap.created, details: { database: saved, vault: snap, git: gitRes } };
      },
      integrity_check: async () => {
        const report = await this.vault.integrityCheck();
        const problems = ['missing_frontmatter', 'malformed_human_blocks', 'duplicate_ids', 'hash_mismatches', 'missing_index_entries', 'orphaned_index_entries', 'broken_links', 'ambiguous_links'];
        return { rows: report.total_files, degraded: !report.ok, details: { notes_to_check: problems.reduce((sum, key) => sum + (report[`${key}_count`] ?? report[key]?.length ?? 0), 0) } };
      },
      healthcheck: async () => {
        const src = this.ingestion.getSourcesHealth();
        return { rows: Object.keys(src.sources).length, degraded: src.overall !== 'ok', details: { sources_down: src.sourcesDown || [] } };
      },
      evaluate_alerts: async () => {
        const report = evaluateAlerts(this.db, { asOf: marketDate(new Date(), this.timezone), allowDemoOwner: this.alertsAllowDemoOwner });
        let webhooks = null;
        if (this.config?.enableAlertWebhooks) { // also without a new alert: some may be waiting
          webhooks = await dispatchAlertWebhooks({ db: this.db, config: this.config, events: report.new_events, fetchImpl: this.fetchImpl });
        }
        const { new_events: _events, ...summary } = report;
        return { rows: report.triggered, details: { ...summary, ...(webhooks ? { webhooks } : {}) } };
      },
      research_discovery: async () => {
        if (!this.researchAutoRun || !this.research) return { rows: 0, details: { status: 'disabled' } };
        const today = marketDate(new Date(), this.timezone);
        const target = this.db.prepare(`
          SELECT c.ticker
          FROM companies c
          WHERE c.watchlist = 1
          ORDER BY COALESCE((SELECT MAX(e.created_at) FROM research_experiments e WHERE e.ticker = c.ticker), '') ASC, c.ticker ASC
          LIMIT 1
        `).get();
        if (!target) return { rows: 0, details: { status: 'skipped', reason: 'no_watchlist_tickers' } };
        const quotes = this.db.prepare(`
          SELECT ticker, date, close, source, close_verified_at, close_verification
          FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 10000
        `).all(target.ticker, today);
        const horizon = 5; const needed = pricesNeeded(horizon);
        const verifiedCount = quotes.filter((quote) => hasVerifiedClose(quote)).length;
        if (verifiedCount < needed) {
          return { rows: 0, degraded: true, details: {
            ticker: target.ticker,
            status: 'skipped_insufficient_verified_history',
            verified_observations: verifiedCount,
            required_observations: needed,
          } };
        }
        const result = this.research.run({
          ticker: target.ticker,
          horizon,
          candidateLimit: 128,
          costsBps: 10,
          actor: 'scheduler:research_discovery',
          asOf: today,
          allowUnverified: false,
          production: this.production,
        });
        return { rows: result.experiment_count || 0, degraded: result.status !== 'completed', details: {
          experiment_id: result.experiment_id,
          ticker: result.ticker,
          decision: result.decision,
          candidate_count: result.candidates_generated,
          dataset_version: result.dataset_version,
          data_cutoff: result.data_cutoff,
        } };
      },
    };
  }

  /** When the close on which a forecast is judged should be in the database: the first collection after it can be attested. Never known for an unknown exchange: expected at once. */
  #closeExpectedAt({ ticker, target_date: deadline }) {
    const attestable = attestableFrom(ticker, expectedClosingDate(deadline, { ticker }));
    const collection = JOB_SPECS.find((job) => job.name === 'ingest_quote_history').schedule;
    return attestable ? nextRunAt(collection, new Date(attestable.getTime() - 1), this.timezone) : new Date(0);
  }

  /** One item of a job failed: logged, and the next ones go on. Without the lock or the database, no item can succeed: the job stops. */
  #itemFailed(message, job, err) {
    if (/JOB_LEASE_LOST|database is not open/.test(`${err?.code} ${err?.message}`)) throw err;
    // The refusals of AEGIS (4xx) say what to do and contain nothing private. Any other message is hidden.
    const error = err?.statusCode >= 400 && err.statusCode < 500 ? err.message : 'Details hidden.';
    this.logger?.warn(message, { job, errorClass: 'transient', context: { error } });
  }

  /** Analysis of each followed stock. One failure does not deprive the others, and the server answers between two stocks. */
  async #analyzeFollowed(job) {
    // A forecast made today from the price of several weeks ago would be published as if it were of today, and could never be judged.
    const stopped = stoppedFollowed(this.db).map((stock) => stock.ticker);
    const tickers = this.db.prepare('SELECT ticker FROM companies WHERE watchlist = 1').all().map((r) => r.ticker).filter((ticker) => !stopped.includes(ticker));
    const failed = []; const missingLayers = new Set(); let rows = 0; let degraded = false;
    for (const ticker of tickers) {
      await new Promise((resolve) => { setImmediate(resolve); });
      try {
        const res = await this.pipeline.runForCompany(ticker);
        if (res.forecast.degraded) { degraded = true; for (const layer of res.forecast.missing_layers || []) if (layer !== 'secteur') missingLayers.add(layer); } // never available, by design (ADR-013)
        rows += 1;
      } catch (err) {
        this.#itemFailed(`Analysis failed for ${ticker}`, job, err);
        failed.push(ticker);
      }
    }
    return { rows, degraded: degraded || failed.length > 0 || stopped.length > 0, failed, stopped, missingLayers: [...missingLayers].sort() };
  }

  acquireLock(jobName, ttlMs = 120_000) {
    const now = Date.now();
    const acquiredMs = Math.max(now, (this.lastAcquiredMs || 0) + 1);
    this.lastAcquiredMs = acquiredMs;
    const nowIso = new Date(acquiredMs).toISOString();
    const expIso = new Date(now + ttlMs).toISOString();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = this.db.prepare('SELECT * FROM job_locks WHERE job = ?').get(jobName);
      const expires = existing ? Date.parse(existing.expires_at) : null;
      if (existing && (!Number.isFinite(expires) || expires > now)) {
        this.db.exec('COMMIT;');
        return false;
      }
      this.db.prepare(`
        INSERT OR REPLACE INTO job_locks (job, owner, acquired_at, expires_at)
        VALUES (?, ?, ?, ?)
      `).run(jobName, this.ownerId, nowIso, expIso);
      this.db.exec('COMMIT;');
      return true;
    } catch (err) {
      rollBack(this.db);
      throw err;
    }
  }

  releaseLock(jobName, acquiredAt = null) {
    if(acquiredAt!==null) {
      this.db.prepare('DELETE FROM job_locks WHERE job=? AND owner=? AND acquired_at=?').run(jobName,this.ownerId,acquiredAt);
      return;
    }
    this.db.prepare('DELETE FROM job_locks WHERE job = ? AND owner = ?').run(jobName, this.ownerId);
  }

  /**
   * Reprise automatique au redémarrage (§11.2 & §21 étape 10) :
   * détecte les runs restés running sans bail valide, libère leurs verrous expirés,
   * rejoue la file vault persistante et relance chaque nom de job récupéré une fois par appel (pas de garantie exactly-once).
   * `background` : ces relances ne font pas attendre l'appelant ; `drain()` les attend à l'arrêt.
   * A run whose lease still holds is left alone, since another AEGIS may be at work, and looked at again once the lease has ended. `only`: these runs and no other.
   */
  async recoverInterruptedJobs({ background = false, only = null } = {}) {
    const recoveredJobs = [];
    let recoveredCount = 0;
    let deferredCount = 0;
    const leftBehind = { ids: new Set(), until: Infinity };
    // Décision et mise à jour sous le même verrou d’écriture : un autre
    // scheduler ne peut acquérir/renouveler le bail entre ces deux étapes.
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const interrupted = this.db.prepare("SELECT * FROM job_runs WHERE status = 'running'").all().filter((run) => !only || only.has(run.id));
      for (const run of interrupted) {
        const lock = this.db.prepare('SELECT * FROM job_locks WHERE job = ?').get(run.job);
        const expires = lock ? Date.parse(lock.expires_at) : null;
        // Une expiration illisible ne constitue pas une preuve d’abandon.
        if (lock && (!Number.isFinite(expires) || expires > nowMs)) {
          deferredCount++;
          leftBehind.ids.add(run.id);
          if (Number.isFinite(expires)) leftBehind.until = Math.min(leftBehind.until, expires);
          continue;
        }
        this.db.prepare("UPDATE job_runs SET status = 'recovered', ended_at = ?, error = 'Lease missing or expired — recovered at startup' WHERE id = ? AND status = 'running'")
          .run(now, run.id);
        if (lock) this.db.prepare('DELETE FROM job_locks WHERE job = ? AND owner = ? AND expires_at = ?').run(run.job, lock.owner, lock.expires_at);
        if (!this.#doneSince(run)) recoveredJobs.push(run.job);
        recoveredCount++;
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      rollBack(this.db);
      throw err;
    }
    this.leftBehind = leftBehind;

    // Rejouer les écritures vault en attente. Later than the start, each synchronization does it, and notes out of reach must not cost the job.
    const replay = only ? { replayed: 0 } : await this.vault.replayQueue();

    // Relancer de manière idempotente chaque job unique interrompu
    const uniqueJobs = [...new Set(recoveredJobs)].filter((jobName) => this.handlers[jobName]);
    const results = [];
    const rerun = async () => {
      for (const jobName of uniqueJobs) {
        if (background && this.stopped) return; // arrêt demandé entre deux relances
        results.push(await this.runJob(jobName));
      }
    };
    if (background) {
      const work = rerun().catch(() => {}); // chaque échec est déjà consigné dans job_runs
      this.activeJobs.add(work);
      work.then(() => this.activeJobs.delete(work));
    } else await rerun();

    return { recovered_count: recoveredCount, deferred_count: deferredCount, replayed_vault_writes: replay.replayed, rerun_results: results };
  }

  /** Un délai ne peut pas annuler une Promise : conserver le travail réel pour protéger le verrou. */
  async #withTimeout(promise, ms, jobName) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`Job ${jobName} timed out after ${ms} ms`);
        err.code = 'JOB_TIMEOUT';
        err.inFlight = promise;
        reject(err);
      }, ms);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Garde un historique borné par job (les jobs à 60 s produisent ~1 400 lignes/jour sinon). */
  #pruneJobRuns(jobName, keep = 200) {
    this.db.prepare(`
      DELETE FROM job_runs WHERE job = ? AND id NOT IN (
        SELECT id FROM job_runs WHERE job = ? ORDER BY started_at DESC LIMIT ?
      )
    `).run(jobName, jobName, keep);
  }

  runJob(jobName, options = {}) {
    const work = this.#runJob(jobName, options);
    this.activeJobs.add(work);
    work.then(() => this.activeJobs.delete(work), () => this.activeJobs.delete(work));
    return work;
  }

  async drain() {
    while (this.activeJobs.size || this.activeHandlers.size) {
      await Promise.allSettled([...this.activeJobs, ...this.activeHandlers]);
    }
  }

  /**
   * Arrêt sans attendre une longue collecte : libère les baux de cette instance. Les exécutions restent « running » et sont
   * reprises dès le démarrage suivant, au lieu d'attendre l'expiration du bail (jusqu'à 20 min). À appeler juste avant la
   * fin du processus : le bail perdu interdit toute écriture tardive (`writeFence.js`).
   * @returns {string[]} tâches interrompues
   */
  abandon() {
    const jobs = this.db.prepare('SELECT job FROM job_locks WHERE owner = ?').all(this.ownerId).map((row) => row.job);
    this.db.prepare('DELETE FROM job_locks WHERE owner = ?').run(this.ownerId);
    return jobs;
  }

  async #runJob(jobName, { customHandler = null } = {}) {
    const spec = this.specs.find((j) => j.name === jobName);
    const handler = customHandler || this.handlers[jobName];
    if (!spec || !handler) throw new Error(`Unknown job: ${jobName}`);

    if (!this.acquireLock(jobName, spec.timeoutMs + 30_000)) {
      return { job: jobName, skipped: true, reason: 'lock_held' };
    }

    const lease = this.db.prepare('SELECT owner, acquired_at FROM job_locks WHERE job=?').get(jobName);
    const cid = newCorrelationId(`job_${jobName}`);
    const runId = `run_${jobName}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    const startedAt = new Date().toISOString();

    try {
      this.db.prepare(`
        INSERT INTO job_runs (id, job, started_at, status, attempt, rows, correlation_id)
        VALUES (?, ?, ?, 'running', 1, 0, ?)
      `).run(runId, jobName, startedAt, cid);
    } catch (err) {
      // Le handler n’a pas démarré : ne pas laisser de bail orphelin si
      // l’écriture de son registre échoue. DELETE reste borné à notre owner.
      this.releaseLock(jobName,lease.acquired_at);
      throw err;
    }

    // Le renouvellement couvre aussi les handlers normaux et le backoff.
    // Ne jamais ressusciter un bail déjà expiré, même si son owner n’a pas changé.
    let leaseLost = false;
    let monotonicDeadline = performance.now()+spec.timeoutMs+30_000;
    const renew = () => {
      try {
        if(performance.now()>=monotonicDeadline){leaseLost=true;return;}
        const now = new Date().toISOString();
        const result = this.db.prepare(`UPDATE job_locks SET expires_at=?
          WHERE job=? AND owner=? AND acquired_at=? AND expires_at>?`)
          .run(new Date(Date.now()+spec.timeoutMs+30_000).toISOString(),jobName,lease.owner,lease.acquired_at,now);
        if(result.changes!==1)leaseLost=true;
        else monotonicDeadline=performance.now()+spec.timeoutMs+30_000;
      } catch { leaseLost=true; }
    };
    const heartbeat = setInterval(renew,Math.max(100,Math.min(5000,spec.timeoutMs)));
    heartbeat.unref?.();
    let lastErr = null;
    let inFlightAfterTimeout = null;
    let lastAttempt = 0;
    try {
      for (let attempt = 1; attempt <= spec.retries; attempt++) {
        lastAttempt = attempt;
        if (leaseLost) { lastErr = 'Job lease lost; new attempt refused.'; break; }
        try {
          const work = Promise.resolve().then(() => runWithJobLease({db:this.db,job:jobName,owner:lease.owner,acquiredAt:lease.acquired_at,isValid:()=>!leaseLost && performance.now()<monotonicDeadline},handler));
          this.activeHandlers.add(work);
          work.then(() => this.activeHandlers.delete(work), () => this.activeHandlers.delete(work));
          const res = await this.#withTimeout(work, spec.timeoutMs, jobName);
          renew();
          if (leaseLost) throw Object.assign(new Error('Lease lost.'), {code:'JOB_LEASE_LOST'});
          const status = res?.degraded ? 'degraded' : 'ok';
          const endedAt = new Date().toISOString();
          const details = res?.details ?? null;
          this.db.prepare(`
            UPDATE job_runs SET ended_at = ?, status = ?, attempt = ?, rows = ?, details_json = ?, error = NULL WHERE id = ?
          `).run(endedAt, status, attempt, res?.rows ?? 0, JSON.stringify(details ?? {}), runId);
          if (status === 'degraded') await this.#notifyJobHealth({ job: jobName, status, attempt, started_at: startedAt, ended_at: endedAt, correlation_id: cid, error: null });
          return { id: runId, job: jobName, status, attempt, rows: res?.rows ?? 0, details, correlation_id: cid };
        } catch (err) {
          lastErr = safeJobError(err);
          this.logger?.warn(`Job ${jobName} failed (attempt ${attempt}/${spec.retries})`, {
            job: jobName,
            correlationId: cid,
            errorClass: attempt < spec.retries && err.code !== 'JOB_TIMEOUT' ? 'transient' : 'permanent',
            context: { error: lastErr },
          });
          // Le handler n'est pas annulé par Promise.race : pas de nouvelle tentative concurrente.
          if (err.code === 'JOB_TIMEOUT') {
            inFlightAfterTimeout = err.inFlight;
            break;
          }
          if (leaseLost || err.code === 'JOB_LEASE_LOST' || String(err.message).includes('JOB_LEASE_LOST')) break;
          if (attempt < spec.retries) {
            const delay = this.backoffMs[attempt - 1] ?? 100;
            await new Promise((r) => setTimeout(r, delay));
          }
        }
      }

      const endedAt = new Date().toISOString();
      this.db.prepare(`
        UPDATE job_runs SET ended_at = ?, status = 'failed', attempt = ?, error = ? WHERE id = ?
      `).run(endedAt, lastAttempt, lastErr || 'Unknown error', runId);
      await this.#notifyJobHealth({ job: jobName, status: 'failed', attempt: lastAttempt, started_at: startedAt, ended_at: endedAt, correlation_id: cid, error: lastErr || 'Unknown error' });
      // `in_flight`: over its time, but still at work, and it will finish.
      return { id: runId, job: jobName, status: 'failed', error: lastErr, correlation_id: cid, in_flight: Boolean(inFlightAfterTimeout) };
    } finally {
      if (inFlightAfterTimeout) {
        // Le même heartbeat reste actif jusqu’à la fin réelle du handler.
        const release = () => {
          clearInterval(heartbeat);
          try { this.releaseLock(jobName,lease.acquired_at); } catch { /* base fermée pendant l'arrêt */ }
        };
        inFlightAfterTimeout.then(release, release);
      } else {
        clearInterval(heartbeat);
        this.releaseLock(jobName,lease.acquired_at);
      }
      this.#pruneJobRuns(jobName);
    }
  }

  /**
   * Alertes « santé des jobs » (règles job_health) puis webhooks si activés. Au mieux : une erreur ici
   * (base fermée, webhook injoignable) est journalisée et ne change jamais le statut du job.
   */
  async #notifyJobHealth(run) {
    try {
      const report = recordJobHealthEvents(this.db, run);
      if (this.config?.enableAlertWebhooks && report.new_events.length) {
        // A few seconds at most: this one is waited for outside the time limit of the job.
        await dispatchAlertWebhooks({ db: this.db, config: this.config, events: report.new_events, fetchImpl: this.fetchImpl, budgetMs: 5_000 });
      }
      return report;
    } catch (err) {
      this.logger?.warn(`Unable to send the health notification for job ${run.job}`, { job: run.job, correlationId: run.correlation_id, context: { error: safeJobError(err) } });
      return null;
    }
  }

  /**
   * Planifie tous les jobs présents dans `this.specs` (15 de base, plus recherche si opt-in)
   * (`schedule`), interprétée dans le fuseau configuré : intervalle éventuellement restreint à une
   * fenêtre, heure quotidienne ou heure hebdomadaire. Chaque job est réarmé après exécution ;
   * `runJob()` (déclenchement manuel) ignore les fenêtres.
   */
  start() {
    if (this.running) return;
    this.running = true;
    this.stopped = false;
    for (const spec of this.specs) {
      if (!this.handlers[spec.name] || spec.paused) continue;
      this.#arm(spec);
    }
    this.lastCheck = Date.now();
    this.clock = setInterval(() => this.#checkClock(), 60_000);
    this.clock.unref?.();
  }

  /**
   * The runs found cut at the start, once their lease has ended. Not while missed jobs are being caught up, nor in the minute after a sleep, when they are about to be: these run in their order,
   * the prices before the forecasts, and may well do the work of the cut run.
   */
  #takeUpLeftBehind(now) {
    if (!this.running || this.sequence || now <= this.leftBehind.until) return;
    this.recoverInterruptedJobs({ background: true, only: this.leftBehind.ids })
      .catch(() => this.logger?.warn('Interrupted jobs not taken up again: next try in a minute', { job: 'recovery', errorClass: 'transient' }));
  }

  /** The work of a cut run has been done in a later run of the same job or of one that does the same. */
  #doneSince({ job, started_at: startedAt }) {
    return sameWork(job).some((name) => this.db.prepare("SELECT 1 FROM job_runs WHERE job = ? AND started_at > ? AND status IN ('ok', 'degraded') LIMIT 1").get(name, startedAt));
  }

  /**
   * Every minute: a clock that jumped means that the computer was asleep. On Linux, timers do not count the sleep: every job would run as many hours late. On Windows
   * they all fire at once: the forecasts would start before the prices arrive. The timers are set again, and the missed jobs are run in order (ADR-042).
   */
  #checkClock() {
    const now = Date.now();
    const slept = Math.abs(now - this.lastCheck) > LATE_MS;
    this.lastCheck = now;
    if (!slept) this.#takeUpLeftBehind(now);
    if (!slept || !this.running) return;
    for (const spec of this.specs) {
      const timer = this.armedTimers.get(spec.name);
      if (!timer) continue; // running now: it sets its own timer again when it ends
      clearTimeout(timer);
      this.timers = this.timers.filter((item) => item !== timer);
      this.armedTimers.delete(spec.name);
      this.#arm(spec);
    }
    this.onMissed?.();
  }

  /** @param {string} due */
  #isLate(due) { return Date.now() - Date.parse(due) > LATE_MS; }

  /**
   * Remplace à chaud le calendrier d'un job (ex. intervalle de `vault_sync` réglé dans l'application).
   * `schedule = null` suspend le déclenchement automatique ; `runJob()` reste possible. Ne modifie jamais
   * `JOB_SPECS` (copie de `this.specs`) ; la minuterie en cours est remplacée, un job en cours n'est pas interrompu.
   */
  setJobSchedule(jobName, schedule, { window } = {}) {
    const index = this.specs.findIndex((s) => s.name === jobName);
    if (index === -1) throw new Error(`Unknown job: ${jobName}`);
    if (schedule) nextRunAt(schedule, new Date(), this.timezone); // lève si le calendrier est invalide
    const previous = this.specs[index];
    const spec = { ...previous, schedule: schedule || previous.schedule, paused: !schedule, ...(window ? { window } : {}) };
    this.specs = this.specs.map((s, i) => (i === index ? spec : s));
    const timer = this.armedTimers.get(jobName);
    if (timer) {
      clearTimeout(timer);
      this.timers = this.timers.filter((item) => item !== timer);
      this.armedTimers.delete(jobName);
    }
    delete this.nextRuns[jobName];
    if (this.running && !spec.paused && this.handlers[jobName]) this.#arm(spec);
    return spec;
  }

  #arm(spec) {
    const now = new Date();
    const next = nextRunAt(spec.schedule, now, this.timezone);
    this.nextRuns[spec.name] = next.toISOString();
    const timer = setTimeout(async () => {
      this.timers = this.timers.filter((item) => item !== timer);
      if (this.armedTimers.get(spec.name) === timer) this.armedTimers.delete(spec.name);
      if (!this.running) return;
      if (this.onMissed && hasFixedTime(spec.schedule) && this.#isLate(next.toISOString())) {
        this.#arm(spec);
        this.onMissed();
        return;
      }
      try {
        await this.runJob(spec.name);
      } catch {
        // runJob journalise déjà l'échec ; on réarme dans tous les cas
      }
      // Réarmer avec le calendrier COURANT (il a pu être modifié pendant l'exécution), sauf suspension
      // ou replanification déjà armée par `setJobSchedule`.
      const current = this.specs.find((s) => s.name === spec.name);
      if (this.running && current && !current.paused && !this.armedTimers.has(spec.name)) this.#arm(current);
    }, Math.max(0, next.getTime() - now.getTime()));
    // unref() : ne bloque pas la sortie propre des tests / CLI
    if (typeof timer.unref === 'function') timer.unref();
    this.timers.push(timer);
    this.armedTimers.set(spec.name, timer);
  }

  stop() {
    clearInterval(this.clock);
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.armedTimers.clear();
    this.nextRuns = {};
    this.running = false;
    this.stopped = true;
  }

  getJobsStatus() {
    const out = {};
    for (const spec of this.specs) {
      const last = this.db.prepare('SELECT * FROM job_runs WHERE job = ? ORDER BY started_at DESC LIMIT 1').get(spec.name);
      out[spec.name] = {
        window: spec.window,
        schedule: describeSchedule(spec.schedule),
        next_run_at: this.nextRuns[spec.name] || null,
        paused: spec.paused === true,
        last_status: last ? last.status : 'never_run',
        last_started_at: last ? last.started_at : null,
        last_ended_at: last ? last.ended_at : null,
        last_rows: last ? last.rows : 0,
        last_error: last ? last.error : null,
        reasons: last?.status === 'degraded' ? degradedReasons(last.details_json) : saysDriveFull(last?.error) ? [{ code: 'drive_full' }] : [],
      };
    }
    return out;
  }
}
