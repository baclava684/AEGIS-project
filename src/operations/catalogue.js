/**
 * Catalogue des opérations lançables depuis l'application (page « Opérations »).
 *
 * Chaque entrée déclare ses paramètres (validés côté serveur), son niveau de risque et son exécution. Les libellés
 * sont des clés i18n côté client : `ops.op.<id>.title|desc`, `ops.param.<nom>`, `ops.opt.<nom>.<valeur>`.
 * Les opérations déjà disponibles ailleurs (jobs planifiés, backfill, recherche quantitative) ne sont pas dupliquées.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { countDemoRows } from '../db/demoData.js';
import { runInitialLoad, INITIAL_LOAD_JOBS } from '../db/realWorkspace.js';
import { cancelPendingRestore, listSnapshots, resolveSnapshot, stagePendingRestore } from '../db/pendingRestore.js';
import { auditVault } from '../vault/audit.js';
import { parseJsonOutput } from './scripts.js';

export const TICKER_RE = /^[A-Z0-9^][A-Z0-9.^_-]{0,29}$/;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const choice = (name, values, fallback) => ({ name, type: 'choice', options: values.map((value) => ({ value })), default: fallback ?? values[0] });
const YES_NO = ['no', 'yes'];
const snapshotParam = { name: 'snapshot', type: 'snapshot', required: true };

/** Valide et normalise les paramètres reçus ; toute clé inconnue ou valeur hors bornes est refusée. */
export function validateParams(operation, input, { config }) {
  const raw = input ?? {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('params doit être un objet.');
  const names = new Set(operation.params.map((p) => p.name));
  for (const key of Object.keys(raw)) if (!names.has(key)) throw bad(`Paramètre inconnu : ${key.slice(0, 40)}`);
  const out = {};
  for (const spec of operation.params) {
    let value = raw[spec.name];
    if (value === undefined || value === null || value === '') {
      if (spec.required) throw bad(`Paramètre requis : ${spec.name}`);
      out[spec.name] = spec.default ?? null;
      continue;
    }
    if (spec.type === 'choice') {
      value = String(value);
      if (!spec.options.some((o) => o.value === value)) throw bad(`Valeur invalide pour ${spec.name}.`);
    } else if (spec.type === 'int') {
      value = Number(value);
      if (!Number.isInteger(value) || value < spec.min || value > spec.max) throw bad(`${spec.name} : entier entre ${spec.min} et ${spec.max} attendu.`);
    } else if (spec.type === 'date') {
      const ok = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
        && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
      if (!ok) throw bad(`${spec.name} : date AAAA-MM-JJ attendue.`);
    } else if (spec.type === 'tickers') {
      const list = String(value).split(/[\s,;]+/).map((v) => v.trim().toUpperCase()).filter(Boolean);
      if (list.length > spec.max || list.some((t) => !TICKER_RE.test(t))) throw bad(`${spec.name} : au plus ${spec.max} tickers valides.`);
      value = [...new Set(list)];
    } else if (spec.type === 'snapshot') {
      resolveSnapshot(config, value);
    } else if (spec.type === 'json_file') {
      if (typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.companies)) throw bad('Fichier attendu : { "companies": [...], "quotes": [...] }.');
      if (value.quotes !== undefined && !Array.isArray(value.quotes)) throw bad('quotes doit être un tableau.');
    }
    out[spec.name] = value;
  }
  return out;
}

