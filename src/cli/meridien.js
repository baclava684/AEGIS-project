/**
 * CLI `meridien` — consulter et scripter les résultats de Méridien depuis un terminal.
 *
 * Lecture seule sur la base locale (`DB_PATH` ou `--db`) : aucune écriture, aucun appel réseau, aucun ordre.
 * Sorties : `table` (défaut, lisible), `json` (scripts), `csv` / `excel` (tableurs) selon la commande.
 * Codes de sortie : 0 succès, 1 erreur d'exécution, 2 usage invalide.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toCsv } from '../web/csvCore.js';
import { buildTrackRecord } from '../engine/trackRecord.js';
import { buildProposal } from '../engine/assistant.js';
import { isUntrustedSource } from '../engine/marketQuotes.js';
import { SNAPSHOT_PATTERN } from '../db/backup.js';

export const CLI_VERSION = '1.0.0';

const USAGE = `Méridien — interface en ligne de commande (lecture seule)

Usage : meridien <commande> [options]

Commandes :
  status                         État de la base, des jobs et des sauvegardes
  forecasts [--ticker T] [--status open|resolved] [--limit N]
                                 Prévisions publiées (P10 / P50 / P90, résultat)
  track-record                   Registre public : couverture P10–P90, direction face au hasard
  company <TICKER>               Fiche courte : dernier cours attesté, prévisions ouvertes, dividende, AMF
  ask "<texte>"                  Assistant de recherche : titres reconnus, données disponibles, actions
                                 proposées (rien n'est exécuté) et fiche des titres cités
  report [--week AAAA-Www]       Rapport hebdomadaire publié (dernier par défaut)
  help                           Cette aide

Options communes :
  --db <chemin>                  Base SQLite (défaut : DB_PATH ou ./data/meridien.db)
  --format table|json|csv|excel  Format de sortie (csv/excel : forecasts ; markdown/json : report)
  --version                      Version de la CLI

Aucune commande ne constitue un conseil en investissement.`;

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
      if (value === undefined || value.startsWith('--')) throw new UsageError(`Valeur manquante pour --${key}.`);
      options[key] = value;
      i += 1;
      continue;
    }
    positional.push(arg);
  }
  return { command: positional[0] || null, args: positional.slice(1), options };
}

const missing = (value) => value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value));
const num = (value, digits = 2) => (missing(value) ? 'donnée manquante' : Number(value).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const pct = (share, digits = 1) => (missing(share) ? 'donnée manquante' : `${num(share * 100, digits)} %`);

/** Tableau texte aligné (colonnes numériques à droite). */
export function formatTable(rows, columns) {
  if (!rows.length) return '(aucune ligne)';
  const cells = rows.map((row) => columns.map((c) => String(c.value(row))));
  const widths = columns.map((c, i) => Math.max(c.label.length, ...cells.map((r) => r[i].length)));
  const line = (values) => values.map((v, i) => (columns[i].align === 'right' ? v.padStart(widths[i]) : v.padEnd(widths[i]))).join('  ').trimEnd();
  return [line(columns.map((c) => c.label)), widths.map((w) => '─'.repeat(w)).join('  '), ...cells.map(line)].join('\n');
}

function openDatabase(dbPath) {
  const resolved = path.resolve(dbPath);
  if (!fs.existsSync(resolved)) throw new Error(`Base introuvable : ${resolved} (option --db ou variable DB_PATH).`);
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
  const snapshots = fs.existsSync(snapshotsDir) ? fs.readdirSync(snapshotsDir).filter((n) => SNAPSHOT_PATTERN.test(n)).sort() : [];
  const status = {
    database: { path: path.resolve(dbPath), bytes: fs.statSync(path.resolve(dbPath)).size },
    companies: one('SELECT COUNT(*) AS n FROM companies').n,
    quotes: { real: quotes.n, last_date: quotes.last ?? null },
    forecasts: {
      open: one("SELECT COUNT(*) AS n FROM forecasts WHERE status = 'open'").n,
      resolved: one("SELECT COUNT(*) AS n FROM forecasts WHERE status = 'resolved'").n,
    },
    jobs: { latest: jobs, with_issues: jobs.filter((j) => ['failed', 'degraded'].includes(j.status)).map((j) => j.job) },
    backups: { directory: snapshotsDir, count: snapshots.length, latest: snapshots.at(-1) ?? null },
  };
  if (format === 'json') return JSON.stringify(status, null, 2);
  return [
    `Base         ${status.database.path} (${num(status.database.bytes / 1_048_576, 1)} Mo)`,
    `Sociétés     ${status.companies}`,
    `Cours réels  ${num(status.quotes.real, 0)} · dernière séance ${status.quotes.last_date ?? 'donnée manquante'}`,
    `Prévisions   ${status.forecasts.open} ouvertes · ${status.forecasts.resolved} résolues`,
    `Jobs         ${jobs.length} suivis · en difficulté : ${status.jobs.with_issues.join(', ') || 'aucun'}`,
    `Sauvegardes  ${status.backups.count} snapshot(s) · dernier : ${status.backups.latest ?? 'aucun'}`,
  ].join('\n');
}

