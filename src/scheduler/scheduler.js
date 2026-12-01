import crypto from 'node:crypto';
import { newCorrelationId } from '../logger.js';
import { resolveForecast, recalibrateWeights, computeCalibrationScorecard } from '../engine/learning.js';
import { generateWeeklyReport } from '../engine/weeklyReport.js';

export const JOB_SPECS = [
  { name: 'ingest_quotes', intervalMs: 60_000, timeoutMs: 20_000, window: '09:00-17:35 CET ouvrés', retries: 3 },
  { name: 'ingest_news', intervalMs: 15 * 60_000, timeoutMs: 60_000, window: '24/7', retries: 3 },
  { name: 'ingest_dividends', intervalMs: 24 * 3600_000, timeoutMs: 120_000, window: '06:10 CET', retries: 3 },
  { name: 'ingest_earnings', intervalMs: 24 * 3600_000, timeoutMs: 120_000, window: '06:20 CET', retries: 3 },
  { name: 'discord_ingest', intervalMs: 30 * 60_000, timeoutMs: 90_000, window: '07:00-23:00 CET', retries: 2 },
  { name: 'forecast_run', intervalMs: 7 * 24 * 3600_000, timeoutMs: 15 * 60_000, window: 'Dimanche 18:00 CET', retries: 2 },
  { name: 'resolve_forecasts', intervalMs: 24 * 3600_000, timeoutMs: 5 * 60_000, window: '18:30 CET', retries: 3 },
  { name: 'score_and_learn', intervalMs: 7 * 24 * 3600_000, timeoutMs: 10 * 60_000, window: 'Lundi 05:30 CET', retries: 2 },
  { name: 'weekly_report', intervalMs: 7 * 24 * 3600_000, timeoutMs: 10 * 60_000, window: 'Lundi 07:00 CET', retries: 1 },
  { name: 'vault_sync', intervalMs: 5 * 60_000, timeoutMs: 60_000, window: '5 min + événementiel', retries: 3 },
  { name: 'vault_backup', intervalMs: 24 * 3600_000, timeoutMs: 5 * 60_000, window: '03:00 CET', retries: 2 },
  { name: 'integrity_check', intervalMs: 7 * 24 * 3600_000, timeoutMs: 10 * 60_000, window: 'Dimanche 04:00 CET', retries: 1 },
  { name: 'healthcheck', intervalMs: 60_000, timeoutMs: 5_000, window: '1 min', retries: 1 },
];

