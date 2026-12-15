/**
 * `npm run vault:audit` — audit du vault Obsidian en LECTURE SEULE.
 *
 * Rapport JSON sur la sortie standard : liens cassés, notes orphelines, frontmatter absent ou
 * incomplet, identifiants et titres dupliqués, notes vides. Code de sortie 0 (rapport uniquement).
 * Aucune base ouverte, aucun verrou, aucun dossier créé : seuls `list` et `read` sont appelés.
 *
 * Options : `--vault <chemin>` (force le mode système de fichiers sur ce chemin).
 */
import { loadConfig } from '../src/config.js';
import { FsVaultStorage, RestVaultStorage } from '../src/vault/storage.js';
import { auditVault } from '../src/vault/audit.js';

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

const cfg = loadConfig();
const forcedPath = argValue('--vault');
const mode = String(cfg.vaultMode || 'auto').toLowerCase();
const wantsRest = !forcedPath && (mode === 'rest' || (mode === 'auto' && Boolean(cfg.obsidianRestUrl) && Boolean(cfg.obsidianRestKey)));

let report;
try {
  const storage = wantsRest
    ? new RestVaultStorage({ baseUrl: cfg.obsidianRestUrl, apiKey: cfg.obsidianRestKey, timeoutMs: cfg.obsidianRestTimeoutMs, rejectUnauthorized: cfg.obsidianRestTlsVerify })
    : new FsVaultStorage(forcedPath || cfg.vaultPath);
  report = await auditVault(storage);
} catch (err) {
  report = { read_only: true, ok: false, error: err.message };
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = 0;
