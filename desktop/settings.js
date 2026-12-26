/** Réglages de l'application de bureau et choix du dossier de données. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { replaceNow, settleNow } from './replace.js';

export const DEFAULTS = Object.freeze({ workspace: null, intro: 'full', background: true, backgroundNoticeShown: false, updates: true, updateNotice: null, locale: 'en', newKey: false, window: null });
const INTROS = ['full', 'short', 'none'];

export function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const w = s.window; const bounds = w && ['width', 'height'].every((k) => Number.isInteger(w[k]) && w[k] >= 400 && w[k] <= 20_000);
  return {
    workspace: typeof s.workspace === 'string' && path.isAbsolute(s.workspace) ? s.workspace : null,
    intro: INTROS.includes(s.intro) ? s.intro : DEFAULTS.intro,
    background: typeof s.background === 'boolean' ? s.background : DEFAULTS.background,
    backgroundNoticeShown: s.backgroundNoticeShown === true,
    updates: typeof s.updates === 'boolean' ? s.updates : DEFAULTS.updates,
    updateNotice: ['nogit', 'signin', 'installer'].includes(s.updateNotice) ? s.updateNotice : null,
    locale: s.locale === 'fr' ? 'fr' : 'en',
    newKey: s.newKey === true, // the folder was made just before a restart: its key is still to be shown
    window: bounds ? { width: w.width, height: w.height, x: Number.isInteger(w.x) ? w.x : null, y: Number.isInteger(w.y) ? w.y : null, maximized: w.maximized === true, fullscreen: w.fullscreen === true } : null,
  };
}

export class Settings {
  constructor(file) {
    this.file = file;
    try { this.values = sanitizeSettings(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { this.values = { ...DEFAULTS }; }
  }

  get(key) { return this.values[key]; }

  set(changes) {
    this.values = sanitizeSettings({ ...this.values, ...changes });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.values, null, 2)); replaceNow(tmp, this.file);
    return this.values;
  }
}

/** Un dossier AEGIS existant contient une base ou un fichier .env ; un dossier de sources contient aussi `src/server.js`. */
export const isWorkspace = (dir) => ['data/aegis.db', '.env', 'src/server.js'].some((f) => fs.existsSync(path.join(dir, f)));

/**
 * Prépare un nouveau dossier. Les secrets sont tirés au hasard et restent dans `.env`, lisible par le seul utilisateur.
 * Un fichier existant n'est jamais modifié.
 */
export function prepareWorkspace(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const env = path.join(dir, '.env');
  if (isWorkspace(dir)) return { created: false, env };
  const secret = () => crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(env, `# AEGIS — configuration of this computer. Do not share this file.\n# Key to enter in System > Administration to open a session.\nDEFAULT_ADMIN_API_KEY=${secret()}\nSESSION_SECRET=${secret()}\n# Encrypts the provider keys entered in the application. Keep it with your backups.\nPROVIDER_SECRETS_KEY=${secret()}\nOBSIDIAN_VAULT_PATH=./AEGIS-Vault\n`, { flag: 'wx', mode: 0o600 });
  settleNow(env); // the keys typed later in the application cannot be read without it
  return { created: true, env };
}

/** Fenêtre restaurée seulement si elle reste visible sur un écran actuel (écran débranché, résolution changée). */
export function visibleBounds(saved, displays) {
  if (!saved) return null;
  const { width, height, x, y } = saved;
  if (x === null || y === null) return { width, height };
  const fits = displays.some(({ workArea: a }) => x + width > a.x + 120 && x < a.x + a.width - 120 && y >= a.y - 8 && y < a.y + a.height - 80);
  return fits ? { width, height, x, y } : { width, height };
}