function commandForecasts(db, { options }) {
  const format = requireFormat(options, ['table', 'json', 'csv', 'excel']);
  const where = [];
  const params = [];
  if (options.ticker) { where.push('ticker = ?'); params.push(String(options.ticker).toUpperCase()); }
  if (options.status) {
    if (!['open', 'resolved'].includes(options.status)) throw new UsageError('--status : open ou resolved.');
    where.push('status = ?'); params.push(options.status);
  }
  const limit = options.limit === undefined ? 50 : Number(options.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new UsageError('--limit : entier de 1 à 5000.');
  const rows = db.prepare(`SELECT id, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, status, outcome_price, source
    FROM forecasts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY issued_at DESC, id LIMIT ?`).all(...params, limit)
    .filter((r) => !isUntrustedSource(r.source))
    .map(({ source: _source, ...r }) => ({ ...r, in_band: missing(r.outcome_price) ? null : (r.outcome_price >= r.p10 && r.outcome_price <= r.p90 ? 1 : 0) }));
  if (format === 'json') return JSON.stringify(rows, null, 2);
  if (format === 'csv' || format === 'excel') return toCsv(rows, { profile: format }).replace(/\r\n$/, '');
  return formatTable(rows, [
    { label: 'Émise', value: (r) => r.issued_at.slice(0, 10) },
    { label: 'Titre', value: (r) => r.ticker },
    { label: 'Horizon', value: (r) => r.horizon },
    { label: 'Échéance', value: (r) => r.target_date },
    { label: 'Réf.', value: (r) => num(r.reference_price), align: 'right' },
    { label: 'P10', value: (r) => num(r.p10), align: 'right' },
    { label: 'P50', value: (r) => num(r.p50), align: 'right' },
    { label: 'P90', value: (r) => num(r.p90), align: 'right' },
    { label: 'Statut', value: (r) => r.status },
    { label: 'Réalisé', value: (r) => (missing(r.outcome_price) ? '—' : num(r.outcome_price)), align: 'right' },
  ]);
}

function commandTrackRecord(db, { options }) {
  const format = requireFormat(options, ['table', 'json']);
  const record = buildTrackRecord(db, { directionalSignalValidated: process.env.DIRECTIONAL_SIGNAL_VALIDATED === 'true' });
  if (format === 'json') return JSON.stringify(record, null, 2);
  const rows = (label, byHorizon) => Object.entries(byHorizon).map(([horizon, s]) => ({ label, horizon, ...s }));
  const table = formatTable([...rows('publiées', record.live.by_horizon), ...rows('rejeu', record.replay.by_horizon)], [
    { label: 'Source', value: (r) => r.label },
    { label: 'Horizon', value: (r) => r.horizon },
    { label: 'N', value: (r) => num(r.n, 0), align: 'right' },
    { label: 'Dans P10–P90', value: (r) => (r.band ? pct(r.band.coverage) : '—'), align: 'right' },
    { label: 'Verdict', value: (r) => r.band?.verdict ?? '—' },
    { label: 'Sens correct', value: (r) => (r.direction ? pct(r.direction.hit_rate) : '—'), align: 'right' },
    { label: 'Règle constante', value: (r) => (r.direction ? pct(r.direction.best_constant_rule) : '—'), align: 'right' },
    { label: 'Exact. équilibrée', value: (r) => (r.direction ? pct(r.direction.balanced_accuracy) : '—'), align: 'right' },
  ]);
  return [
    `Prévisions publiées : ${record.live.published} · ouvertes ${record.live.open} · échues attestées ${record.live.resolved_verified} · non attestées ${record.live.resolved_unverified}`,
    `Empreinte du registre : ${record.live.fingerprint.head} (${record.live.fingerprint.count} prévisions)`,
    `Appel directionnel : ${record.directional_call.validated ? 'validé' : 'non validé — aucun appel d’achat ou de vente (ADR-019)'}`,
    '',
    table,
    '',
    'Exactitude équilibrée : 50 % = hasard. Cible de couverture : 80 %.',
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
  const lines = [`${b.ticker} — ${b.name} (${b.sector ?? 'secteur inconnu'}, ${b.currency})`];
  lines.push(`  Dernière clôture attestée : ${b.last_attested_close ? `${num(b.last_attested_close.close)} ${b.currency} le ${b.last_attested_close.date} (${b.last_attested_close.source})` : 'donnée manquante'}`);
  if (b.open_forecasts.length) {
    for (const f of b.open_forecasts) lines.push(`  Prévision ${f.horizon} (échéance ${f.target_date}) : P10 ${num(f.p10)} · P50 ${num(f.p50)} · P90 ${num(f.p90)}`);
  } else lines.push('  Prévision ouverte : aucune');
  lines.push(`  Prochain dividende : ${b.next_dividend ? `${num(b.next_dividend.amount, 4)} ${b.next_dividend.currency ?? ''} (ex-date ${b.next_dividend.ex_date})` : 'aucun connu'}`);
  lines.push(`  Dernière publication AMF : ${b.latest_amf_publication ? `${b.latest_amf_publication.published_date} — ${b.latest_amf_publication.title}` : 'aucune en base'}`);
  return lines.join('\n');
}

function commandCompany(db, { args, options }) {
  const format = requireFormat(options, ['table', 'json']);
  if (args.length !== 1) throw new UsageError('Usage : meridien company <TICKER>');
  const briefing = companyBriefing(db, args[0].toUpperCase());
  if (!briefing) throw new Error(`Société inconnue localement : ${args[0].toUpperCase()}.`);
  return format === 'json' ? JSON.stringify(briefing, null, 2) : briefingText(briefing);
}

function commandAsk(db, { args, options }) {
  const format = requireFormat(options, ['table', 'json']);
  const text = args.join(' ').trim();
  if (!text) throw new UsageError('Usage : meridien ask "<idée ou question citant des titres, secteurs, risque, horizon>"');
  const proposal = buildProposal(db, text);
  const briefings = (proposal.idea?.tickers || []).map((t) => companyBriefing(db, t)).filter(Boolean);
  if (format === 'json') return JSON.stringify({ proposal, briefings }, null, 2);
  if (proposal.refusal) return `Refus : ${proposal.refusal}`;
  const idea = proposal.idea;
  const lines = [
    `Titres reconnus : ${idea.tickers.join(', ') || 'aucun'} · secteurs : ${idea.sectors.join(', ') || 'aucun'}`,
    `Risque : ${idea.risk ?? 'non précisé'} · horizon : ${idea.horizon ?? 'non précisé'} · familles d’hypothèses : ${idea.families.join(', ') || 'aucune'}`,
  ];
  if (proposal.missing?.length) lines.push('', 'À préciser ou manquant :', ...proposal.missing.map((m) => `  - ${m}`));
  if (proposal.actions?.length) {
    lines.push('', 'Actions proposées (non exécutées ; à lancer depuis le terminal web ou l’API) :');
    for (const a of proposal.actions) lines.push(`  - ${a.kind}${a.payload?.ticker ? ` ${a.payload.ticker}` : ''}${a.payload?.family ? ` (${a.payload.family})` : ''} — scope ${a.requires_scope ?? 'aucun'}`);
  }
  if (briefings.length) lines.push('', ...briefings.map(briefingText));
  return lines.join('\n');
}

function commandReport(db, { options }) {
  const format = requireFormat(options, ['markdown', 'json']);
  const week = options.week;
  if (week !== undefined && !/^\d{4}-W\d{2}$/.test(week)) throw new UsageError('--week : format AAAA-Www (ex. 2026-W51).');
  const row = week
    ? db.prepare('SELECT * FROM weekly_reports WHERE week_iso = ?').get(week)
    : db.prepare("SELECT * FROM weekly_reports WHERE status = 'published' ORDER BY week_iso DESC LIMIT 1").get();
  if (!row) throw new Error(week ? `Aucun rapport pour la semaine ${week}.` : 'Aucun rapport hebdomadaire publié en base.');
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
  if (options.version) { stdout.write(`meridien ${CLI_VERSION}\n`); return 0; }
  if (!command || command === 'help' || options.help) { stdout.write(`${USAGE}\n`); return command && command !== 'help' && !COMMANDS[command] ? 2 : 0; }
  const handler = COMMANDS[command];
  if (!handler) { stderr.write(`Commande inconnue : ${command}\n\n${USAGE}\n`); return 2; }
  const dbPath = options.db || env.DB_PATH || './data/meridien.db';
  let db;
  try {
    db = openDatabase(dbPath);
    const output = handler(db, { args, options, dbPath, backupDir: path.resolve(env.VAULT_BACKUP_DIR || './.vault-backups') });
    stdout.write(`${output}\n`);
    return 0;
  } catch (err) {
    stderr.write(`${err instanceof UsageError ? `${err.message}\n\n${USAGE}` : `Erreur : ${err.message}`}\n`);
    return err instanceof UsageError ? 2 : 1;
  } finally {
    db?.close();
  }
}
