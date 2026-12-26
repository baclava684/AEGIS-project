/**
 * CLI `aegis` — consulter et scripter les résultats d’AEGIS depuis un terminal.
 *
 * Lecture seule sur la base locale (`DB_PATH` ou `--db`) : aucune écriture, aucun appel réseau, aucun ordre.
 * Sorties : `table` (défaut, lisible), `json` (scripts), `csv` / `excel` (tableurs) selon la commande.
 * Codes de sortie : 0 succès, 1 erreur d'exécution, 2 usage invalide.
 */
import { displayValue } from '../valueLabels.js';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toCsv } from '../web/csvCore.js';
import { buildTrackRecord } from '../engine/trackRecord.js';
import { buildProposal } from '../engine/assistant.js';
import { stockGiven } from '../engine/ideaStocks.js';
import { isUntrustedSource } from '../engine/marketQuotes.js';
import { snapshotNames } from '../db/backup.js';
import { publisherOf } from '../sourceNames.js';

export const CLI_VERSION = '1.1.0';

const USAGE = `AEGIS — command-line interface (read-only)

Usage: aegis <command> [options]

Commands:
  status                         State of the database, jobs and backups
  forecasts [--ticker T] [--status open|resolved] [--limit N]
                                 Published forecasts (P10 / P50 / P90, outcome)
  track-record                   Public track record: P10–P90 coverage, direction versus chance
  company <TICKER>               Short brief: last attested price, open forecasts, dividend, AMF
  ask "<text>"                   Research assistant: recognized stocks, available data, proposed
                                 actions (nothing is executed) and brief on the stocks cited
  report [--week YYYY-Www]       Weekly report (latest by default), as on the Reports page
  help                           This help

Common options:
  --db <path>                    SQLite database (default: DB_PATH or ./data/aegis.db)
  --format table|json|csv|excel  Output format (csv/excel: forecasts; markdown/json: report)
  --version                      CLI version

No command is investment advice.`;

class UsageError extends Error {}

/** Analyse minimale : premier mot = commande, `--clé valeur`, autres mots = positionnels. */
export function parseArgs(argv) {
  const options = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version' || arg === '-v') { options.version = true; continue; }
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`Missing value for --${key}.`);
      options[key] = value;
      i += 1;
      continue;
    }
    positional.push(arg);
  }
  return { command: positional[0] || null, args: positional.slice(1), options };
}

