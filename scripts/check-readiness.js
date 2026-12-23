import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, productionConfigErrors, PUBLIC_ADMIN_KEY } from '../src/config.js';
import { createLiveAdapters } from '../src/ingestion/live.js';
import { RestVaultStorage } from '../src/vault/storage.js';
import { hashApiKey } from '../src/db/seed.js';
import { countDemoRows, countUnverifiedLegacyRows } from '../src/db/demoData.js';
import { purchaseTaxListOutdated } from '../src/engine/purchaseTax.js';

const online = process.argv.includes('--online');
const issues = productionConfigErrors({ ...config, appEnv: 'production' });
const checks = {};
if (config.appEnv !== 'production') issues.push('NODE_ENV is not set to production.');
if (!config.enableLiveFetch) issues.push('ENABLE_LIVE_FETCH is disabled.');
if (!config.newsRssUrls.some(Boolean)) issues.push('No RSS feed configured.');
if (!config.dividendsFeedUrl) issues.push('Dividend feed not configured.');
if (!config.earningsFeedUrl) issues.push('Earnings feed not configured.');
if (purchaseTaxListOutdated(new Date().toISOString().slice(0, 10))) issues.push('The French list of taxed shares is older than this year: update config/purchase-taxes.json (docs/PURCHASE-TAXES.md).');
let db;
try {
  if (!fs.existsSync(config.dbPath)) throw new Error('absent');
  db = new DatabaseSync(config.dbPath, { readOnly: true });
  const companyCount = db.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  const demoCount = countDemoRows(db);
  const unverifiedLegacyCount = countUnverifiedLegacyRows(db);
  const unsafeKey = Boolean(db.prepare('SELECT 1 FROM api_keys WHERE active = 1 AND key_hash = ?').get(hashApiKey(PUBLIC_ADMIN_KEY)));
  const tickersWithoutQuote = db.prepare("SELECT ticker FROM companies WHERE watchlist = 1 AND NOT EXISTS (SELECT 1 FROM quotes_daily q WHERE q.ticker=companies.ticker AND q.date >= date('now','-7 day') AND q.date <= date('now') AND q.close > 0)").all().length;
  checks.database = { status: 'ok', companies: companyCount, demo_rows: demoCount, unverified_legacy_rows: unverifiedLegacyCount, tickers_without_recent_quote: tickersWithoutQuote, dev_key_active: unsafeKey };
  if (!companyCount) issues.push('No real company recorded.');
  if (demoCount) issues.push('The database contains demo data.');
  if (unverifiedLegacyCount) issues.push('Some historical data requires provenance verification.');
  if (unsafeKey) issues.push('A development administrator key is still active.');
  if (tickersWithoutQuote) issues.push(`${tickersWithoutQuote} tracked company(ies) without a recent price.`);
} catch {
  checks.database = { status: 'error', message: 'Database missing or migrations incomplete.' };
  issues.push('Database missing or unreadable.');
}
const isRest = config.vaultMode === 'rest' || (config.vaultMode === 'auto' && config.obsidianRestUrl && config.obsidianRestKey);
checks.vault = { mode: isRest ? 'rest' : 'filesystem', status: isRest ? 'non_verifie' : (fs.existsSync(config.vaultPath) ? 'present' : 'absent') };
if (!isRest && checks.vault.status === 'absent') issues.push('File system vault not found.');
const sqliteDir = path.join(config.vaultBackupDir, 'sqlite');
const backups = fs.existsSync(sqliteDir) ? fs.readdirSync(sqliteDir).filter((name) => name.endsWith('.sqlite')).length : 0;
checks.backups = { sqlite_snapshots: backups, vault_snapshots: fs.existsSync(config.vaultBackupDir) ? fs.readdirSync(config.vaultBackupDir).filter((name) => name.startsWith('vault-snapshot-')).length : 0 };
if (!backups) issues.push('No SQLite backup found.');
if (!isRest && !checks.backups.vault_snapshots) issues.push('No vault snapshot found.');

if (online && db && checks.database.status === 'ok' && config.enableLiveFetch) {
  const adapters = createLiveAdapters({ db, config });
  const ticker = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker LIMIT 1').get()?.ticker;
  const probes = [];
  const run = async (name, fn) => {
    try { await fn(); checks[name] = { status: 'ok' }; }
    catch { checks[name] = { status: 'error', message: 'Invalid connection or data; check the logs without disclosing any secret.' }; issues.push(`Network check failed: ${name}.`); }
  };
  if (ticker) {
    probes.push(run('quotes_primary', () => adapters.quotes_primary(ticker)));
    probes.push(run('quotes_fallback', () => adapters.quotes_fallback(ticker)));
  } else issues.push('No ticker available to test prices.');
  for (let i = 0; i < 3; i++) if (config.newsRssUrls[i]) probes.push(run(`news_rss_${i + 1}`, () => adapters[`news_rss_${i + 1}`]()));
  if (config.dividendsFeedUrl) probes.push(run('dividends_feed', () => adapters.dividends_feed()));
  if (config.earningsFeedUrl) probes.push(run('earnings_feed', () => adapters.earnings_feed()));
  if (isRest && config.obsidianRestUrl && config.obsidianRestKey && (config.appEnv !== 'production' || (config.obsidianRestTlsVerify && config.obsidianRestUrl.startsWith('https://')))) {
    probes.push(run('obsidian_rest', async () => {
      const storage = new RestVaultStorage({ baseUrl: config.obsidianRestUrl, apiKey: config.obsidianRestKey, timeoutMs: config.obsidianRestTimeoutMs, rejectUnauthorized: config.obsidianRestTlsVerify });
      if (await storage.read('vault_index.json') === null) throw new Error('index missing');
    }));
  }
  if (config.discordBotToken) {
    probes.push(run('discord_bot', async () => {
      const base = new URL(config.discordApiBase);
      if (config.appEnv === 'production' && (base.protocol !== 'https:' || base.hostname !== 'discord.com')) throw new Error('Unofficial Discord origin');
      const headers = { Authorization: `Bot ${config.discordBotToken}` };
      const request = async (url) => {
        const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(config.liveFetchTimeoutMs) });
        if (!response.ok) throw new Error('Discord HTTP');
      };
      await request(`${config.discordApiBase.replace(/\/$/, '')}/users/@me`);
      const channels = db.prepare("SELECT channel_id FROM discord_sources WHERE active=1 AND access_mode='bot_official' AND channel_id IS NOT NULL").all();
      for (const channel of channels) await request(`${config.discordApiBase.replace(/\/$/, '')}/channels/${encodeURIComponent(channel.channel_id)}`);
      checks.discord_channels_checked = channels.length;
    }));
  }
  await Promise.all(probes);
}
if (db) db.close();
if (!online) issues.push('Network checks not run: rerun with --online from the production environment.');
if (online && (!config.enableLiveFetch || !checks.quotes_primary)) issues.push('Network check of real sources not performed.');
checks.tls_and_restore = { status: 'verification_manuelle', note: 'Check external HTTPS, firewall, monitoring and restore in an isolated environment.' };
const report = { status: issues.length ? 'non_pret' : 'sources_sondees_verifications_manuelles_restantes', online, checks, issues };
console.log(JSON.stringify(report, null, 2));
if (issues.length) process.exitCode = 1;
