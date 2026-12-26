/**
 * Backends de stockage du vault Obsidian.
 *
 * - `FsVaultStorage`   : Mode 1 — accès système direct (prioritaire, `OBSIDIAN_VAULT_PATH`).
 * - `RestVaultStorage` : Mode 2 — repli Obsidian Local REST API (conteneur sans montage du vault).
 *
 * Les deux implémentent exactement la même interface asynchrone, ce qui permet à
 * `ObsidianVaultClient` d'appliquer une seule fois les invariants (idempotence par `id`,
 * préservation des blocs `HUMAN`, détection de conflit, file de reprise) quel que soit le mode.
 *
 * Tous les chemins sont RELATIFS au vault, en POSIX (`/`), et validés par
 * `normalizeVaultRelPath()` : c'est la barrière de confinement docs/SECURITY-OPERATIONS.md (Protecting research data).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { writeSettled } from '../durableFile.js';
import { Patience } from '../heldFiles.js';

function pathEscape(raw) {
  const err = new Error(`Path outside the Obsidian vault refused: ${raw}`);
  err.code = 'VAULT_PATH_ESCAPE';
  err.statusCode = 400;
  return err;
}

function unavailable(message, cause = null) {
  const err = new Error(message);
  err.code = 'VAULT_UNAVAILABLE';
  if (cause) err.cause = cause;
  return err;
}

/**
 * Normalise un chemin relatif au vault et REFUSE tout ce qui pourrait en sortir :
 * chemin absolu, lecteur Windows, segment `..`, octet NUL. Retourne un chemin POSIX.
 */
export function normalizeVaultRelPath(relPath) {
  const raw = String(relPath ?? '');
  if (raw.includes('\0')) throw pathEscape(raw);
  const unified = raw.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) throw pathEscape(raw);
  const parts = [];
  for (const seg of unified.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw pathEscape(raw);
    parts.push(seg);
  }
  if (parts.length === 0) throw pathEscape(raw);
  return parts.join('/');
}

// ---------------------------------------------------------------------------
// Mode 1 — système de fichiers
// ---------------------------------------------------------------------------
/** Mark of this computer in the locks it writes: the number of a program means nothing elsewhere. */
const COMPUTER = crypto.createHash('sha256').update(os.hostname()).digest('hex').slice(0, 12);
export const newLock = () => `${process.pid}:${Date.now()}:${COMPUTER}${crypto.randomBytes(12).toString('hex')}`;
/** Whether a lock was written on this computer. `null`: it carries no mark, as those of the versions before this one. */
export function isLockFromHere(text) {
  const mark = /^\d+:\d+:([0-9a-f]{12})[0-9a-f]{24}$/.exec(String(text).trim())?.[1];
  return mark ? mark === COMPUTER : null;
}

/**
 * A lock whose writer, on this computer, is gone, and at least `staleMs` old. Its program is dead; or the lock is older than the start of the machine, or, with our own number, than
 * the start of this process: the number was given again since. In a container, where the application always has the same one, such a lock was never taken again.
 * @returns {boolean | null} `null` when the text is not that of a lock
 */
export function isAbandonedLock(text, staleMs) {
  const [, pid, stamp] = (/^(\d+):(\d+):[A-Za-z0-9]+$/.exec(String(text).trim()) ?? []).map(Number);
  if (!stamp) return null;
  if (Date.now() - stamp < staleMs) return false;
  if (stamp < Date.now() - os.uptime() * 1000 - 60_000 || (pid === process.pid && stamp < performance.timeOrigin)) return true;
  if (!(pid > 0)) return false;
  try { process.kill(pid, 0); return false; } catch (err) { return err.code === 'ESRCH'; }
}

export class FsVaultStorage {
  #patience;

  /** @param {string} rootPath @param {{ patience?: Patience }} [options] */
  constructor(rootPath, { patience = new Patience() } = {}) {
    this.#patience = patience;
    this.kind = 'filesystem';
    this.rootPath = path.resolve(rootPath);
    /** The folder has already been used: if it is not there, it is gone, and must not be made again. */
    this.known = false;
  }

  /** Folder already used and no longer there: unplugged drive, folder moved or removed. An unplugged drive can also leave an empty folder behind. */
  missing() {
    if (!this.known) return false;
    try { return fs.readdirSync(this.rootPath).length === 0; } catch (err) { return err.code === 'ENOENT' || err.code === 'ENOTDIR'; }
  }