export const OPERATIONS = Object.freeze([
  {
    id: 'backup', group: 'data', params: [],
    async run({ script, config, progress }) {
      progress({ done: 0, total: 2, step: 'backup' });
      const backup = parseJsonOutput((await script('db-backup.js', [])).stdout);
      progress({ done: 1, total: 2, step: 'restore_test' });
      const test = parseJsonOutput((await script('db-verify-backup.js', [backup.path])).stdout);
      progress({ done: 2, total: 2, step: 'restore_test' });
      return {
        metrics: { file: path.basename(backup.path), bytes: backup.bytes, integrity: backup.integrity, restore_tested: test.restore_tested, tables: test.tables, rows: test.rows, snapshots: listSnapshots(config).length },
      };
    },
  },
  {
    id: 'restore_test', group: 'data', params: [snapshotParam],
    async run({ params, script, config }) {
      const test = parseJsonOutput((await script('db-verify-backup.js', [resolveSnapshot(config, params.snapshot)])).stdout);
      return { metrics: { file: params.snapshot, ...test } };
    },
  },
  {
    // admin:owner : restaurer peut réactiver une clé révoquée depuis la sauvegarde.
    id: 'restore_prepare', group: 'data', destructive: true, scope: 'admin:owner',
    params: [snapshotParam, choice('apply', ['next_start', 'now'])],
    async run({ params, script, config, actor, runner }) {
      await script('db-verify-backup.js', [resolveSnapshot(config, params.snapshot)]);
      stagePendingRestore(config, params.snapshot, { actor });
      const shuttingDown = params.apply === 'now' && runner.scheduleShutdown();
      return {
        metrics: { file: params.snapshot, restore_tested: true },
        notices: [shuttingDown ? 'restore_shutting_down' : 'restore_on_restart'],
        shutting_down: shuttingDown,
      };
    },
  },
  {
    id: 'restore_cancel', group: 'data', params: [],
    async run({ config }) {
      return { notices: [cancelPendingRestore(config) ? 'restore_cancelled' : 'restore_none'] };
    },
  },
  {
    id: 'retention_report', group: 'data',
    params: [
      { name: 'older_than_days', type: 'int', min: 1, max: 3650, default: 365 },
      { name: 'sample_limit', type: 'int', min: 1, max: 5000, default: 1000 },
      { name: 'as_of', type: 'date' },
    ],
    async run({ params, script, config }) {
      const args = ['--db', config.dbPath, '--older-than-days', String(params.older_than_days), '--sample-limit', String(params.sample_limit)];
      if (params.as_of) args.push('--as-of', params.as_of);
      const report = parseJsonOutput((await script('db-retention-report.js', args)).stdout);
      return {
        metrics: {
          allocated_bytes: report.storage.allocated_bytes, reusable_bytes: report.storage.reusable_bytes,
          queue_examined: report.queue.examined, observations_examined: report.observations.examined, rows_deleted: report.rows_deleted,
        },
        messages: report.warnings,
        detail: report,
      };
    },
  },
  {
    id: 'holiday_scan', group: 'quality', params: [],
    async run({ script, config }) {
      const report = parseJsonOutput((await script('purge-phantom-holiday-bars.js', ['--json', '--db', config.dbPath])).stdout);
      return { metrics: { phantom_bars: report.phantom_bars, suspicious_kept: report.suspicious_holiday_bars_kept }, detail: report };
    },
  },
  {
    id: 'holiday_purge', group: 'quality', destructive: true, params: [],
    async run({ script, config }) {
      const report = parseJsonOutput((await script('purge-phantom-holiday-bars.js', ['--apply', '--json', '--db', config.dbPath])).stdout);
      return {
        metrics: {
          phantom_bars: report.phantom_bars, deleted: report.deleted, suspicious_kept: report.suspicious_holiday_bars_kept,
          file: report.backup ? path.basename(report.backup.path) : null,
        },
        detail: report,
      };
    },
  },
  {
    id: 'import_market', group: 'data', destructive: true,
    params: [{ name: 'payload', type: 'json_file', required: true, max_bytes: IMPORT_MAX_BYTES }],
    /** Le contenu importé n'est jamais conservé dans l'historique ni l'audit : seuls les volumes le sont. */
    publicParams: (params) => ({ companies: params.payload.companies.length, quotes: params.payload.quotes?.length ?? 0 }),
    async run({ params, script }) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-import-'));
      try {
        const file = path.join(dir, 'import.json');
        fs.writeFileSync(file, JSON.stringify(params.payload), { mode: 0o600 });
        const report = parseJsonOutput((await script('import-market.js', [file])).stdout);
        return { metrics: { companies: report.companies, quotes: report.quotes, imported_at: report.imported_at } };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'collect', group: 'data', params: [],
    precheck({ ctx }) {
      if (!ctx.config.enableLiveFetch) throw bad('La collecte réelle est désactivée (ENABLE_LIVE_FETCH=false).', 409);
      if (countDemoRows(ctx.db) > 0) throw bad('Cette base contient des données de démonstration : collecte réelle refusée.', 409);
    },
    async run({ ctx, progress }) {
      const jobs = INITIAL_LOAD_JOBS.filter((name) => ctx.scheduler.handlers?.[name]);
      let done = 0;
      progress({ done, total: jobs.length, step: jobs[0] });
      const summary = await runInitialLoad(ctx.scheduler, {
        logger: ctx.logger,
        jobs,
        onStep: (step) => { done += 1; progress({ done, total: jobs.length, step: jobs[done] ?? step.job }); },
      });
      const failed = summary.filter((s) => s.status === 'failed').map((s) => s.job);
      return { metrics: { jobs: summary.length, failed: failed.length }, messages: failed, detail: { summary } };
    },
  },
  {
    id: 'readiness', group: 'quality', params: [choice('online', YES_NO)],
    async run({ params, script }) {
      const args = params.online === 'yes' ? ['--online'] : [];
      const report = parseJsonOutput((await script('check-readiness.js', args, { okCodes: [0, 1] })).stdout);
      return { metrics: { status: report.status, issues: report.issues.length }, messages: report.issues, detail: report };
    },
  },
  {
    id: 'vault_audit', group: 'quality', params: [],
    async run({ ctx }) {
      const report = await auditVault(ctx.vault.storage);
      if (report.error) throw new Error(report.error);
      return {
        metrics: { ok: report.ok, mode: report.mode, markdown_files: report.totals.markdown_files, ...report.counts },
        detail: report,
      };
    },
  },
  {
    id: 'bias_audit', group: 'research',
    params: [{ name: 'ticker', type: 'tickers', max: 1 }, choice('bars', ['500', '1000', '2000'], '1000')],
    async run({ params, script }) {
      const args = ['--json', '--bars', params.bars];
      if (params.ticker?.length) args.push('--ticker', params.ticker[0]);
      const report = parseJsonOutput((await script('audit-bias.js', args, { okCodes: [0, 1] })).stdout);
      return { metrics: { source: report.source, biased: report.biased }, detail: report };
    },
  },
  {
    id: 'alpha158', group: 'research',
    params: [choice('years', ['1', '3', '5'], '3'), choice('horizon', ['1', '5', '10', '20'], '5'), choice('write_note', YES_NO)],
    /** La note du vault est écrite par le serveur (mode vault configuré, verrou unique), pas par le script. */
    async run({ ctx, params, script }) {
      const args = ['--years', params.years, '--horizon', params.horizon, '--no-vault'];
      const { stdout } = await script('research-alpha158.js', args, { timeoutMs: 45 * 60_000 });
      const report = stdout.split('\nRésultat :')[0].trim();
      if (params.write_note !== 'yes') return { report_markdown: report };
      await ctx.vault.upsertNote({
        id: 'research_alpha158_ic', type: 'research', folder: '11_Apprentissage', filename: 'RECHERCHE--Alpha158-IC.md',
        sectionName: 'research', status: 'active', links: [], tags: ['recherche', 'alpha158', 'facteurs'],
        source: { name: 'scripts/research-alpha158.js', url: null, retrieved_at: new Date().toISOString() },
        autoBody: report,
      });
      return { report_markdown: report, notices: ['alpha158_note_written'] };
    },
  },
  {
    id: 'discover', group: 'research',
    params: [
      choice('source', ['database', 'synthetic']),
      { name: 'symbols', type: 'tickers', max: 10 },
      choice('budget', ['4', '8', '16'], '8'),
      choice('holdout', YES_NO),
    ],
    precheck({ params }) {
      if (params.source === 'database' && !params.symbols?.length) throw bad('Indiquer au moins un ticker de la base.');
    },
    async run({ params, script, config, runId }) {
      const out = path.join(path.dirname(config.dbPath), 'discovery-runs', runId);
      const args = ['--quiet', '--budget', params.budget, '--out', out];
      if (params.source === 'database') args.push('--db', config.dbPath);
      if (params.symbols?.length) args.push('--symbols', params.symbols.join(','));
      if (params.holdout === 'yes') args.push('--holdout');
      await script('discover.js', args, { timeoutMs: 45 * 60_000 });
      const summary = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
      return {
        metrics: { ...summary.counters, folder: path.basename(out) },
        messages: summary.holdout_error ? [summary.holdout_error] : [],
        report_markdown: fs.readFileSync(path.join(out, 'REPORT.md'), 'utf8'),
      };
    },
  },
]);
