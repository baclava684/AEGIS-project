import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localAiConfig } from './ai/config.js';
import { hostEntry } from './http/hosts.js';
import { masterKeyStatus } from './security/secretBox.js';
import { resolveBrandName } from './web/brand.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
/** Dossier de travail (`.env`, base, vault, sauvegardes). L'application installée le place hors de son dossier, en lecture seule. */
export const HOME_DIR = process.env.AEGIS_HOME ? path.resolve(process.env.AEGIS_HOME) : ROOT_DIR;

/**
 * Charge le fichier `.env` à la racine du dépôt (README, étape 1) dans `process.env`.
 * - N'écrase jamais une variable déjà définie dans l'environnement (sémantique `--env-file`).
 * - Silencieux si le fichier est absent ou illisible : la config retombe sur les défauts.
 * - Exposé pour être testable ; appelé une fois au chargement du module.
 * - `AEGIS_IGNORE_DOTENV=1` désactive le chargement automatique (tests, smoke) : la
 *   configuration locale d'un opérateur (clé admin, base réelle) ne doit jamais fuir dans une
 *   exécution isolée. Un chemin explicite reste toujours chargé.
 */
export function loadDotEnv(envPath) {
  if (typeof process.loadEnvFile !== 'function') return false;
  if (envPath === undefined) {
    if (process.env.AEGIS_IGNORE_DOTENV === '1') return false;
    envPath = path.join(HOME_DIR, '.env');
  }
  try {
    if (!fs.existsSync(envPath)) return false;
    process.loadEnvFile(envPath);
    return true;
  } catch {
    return false;
  }
}

loadDotEnv();

function boolEnv(name, fallback) {
  const val = process.env[name];
  if (val === undefined || val === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(val).toLowerCase());
}

function intEnv(name, fallback) {
  const val = Number(process.env[name]);
  return Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
}

/** Share of a free quota that is kept aside: 0 (nothing) to 0.8, 0.2 when it is not given or not a number. @param {unknown} raw */
export function reserveRatio(raw) {
  const value = String(raw ?? '').trim() === '' ? NaN : Number(raw);
  return Number.isFinite(value) ? Math.max(0, Math.min(0.8, value)) : 0.2;
}

/** Minutes of silence before the service is started again: 30 when it is not given or not a number, 0 = never. A long calculation takes minutes, so never less than 5. @param {unknown} raw */
export function watchdogMinutes(raw) {
  const value = String(raw ?? '').trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(value) || value < 0) return 30;
  return value === 0 ? 0 : Math.max(5, value);
}

/** Key published in the repository: earlier versions created it in every development database. It never opens anything (`security/adminKey.js`). */
export const PUBLIC_ADMIN_KEY = 'mrd_dev_admin_key_replace_in_prod';

/** `TRUST_PROXY`: `true` means one proxy, a number means that many. Anything else means none. */
function proxyCount(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  return /^\d{1,2}$/.test(value) ? Number(value) : Number(['true', 'yes', 'on'].includes(value));
}

/**
 * Folder or file typed in `.env`. `~/` is the home folder, as in Settings. The parser of `.env` turns the `\n` of a path between double quotes ("C:\Users\nina")
 * into a line break: it is put back. Earlier versions made a folder named `~`: when it is there, it holds the data and stays the one in use.
 * @param {string | undefined} raw @param {string} fallback
 */
export function pathSetting(raw, fallback, home = HOME_DIR) {
  const typed = (raw || fallback).trim().replaceAll('\n', '\\n');
  const literal = path.resolve(home, typed);
  return /^~[\\/]/.test(typed) && !fs.existsSync(literal) ? path.join(os.homedir(), typed.slice(2)) : literal;
}

