/**
 * Exécution asynchrone des opérations du catalogue : verrou par opération, historique persistant
 * (`operation_runs`, migration 033), progression interrogeable et arrêt propre des processus enfants.
 */
import crypto from 'node:crypto';
import { OPERATIONS, validateParams } from './catalogue.js';
import { runScript } from './scripts.js';

const MAX_RESULT_CHARS = 200_000;
const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

function publicRun(row) {
  if (!row) return null;
  return {
    id: row.id, operation: row.operation, status: row.status, actor: row.actor, params: parse(row.params_json),
    progress: parse(row.progress_json), result: parse(row.result_json), error: row.error,
    started_at: row.started_at, ended_at: row.ended_at,
  };
}

export class OperationRunner {
  constructor(ctx) {
    this.ctx = ctx;
    this.active = new Map();
    this.children = new Set();
    this.pending = new Set();
    this.stopping = false;
    // Un processus précédent arrêté en cours d'opération ne doit pas laisser de verrou.
    ctx.db.prepare("UPDATE operation_runs SET status = 'interrupted', ended_at = ?, error = 'Service stopped during the operation.' WHERE status = 'running'")
      .run(new Date().toISOString());
  }

  definition(id) {
    return OPERATIONS.find((op) => op.id === id) || null;
  }

  get(runId) {
    return publicRun(this.ctx.db.prepare('SELECT * FROM operation_runs WHERE id = ?').get(runId));
  }

  lastRun(operationId) {
    return publicRun(this.ctx.db.prepare('SELECT * FROM operation_runs WHERE operation = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(operationId));
  }

  /** Arrête l'application après la réponse en cours (fourni par le serveur HTTP ; absent en test). */
  scheduleShutdown() {
    if (typeof this.ctx.requestShutdown !== 'function') return false;
    setTimeout(() => this.ctx.requestShutdown(), 1500);
    return true;
  }

  /** Valide, verrouille et démarre ; renvoie immédiatement l'enregistrement « running ». */
  start(operation, input, principal) {
    const params = validateParams(operation, input, this.ctx);
    if (this.stopping || this.ctx.shuttingDown) throw httpError(503, 'Service shutdown in progress.');
    operation.precheck?.({ ctx: this.ctx, params });
    if (this.active.has(operation.id)) throw httpError(409, 'This operation is already running.');
    const runId = `opr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const stored = operation.publicParams ? operation.publicParams(params) : params;
    try {
      this.ctx.db.prepare(`INSERT INTO operation_runs (id, operation, status, actor, params_json, started_at)
        VALUES (?, ?, 'running', ?, ?, ?)`).run(runId, operation.id, principal.actor, JSON.stringify(stored), new Date().toISOString());
    } catch (err) {
      if (/UNIQUE/i.test(err.message)) throw httpError(409, 'This operation is already running.');
      throw err;
    }
    this.active.set(operation.id, runId);
    const work = this.#execute(operation, params, runId, principal);
    this.pending.add(work);
    work.finally(() => this.pending.delete(work));
    return { run: this.get(runId), params: stored };
  }

  async #execute(operation, params, runId, principal) {
    // Laisser la réponse « 202 » partir avant tout travail synchrone.
    await new Promise((resolve) => setImmediate(resolve));
    const { ctx } = this;
    const progress = (value) => {
      try { ctx.db.prepare('UPDATE operation_runs SET progress_json = ? WHERE id = ?').run(JSON.stringify(value), runId); } catch { /* base fermée */ }
    };
    let status = 'succeeded';
    let result = null;
    let error = null;
    try {
      result = await operation.run({
        ctx, config: ctx.config, params, runId, runner: this, progress, actor: principal.actor,
        script: (name, args, options = {}) => {
          if (this.stopping) throw new Error('Operation interrupted by service shutdown.');
          return runScript(name, args, { config: ctx.config, children: this.children, ...options });
        },
      });
      // It went to its end, and did nothing of what was asked: the details stay, the state says so.
      if (result?.error) { status = 'failed'; error = result.error; }
    } catch (err) {
      status = 'failed';
      error = String(err?.message || 'Unknown error').slice(0, 300);
    }
    this.active.delete(operation.id);
    let json = result ? JSON.stringify(result) : null;
    if (json && json.length > MAX_RESULT_CHARS) {
      const { detail: _detail, ...compact } = result;
      json = JSON.stringify({ ...compact, report_markdown: compact.report_markdown?.slice(0, MAX_RESULT_CHARS / 2), truncated: true });
    }
    try {
      ctx.db.prepare('UPDATE operation_runs SET status = ?, result_json = ?, error = ?, ended_at = ? WHERE id = ?')
        .run(status, json, error, new Date().toISOString(), runId);
      ctx.security.audit({ actor: principal.actor, action: 'operation_finished', resource: operation.id, details: { run_id: runId, status } });
    } catch {
      ctx.logger?.warn('Operation result not recorded (database closed).', { job: 'operations' });
    }
  }

  /** Attend la fin des opérations en cours (tests, arrêt). */
  async drain() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** Arrêt du service : interrompt les processus enfants (leurs transactions SQLite sont annulées). */
  async shutdown() {
    this.stopping = true;
    for (const child of this.children) child.kill('SIGTERM');
    await this.drain();
  }
}

/** Un seul exécuteur par contexte applicatif. */
export function operationRunner(ctx) {
  ctx.operations ??= new OperationRunner(ctx);
  return ctx.operations;
}