  #refuseIfMissing() {
    if (this.missing()) throw unavailable('The notes folder is missing: unplugged drive, or folder moved. AEGIS waits for it.');
  }

  #abs(rel) {
    const safe = normalizeVaultRelPath(rel);
    const abs = path.resolve(this.rootPath, safe);
    // Seconde barrière : même avec un chemin normalisé, on vérifie l'appartenance à la racine.
    if (abs !== this.rootPath && !abs.startsWith(this.rootPath + path.sep)) throw pathEscape(rel);
    // Refuser un lien symbolique dans tout segment existant : la validation lexicale seule
    // autoriserait un dossier du vault à rediriger l'écriture vers l'extérieur.
    let current = this.rootPath;
    try { if (fs.lstatSync(current).isSymbolicLink()) throw pathEscape(rel); }
    catch (err) { if (err.code !== 'ENOENT') throw err; this.#refuseIfMissing(); }
    for (const part of safe.split('/')) {
      current = path.join(current, part);
      try { if (fs.lstatSync(current).isSymbolicLink()) throw pathEscape(rel); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    return abs;
  }

  async mkdirs(folders) {
    this.#refuseIfMissing();
    for (const folder of folders) {
      const abs = this.#abs(folder);
      fs.mkdirSync(abs, { recursive: true });
      this.#abs(folder); // refuser également un segment modifié pendant l'opération
    }
  }

  async read(rel) {
    try {
      const abs = this.#abs(rel);
      return await this.#patience.try(() => fs.readFileSync(abs, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  /**
   * Empreinte bon marché d'un fichier (périphérique, inode, taille, mtime en ns) sans le lire.
   * Toute écriture passe par un renommage atomique : un nouvel inode change l'empreinte,
   * y compris pour une écriture d'un autre processus. `null` si le fichier est absent.
   */
  async signature(rel) {
    try {
      const st = fs.statSync(this.#abs(rel), { bigint: true });
      return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}`;
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  /**
   * `over`: text that this writing replaces, as it was read (`null`: no file). If the file holds something else at the moment of its replacement, the person has saved it
   * meanwhile: nothing is covered, and the note is written later from what they wrote.
   * @param {string} rel @param {string} content @param {{ over?: string | null }} [options]
   */
  async write(rel, content, { over } = {}) {
    const abs = this.#abs(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
    const text = () => { try { return fs.readFileSync(abs, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };
    try {
      await writeSettled(tmp, content);
      await this.#patience.try(() => {
        if (over !== undefined && text() !== over) throw unavailable(`${rel} has just been changed by another program: written again later.`);
        fs.renameSync(tmp, abs);
      });
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* held too: the refusal of the writing is what matters */ }
      throw err;
    }
  }

  /**
   * Acquisition atomique locale.
   * - verrou bien formé : retiré si le PID est mort ET que le bail est expiré ; un verrou antérieur au démarrage de la
   *   machine est forcément mort, même si le système a depuis donné ce numéro à un autre programme ;
   * - verrou mal formé (crash pendant l'écriture, ancien format) : récupéré
   *   uniquement après `staleMs` d'après son mtime, sans voler un verrou actif ;
   * - verrou de récupération `.reclaim` résiduel : même règle de péremption ;
   * - `left` : locks this process knows it left behind, taken again at once.
   */
  async acquireLock(rel, value, staleMs, left = new Set()) {
    this.#refuseIfMissing();
    const abs = this.#abs(rel);
    const create = () => {
      try { fs.writeFileSync(abs, value, { encoding: 'utf8', flag: 'wx', mode: 0o600 }); return true; }
      catch (err) { if (err.code === 'EEXIST') return false; throw err; }
    };
    if (await this.#patience.try(create)) return true;
    const recovery = `${abs}.reclaim`;
    const isStale = (file, maxAgeMs = staleMs) => {
      try { return Date.now() - fs.statSync(file).mtimeMs >= maxAgeMs; }
      catch (err) { if (err.code === 'ENOENT') return false; throw err; }
    };
    const openRecovery = () => {
      try { return fs.openSync(recovery, 'wx', 0o600); }
      catch (err) {
        if (err.code !== 'EEXIST') throw err;
        // Le verrou de récupération ne protège qu'une section très courte :
        // exiger une péremption longue avant de le considérer comme résiduel.
        if (!isStale(recovery, Math.max(staleMs, 5 * 60_000))) return null;
        try { fs.unlinkSync(recovery); } catch (unlinkErr) { if (unlinkErr.code !== 'ENOENT') throw unlinkErr; }
        try { return fs.openSync(recovery, 'wx', 0o600); }
        catch (retryErr) { if (retryErr.code === 'EEXIST') return null; throw retryErr; }
      }
    };
    let fd;
    try {
      fd = openRecovery();
      if (fd === null) return false;
      const held = fs.readFileSync(abs, 'utf8');
      const abandoned = left.has(held) || isAbandonedLock(held, staleMs);
      if (abandoned ?? isStale(abs)) fs.unlinkSync(abs);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    } finally {
      if (fd !== undefined && fd !== null) { fs.closeSync(fd); fs.rmSync(recovery, { force: true }); }
    }
    return this.#patience.try(create);
  }

  async releaseLock(rel, value) {
    const abs = this.#abs(rel);
    try { await this.#patience.try(() => { if (fs.readFileSync(abs, 'utf8') === value) fs.unlinkSync(abs); }); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }

  /** Whether a file changed less than `ms` ago. A date in the future, from another clock, says nothing: it counts as old. */
  async changedWithin(rel, ms) {
    const age = Date.now() - fs.statSync(this.#abs(rel)).mtimeMs;
    return age >= 0 && age < ms;
  }

  async exists(rel) {
    return fs.existsSync(this.#abs(rel));
  }

  async remove(rel) {
    try {
      const abs = this.#abs(rel);
      await this.#patience.try(() => fs.unlinkSync(abs));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  /** Liste récursive des fichiers (chemins relatifs POSIX), hors dotfiles et dossiers exclus. */
  async list({ excludeDirs = [] } = {}) {
    const out = [];
    const walk = (dir, prefix) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || excludeDirs.includes(ent.name)) continue;
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        if (ent.isDirectory()) walk(path.join(dir, ent.name), rel);
        else out.push(rel);
      }
    };
    walk(this.rootPath, '');
    return out.sort();
  }

  /**
   * State of a listed file without reading it: the same as the last time, the file has not changed. The change date (`ctime`) also moves when a tool restores the old
   * modification date. `null`: to be read. That is the case of a link (refused by `read`) and of a file changed within two seconds, the precision of some drives: a
   * second change in the same instant would not be seen.
   */
  stamp(rel) {
    let st; try { st = fs.lstatSync(path.join(this.rootPath, rel), { bigint: true }); } catch { return null; }
    const changed = Number((st.mtimeNs > st.ctimeNs ? st.mtimeNs : st.ctimeNs) / 1_000_000n);
    return st.isFile() && Date.now() - changed > 2000 ? `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}` : null;
  }
}

// ---------------------------------------------------------------------------
// Mode 2 — Obsidian Local REST API
// ---------------------------------------------------------------------------
function httpRequest(url, { method = 'GET', headers = {}, body = null, timeoutMs = 10_000, rejectUnauthorized = true, agent = undefined } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch (err) {
      reject(unavailable('Invalid Obsidian REST URL.', err));
      return;
    }
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.request(target, { method, headers, rejectUnauthorized, agent }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(unavailable(`Obsidian REST timeout after ${timeoutMs} ms (${method})`));
    });
    req.on('error', (err) => {
      reject(err.code === 'VAULT_UNAVAILABLE' ? err : unavailable('Obsidian REST unreachable.', err));
    });
    if (body !== null) req.write(body);
    req.end();
  });
}

export class RestVaultStorage {
  /**
   * @param {object} opts
   * @param {string} opts.baseUrl           ex. `https://127.0.0.1:27124`
   * @param {string} opts.apiKey            clé du plugin Local REST API
   * @param {number} [opts.timeoutMs]
   * @param {boolean} [opts.rejectUnauthorized] `false` pour accepter le certificat auto-signé du plugin
   * @param {Function} [opts.requestImpl]  injection pour les tests
   */
  constructor({ baseUrl, apiKey, timeoutMs = 10_000, rejectUnauthorized = true, requestImpl = httpRequest }) {
    this.kind = 'rest';
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
    this.rejectUnauthorized = rejectUnauthorized;
    this.requestImpl = requestImpl;
    this.lastFailed = false;
    if (!this.baseUrl) throw new Error('OBSIDIAN_REST_URL is required for the vault’s REST mode.');
    /** Obsidian on this computer: so was the program that wrote a lock without mark there. */
    this.local = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(this.baseUrl);
    // Agent dédié SANS keep-alive : après un redémarrage du plugin, un socket poolé réutilisé
    // échouerait en « socket hang up » au lieu de retenter proprement sur une connexion neuve.
    const isHttps = this.baseUrl.startsWith('https:');
    this.agent = isHttps
      ? new https.Agent({ keepAlive: false, rejectUnauthorized })
      : new http.Agent({ keepAlive: false });
  }

  #url(rel) {
    const safe = normalizeVaultRelPath(rel);
    const encoded = safe.split('/').map((s) => encodeURIComponent(s)).join('/');
    return `${this.baseUrl}/vault/${encoded}`;
  }

  async #call(method, rel, body = null) {
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'text/markdown, application/json',
    };
    if (body !== null) {
      headers['Content-Type'] = 'text/markdown; charset=utf-8';
      headers['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
    }
    try {
      const answer = await this.requestImpl(this.#url(rel), {
        method,
        headers,
        body,
        timeoutMs: this.timeoutMs,
        rejectUnauthorized: this.rejectUnauthorized,
        agent: this.agent,
      });
      this.lastFailed = false;
      return answer;
    } catch (err) { this.lastFailed = true; throw err; }
  }

  /** Obsidian did not answer the last request: closed, most often. */
  unreachable() { return this.lastFailed; }

  /**
   * Test de connexion sans écriture : listage de la racine (`GET /vault/`), qui exige l'authentification.
   * Ne lève jamais : renvoie `{ reachable, http_status, authenticated, error }` (aucun secret dans l'erreur).
   */
  async ping() {
    try {
      const res = await this.requestImpl(`${this.baseUrl}/vault/`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' },
        timeoutMs: this.timeoutMs,
        rejectUnauthorized: this.rejectUnauthorized,
        agent: this.agent,
      });
      const authenticated = res.status !== 401 && res.status !== 403;
      const error = res.status >= 400 ? `HTTP ${res.status} response from the Obsidian Local REST API plugin.` : null;
      return { reachable: true, http_status: res.status, authenticated, error };
    } catch (err) {
      return { reachable: false, http_status: null, authenticated: false, error: err?.code === 'VAULT_UNAVAILABLE' ? err.message : 'Host unreachable or certificate refused.' };
    }
  }

  /** Le plugin crée implicitement les dossiers lors d'un `PUT` : aucun `mkdir` nécessaire. */
  async mkdirs() {}

  async read(rel) {
    const res = await this.#call('GET', rel);
    if (res.status === 404) return null;
    if (res.status >= 400) throw unavailable(`Obsidian REST read refused (${res.status}) for ${rel}`);
    return res.text;
  }

  async write(rel, content) {
    const res = await this.#call('PUT', rel, String(content));
    if (res.status >= 400) throw unavailable(`Obsidian REST write refused (${res.status}) for ${rel}`);
  }

  /** Obsidian answers with the text it holds, never with a file half written. */
  async changedWithin() { return false; }

  async exists(rel) {
    return (await this.read(rel)) !== null;
  }

  async remove(rel) {
    const res = await this.#call('DELETE', rel);
    if (res.status >= 400 && res.status !== 404) {
      throw unavailable(`Obsidian REST deletion refused (${res.status}) for ${rel}`);
    }
  }

  async #listDir(dirRel) {
    const url = dirRel
      ? `${this.baseUrl}/vault/${dirRel.split('/').map((s) => encodeURIComponent(s)).join('/')}/`
      : `${this.baseUrl}/vault/`;
    const res = await this.requestImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' },
      timeoutMs: this.timeoutMs,
      rejectUnauthorized: this.rejectUnauthorized,
      agent: this.agent,
    });
    if (res.status >= 400) throw unavailable(`Obsidian REST listing refused (${res.status}) for ${dirRel || '/'}`);
    let parsed;
    try {
      parsed = JSON.parse(res.text);
    } catch (err) {
      throw unavailable('Unreadable Obsidian REST listing response (JSON expected).', err);
    }
    const files = Array.isArray(parsed) ? parsed : (parsed.files || []);
    return files.map((f) => String(f));
  }

  async list({ excludeDirs = [] } = {}) {
    const out = [];
    const walk = async (dirRel) => {
      for (const entry of await this.#listDir(dirRel)) {
        const name = entry.replace(/\/+$/, '');
        if (!name || name.startsWith('.') || excludeDirs.includes(name)) continue;
        const rel = dirRel ? `${dirRel}/${name}` : name;
        if (entry.endsWith('/')) await walk(rel);
        else out.push(rel);
      }
    };
    await walk('');
    return out.sort();
  }
}