export function loadConfig(overrides = {}) {
  const cfg = {
    appEnv: process.env.NODE_ENV || 'development',
    brandName: resolveBrandName(process.env.BRAND_NAME),
    landingVariant: Number(process.env.LANDING_VARIANT || 1),
    primaryLocale: process.env.PRIMARY_LOCALE || 'en',
    timezone: process.env.TIMEZONE || 'Europe/Paris',
    themeDefault: process.env.THEME_DEFAULT === 'light' ? 'light' : 'dark',
    version: '1.1.0',
    engineId: 'aegis-engine@1.0.0',

    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 3000),

    // URL publique de l'instance (sitemap, canonical, JSON-LD de la vitrine).
    // Requise et validée en production ; vide en développement = origine de démonstration.
    siteUrl: (process.env.SITE_URL || '').trim().replace(/\/+$/, ''),

    // Names this instance answers to, besides localhost, IP addresses, HOST and SITE_URL (DNS rebinding, `http/hosts.js`).
    allowedHosts: (process.env.ALLOWED_HOSTS || '').split(',').map((name) => name.trim()).filter(Boolean),

    // Number of trusted reverse proxies: X-Forwarded-For is only read behind them, from the right (`http/request.js`).
    trustProxy: proxyCount(process.env.TRUST_PROXY),

    dbPath: pathSetting(process.env.DB_PATH, './data/aegis.db'),
    vaultPath: pathSetting(process.env.OBSIDIAN_VAULT_PATH, './AEGIS-Vault'),
    vaultBackupDir: pathSetting(process.env.VAULT_BACKUP_DIR, './.vault-backups'),
    // Nombre de snapshots SQLite conservés (les plus récents) ; chaque snapshot est testé en restauration.
    sqliteBackupRetention: Math.min(365, intEnv('SQLITE_BACKUP_RETENTION', 14)),
    obsidianRestUrl: process.env.OBSIDIAN_REST_URL || '',
    obsidianRestKey: process.env.OBSIDIAN_REST_KEY || '',
    // auto : Mode 2 (REST) uniquement si URL + clé sont fournies ; `filesystem` force le Mode 1
    vaultMode: process.env.OBSIDIAN_VAULT_MODE || 'auto',
    obsidianRestTimeoutMs: intEnv('OBSIDIAN_REST_TIMEOUT_MS', 10_000),
    // La vérification TLS ne peut être désactivée qu'en développement isolé.
    obsidianRestTlsVerify: boolEnv('OBSIDIAN_REST_TLS_VERIFY', true),
    // Synchronisation automatique du vault (valeurs serveur par défaut) : les réglages enregistrés depuis
    // l'application (table vault_settings, migration 034) priment ; voir src/vault/settings.js.
    vaultSyncIntervalMinutes: Math.min(1440, intEnv('VAULT_SYNC_INTERVAL_MINUTES', 5)),
    vaultAutoSync: boolEnv('VAULT_AUTO_SYNC', true),
    vaultWatch: boolEnv('VAULT_WATCH', true),
    // Historique Git du vault : ask (défaut, aucun dépôt créé sans accord) | on | off.
    vaultGitBackup: String(process.env.VAULT_GIT_BACKUP || 'ask').trim().toLowerCase(),
    // Vault déplacé (ex. sorti de OneDrive) : rattachement automatique au vault qu'Obsidian déclare, si un seul
    // correspond (src/vault/obsidianRegistry.js). Réglable aussi dans Paramètres → Obsidian.
    vaultAutoRelocate: boolEnv('VAULT_AUTO_RELOCATE', true),
    // Fichier obsidian.json à lire à la place des emplacements standard ; `off` coupe la détection.
    obsidianConfigPath: String(process.env.OBSIDIAN_CONFIG_PATH || '').trim(),

    // Mode réel par défaut : sources live actives, aucune donnée de démonstration (SEED_DEMO_DATA=true pour l'ancienne démo).
    enableLiveFetch: boolEnv('ENABLE_LIVE_FETCH', true),
    seedDemoData: boolEnv('SEED_DEMO_DATA', false),
    // Complete demo: price history, simulated portfolio, decisions and models (src/db/demoShowcase.js).
    demoShowcase: boolEnv('DEMO_SHOWCASE', true),
    enableScheduler: boolEnv('ENABLE_SCHEDULER', true),
    // At start-up, run once the daily and weekly jobs whose time went by while AEGIS was off (ADR-042).
    catchUpMissedJobs: boolEnv('CATCH_UP_MISSED_JOBS', true),
    // Background service only (scripts/service-run.js): minutes without an answer of the main thread before it is started again. 0 = never.
    serviceWatchdogMinutes: watchdogMinutes(process.env.SERVICE_WATCHDOG_MINUTES),
    enableResearchAutoRun: boolEnv('ENABLE_RESEARCH_AUTORUN', false),
    enablePoliticalFetch: boolEnv('ENABLE_POLITICAL_FETCH', false),
    secContactEmail: process.env.SEC_CONTACT_EMAIL || '',
    insiderFetchBudgetMs: Math.min(intEnv('INSIDER_FETCH_BUDGET_MS', 120_000), 150_000),
    liveFetchTimeoutMs: intEnv('LIVE_FETCH_TIMEOUT_MS', 8_000),
    newsFetchTimeoutMs: intEnv('NEWS_FETCH_TIMEOUT_MS', 20_000),
    // Modèles d'URL : {ticker} = symbole d'origine (AIR.PA), {symbol} = symbole fournisseur (air.fr)
    quotesPrimaryUrl: process.env.QUOTES_PRIMARY_URL || 'https://stooq.com/q/l/?s={symbol}&f=sd2t2ohlcv&h&e=csv',
    quotesFallbackUrl: process.env.QUOTES_FALLBACK_URL || 'https://query1.finance.yahoo.com/v8/finance/chart/{ticker}?interval=1d&range=5d',
    // Flux officiels par défaut (vérifiés le 2026-12-17) : AMF (toutes actualités) et BCE (communiqués).
    // Une variable définie mais vide désactive le flux ; les flux 3 à 5 sont optionnels.
    newsRssUrls: [
      process.env.NEWS_RSS_1_URL ?? 'https://www.amf-france.org/fr/flux-rss/display/21',
      process.env.NEWS_RSS_2_URL ?? 'https://www.ecb.europa.eu/rss/press.html',
      process.env.NEWS_RSS_3_URL || '',
      process.env.NEWS_RSS_4_URL || '',
      process.env.NEWS_RSS_5_URL || '',
    ],
    newsRssNames: [
      process.env.NEWS_RSS_1_NAME || 'AMF — news',
      process.env.NEWS_RSS_2_NAME || 'ECB — press releases',
      process.env.NEWS_RSS_3_NAME || 'RSS feed 3',
      process.env.NEWS_RSS_4_NAME || 'RSS feed 4',
      process.env.NEWS_RSS_5_NAME || 'RSS feed 5',
    ],
    dividendsFeedUrl: process.env.DIVIDENDS_FEED_URL || '',
    dividendsFeedToken: process.env.DIVIDENDS_FEED_TOKEN || '',
    earningsFeedUrl: process.env.EARNINGS_FEED_URL || '',
    earningsFeedToken: process.env.EARNINGS_FEED_TOKEN || '',

    // Fournisseurs complémentaires (clés optionnelles, chiffrées côté Admin › Fournisseurs ou .env).
    fmpApiKey: process.env.FMP_API_KEY || '',
    fmpBaseUrl: process.env.FMP_BASE_URL || 'https://financialmodelingprep.com/stable',
    alphaVantageApiKey: process.env.ALPHA_VANTAGE_API_KEY || '',
    finnhubApiKey: process.env.FINNHUB_API_KEY || '',
    twelveDataApiKey: process.env.TWELVE_DATA_API_KEY || '',
    tiingoApiKey: process.env.TIINGO_API_KEY || '',
    eodhdApiKey: process.env.EODHD_API_KEY || '',
    // Mode de routage des cours : failover (défaut) ou consensus multi-sources.
    quoteFetchMode: process.env.QUOTE_FETCH_MODE === 'consensus' ? 'consensus' : 'failover',
    quoteOutlierBps: intEnv('QUOTE_OUTLIER_BPS', 200),
    quotaReserveRatio: reserveRatio(process.env.QUOTA_RESERVE_RATIO),
    // Clé maîtresse du stockage chiffré des clés fournisseurs (Admin › Fournisseurs).
    // 32 octets aléatoires en base64 ou hex ; sans elle, aucune clé fournisseur n'est stockée.
    providerSecretsKey: process.env.PROVIDER_SECRETS_KEY || '',
    providerSecretsKeyVersion: intEnv('PROVIDER_SECRETS_KEY_VERSION', 1),
    // Yahoo Finance : endpoints publics non documentés, sans clé. Conserver deux hôtes pour la redondance.
    yahooChartUrls: [process.env.YAHOO_CHART_URL_1 || 'https://query1.finance.yahoo.com/v8/finance/chart/{ticker}?interval=1d&range=5d&events=div%7Csplits',
      process.env.YAHOO_CHART_URL_2 || 'https://query2.finance.yahoo.com/v8/finance/chart/{ticker}?interval=1d&range=5d&events=div%7Csplits'],
    // Taux de change officiels sans clé : BCE Data Portal en source principale (licence BCE,
    // réutilisation autorisée avec citation de la source), Frankfurter (republication BCE) en repli.
    // Information réglementée AMF (Info-financière, DILA, Licence Ouverte) : métadonnées des publications
    // des émetteurs suivis (filtre ISIN), fenêtre glissante AMF_LOOKBACK_DAYS.
    // Les clés de cours gratuites (EODHD, Twelve Data, Alpha Vantage, Finnhub) sont déclarées plus haut.
    openFigiApiKey: process.env.OPENFIGI_API_KEY || '',
    // Actualités GDELT (gratuit, sans clé, 1 requête / 5 s) : désactivable.
    enableGdelt: boolEnv('ENABLE_GDELT', true),
    // Univers élargi : émetteurs cotés à Paris (AMF + Yahoo), hors liste de suivi (watchlist = 0).
    enableUniverse: boolEnv('ENABLE_UNIVERSE', true),
    universeMax: intEnv('UNIVERSE_MAX', 600),
    amfInfoFinanciereUrl: process.env.AMF_INFO_FINANCIERE_URL ?? 'https://www.info-financiere.gouv.fr/api/explore/v2.1',
    amfLookbackDays: intEnv('AMF_LOOKBACK_DAYS', 30),
    // Change BCE (série EXR) : même hôte que ECB_DATA_API_BASE (séries macro BCE), variable dédiée conservée.
    ecbDataApiUrl: process.env.ECB_DATA_API_URL ?? process.env.ECB_DATA_API_BASE ?? 'https://data-api.ecb.europa.eu/service/data',
    fxQuoteCurrencies: (process.env.FX_QUOTE_CURRENCIES || process.env.FRANKFURTER_QUOTE_CURRENCIES || 'USD,GBP,JPY,CHF,CAD')
      .split(',').map((currency) => currency.trim().toUpperCase()).filter(Boolean),
    // Taux de change officiels sans clé (Frankfurter v2, source BCE épinglée ; une base /v1 reste acceptée).
    frankfurterBaseUrl: process.env.FRANKFURTER_BASE_URL || 'https://api.frankfurter.dev/v2',
    frankfurterBaseCurrency: (process.env.FRANKFURTER_BASE_CURRENCY || 'EUR').toUpperCase(),
    frankfurterQuoteCurrencies: (process.env.FRANKFURTER_QUOTE_CURRENCIES || 'USD,GBP,JPY,CHF,CAD')
      .split(',').map((currency) => currency.trim().toUpperCase()).filter(Boolean),
    // BCE Data Portal (SDMX REST 2.1), US Treasury Par Yield Curve CSV, FRED CSV public, Eurostat JSON-stat 2.0, AMF BDIF — tous sans clé.
    ecbDataApiBase: process.env.ECB_DATA_API_BASE || 'https://data-api.ecb.europa.eu/service/data',
    usTreasuryCsvBase: process.env.US_TREASURY_CSV_BASE || 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv',
    fredCsvBase: process.env.FRED_CSV_BASE || 'https://fred.stlouisfed.org/graph/fredgraph.csv',
    eurostatApiBase: process.env.EUROSTAT_API_BASE || 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data',
    amfBdifApiBase: process.env.AMF_BDIF_API_BASE || 'https://bdif.amf-france.org/back/api/v1',
    // Sources institutionnelles mondiales zero-key & énergie / marché free-key (Wave 6).
    worldBankApiBase: process.env.WORLD_BANK_API_BASE || 'https://api.worldbank.org/v2',
    nyFedApiBase: process.env.NY_FED_API_BASE || 'https://markets.newyorkfed.org/api',
    imfApiBase: process.env.IMF_API_BASE || 'https://www.imf.org/external/datamapper/api/v1',
    bisApiBase: process.env.BIS_API_BASE || 'https://stats.bis.org/api/v2/data/dataflow/BIS',
    oecdApiBase: process.env.OECD_API_BASE || 'https://sdmx.oecd.org/public/rest/data',
    blsApiBase: process.env.BLS_API_BASE || 'https://api.bls.gov/publicAPI/v2/timeseries/data/',
    inseeBdmApiBase: process.env.INSEE_BDM_API_BASE || 'https://bdm.insee.fr/series/sdmx/data/SERIES_BDM',
    coingeckoApiBase: process.env.COINGECKO_API_BASE || 'https://api.coingecko.com/api/v3',
    polygonApiKey: process.env.POLYGON_API_KEY || '',
    eiaApiKey: process.env.EIA_API_KEY || '',
    backfillConcurrency: Math.max(1, Math.min(16, intEnv('BACKFILL_CONCURRENCY', 4))),
    // Envoi sortant des alertes via webhooks HTTPS chiffrés (opt-in explicite).
    enableAlertWebhooks: boolEnv('ENABLE_ALERT_WEBHOOKS', false),
    // TD-001 / ADR-019 : aucun appel acheter/vendre tant que le signal directionnel n'est pas validé.
    directionalSignalValidated: boolEnv('DIRECTIONAL_SIGNAL_VALIDATED', false),
    // Référence explicite des backtests de stratégie (titre présent en base, même devise) ; vide = aucune comparaison.
    // Résultats d'études de recherche (ex. npm run research:alpha158), lus par l'API.
    researchArtifactsDir: process.env.RESEARCH_ARTIFACTS_DIR || path.join(HOME_DIR, 'data', 'research-artifacts'),
    backtestBenchmarkTicker: (process.env.BACKTEST_BENCHMARK_TICKER || '').trim() || null,

    // Moteur LLM multi-fournisseurs : enrichissement des 7 couches d'analyse.
    // DÉSACTIVÉ par défaut (opt-in explicite). Raisons : (1) les fournisseurs
    // « keyless » sont des tiers non authentifiés — leur transmettre le ticker,
    // les titres de dépêches et les faits d'analyse est une sortie de données
    // hors du dépôt ; (2) le tilt LLM modifie le score composite, donc la
    // prévision n'est plus reproductible ; (3) aucun gain prédictif mesuré.
    // Activer en connaissance de cause avec ENABLE_LLM=true.
    enableLlm: boolEnv('ENABLE_LLM', false),
    llmTimeoutMs: intEnv('LLM_TIMEOUT_MS', 20_000),
    llmKeys: {
      GROQ_API_KEY: process.env.GROQ_API_KEY || '',
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
      GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
      CLOUDFLARE_API_KEY: process.env.CLOUDFLARE_API_KEY || '',
      NVIDIA_API_KEY: process.env.NVIDIA_API_KEY || '',
      MODELSCOPE_API_KEY: process.env.MODELSCOPE_API_KEY || '',
      COHERE_API_KEY: process.env.COHERE_API_KEY || '',
    },

    // Model on this computer and search index (off by default): src/ai/config.js, docs/local-ai-infrastructure/.
    ...localAiConfig(process.env),

    // Mutations HTTP protégées par clé API scoppée (défaut sécurisé). `false` = instance locale de démonstration.
    requireAuthForWrites: boolEnv('REQUIRE_AUTH_FOR_WRITES', true),
    // Portfolio, journal and HUMAN notes readable without a session by default, as always; `true` closes them.
    requireAuthForPrivateReads: boolEnv('REQUIRE_AUTH_FOR_PRIVATE_READS', false),
    sessionSecret: process.env.SESSION_SECRET || 'aegis-dev-session-secret-replace-in-prod-32c',
    sessionTtlMs: intEnv('SESSION_TTL_MS', 8 * 3600 * 1000),
    // À activer derrière TLS (le cookie de session n'est alors jamais envoyé en clair)
    cookieSecure: boolEnv('COOKIE_SECURE', false),
    // Empty: a random key is created at the first start and given once.
    defaultAdminApiKey: process.env.DEFAULT_ADMIN_API_KEY === PUBLIC_ADMIN_KEY ? '' : process.env.DEFAULT_ADMIN_API_KEY || '',
    discordBotToken: process.env.DISCORD_BOT_TOKEN || '',
    discordExportPath: process.env.DISCORD_EXPORT_PATH || '',
    discordApiBase: process.env.DISCORD_API_BASE || 'https://discord.com/api/v10',
    ...overrides,
  };
  return cfg;
}

