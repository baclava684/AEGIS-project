/**
 * Exécution des scripts d'exploitation (`scripts/*.js`) dans un processus enfant : même comportement que la
 * ligne de commande, sans bloquer le serveur. Aucun shell ; le nom du script est fixé par le catalogue et les
 * arguments sont construits à partir de paramètres validés.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';

/** Environnement du processus enfant : la configuration EFFECTIVE du serveur prime sur `.env`. */
export function scriptEnv(config) {
  const env = {
    ...process.env,
    MERIDIEN_IGNORE_DOTENV: '1',
    NODE_ENV: config.appEnv,
    DB_PATH: config.dbPath,
    VAULT_BACKUP_DIR: config.vaultBackupDir,
    OBSIDIAN_VAULT_PATH: config.vaultPath,
    OBSIDIAN_VAULT_MODE: config.vaultMode,
    OBSIDIAN_REST_URL: config.obsidianRestUrl || '',
    OBSIDIAN_REST_KEY: config.obsidianRestKey || '',
    ENABLE_LIVE_FETCH: config.enableLiveFetch ? 'true' : 'false',
  };
  // Héritée d'un lanceur de tests, cette variable changerait la sortie du processus enfant.
  delete env.NODE_TEST_CONTEXT;
  // Application de bureau : `execPath` est Electron, qui n'exécute un script que dans ce mode.
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

/** Message d'erreur lisible à partir de la sortie d'erreur d'un script (sans pile d'appels). */
function errorLine(stderr) {
  const lines = String(stderr || '').split('\n').map((l) => l.trim())
    .filter((l) => l && !/ExperimentalWarning|--trace-warnings|^at |^\^|^node:|^Node\.js /.test(l));
  return (lines.find((l) => /^([A-Za-z]*Error|Erreur)\b/.test(l)) || lines.at(-1) || '').slice(0, 300);
}

/** Premier objet JSON de la sortie standard (un script peut journaliser avant son rapport). */
export function parseJsonOutput(stdout) {
  const text = String(stdout || '');
  const start = text.startsWith('{') ? 0 : text.indexOf('\n{') + 1;
  if (!text.startsWith('{') && start === 0) throw new Error('Le script n’a produit aucun rapport lisible.');
  return JSON.parse(text.slice(start).trim());
}

/**
 * @param {string} name fichier de `scripts/`
 * @param {string[]} args
 * @param {{config: object, children: Set<object>, timeoutMs?: number, okCodes?: number[]}} options
 * @returns {Promise<{stdout: string, code: number}>}
 */
export function runScript(name, args, { config, children, timeoutMs = 15 * 60_000, okCodes = [0] }) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [path.join(ROOT_DIR, 'scripts', name), ...args], {
      cwd: ROOT_DIR, env: scriptEnv(config), timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      children.delete(child);
      const code = err ? err.code : 0;
      if (err?.killed) return reject(new Error('Opération interrompue (délai dépassé ou arrêt du service).'));
      if (!okCodes.includes(code)) return reject(new Error(errorLine(stderr) || `Le script s’est terminé avec le code ${code}.`));
      return resolve({ stdout, code });
    });
    children.add(child);
  });
}
