/**
 * Initialisation d'une base RÉELLE (sans aucune donnée de démonstration).
 *
 * Une base vide reçoit uniquement :
 * - les pondérations initiales du modèle (paramètres, pas des données de marché) ;
 * - la clé propriétaire initiale (DEFAULT_ADMIN_API_KEY si elle est définie, sinon `security/adminKey.js`), si aucune clé n'existe ;
 * - la liste de suivi déclarée dans `config/watchlist.json` (identités vérifiables : ticker, ISIN,
 *   secteur, devise), source `user:watchlist`.
 * Cours, dividendes, fondamentaux, actualités et macro viennent ensuite des sources live.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeLayerWeights, insertInitialAdminKey } from './seed.js';
import { missedJobs } from '../scheduler/catchUp.js';
import { isDemoSnapshot } from './demoData.js';

const DEFAULT_WATCHLIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config', 'watchlist.json');
const TICKER_RE = /^[A-Z0-9][A-Z0-9.-]{0,29}$/;
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/** Lit et valide la liste de suivi ; toute entrée invalide est rejetée (jamais complétée). */
export function readWatchlist(file = DEFAULT_WATCHLIST) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(doc) ? doc : doc.companies;
  if (!Array.isArray(list) || !list.length) throw new Error('Watchlist empty or unreadable.');
  const seen = new Set();
  return list.map((c, i) => {
    const ticker = String(c?.ticker || '').trim().toUpperCase();
    const isin = c?.isin ? String(c.isin).trim().toUpperCase() : null;
    if (!TICKER_RE.test(ticker) || seen.has(ticker)) throw new Error(`Watchlist: invalid or duplicate ticker (entry ${i + 1}).`);
    if (isin && !ISIN_RE.test(isin)) throw new Error(`Watchlist: invalid ISIN for ${ticker}.`);
    for (const field of ['name', 'sector', 'country', 'currency']) {
      if (typeof c[field] !== 'string' || !c[field].trim()) throw new Error(`Watchlist: ${field} missing for ${ticker}.`);
    }
    seen.add(ticker);
    return {
      ticker, isin, name: c.name.trim(), sector: c.sector.trim(), country: c.country.trim().toUpperCase(),
      currency: c.currency.trim().toUpperCase(), aliases: Array.isArray(c.aliases) ? c.aliases.map(String).slice(0, 20) : [],
    };
  });
}

/** Base vide → espace de travail réel. Idempotent (INSERT OR IGNORE). */
export function initializeRealWorkspace(db, { adminApiKey, watchlistFile = DEFAULT_WATCHLIST } = {}) {
  initializeLayerWeights(db);
  const now = new Date().toISOString();
  if (adminApiKey && db.prepare('SELECT COUNT(*) AS c FROM api_keys').get().c === 0) insertInitialAdminKey(db, adminApiKey);
  const companies = readWatchlist(watchlistFile);
  const insert = db.prepare(`INSERT OR IGNORE INTO companies
    (id, ticker, name, sector, country, currency, market_cap, employees, description, isin, watchlist, aliases_json, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 1, ?, 'user:watchlist', 1, ?, ?)`);
  let added = 0;
  for (const c of companies) added += insert.run(`co_${c.ticker.replaceAll('.', '_')}`, c.ticker, c.name, c.sector, c.country, c.currency, c.isin, JSON.stringify(c.aliases), now, now).changes;
  return { companies: added };
}

/**
 * Première collecte réelle (base sans aucun cours réel) : référentiel, historique de cours, dividendes,
 * fondamentaux, change, séries macro, information réglementée, actualités, cours du jour, puis prévisions et
 * rapport hebdomadaire.
 * Séquentiel ; un job en échec n'arrête pas les suivants. Renvoie le résumé par job. `scheduler.sequence` says how far it is, for the home page.
 */
/** Seconds each, and they do not depend on the list of the Paris market, whose 500 stocks take several minutes. */
const QUICK_SOURCES = Object.freeze(['ingest_macro', 'ingest_regulatory', 'ingest_news']);
/**
 * Before everything else, on the followed stocks alone: prices, then rates and news. The forecasts are made with the prices, again with the news, and again at the end with everything.
 * The model is replayed on the ten years of these stocks first, a second and a half: without it the ranges shown for the first ten minutes were about 15 % wider, then shrank under the
 * eyes of the reader. The forecasts of the end, made with all the stocks of the market, replace them the same day.
 */