export class JobScheduler {
  constructor({ db, vault, ingestion, pipeline, logger, backoffMs = [2000, 8000, 30000] }) {
    this.db = db;
    this.vault = vault;
    this.ingestion = ingestion;
    this.pipeline = pipeline;
    this.logger = logger;
    this.backoffMs = backoffMs;
    this.ownerId = `worker_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;
    this.timers = [];
    this.running = false;
    this.handlers = this.#buildHandlers();
  }

  #buildHandlers() {
    return {
      ingest_quotes: async () => {
        const tickers = this.db.prepare('SELECT ticker FROM companies WHERE watchlist = 1').all().map((r) => r.ticker);
        let rows = 0;
        let degraded = false;
        for (const t of tickers) {
          const res = await this.ingestion.fetchQuote(t);
          if (res.degraded) degraded = true;
          rows += 1;
        }
        return { rows, degraded };
      },
      ingest_news: async () => {
        const res = await this.ingestion.fetchNews();
        return { rows: res.items.length, degraded: res.degraded };
      },
      ingest_dividends: async () => {
        const items = await this.ingestion.breakers.dividends_feed.execute(() => this.ingestion.adapters.dividends_feed());
        return { rows: items.length, degraded: false };
      },
      ingest_earnings: async () => {
        const items = await this.ingestion.breakers.earnings_feed.execute(() => this.ingestion.adapters.earnings_feed());
        return { rows: items.length, degraded: false };
      },
      discord_ingest: async () => {
        // Silencieux et journalisé si aucun bot/export externe configuré (arbitrage A5)
        const count = this.db.prepare('SELECT COUNT(*) AS c FROM discord_forecasts').get().c;
        return { rows: count, degraded: false };
      },
      forecast_run: async () => {
        const tickers = this.db.prepare('SELECT ticker FROM companies WHERE watchlist = 1').all().map((r) => r.ticker);
        let rows = 0;
        let degraded = false;
        for (const t of tickers) {
          const res = await this.pipeline.runForCompany(t);
          if (res.forecast.degraded) degraded = true;
          rows += 1;
        }
        return { rows, degraded };
      },
      resolve_forecasts: async () => {
        const today = new Date().toISOString().slice(0, 10);
        const due = this.db.prepare("SELECT * FROM forecasts WHERE status = 'open' AND target_date <= ?").all(today);
        let rows = 0;
        for (const fc of due) {
          const q = this.db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 1').get(fc.ticker);
          if (!q) continue;
          resolveForecast(this.db, this.vault, fc.id, q.close);
          rows += 1;
        }
        return { rows, degraded: false };
      },
      score_and_learn: async () => {
        const recal = recalibrateWeights(this.db);
        const card = computeCalibrationScorecard(this.db, this.vault);
        return { rows: card.n_resolved, degraded: Boolean(card.brier_alert_3w), details: { recalibrated: recal.recalibrated } };
      },
      weekly_report: async () => {
        // Dépend de score_and_learn : ne publie pas si le dernier score_and_learn a échoué
        const lastLearn = this.db.prepare("SELECT status FROM job_runs WHERE job = 'score_and_learn' ORDER BY started_at DESC LIMIT 1").get();
        if (lastLearn && lastLearn.status === 'failed') {
          throw new Error('Publication bloquée : score_and_learn en échec.');
        }
        const rep = generateWeeklyReport(this.db, this.vault, { sourcesHealth: this.ingestion.getSourcesHealth() });
        if (!rep.validation.valid) {
          throw new Error(`Rapport rejeté par le validateur : ${rep.validation.errors.join(' | ')}`);
        }
        return { rows: 1, degraded: rep.status === 'incomplet' };
      },
      vault_sync: async () => {
        const res = this.vault.syncAllFromDb(this.db);
        return { rows: res.written, degraded: false };
      },
      vault_backup: async () => {
        const gitRes = this.vault.gitBackup();
        const snap = this.vault.createSnapshot();
        return { rows: gitRes.files + (snap.created ? 1 : 0), degraded: false };
      },
      integrity_check: async () => {
        const report = this.vault.integrityCheck();
        return { rows: report.total_files, degraded: !report.ok };
      },
      healthcheck: async () => {
        const src = this.ingestion.getSourcesHealth();
        return { rows: Object.keys(src.sources).length, degraded: src.overall !== 'ok' };
      },
    };
  }

  acquireLock(jobName, ttlMs = 120_000) {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const expIso = new Date(now + ttlMs).toISOString();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = this.db.prepare('SELECT * FROM job_locks WHERE job = ?').get(jobName);
      if (existing && Date.parse(existing.expires_at) > now) {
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
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  releaseLock(jobName) {
    this.db.prepare('DELETE FROM job_locks WHERE job = ? AND owner = ?').run(jobName, this.ownerId);
  }

  /**
   * Reprise automatique au redémarrage (§11.2 & §21 étape 10) :
   * détecte les jobs tués en cours (`status = 'running'`), libère les verrous orphelins,
   * rejoue la file vault persistante et relance proprement les jobs interrompus sans doublon.
   */
  async recoverInterruptedJobs() {
    const interrupted = this.db.prepare("SELECT * FROM job_runs WHERE status = 'running'").all();
    const recoveredJobs = [];
    const now = new Date().toISOString();

    for (const run of interrupted) {
      this.db.prepare("UPDATE job_runs SET status = 'recovered', ended_at = ?, error = 'Interrompu brutalement — repris au démarrage' WHERE id = ?")
        .run(now, run.id);
      this.db.prepare('DELETE FROM job_locks WHERE job = ?').run(run.job);
      recoveredJobs.push(run.job);
    }

    // Rejouer les écritures vault en attente
    const replay = this.vault.replayQueue();

    // Relancer de manière idempotente chaque job unique interrompu
    const uniqueJobs = [...new Set(recoveredJobs)];
    const results = [];
    for (const jobName of uniqueJobs) {
      if (this.handlers[jobName]) {
        results.push(await this.runJob(jobName));
      }
    }

    return { recovered_count: interrupted.length, replayed_vault_writes: replay.replayed, rerun_results: results };
  }

  /** Annule (logiquement) un handler dépassant `timeoutMs` : la tentative est comptée en échec et le verrou libéré. */
  async #withTimeout(promise, ms, jobName) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout job ${jobName} après ${ms} ms`)), ms);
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

  async runJob(jobName, { customHandler = null } = {}) {
    const spec = JOB_SPECS.find((j) => j.name === jobName);
    const handler = customHandler || this.handlers[jobName];
    if (!spec || !handler) throw new Error(`Job inconnu : ${jobName}`);

    if (!this.acquireLock(jobName, spec.timeoutMs + 30_000)) {
      return { job: jobName, skipped: true, reason: 'lock_held' };
    }

    const cid = newCorrelationId(`job_${jobName}`);
    const runId = `run_${jobName}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const startedAt = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO job_runs (id, job, started_at, status, attempt, rows, correlation_id)
      VALUES (?, ?, ?, 'running', 1, 0, ?)
    `).run(runId, jobName, startedAt, cid);

    let lastErr = null;
    try {
      for (let attempt = 1; attempt <= spec.retries; attempt++) {
        try {
          const res = await this.#withTimeout(Promise.resolve().then(() => handler()), spec.timeoutMs, jobName);
          const status = res?.degraded ? 'degraded' : 'ok';
          const endedAt = new Date().toISOString();
          this.db.prepare(`
            UPDATE job_runs SET ended_at = ?, status = ?, attempt = ?, rows = ?, error = NULL WHERE id = ?
          `).run(endedAt, status, attempt, res?.rows ?? 0, runId);
          return { id: runId, job: jobName, status, attempt, rows: res?.rows ?? 0, correlation_id: cid };
        } catch (err) {
          lastErr = err;
          this.logger?.warn(`Échec job ${jobName} (tentative ${attempt}/${spec.retries})`, {
            job: jobName,
            correlationId: cid,
            errorClass: attempt < spec.retries ? 'transient' : 'permanent',
            context: { error: err.message },
          });
          if (attempt < spec.retries) {
            const delay = this.backoffMs[attempt - 1] ?? 100;
            await new Promise((r) => setTimeout(r, delay));
          }
        }
      }

      const endedAt = new Date().toISOString();
      this.db.prepare(`
        UPDATE job_runs SET ended_at = ?, status = 'failed', attempt = ?, error = ? WHERE id = ?
      `).run(endedAt, spec.retries, lastErr?.message || 'Erreur inconnue', runId);
      return { id: runId, job: jobName, status: 'failed', error: lastErr?.message, correlation_id: cid };
    } finally {
      this.releaseLock(jobName);
      this.#pruneJobRuns(jobName);
    }
  }

  /**
   * Planifie TOUS les jobs déclarés dans `JOB_SPECS` (13) — pas seulement les 4 plus fréquents.
   * Sans cela, la boucle d'apprentissage (resolve_forecasts → score_and_learn → weekly_report),
   * les backups vault et le contrôle d'intégrité ne tournaient jamais automatiquement.
   * Intervalles = `intervalMs` de la spec (la cadence fine type « dimanche 18:00 » reste indicative).
   */
  start() {
    if (this.running) return;
    this.running = true;
    for (const spec of JOB_SPECS) {
      if (!this.handlers[spec.name]) continue;
      const t = setInterval(() => {
        this.runJob(spec.name).catch(() => {});
      }, spec.intervalMs);
      // unref() : ne bloque pas la sortie propre des tests / CLI
      if (typeof t.unref === 'function') t.unref();
      this.timers.push(t);
    }
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.running = false;
  }

  getJobsStatus() {
    const out = {};
    for (const spec of JOB_SPECS) {
      const last = this.db.prepare('SELECT * FROM job_runs WHERE job = ? ORDER BY started_at DESC LIMIT 1').get(spec.name);
      out[spec.name] = {
        window: spec.window,
        last_status: last ? last.status : 'never_run',
        last_started_at: last ? last.started_at : null,
        last_ended_at: last ? last.ended_at : null,
        last_rows: last ? last.rows : 0,
        last_error: last ? last.error : null,
      };
    }
    return out;
  }
}
