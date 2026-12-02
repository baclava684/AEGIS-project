import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Charge le fichier `.env` à la racine du dépôt (README, étape 1) dans `process.env`.
 * - N'écrase jamais une variable déjà définie dans l'environnement (sémantique `--env-file`).
 * - Silencieux si le fichier est absent ou illisible : la config retombe sur les défauts.
 * - Exposé pour être testable ; appelé une fois au chargement du module.
 */
export function loadDotEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (typeof process.loadEnvFile !== 'function') return false;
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

export function loadConfig(overrides = {}) {
  const cfg = {
    appEnv: process.env.NODE_ENV || 'development',
    brandName: process.env.BRAND_NAME || 'Méridien',
    landingVariant: Number(process.env.LANDING_VARIANT || 1),
    primaryLocale: process.env.PRIMARY_LOCALE || 'fr-FR',
    timezone: process.env.TIMEZONE || 'Europe/Paris',
    themeDefault: process.env.THEME_DEFAULT === 'light' ? 'light' : 'dark',
    version: '1.0.0',
    engineId: 'méridien-engine@1.0.0',

    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT || 3000),

    // Ne faire confiance à X-Forwarded-For QUE derrière un reverse proxy déclaré (sinon usurpation IP → contournement du rate-limit)
    trustProxy: boolEnv('TRUST_PROXY', false),
    // Fuseau d'interprétation des cadences calendaires des jobs (ADR-004/009)
    timezone: process.env.TIMEZONE || 'Europe/Paris',

    dbPath: path.resolve(ROOT_DIR, process.env.DB_PATH || './data/meridien.db'),
    vaultPath: path.resolve(ROOT_DIR, process.env.OBSIDIAN_VAULT_PATH || './Méridien-Vault'),
    vaultBackupDir: path.resolve(ROOT_DIR, process.env.VAULT_BACKUP_DIR || './.vault-backups'),
    obsidianRestUrl: process.env.OBSIDIAN_REST_URL || '',
    obsidianRestKey: process.env.OBSIDIAN_REST_KEY || '',
    // auto : Mode 2 (REST) uniquement si URL + clé sont fournies ; `filesystem` force le Mode 1
    vaultMode: process.env.OBSIDIAN_VAULT_MODE || 'auto',
    obsidianRestTimeoutMs: intEnv('OBSIDIAN_REST_TIMEOUT_MS', 10_000),
    // La vérification TLS ne peut être désactivée qu'en développement isolé.
    obsidianRestTlsVerify: boolEnv('OBSIDIAN_REST_TLS_VERIFY', true),

    enableLiveFetch: boolEnv('ENABLE_LIVE_FETCH', false),
    enableScheduler: boolEnv('ENABLE_SCHEDULER', true),
    liveFetchTimeoutMs: intEnv('LIVE_FETCH_TIMEOUT_MS', 8_000),
    // Modèles d'URL : {ticker} = symbole d'origine (AIR.PA), {symbol} = symbole fournisseur (air.fr)
    quotesPrimaryUrl: process.env.QUOTES_PRIMARY_URL || 'https://stooq.com/q/l/?s={symbol}&f=sd2t2ohlcv&h&e=csv',
    quotesFallbackUrl: process.env.QUOTES_FALLBACK_URL || 'https://query1.finance.yahoo.com/v8/finance/chart/{ticker}?interval=1d&range=5d',
    newsRssUrls: [process.env.NEWS_RSS_1_URL || '', process.env.NEWS_RSS_2_URL || '', process.env.NEWS_RSS_3_URL || ''],
    newsRssNames: [process.env.NEWS_RSS_1_NAME || 'Flux RSS 1', process.env.NEWS_RSS_2_NAME || 'Flux RSS 2', process.env.NEWS_RSS_3_NAME || 'Flux RSS 3'],
    dividendsFeedUrl: process.env.DIVIDENDS_FEED_URL || '',
    dividendsFeedToken: process.env.DIVIDENDS_FEED_TOKEN || '',
    earningsFeedUrl: process.env.EARNINGS_FEED_URL || '',
    earningsFeedToken: process.env.EARNINGS_FEED_TOKEN || '',

    // Mutations HTTP protégées par clé API scoppée (défaut sécurisé). `false` = instance locale de démonstration.
    requireAuthForWrites: boolEnv('REQUIRE_AUTH_FOR_WRITES', true),
    sessionSecret: process.env.SESSION_SECRET || 'meridien-dev-session-secret-replace-in-prod-32c',
    sessionTtlMs: intEnv('SESSION_TTL_MS', 8 * 3600 * 1000),
    // À activer derrière TLS (le cookie de session n'est alors jamais envoyé en clair)
    cookieSecure: boolEnv('COOKIE_SECURE', false),
    defaultAdminApiKey: process.env.DEFAULT_ADMIN_API_KEY || 'mrd_dev_admin_key_replace_in_prod',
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
  const unsafeSecret = (value) => typeof value !== 'string' || value.length < 32 || /change[-_ ]?me|replace[-_ ]?in[-_ ]?prod|mrd_dev|meridien-dev/i.test(value);
  if (unsafeSecret(cfg.sessionSecret)) issues.push('SESSION_SECRET doit être aléatoire, distinct et comporter au moins 32 caractères.');
  if (unsafeSecret(cfg.defaultAdminApiKey)) issues.push('DEFAULT_ADMIN_API_KEY doit être aléatoire et comporter au moins 32 caractères.');
  if (cfg.sessionSecret === cfg.defaultAdminApiKey) issues.push('SESSION_SECRET et DEFAULT_ADMIN_API_KEY doivent être distincts.');
  if (cfg.requireAuthForWrites !== true) issues.push('REQUIRE_AUTH_FOR_WRITES doit rester activé.');
  if (cfg.cookieSecure !== true) issues.push('COOKIE_SECURE=true est requis derrière HTTPS.');
  if ((cfg.vaultMode === 'rest' || (cfg.vaultMode === 'auto' && cfg.obsidianRestUrl)) && (!cfg.obsidianRestUrl || !cfg.obsidianRestKey)) {
    issues.push('Le mode REST exige OBSIDIAN_REST_URL et OBSIDIAN_REST_KEY.');
  }
  if (!['auto', 'filesystem', 'rest'].includes(cfg.vaultMode)) issues.push('OBSIDIAN_VAULT_MODE doit valoir auto, filesystem ou rest.');
  const validHttps = (value) => {
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && Boolean(url.hostname); }
    catch { return false; }
  };
  if (cfg.obsidianRestUrl && (!cfg.obsidianRestTlsVerify || !validHttps(cfg.obsidianRestUrl))) issues.push('Le vault REST doit utiliser HTTPS avec vérification TLS en production.');
  if (cfg.enableLiveFetch) {
    if (!cfg.quotesPrimaryUrl || !cfg.quotesFallbackUrl) issues.push('Deux URL de cours sont requises en mode live.');
    for (const [name, url] of [['QUOTES_PRIMARY_URL', cfg.quotesPrimaryUrl], ['QUOTES_FALLBACK_URL', cfg.quotesFallbackUrl],
      ...cfg.newsRssUrls.map((url, i) => [`NEWS_RSS_${i + 1}_URL`, url]),
      ['DIVIDENDS_FEED_URL', cfg.dividendsFeedUrl], ['EARNINGS_FEED_URL', cfg.earningsFeedUrl]]) {
      if (url && !validHttps(url)) issues.push(`${name} doit utiliser HTTPS, sans identifiants dans l’URL.`);
    }
  }
  if (cfg.discordBotToken) {
    try {
      const discord = new URL(cfg.discordApiBase);
      if (!validHttps(cfg.discordApiBase) || discord.hostname !== 'discord.com' || discord.port) throw new Error('origine');
    } catch { issues.push('DISCORD_API_BASE doit viser l’API HTTPS officielle de discord.com.'); }
  }
  const vault = path.resolve(cfg.vaultPath);
  const backups = path.resolve(cfg.vaultBackupDir);
  if (backups === vault || backups.startsWith(vault + path.sep)) issues.push('VAULT_BACKUP_DIR doit être extérieur au vault.');
  return issues;
}