const FIRST_RESULTS_JOBS = Object.freeze(['ingest_quote_history', 'model_validation', 'ingest_dividends', 'forecast_run', 'intelligence_refresh', ...QUICK_SOURCES, 'forecast_run', 'intelligence_refresh']);

export const INITIAL_LOAD_JOBS = Object.freeze([
  'ingest_universe', 'ingest_reference', 'ingest_quote_history', 'model_validation', 'ingest_dividends', 'ingest_fundamentals', 'ingest_macro',
  'ingest_macro_series', 'ingest_regulatory', 'ingest_news', 'ingest_news_gdelt', 'ingest_quotes', 'forecast_run', 'strategy_validation', 'intelligence_refresh', 'weekly_report',
]);

export function needsInitialLoad(db) {
  return db.prepare("SELECT COUNT(*) AS c FROM quotes_daily WHERE source NOT LIKE 'seed:%'").get().c === 0;
}

/** Time left to the window and to the first pages before the computer is put to work. */
const CATCH_UP_DELAY_MS = 30_000;

/**
 * Once AEGIS is ready: the first collection of a new installation, or the jobs missed while it was off or asleep (ADR-042).
 * @param {{ db: any, scheduler: any, config: any, logger: any }} ctx
 */
export function startBackgroundWork({ db, scheduler, config, logger }, { delayMs = CATCH_UP_DELAY_MS } = {}) {
  const run = (label, options) => {
    logger.info(`${label} started`, { job: 'initial_load', context: { jobs: options.jobs ?? null } });
    return runInitialLoad(scheduler, { logger, ...options })
      .then((summary) => logger.info(`${label} finished`, { job: 'initial_load', context: { summary } }))
      .catch(() => logger.warn(`${label} interrupted`, { job: 'initial_load', errorClass: 'transient' }));
  };
  let waiting = null;
  const catchUp = () => {
    waiting ??= new Promise((resolve) => {
      setTimeout(() => {
        waiting = null;
        const jobs = scheduler.running && !scheduler.sequence ? missedJobs(scheduler) : [];
        resolve(jobs.length ? run('Catching up on missed jobs', { jobs, missed: true }) : undefined);
      }, delayMs).unref();
    });
    return waiting;
  };
  const allowed = config.catchUpMissedJobs && !isDemoSnapshot(db);
  if (allowed) scheduler.onMissed = catchUp; // the same after a sleep, once the network has had time to come back
  // Base réelle sans aucun cours : première collecte complète en arrière-plan (le serveur répond déjà).
  if (config.enableLiveFetch && needsInitialLoad(db)) return run('First real collection', { first: true, jobs: [...FIRST_RESULTS_JOBS, ...INITIAL_LOAD_JOBS.filter((job) => !QUICK_SOURCES.includes(job))] });
  return allowed ? catchUp() : Promise.resolve();
}

export async function runInitialLoad(scheduler, { logger = null, jobs = INITIAL_LOAD_JOBS, onStep = null, first = false, missed = false } = {}) {
  const summary = [];
  const list = jobs.filter((name) => scheduler.handlers?.[name]);
  for (const [index, name] of list.entries()) {
    if (scheduler.stopped) break;
    scheduler.sequence = { first, missed, step: index + 1, total: list.length, job: name };
    const started = Date.now();
    try {
      const result = await scheduler.runJob(name);
      summary.push({ job: name, status: result?.status || 'done', rows: result?.rows ?? null, ms: Date.now() - started });
    } catch (err) {
      summary.push({ job: name, status: 'failed', error: String(err?.message || err).slice(0, 200), ms: Date.now() - started });
      logger?.warn('First collection: job failed', { job: name, errorClass: 'transient', context: { job: name } });
    }
    onStep?.(summary.at(-1));
  }
  scheduler.sequence = null;
  return summary;
}