export const config = loadConfig();

/** Contrôles bloquants activés explicitement par NODE_ENV=production ; aucun secret n'est affiché. */
export function productionConfigErrors(cfg) {
  if (cfg.appEnv !== 'production') return [];
  const issues = [];
  const unsafeSecret = (value) => typeof value !== 'string' || value.length < 32 || /change[-_ ]?me|replace[-_ ]?in[-_ ]?prod|mrd_dev|aegis-dev/i.test(value);
  if (unsafeSecret(cfg.sessionSecret)) issues.push('SESSION_SECRET must be random, distinct and at least 32 characters long.');
  if (unsafeSecret(cfg.defaultAdminApiKey)) issues.push('DEFAULT_ADMIN_API_KEY must be random and at least 32 characters long.');
  if (cfg.sessionSecret === cfg.defaultAdminApiKey) issues.push('SESSION_SECRET and DEFAULT_ADMIN_API_KEY must be distinct.');
  if (cfg.providerSecretsKey && masterKeyStatus(cfg.providerSecretsKey) !== 'ok') issues.push('PROVIDER_SECRETS_KEY must contain 32 random bytes (base64 or 64 hexadecimal characters).');
  if (cfg.providerSecretsKey && [cfg.sessionSecret, cfg.defaultAdminApiKey].includes(cfg.providerSecretsKey)) issues.push('PROVIDER_SECRETS_KEY must be distinct from the other secrets.');
  if (cfg.requireAuthForWrites !== true) issues.push('REQUIRE_AUTH_FOR_WRITES must remain enabled.');
  if (cfg.cookieSecure !== true) issues.push('COOKIE_SECURE=true is required behind HTTPS.');
  if ((cfg.vaultMode === 'rest' || (cfg.vaultMode === 'auto' && cfg.obsidianRestUrl)) && (!cfg.obsidianRestUrl || !cfg.obsidianRestKey)) {
    issues.push('REST mode requires OBSIDIAN_REST_URL and OBSIDIAN_REST_KEY.');
  }
  if (!['auto', 'filesystem', 'rest'].includes(cfg.vaultMode)) issues.push('OBSIDIAN_VAULT_MODE must be auto, filesystem or rest.');
  if (cfg.vaultGitBackup !== undefined && !['ask', 'on', 'off'].includes(cfg.vaultGitBackup)) issues.push('VAULT_GIT_BACKUP must be ask, on or off.');
  const validHttps = (value) => {
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && Boolean(url.hostname); }
    catch { return false; }
  };
  if (cfg.obsidianRestUrl && (!cfg.obsidianRestTlsVerify || !validHttps(cfg.obsidianRestUrl))) issues.push('The REST vault must use HTTPS with TLS verification in production.');
  // URL publique : sitemap, canonical et JSON-LD de la vitrine. Sans elle, ces
  // signaux pointeraient vers l'origine de démonstration « aegis.local ».
  if (!cfg.siteUrl) issues.push('SITE_URL is required in production (public HTTPS URL of the instance, e.g. https://example.org).');
  else if (!validHttps(cfg.siteUrl)) issues.push('SITE_URL must be an HTTPS URL without credentials.');
  const badHosts = (cfg.allowedHosts || []).filter((entry) => !hostEntry(entry));
  if (badHosts.length) issues.push(`ALLOWED_HOSTS expects exact host names, without wildcard: ${badHosts.map((entry) => entry.slice(0, 80)).join(', ')}.`);
  if (cfg.enableLiveFetch) {
    if (!cfg.quotesPrimaryUrl || !cfg.quotesFallbackUrl) issues.push('Two price URLs are required in live mode.');
    for (const [name, url] of [['QUOTES_PRIMARY_URL', cfg.quotesPrimaryUrl], ['QUOTES_FALLBACK_URL', cfg.quotesFallbackUrl],
      ...(cfg.newsRssUrls || []).map((url, i) => [`NEWS_RSS_${i + 1}_URL`, url]),
      ...(cfg.yahooChartUrls || []).map((url, i) => [`YAHOO_CHART_URL_${i + 1}`, url]),
      ['DIVIDENDS_FEED_URL', cfg.dividendsFeedUrl], ['EARNINGS_FEED_URL', cfg.earningsFeedUrl],
      ['FMP_BASE_URL', cfg.fmpBaseUrl], ['FRANKFURTER_BASE_URL', cfg.frankfurterBaseUrl],
      ['ECB_DATA_API_BASE', cfg.ecbDataApiBase], ['US_TREASURY_CSV_BASE', cfg.usTreasuryCsvBase],
      ['FRED_CSV_BASE', cfg.fredCsvBase], ['EUROSTAT_API_BASE', cfg.eurostatApiBase], ['AMF_BDIF_API_BASE', cfg.amfBdifApiBase]]) {
      if (url && !validHttps(url)) issues.push(`${name} must use HTTPS, without credentials in the URL.`);
    }
    if (cfg.fmpApiKey && (cfg.fmpApiKey.length < 12 || cfg.fmpApiKey.includes(' '))) issues.push('FMP_API_KEY must be a token without spaces of at least 12 characters.');
    for (const [label, key] of [['ALPHA_VANTAGE_API_KEY', cfg.alphaVantageApiKey], ['FINNHUB_API_KEY', cfg.finnhubApiKey], ['TWELVE_DATA_API_KEY', cfg.twelveDataApiKey], ['TIINGO_API_KEY', cfg.tiingoApiKey], ['EODHD_API_KEY', cfg.eodhdApiKey]]) {
      if (key && (key.length < 8 || /\s/.test(key))) issues.push(`${label} must be a token without spaces of at least 8 characters.`);
    }
  }
  if (cfg.discordBotToken) {
    try {
      const discord = new URL(cfg.discordApiBase);
      if (!validHttps(cfg.discordApiBase) || discord.hostname !== 'discord.com' || discord.port) throw new Error('origine');
    } catch { issues.push('DISCORD_API_BASE must point to the official HTTPS API of discord.com.'); }
  }
  const vault = path.resolve(cfg.vaultPath);
  const backups = path.resolve(cfg.vaultBackupDir);
  if (backups === vault || backups.startsWith(vault + path.sep)) issues.push('VAULT_BACKUP_DIR must be outside the vault.');
  return issues;
}
