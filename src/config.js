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

export function loadConfig(overrides = {}) {
  const cfg = {
    brandName: process.env.BRAND_NAME || 'Méridien',
    landingVariant: Number(process.env.LANDING_VARIANT || 1),
    primaryLocale: process.env.PRIMARY_LOCALE || 'fr-FR',
    timezone: process.env.TIMEZONE || 'Europe/Paris',
    themeDefault: process.env.THEME_DEFAULT || 'dark',
    version: '1.0.0',
    engineId: 'méridien-engine@1.0.0',

    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT || 3000),

    // Ne faire confiance à X-Forwarded-For QUE derrière un reverse proxy déclaré (sinon usurpation IP → contournement du rate-limit)
    trustProxy: boolEnv('TRUST_PROXY', false),

    dbPath: path.resolve(ROOT_DIR, process.env.DB_PATH || './data/meridien.db'),
    vaultPath: path.resolve(ROOT_DIR, process.env.OBSIDIAN_VAULT_PATH || './Méridien-Vault'),
    vaultBackupDir: path.resolve(ROOT_DIR, process.env.VAULT_BACKUP_DIR || './.vault-backups'),
    obsidianRestUrl: process.env.OBSIDIAN_REST_URL || '',
    obsidianRestKey: process.env.OBSIDIAN_REST_KEY || '',

    enableLiveFetch: boolEnv('ENABLE_LIVE_FETCH', false),
    enableScheduler: boolEnv('ENABLE_SCHEDULER', true),

    sessionSecret: process.env.SESSION_SECRET || 'meridien-dev-session-secret-replace-in-prod-32c',
    defaultAdminApiKey: process.env.DEFAULT_ADMIN_API_KEY || 'mrd_dev_admin_key_replace_in_prod',
    discordBotToken: process.env.DISCORD_BOT_TOKEN || '',
    discordExportPath: process.env.DISCORD_EXPORT_PATH || '',
    ...overrides,
  };
  return cfg;
}

export const config = loadConfig();