const missing = (value) => value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value));
const num = (value, digits = 2) => (missing(value) ? 'missing data' : Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const pct = (share, digits = 1) => (missing(share) ? 'missing data' : `${num(share * 100, digits)} %`);

/** Tableau texte aligné (colonnes numériques à droite). */
export function formatTable(rows, columns) {
  if (!rows.length) return '(no rows)'; // the demonstration is left out: `status` says so
  const cells = rows.map((row) => columns.map((c) => String(c.value(row))));
  const widths = columns.map((c, i) => Math.max(c.label.length, ...cells.map((r) => r[i].length)));
  const line = (values) => values.map((v, i) => (columns[i].align === 'right' ? v.padStart(widths[i]) : v.padEnd(widths[i]))).join('  ').trimEnd();
  return [line(columns.map((c) => c.label)), widths.map((w) => '─'.repeat(w)).join('  '), ...cells.map(line)].join('\n');
}

function openDatabase(dbPath) {
  const resolved = path.resolve(dbPath);
  if (!fs.existsSync(resolved)) throw new Error(`Database not found: ${resolved} (--db option or DB_PATH variable).`);
  return new DatabaseSync(resolved, { readOnly: true });
}

function requireFormat(options, allowed) {
  const format = options.format || allowed[0];
  if (!allowed.includes(format)) throw new UsageError(`--format : ${allowed.join(', ')}.`);
  return format;
}

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function commandStatus(db, { options, dbPath, backupDir }) {
  const format = requireFormat(options, ['table', 'json']);
  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const quotes = one("SELECT COUNT(*) AS n, MAX(date) AS last FROM quotes_daily WHERE source NOT LIKE 'seed:%' AND source NOT LIKE '%demo%'");
  const jobs = hasTable(db, 'job_runs')
    ? db.prepare(`SELECT job, status, started_at, ended_at FROM job_runs r WHERE started_at = (SELECT MAX(started_at) FROM job_runs WHERE job = r.job) ORDER BY job`).all()
    : [];
  const snapshotsDir = path.join(backupDir, 'sqlite');
  const snapshots = snapshotNames(snapshotsDir);
  const forecasts = db.prepare('SELECT status, source FROM forecasts').all(); const published = forecasts.filter((f) => !isUntrustedSource(f.source)); const inState = (state) => published.filter((f) => f.status === state).length;
  const status = {
    database: { path: path.resolve(dbPath), bytes: fs.statSync(path.resolve(dbPath)).size },
    companies: one('SELECT COUNT(*) AS n FROM companies').n,
    quotes: { real: quotes.n, last_date: quotes.last ?? null },
    forecasts: {
      open: inState('open'), resolved: inState('resolved'), left_out: forecasts.length - published.length,
    },
    jobs: { latest: jobs, with_issues: jobs.filter((j) => ['failed', 'degraded'].includes(j.status)).map((j) => j.job) },
    backups: { directory: snapshotsDir, count: snapshots.length, latest: snapshots[0] ?? null },
  };
  if (format === 'json') return JSON.stringify(status, null, 2);
  return [
    `Database     ${status.database.path} (${num(status.database.bytes / 1_048_576, 1)} MB)`,
    `Companies    ${status.companies}`,
    `Real quotes  ${num(status.quotes.real, 0)} · last trading session ${status.quotes.last_date ?? 'missing data'}`,
    `Forecasts    ${status.forecasts.open} open · ${status.forecasts.resolved} resolved${status.forecasts.left_out ? ` · ${status.forecasts.left_out} of the demonstration, left out` : ''}`,
    `Jobs         ${jobs.length} tracked · with issues: ${status.jobs.with_issues.join(', ') || 'none'}`,
    `Backups      ${status.backups.count} snapshot(s) · latest: ${status.backups.latest ?? 'none'}`,
  ].join('\n');
}

const FORECAST_COLUMNS = ['id', 'ticker', 'horizon', 'issued_at', 'target_date', 'reference_price', 'p10', 'p50', 'p90', 'status', 'outcome_price', 'in_band'];

function commandForecasts(db, { options }) {
  const format = requireFormat(options, ['table', 'json', 'csv', 'excel']);
  const where = [];
  const params = [];
  if (options.ticker) { where.push('ticker = ?'); params.push(symbolOf(db, options.ticker)); }
  if (options.status) {
    if (!['open', 'resolved'].includes(options.status)) throw new UsageError('--status: open or resolved.');
    where.push('status = ?'); params.push(options.status);
  }
  const limit = options.limit === undefined ? 50 : Number(options.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new UsageError('--limit: integer from 1 to 5000.');
  const rows = db.prepare(`SELECT id, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, status, outcome_price, source
    FROM forecasts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY issued_at DESC, id`).all(...params)
    .filter((r) => !isUntrustedSource(r.source)).slice(0, limit)
    .map(({ source: _source, ...r }) => ({ ...r, in_band: missing(r.outcome_price) ? null : (r.outcome_price >= r.p10 && r.outcome_price <= r.p90 ? 1 : 0) }));
  if (format === 'json') return JSON.stringify(rows, null, 2);
  if (format === 'csv' || format === 'excel') return toCsv(rows, { profile: format, columns: FORECAST_COLUMNS }).replace(/\r\n$/, ''); // the header also without a row: a script reads it
  return formatTable(rows, [
    { label: 'Issued', value: (r) => r.issued_at.slice(0, 10) },
    { label: 'Stock', value: (r) => r.ticker },
    { label: 'Horizon', value: (r) => r.horizon },
    { label: 'Due', value: (r) => r.target_date },
    { label: 'Ref.', value: (r) => num(r.reference_price), align: 'right' },
    { label: 'P10', value: (r) => num(r.p10), align: 'right' },
    { label: 'P50', value: (r) => num(r.p50), align: 'right' },
    { label: 'P90', value: (r) => num(r.p90), align: 'right' },
    { label: 'Status', value: (r) => r.status },
    { label: 'Actual', value: (r) => (missing(r.outcome_price) ? '—' : num(r.outcome_price)), align: 'right' },
  ]);
}

function commandTrackRecord(db, { options }) {
  const format = requireFormat(options, ['table', 'json']);
  const record = buildTrackRecord(db, { directionalSignalValidated: process.env.DIRECTIONAL_SIGNAL_VALIDATED === 'true' });
  if (format === 'json') return JSON.stringify(record, null, 2);
  const rows = (label, byHorizon) => Object.entries(byHorizon).map(([horizon, s]) => ({ label, horizon, ...s }));
  const table = formatTable([...rows('published', record.live.by_horizon), ...rows('replay', record.replay.by_horizon)], [
    { label: 'Source', value: (r) => r.label },
    { label: 'Horizon', value: (r) => r.horizon },
    { label: 'N', value: (r) => num(r.n, 0), align: 'right' },
    { label: 'Within P10–P90', value: (r) => (r.band ? pct(r.band.coverage) : '—'), align: 'right' },
    { label: 'Verdict', value: (r) => displayValue(r.band?.verdict) ?? '—' },
    { label: 'Correct direction', value: (r) => (r.direction ? pct(r.direction.hit_rate) : '—'), align: 'right' },
    { label: 'Constant rule', value: (r) => (r.direction ? pct(r.direction.best_constant_rule) : '—'), align: 'right' },
    { label: 'Balanced acc.', value: (r) => (r.direction ? pct(r.direction.balanced_accuracy) : '—'), align: 'right' },
  ]);
  return [
    `Published forecasts: ${record.live.published} · open ${record.live.open} · matured attested ${record.live.resolved_verified} · not attested ${record.live.resolved_unverified}`,
    `Ledger fingerprint: ${record.live.fingerprint.head} (${record.live.fingerprint.count} forecasts)`,
    `Directional call: ${record.directional_call.validated ? 'validated' : 'not validated — no buy or sell call (ADR-019)'}`,
    '',
    table,
    '',
    'Balanced accuracy: 50% = chance. Coverage target: 80%.',
  ].join('\n');
}

/** Fiche courte d'un titre (données locales éligibles seulement). */
export function companyBriefing(db, ticker) {
  const company = db.prepare('SELECT ticker, name, sector, currency FROM companies WHERE ticker = ?').get(ticker);
  if (!company) return null;
  const quote = db.prepare(`SELECT date, close, source FROM quotes_daily WHERE ticker = ? AND close_verified_at IS NOT NULL
    AND source NOT LIKE 'seed:%' AND source NOT LIKE '%demo%' ORDER BY date DESC LIMIT 1`).get(ticker);
  const forecasts = db.prepare(`SELECT horizon, issued_at, target_date, p10, p50, p90, source FROM forecasts WHERE ticker = ? AND status = 'open'
    ORDER BY issued_at DESC LIMIT 4`).all(ticker).filter((f) => !isUntrustedSource(f.source));
  const dividend = hasTable(db, 'dividends') ? db.prepare(`SELECT ex_date, amount, currency, source FROM dividends WHERE ticker = ? AND ex_date >= date('now')
    AND status NOT IN ('cancelled') ORDER BY ex_date LIMIT 1`).get(ticker) : null;
  const publication = hasTable(db, 'regulatory_publications') ? db.prepare(`SELECT published_date, title, document_url FROM regulatory_publications
    WHERE ticker = ? ORDER BY published_date DESC LIMIT 1`).get(ticker) : null;
  return {
    ticker: company.ticker, name: company.name, sector: company.sector, currency: company.currency,
    last_attested_close: quote ? { date: quote.date, close: quote.close, source: quote.source } : null,
    open_forecasts: forecasts.map(({ source: _s, ...f }) => f),
    next_dividend: dividend && !isUntrustedSource(dividend.source) ? { ex_date: dividend.ex_date, amount: dividend.amount, currency: dividend.currency } : null,
    latest_amf_publication: publication ?? null,
  };
}

function briefingText(b) {
  const lines = [`${b.ticker} — ${b.name} (${displayValue(b.sector) ?? 'unknown sector'}, ${b.currency})`];
  lines.push(`  Last attested close: ${b.last_attested_close ? `${num(b.last_attested_close.close)} ${b.currency} on ${b.last_attested_close.date} (${publisherOf(b.last_attested_close.source) ?? b.last_attested_close.source})` : 'missing data'}`);
  if (b.open_forecasts.length) {
    for (const f of b.open_forecasts) lines.push(`  Forecast ${f.horizon} (due ${f.target_date}): P10 ${num(f.p10)} · P50 ${num(f.p50)} · P90 ${num(f.p90)}`);
  } else lines.push('  Open forecast: none');
  lines.push(`  Next dividend: ${b.next_dividend ? `${num(b.next_dividend.amount, 4)} ${b.next_dividend.currency ?? ''} (ex-date ${b.next_dividend.ex_date})` : 'none known'}`);
  lines.push(`  Latest AMF publication: ${b.latest_amf_publication ? `${b.latest_amf_publication.published_date} — ${b.latest_amf_publication.title}` : 'none in database'}`);
  return lines.join('\n');
}

/** The symbol of a stock given by its symbol or its usual name. */
function symbolOf(db, given) {
  const found = stockGiven(String(given), db.prepare('SELECT ticker, name, aliases_json FROM companies ORDER BY ticker').all());
  if (found.length > 1) throw new Error(`Several stocks answer to "${given}": ${found.slice(0, 8).join(', ')}. Give the symbol.`);
  return found[0] ?? String(given).trim().toUpperCase();
}

function commandCompany(db, { args, options }) {
  const format = requireFormat(options, ['table', 'json']);
  if (args.length !== 1) throw new UsageError('Usage: aegis company <TICKER>');
  const briefing = companyBriefing(db, symbolOf(db, args[0]));
  if (!briefing) throw new Error(`Company not known locally: ${args[0].toUpperCase()}.`);
  return format === 'json' ? JSON.stringify(briefing, null, 2) : briefingText(briefing);
}

function commandAsk(db, { args, options }) {
  const format = requireFormat(options, ['table', 'json']);
  const text = args.join(' ').trim();
  if (!text) throw new UsageError('Usage: aegis ask "<idea or question naming stocks, sectors, risk, horizon>"');
  const proposal = buildProposal(db, text);
  const briefings = (proposal.idea?.tickers || []).map((t) => companyBriefing(db, t)).filter(Boolean);
  if (format === 'json') return JSON.stringify({ proposal, briefings }, null, 2);
  if (proposal.refusal) return `Refused: ${proposal.refusal}`;
  const idea = proposal.idea;
  const lines = [
    `Recognized stocks: ${idea.tickers.join(', ') || 'none'} · sectors: ${idea.sectors.join(', ') || 'none'}`,
    `Risk: ${idea.risk ?? 'not specified'} · horizon: ${idea.horizon ?? 'not specified'} · hypothesis families: ${idea.families.join(', ') || 'none'}`,
  ];
  if (proposal.missing?.length) lines.push('', 'To be specified or missing:', ...proposal.missing.map((m) => `  - ${m}`));
  if (proposal.actions?.length) {
    lines.push('', 'Proposed actions (not executed; run them from the web terminal or the API):');
    for (const a of proposal.actions) lines.push(`  - ${a.kind}${a.payload?.ticker ? ` ${a.payload.ticker}` : ''}${a.payload?.family ? ` (${a.payload.family})` : ''} — scope ${a.requires_scope ?? 'none'}`);
  }
  if (briefings.length) lines.push('', ...briefings.map(briefingText));
  return lines.join('\n');
}

function commandReport(db, { options }) {
  const format = requireFormat(options, ['markdown', 'json']);
  const week = options.week;
  if (week !== undefined && !/^\d{4}-W\d{2}$/.test(week)) throw new UsageError('--week: format YYYY-Www (e.g. 2026-W51).');
  const row = week
    ? db.prepare('SELECT * FROM weekly_reports WHERE week_iso = ?').get(week)
    : db.prepare("SELECT * FROM weekly_reports WHERE status <> 'rejected' ORDER BY week_iso DESC LIMIT 1").get();
  if (!row) throw new Error(week ? `No report for week ${week}.` : 'No weekly report in the database.');
  if (format === 'json') {
    return JSON.stringify({ week: row.week_iso, status: row.status, published_at: row.published_at, word_count: row.word_count, summary: row.summary, markdown: row.markdown }, null, 2);
  }
  return row.markdown;
}

const COMMANDS = {
  status: commandStatus,
  forecasts: commandForecasts,
  'track-record': commandTrackRecord,
  company: commandCompany,
  ask: commandAsk,
  report: commandReport,
};

/**
 * Exécute la CLI. Renvoie le code de sortie ; écrit sur `stdout` / `stderr` fournis (tests).
 * @param {string[]} argv arguments (sans `node` ni le chemin du script)
 * @param {{stdout?: {write: Function}, stderr?: {write: Function}, env?: object}} [io]
 */
export function runCli(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    stderr.write(`${err.message}\n\n${USAGE}\n`);
    return 2;
  }
  const { command, args, options } = parsed;
  if (options.version) { stdout.write(`aegis ${CLI_VERSION}\n`); return 0; }
  if (!command || command === 'help' || options.help) { stdout.write(`${USAGE}\n`); return command && command !== 'help' && !COMMANDS[command] ? 2 : 0; }
  const handler = COMMANDS[command];
  if (!handler) { stderr.write(`Unknown command: ${command}\n\n${USAGE}\n`); return 2; }
  const dbPath = options.db || env.DB_PATH || './data/aegis.db';
  let db;
  try {
    db = openDatabase(dbPath);
    const output = handler(db, { args, options, dbPath, backupDir: path.resolve(env.VAULT_BACKUP_DIR || './.vault-backups') });
    stdout.write(`${output}\n`);
    return 0;
  } catch (err) {
    stderr.write(`${err instanceof UsageError ? `${err.message}\n\n${USAGE}` : `Error: ${err.message}`}\n`);
    return err instanceof UsageError ? 2 : 1;
  } finally {
    db?.close();
  }
}
