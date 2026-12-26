import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { FsVaultStorage, RestVaultStorage, isAbandonedLock, isLockFromHere, newLock, normalizeVaultRelPath } from './storage.js';
import { finishCopy } from '../heldFiles.js';
import { escapeVaultStructuralMarkers } from './structural.js';
import { linkNames, sortNotes } from './companyContext.js';
import { MANAGED_PROPERTIES, autoMarkers, composeManagedNote, conflictNote, extractBlock, isUnchanged, noteLists, noteMeta, sha256, slugify, splitManagedNote } from './managedNote.js';
import { isAttachment, linkedNotes, NoteTargets } from './noteLinks.js';
import { AI_NOTE_TYPE } from './noteNames.js';
import { COMPANY_INDEX_ID, NOTE_SECTIONS, readVaultSource } from './dbNotes.js';
import {
  DASHBOARD_NOTE, HOME_NOTE, HUB_SPECS, NAV_FOLDER, NAV_SECTION, TEMPLATES_FOLDER, TEMPLATE_SPECS,
  classifyVaultNotes, renderDashboardsBody, renderHomeBody, renderHubBody, templateDocument, wikilink,
} from './organisation.js';
import { isWiped, lastCopyOf, PART_PREFIX, pruneSnapshots } from './snapshots.js';

/** Some programs empty a file, then write it: one that has been empty for a minute is not being written. */
const SETTLED_MS = 60_000;

export const VAULT_FOLDERS = [
  // Ajout additif (§5.11) : accueil et cartes de contenu. Les dossiers historiques ne bougent pas.
  '00_Home',
  '00_Inbox',
  '00_Inbox/conflicts',
  '01_Entreprises',
  '02_Historique',
  '03_Resultats',
  '04_Dividendes',
  '05_Previsions',
  '06_Recommandations',
  '07_Strategies',
  '08_Macro_Secteurs',
  '09_Actualites',
  '10_Discord',
  '11_Apprentissage',
  '12_Rapports_Hebdo',
  '13_Templates',
  '14_Attachments',
  '15_Journal',
  // Mémoire technique (ADR, fournisseurs d'API) : ajout additif, voir src/vault/techMemory.js.
  '16_Technique',
  '99_Archive',
];

export const TYPE_TO_FOLDER = {
  company: '01_Entreprises',
  history: '02_Historique',
  earnings: '03_Resultats',
  dividend: '04_Dividendes',
  forecast: '05_Previsions',
  recommendation: '06_Recommandations',
  strategy: '07_Strategies',
  macro: '08_Macro_Secteurs',
  sector: '08_Macro_Secteurs',
  news: '09_Actualites',
  discord_source: '10_Discord',
  discord_contributor: '10_Discord',
  discord_forecast: '10_Discord',
  lesson: '11_Apprentissage',
  calibration: '11_Apprentissage',
  weekly_report: '12_Rapports_Hebdo',
  journal: '15_Journal',
  moc: '00_Home',
};

const INDEX_REL_PATH = 'vault_index.json';
const LOCK_REL_PATH = '.vault.lock';
const LOCK_STALE_MS = 30_000;
const INDEX_FLUSH_MS = 500;
/** Time given, after each complete reading, to look again for the notes that were known and are not found. Beyond, a person has deleted a whole folder. */
const SECOND_LOOK_MS = 2000;
/** Refus propres à une note : elle reste intacte, est signalée, et ne doit jamais bloquer les autres. */
export const NOTE_ERRORS = new Set(['VAULT_HUMAN_BLOCK_INVALID', 'VAULT_LAYOUT_INVALID', 'VAULT_DUPLICATE_ID', 'VAULT_FILENAME_COLLISION']);
// Protection des écritures concurrentes au sein d'un même processus, y compris en mode REST.
const ACTIVE_LOCKS = new Set();
/** Locks this process left behind: each one holds a random part. Obsidian closed, or on Windows a file held by an antivirus. The last ones only. */
const LEFT_LOCKS = new Set();
const rememberLock = (value) => { LEFT_LOCKS.add(value); if (LEFT_LOCKS.size > 500) LEFT_LOCKS.delete(LEFT_LOCKS.values().next().value); };

export { extractBlock, sha256, slugify };

/**
 * Textes qu'un scalaire YAML sans guillemets transformerait : vide, nombre, booléen, null, espaces en bordure ou
 * caractère réservé en tête. Sans guillemets, l'identifiant « 2026 » était relu comme un nombre et la note ne
 * pouvait plus être mise à jour.
 */
const AMBIGUOUS_YAML_TEXT = /^$|^[-+.]?\d[\d_]*(?:\.\d*)?(?:e[-+]?\d+)?$|^(?:true|false|null|yes|no|on|off|~)$|^[\s"'|>&*!%@`?-]|\s$/i;

function serializeYamlValue(val) {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return `[${val.map((v) => JSON.stringify(String(v))).join(', ')}]`;
  }
  if (typeof val === 'object') {
    const inner = Object.entries(val).map(([k, v]) => `${k}: ${JSON.stringify(v ?? null)}`).join(', ');
    return `{ ${inner} }`;
  }
  const s = String(val);
  if (/[:#\[\]{},\r\n]/.test(s) || AMBIGUOUS_YAML_TEXT.test(s)) return JSON.stringify(s);
  return s;
}

/** @param {object} meta @param {string[]} [own] lines of the user (`ownProperties`), written back as they were */
export function buildFrontmatter(meta, own = []) {
  const orderedKeys = [
    'id', 'type', 'ticker', 'created', 'updated', 'source',
    'status', 'confidence', 'links', 'tags', 'schema_version', 'generated_by', 'hash',
  ];
  const lines = ['---'];
  for (const k of orderedKeys) {
    if (meta[k] === undefined) continue;
    lines.push(`${k}: ${serializeYamlValue(meta[k])}`);
  }
  for (const [k, v] of Object.entries(meta)) {
    if (orderedKeys.includes(k) || v === undefined) continue;
    lines.push(`${k}: ${serializeYamlValue(v)}`);
  }
  return lines.concat(own, '---').join('\n');
}

/** The mark that Notepad and other editors of Windows put at the beginning of a file (U+FEFF) is not part of the note. */
const FRONT_MATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
/** Space, tab or dash: the line goes on with the property above. */
const goesOn = (line) => { const code = line.charCodeAt(0); return code === 32 || code === 9 || code === 45; };

/** Where the comment of a line begins, how many brackets it leaves open, and the commas of a list. What is between quotes counts for nothing. */
function scan(text) {
  const commas = []; let depth = 0; let quote = ''; let start = true;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') i += 1;
      else if (c === quote && quote === "'" && text[i + 1] === "'") i += 1;
      else if (c === quote) quote = '';
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) return { end: i, depth, commas };
    else if (start && (c === '"' || c === "'")) { quote = c; start = false; }
    else if (c === '[' || c === '{') { depth += 1; start = true; }
    else if (c === ']' || c === '}') depth -= 1;
    else if (c === ',') { if (depth <= 1) commas.push(i); start = true; }
    else if (c !== ' ' && c !== '\t') start = false;
  }
  return { end: text.length, depth, commas };
}
const withoutComment = (text) => (text.includes('#') ? text.slice(0, scan(text).end).trim() : text);
const commentOf = (text) => (text.includes('#') ? text.slice(scan(text).end).trim() : '');
/** Brackets that a value leaves open. Those of AEGIS are always closed on their line. */
const leftOpen = (value) => ((value[0] === '[' && value.at(-1) === ']') || (value[0] === '{' && value.at(-1) === '}') || !'[{'.includes(value[0] ?? ' ') ? 0 : scan(value).depth);

/** `key: value`, the key without its quotes. A colon inside a key is followed by neither a space nor the end of the line. */
function splitProperty(line) {
  const quoted = line[0] === '"' || line[0] === "'" ? /^(["'])(.*?)\1\s*:(?=\s|$)/.exec(line) : null;
  if (quoted) return [quoted[2], line.slice(quoted[0].length).trim()];
  let at = line.indexOf(':');
  while (at !== -1 && at + 1 < line.length && line[at + 1] !== ' ' && line[at + 1] !== '\t') at = line.indexOf(':', at + 1);
  if (at === -1) at = line.indexOf(':');
  return at === -1 ? null : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
}

/** The properties of a front matter, each with its lines. A comment at the margin belongs to the list that goes on after it; otherwise it stands alone, without a key. */
function propertiesOf(head) {
  const list = []; let current = null; let comments = [];
  const alone = () => { if (comments.length) list.push({ key: null, value: '', lines: comments, open: 0 }); comments = []; };
  for (const line of head.split(/\r?\n/)) {
    if (current && (current.open > 0 || goesOn(line) || !line.trim())) {
      for (const comment of comments) current.lines.push(comment);
      comments = []; current.lines.push(line);
      if (current.open > 0) current.open += scan(line).depth;
    } else if (line[0] === '#') comments.push(line);
    else {
      alone(); const property = splitProperty(line);
      current = { key: property?.[0] ?? null, value: property?.[1] ?? '', lines: [line], open: property ? leftOpen(property[1]) : 0 };
      list.push(current);
    }
  }
  alone();
  return list;
}

/** A text of a list, without its quotes. */
function yamlItem(raw) {
  const value = raw.trim();
  if (/^".*"$/.test(value)) { try { return String(JSON.parse(value)); } catch { return value.slice(1, -1); } }
  return /^'.*'$/.test(value) ? value.slice(1, -1).replaceAll("''", "'") : value;
}

function yamlList(text) {
  try { return JSON.parse(text); } catch { /* not written by AEGIS */ }
  const { commas } = scan(text); const last = text.endsWith(']') ? text.length - 1 : text.length;
  return [0, ...commas].map((at, i) => yamlItem(text.slice(at + 1, commas[i] ?? last))).filter(Boolean);
}

function yamlValue({ value, lines }) {
  const text = withoutComment(value);
  if (text === '') {
    const items = lines.slice(1).map((line) => /^\s*-(?:\s+(.*))?$/.exec(line)).filter(Boolean);
    return items.length ? items.map((item) => yamlItem(withoutComment(item[1] ?? ''))).filter(Boolean) : '';
  }
  if (text === 'null') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text[0] === '[') {
    const whole = lines.length === 1 ? text : [text, ...lines.slice(1).map((line) => withoutComment(line.trim()))].join(' ').trim();
    if (whole.endsWith(']')) return yamlList(whole);
  }
  return yamlItem(text);
}

/**
 * Obsidian writes the whole front matter again as soon as one property is changed on the screen, with its lists on several lines. These were read as empty: the links and the aliases of
 * the note were lost until its next update.
 */
export function parseFrontmatter(markdown) {
  const match = markdown.match(FRONT_MATTER);
  if (!match) return { meta: null, body: markdown };
  const meta = {};
  for (const property of propertiesOf(match[1])) if (property.key !== null) meta[property.key] = yamlValue(property);
  return { meta, body: markdown.slice(match[0].length) };
}

/** What the user has added to the front matter, line for line: their properties, whatever their form, and their comments, also those beside a property of AEGIS. */
export function ownProperties(markdown) {
  const own = [];
  for (const { key, value, lines } of propertiesOf(markdown.match(FRONT_MATTER)?.[1] ?? '')) {
    const theirs = key === null || !MANAGED_PROPERTIES.has(key) ? lines : [commentOf(value), ...lines.slice(1).map(commentOf)].filter(Boolean);
    for (const line of theirs) own.push(line);
  }
  while (own.length && !own.at(-1).trim()) own.pop();
  return own;
}

function lockedError() {
  const err = new Error('Vault temporarily locked or unavailable');
  err.code = 'VAULT_LOCKED';
  return err;
}

function invalidFilename(filename) {
  const err = new Error(`Invalid note file name (expected: “name.md”): ${String(filename)}`);
  err.code = 'VAULT_INVALID_FILENAME';
  err.statusCode = 400;
  return err;
}

/**
 * Validation préalable du chemin : un `folder`/`filename` fourni par l'appelant ne doit jamais sortir du vault.
 * Chaque partie est validée SÉPARÉMENT : un `filename` absolu (`/etc/passwd.md`) est refusé au lieu d'être
 * silencieusement imbriqué sous le dossier de la note.
 */
function noteTarget(note) {
  const safeFolder = normalizeVaultRelPath(note.folder || TYPE_TO_FOLDER[note.type] || '00_Inbox');
  const safeFilename = normalizeVaultRelPath(note.filename);
  const sectionName = String(note.sectionName || note.type || 'main');
  return { requestedRel: `${safeFolder}/${safeFilename}`, sectionName, markers: autoMarkers(sectionName) };
}

const indexEntry = (meta, { id, path: rel, hash, autoHash }) => ({
  id,
  path: rel,
  type: meta.type,
  ticker: meta.ticker ?? null,
  status: meta.status ?? null,
  updated: meta.updated ?? null,
  links: meta.links,
  hash,
  auto_hash: autoHash,
});

export class ObsidianVaultClient {
  /**
   * @param {object} opts
   * @param {string} opts.vaultPath        racine du vault (Mode 1)
   * @param {string} [opts.backupDir]     dossier des snapshots (Mode 1 uniquement)
   * @param {string} [opts.restUrl]       URL de l'Obsidian Local REST API (Mode 2)
   * @param {string} [opts.restKey]       clé Bearer du plugin REST
   * @param {'auto'|'filesystem'|'rest'} [opts.vaultMode] `auto` : REST si `restUrl` + `restKey` sont fournis
   * @param {object} [opts.storage]       backend injecté (tests)
   * @param {{ has: (folder: string) => boolean, remember: (folder: string) => void }} [opts.seen] folder already used, kept from one start to the next
   * @param {'ask'|'on'|'off'} [opts.gitBackupMode] historique Git : `ask` (défaut) ne crée jamais de dépôt
   */
  constructor({
    vaultPath,
    backupDir = null,
    restUrl = '',
    restKey = '',
    vaultMode = 'auto',
    restTimeoutMs = 10_000,
    restTlsVerify = true,
    db = null,
    logger = null,
    engineId = 'aegis-engine@1.0.0',
    timezone = 'Europe/Paris',
    storage = null,
    gitBackupMode = 'ask',
    seen = null,
  } = {}) {
    this.db = db;
    this.seen = seen;
    this.logger = logger;
    this.engineId = engineId;
    this.timezone = timezone;
    this.simulateUnavailable = false;
    this.lockValue = null;
    this.#configure({ vaultPath, backupDir, restUrl, restKey, vaultMode, restTimeoutMs, restTlsVerify, storage, gitBackupMode });
  }

  /** Construit le backend de stockage ; lève avant toute affectation si la combinaison est invalide. */
  #configure({ vaultPath, backupDir = null, restUrl = '', restKey = '', vaultMode = 'auto', restTimeoutMs = 10_000, restTlsVerify = true, storage = null, gitBackupMode = 'ask' }) {
    const mode = String(vaultMode || 'auto').toLowerCase();
    const wantsRest = mode === 'rest' || (mode === 'auto' && Boolean(restUrl) && Boolean(restKey));
    if (mode === 'rest' && !restUrl) {
      throw new Error('OBSIDIAN_VAULT_MODE=rest requires OBSIDIAN_REST_URL (and OBSIDIAN_REST_KEY).');
    }
    const nextStorage = storage || (wantsRest
      ? new RestVaultStorage({ baseUrl: restUrl, apiKey: restKey, timeoutMs: restTimeoutMs, rejectUnauthorized: restTlsVerify })
      : new FsVaultStorage(vaultPath));
    this.vaultPath = vaultPath;
    this.backupDir = backupDir;
    this.restUrl = restUrl;
    this.restKey = restKey;
    this.restTimeoutMs = restTimeoutMs;
    this.restTlsVerify = restTlsVerify;
    this.gitBackupMode = gitBackupMode === 'on' || gitBackupMode === 'off' ? gitBackupMode : 'ask';
    this.storage = nextStorage;
    if (nextStorage.kind === 'filesystem' && this.seen?.has(vaultPath)) nextStorage.known = true;
    this.mode = this.storage.kind;
    this.lockKey = this.storage.rootPath || this.storage.baseUrl || String(vaultPath || restUrl);
    this.lastSyncAt = null;
    this.lastIntegrity = null;
    this.#indexCache = null;
    this.#indexDirty = null;
  }

  /**
   * Reconfiguration à chaud (Paramètres → Obsidian) : la MÊME instance est conservée, si bien que
   * le pipeline, le scheduler, les routes et le pont MCP voient immédiatement le nouvel emplacement.
   * Refusée pendant qu'un verrou est détenu (écriture en cours) ; l'appelant doit ensuite lancer
   * `ensureStructure()` puis une synchronisation complète.
   */
  reconfigure(options) {
    if (this.lockValue || ACTIVE_LOCKS.has(this.lockKey)) {
      const err = new Error('Vault write in progress: try again in a few seconds.');
      err.code = 'VAULT_LOCKED';
      err.statusCode = 409;
      throw err;
    }
    this.#configure({
      vaultPath: this.vaultPath,
      backupDir: this.backupDir,
      restTimeoutMs: this.restTimeoutMs,
      restTlsVerify: this.restTlsVerify,
      gitBackupMode: this.gitBackupMode,
      ...options,
    });
    return this.getStatus();
  }

  /**
   * Modifications faites hors de l'application (édition dans Obsidian) : compare les fichiers signalés à
   * l'index. Les écritures du moteur y sont déjà enregistrées (même empreinte) et sont ignorées ; toute autre
   * différence (note éditée, créée, renommée ou supprimée) déclenche une reconstruction de l'index, en
   * lecture seule sur les notes : aucun bloc HUMAN n'est jamais réécrit.
   * @param {string[]} relPaths chemins relatifs au vault (POSIX) ; vide = vérification complète par reconstruction
   */
  async refreshFromExternalChanges(relPaths = []) {
    await this.ensureStructure();
    await this.#acquireLock();
    try {
      const idx = await this.#loadIndex();
      const byPath = new Map(Object.values(idx.entries).map((entry) => [entry.path, entry]));
      const external = [];
      for (const raw of relPaths.length ? relPaths : [null]) {
        if (raw === null) { external.push(null); break; }
        let rel;
        try { rel = normalizeVaultRelPath(raw); } catch { continue; }
        if (!rel.endsWith('.md')) continue;
        let content;
        try { content = await this.storage.read(rel); } catch { content = null; }
        const entry = byPath.get(rel);
        if (content === null) { if (entry) external.push(rel); continue; }
        if (!entry || entry.hash !== sha256(content)) external.push(rel);
      }
      if (!external.length) return { external: 0, rebuilt: false, entries: Object.keys(idx.entries).length };
      const rebuilt = await this.#rebuildIndexFromStorage();
      return { external: external.filter(Boolean).length, rebuilt: true, entries: Object.keys(rebuilt.entries).length };
    } finally {
      await this.#releaseLock();
    }
  }

  /**
   * Regroupe une longue série d'écritures (synchronisation complète) :
   *  - l'arborescence est revérifiée toutes les 2 s, et non avant chaque note ;
   *  - `vault_index.json` est écrit au plus deux fois par seconde, puis à la fin ;
   *  - la boucle d'événements est rendue régulièrement : l'interface reste fluide.
   * Les contrôles de chemin, de lien symbolique et de verrou restent faits à chaque écriture. Après un arrêt brutal,
   * l'index en retard de quelques notes est reconstruit au passage suivant (`rebuildIndex`).
   *
   * @param {() => Promise<any>} work
   * @param {{ signal?: AbortSignal|null, exclusive?: boolean }} [options] `signal` : interruption propre entre deux notes.
   *   `exclusive` : aucun autre écrivain dans ce processus (démarrage), les relectures complètes respirent aussi.
   */
  async batch(work, { signal = null, exclusive = false } = {}) {
    const first = !this.batchDepth;
    if (first) { this.batchSignal = signal; this.batchExclusive = exclusive; this.#batchMark ??= `batch ${this.#batches += 1}`; }
    this.batchDepth += 1;
    try { return await work(); } finally {
      this.batchDepth -= 1;
      if (first) { this.batchSignal = null; this.batchExclusive = false; }
      // The last one to end closes the batch: another may have begun after the first, and still be at work.
      if (!this.batchDepth) {
        this.structureCheckedAt = 0;
        try { await this.#flushIndex(); } finally { if (!this.batchDepth) this.#batchMark = null; }
      }
    }
  }
  batchDepth = 0;
  #batches = 0;
  /** The batch in progress, from its start until its index is written. */
  #batchMark = null;

  async #breathe() {
    if (this.batchSignal?.aborted) throw Object.assign(new Error('Vault synchronization interrupted.'), { code: 'VAULT_SYNC_ABORTED' });
    if (performance.now() - (this.lastYield || 0) < 12) return;
    await new Promise((resolve) => { setImmediate(resolve); });
    this.lastYield = performance.now();
  }

  async ensureStructure() {
    if (this.batchDepth && performance.now() - (this.structureCheckedAt || -Infinity) < 2000) return;
    await this.#ensureStructureNow();
    this.structureCheckedAt = performance.now();
  }

  async #ensureStructureNow() {
    await this.storage.mkdirs(VAULT_FOLDERS);
    if (this.storage.known === false) { this.storage.known = true; this.seen?.remember(this.vaultPath); }
    const template = '13_Templates/TEMPLATE--note-aegis.md';
    const indexMd = '01_Entreprises/_Index.md';
    const templateExists = await this.storage.exists(template);
    const jsonExists = await this.storage.exists(INDEX_REL_PATH);
    if (templateExists && jsonExists) {
      if (await this.storage.exists(indexMd)) return;
      // Un index de sociétés déplacé et déjà référencé est valide ; éviter un scan
      // complet du vault à chaque écriture après ce renommage manuel.
      try {
        const index = JSON.parse(await this.storage.read(INDEX_REL_PATH));
        const moved = index?.entries?.index_entreprises?.path;
        if (moved && await this.storage.exists(normalizeVaultRelPath(moved))) return;
      } catch { /* un index abîmé est reconstruit sous verrou ci-dessous */ }
    }

    // Les créations initiales sont protégées elles aussi : jamais deux initialisations
    // concurrentes ne peuvent écraser l'index, le template ou un bloc HUMAN.
    await this.#acquireLock();
    try {
      await this.#writeTemplates();
      if (!(await this.storage.exists(indexMd))) {
        // Un utilisateur peut avoir renommé l'index des entreprises : rechercher son id
        // avant de créer une nouvelle note, même si l'index JSON était partiel.
        const scanned = await this.#rebuildIndexFromStorage();
        if (!scanned.entries.index_entreprises) {
          // Même structure que `upsertNote` (frontmatter + AUTO/HUMAN) : sans cela, `integrityCheck()`
          // signalerait à tort un frontmatter manquant sur un vault tout neuf.
          const now = new Date().toISOString();
          const autoBody = '# Index of tracked companies\n\n_(Waiting for synchronization)_';
          const composedBody = `<!-- AUTO:START:index -->\n${autoBody}\n<!-- AUTO:END:index -->\n\n## Personal notes\n<!-- HUMAN:START -->\n\n<!-- HUMAN:END -->\n`;
          const meta = {
            id: 'index_entreprises',
            type: 'company',
            ticker: null,
            created: now,
            updated: now,
            source: { name: 'AEGIS', url: null, retrieved_at: now },
            status: 'active',
            confidence: null,
            links: [],
            tags: ['index'],
            schema_version: 1,
            generated_by: this.engineId,
            auto_hash: sha256(autoBody),
            hash: sha256(composedBody),
          };
          await this.storage.write(indexMd, `${buildFrontmatter(meta)}\n${composedBody}`);
          await this.#rebuildIndexFromStorage();
        }
      }
      // Un index perdu ne signifie pas un vault vide.
      if (!(await this.storage.exists(INDEX_REL_PATH))) await this.#rebuildIndexFromStorage();
    } finally {
      await this.#releaseLock();
    }
  }

  async #writeTemplates() {
    const tplRel = '13_Templates/TEMPLATE--note-aegis.md';
    if (await this.storage.exists(tplRel)) return;
    await this.storage.write(tplRel, `---
id: template_note
type: company
ticker: null
created: 2026-12-01T00:00:00+01:00
updated: 2026-12-01T00:00:00+01:00
source: { name: "AEGIS", url: null, retrieved_at: null }
status: open
confidence: null
links: []
tags: []
schema_version: 1
generated_by: ${this.engineId}
hash: sha256:template
---
<!-- AUTO:START:main -->
## Context
- Automatically generated content.
<!-- AUTO:END:main -->

## Personal notes
<!-- HUMAN:START -->
Space reserved for the user: never modified by the engine.
<!-- HUMAN:END -->
`);
  }

  /**
   * Cache mémoire de vault_index.json, validé à chaque lecture par l'empreinte du fichier
   * (stockage système de fichiers) : une modification par un autre processus ou
   * à la main invalide le cache. The REST mode has no such mark, but only one program may write there: the index holds for the time of a batch, which begins by
   * reading every file. Outside a batch it is read again each time. Without this, each new note read the whole vault again: 16,000 requests for 127 files.
   */
  #indexCache = null;

  async #indexSignature() {
    if (typeof this.storage.signature !== 'function') return this.#batchMark;
    try { return await this.storage.signature(INDEX_REL_PATH); } catch { return null; }
  }

  /** Notes whose writing was refused: it may have been done all the same. Their file is read again before the next one. */
  #doubtful = new Set();
  /** The index on the disk lacks entries that were only in memory: it is made again from the files before any use. */
  #indexLost = false;

  async #loadIndex({ reading = false } = {}) {
    if (this.#indexLost) return this.#rebuildIndexFromStorage({ reading });
    const sig = await this.#indexSignature();
    if (sig !== null && this.#indexCache?.sig === sig) return this.#indexCache.idx;
    this.#indexCache = null;
    const raw = await this.storage.read(INDEX_REL_PATH);
    if (raw === null) return this.#rebuildIndexFromStorage();
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries) ||
          Object.entries(parsed.entries).some(([id, entry]) => !entry || typeof entry !== 'object' || entry.id !== id || typeof entry.path !== 'string')) {
        throw new Error('Invalid index');
      }
      if (parsed.duplicate_ids !== undefined && !Array.isArray(parsed.duplicate_ids)) throw new Error('Invalid index');
      if (sig !== null) this.#indexCache = { sig, idx: parsed };
      return parsed;
    } catch {
      return this.#rebuildIndexFromStorage();
    }
  }

  /** Index modifié en mémoire pendant un lot et pas encore écrit. */
  #indexDirty = null;
  #indexSavedAt = 0;

  async #saveIndex(idx, { now = false } = {}) {
    idx.updated_at = new Date().toISOString();
    if (this.batchDepth && !now && performance.now() - this.#indexSavedAt < INDEX_FLUSH_MS) {
      const sig = await this.#indexSignature();
      if (sig !== null) { this.#indexCache = { sig, idx }; this.#indexDirty = idx; return; }
    }
    this.#indexCache = null;
    await this.storage.write(INDEX_REL_PATH, JSON.stringify(idx, null, 2));
    this.#indexDirty = null; this.#indexSavedAt = performance.now();
    const sig = await this.#indexSignature();
    if (sig !== null) this.#indexCache = { sig, idx };
  }

  /** Fin de lot : écrit l'index resté en mémoire, sauf s'il a été remplacé entre-temps par un autre processus. */
  async #flushIndex() {
    if (!this.#indexDirty) return;
    // Somebody may be reading a company page: its lock lasts some milliseconds.
    try { await this.#waitForLock(); } catch { this.#dropIndex(); return; }
    try {
      const idx = this.#indexDirty;
      if (!idx) return;
      const sig = await this.#indexSignature();
      if (this.#indexCache?.idx === idx && this.#indexCache.sig === sig) await this.#saveIndex(idx, { now: true });
      else this.#dropIndex();
    } catch (err) { this.#dropIndex(); throw err; } finally { await this.#releaseLock(); }
  }

  /** The index in memory can no longer be trusted, or could not be written. */
  #dropIndex() { this.#indexCache = null; this.#indexDirty = null; this.#indexLost = true; }

  /** Fichiers vus lors de la dernière lecture complète, complétés par nos propres écritures. */
  #scan = null;

  async #listNotes() {
    return (await this.storage.list({ excludeDirs: ['13_Templates', '14_Attachments', 'conflicts'] })).filter((rel) => rel.endsWith('.md'));
  }

  /**
   * Une note absente de l'index existe peut-être ailleurs (renommée ou déplacée dans Obsidian) : il ne faut jamais en créer
   * une seconde. Relire tout le vault pour chaque nouvelle note coûtait un temps quadratique (99 s pour 2 000 notes).
   *  - `vanished` : la note était indexée et son fichier a disparu. Il a pu prendre le nom d'une autre note supprimée :
   *    seule une relecture complète tranche.
   *  - identifiant jamais vu, index issu d'une lecture complète : comparer les NOMS suffit, un fichier ajouté ou déplacé
   *    est un nom inconnu et déclenche la relecture. Dans un lot, cette comparaison a lieu au plus quatre fois par seconde, et moins souvent quand la liste elle-même est lente.
   *    Les fichiers alors illisibles (`unread`) sont relus au même moment.
   *  - `missing`: this note was known (`#known`), and the last complete reading did not find it. Deleted, or another program was replacing it at that moment: names and unreadable files
   *    are looked at again right before it is created, whatever the time since the last look.
   */
  async #completeIndex(idx, { vanished, missing }) {
    const scan = this.#scan;
    if (vanished || !scan || scan.idx !== idx) return this.#rebuildIndexFromStorage();
    const again = missing && scan.spent < SECOND_LOOK_MS;
    if (again || !this.batchDepth || performance.now() - scan.checkedAt > Math.max(250, 5 * (scan.listedIn || 0))) {
      const started = performance.now();
      const files = await this.#listNotes();
      if (files.some((rel) => !scan.paths.has(rel))) return this.#rebuildIndexFromStorage();
      for (const rel of scan.unread) if (await this.#readEntry(rel)) return this.#rebuildIndexFromStorage();
      scan.paths = new Set(files); scan.checkedAt = performance.now(); scan.listedIn = scan.checkedAt - started; if (again) scan.spent += scan.listedIn;
    }
    return idx;
  }

  async rebuildIndex() {
    await this.ensureStructure();
    await this.#acquireLock();
    try { return await this.#rebuildIndexFromStorage(); }
    finally { await this.#releaseLock(); }
  }

  /** Entry of each file as it was last read, with the state of the file at that moment (`stamp`). A file without identifier has none. */
  #filesRead = new Map();
  /** Identifiers of all the notes read or written until now. One that the index no longer has was deleted, or could not be read at that moment. */
  #known = new Set();
  /** State of vault_index.json just after the last complete reading. */
  #builtIndex = null;

  /** `null`: not a note of ours. `undefined`: nobody can tell, the file is gone, empty or cut, as when another program is replacing it. */
  async #readEntry(rel) {
    const content = await this.storage.read(rel);
    if (content === null || !content.trim()) return undefined;
    const { meta } = parseFrontmatter(content);
    if (!meta) return /^\uFEFF?---\r?\n/.test(content) ? undefined : null;
    if (!meta.id) return null;
    return {
      id: meta.id,
      path: rel,
      type: meta.type || 'unknown',
      ticker: meta.ticker || null,
      status: meta.status || null,
      updated: meta.updated || null,
      links: Array.isArray(meta.links) ? meta.links : [],
      hash: sha256(content),
      auto_hash: meta.auto_hash || null,
    };
  }

  /**
   * Every file, with its entry. Those that have not changed since the last time are not read again.
   *
   * A note renamed in Obsidian during the reading would be found under none of its two names, and created a second time. The names are looked at again when a listed file
   * could not be read, and always through REST, where the reading lasts seconds; what appeared is read too, until nothing moves.
   *
   * A file still unreadable then stops nothing, but it is looked at again before a note is created (`#completeIndex`): the note may be in it.
   */
  async #readFiles() {
    const known = this.#filesRead; const now = new Map();
    let files = await this.#listNotes();
    for (let round = 0; ; round += 1) {
      let gone = false;
      for (const rel of files) {
        if (now.has(rel)) continue;
        if (this.batchExclusive) await this.#breathe();
        const stamp = this.storage.stamp?.(rel) ?? null;
        const last = known.get(rel);
        const same = stamp !== null && last?.stamp === stamp;
        const entry = same ? last.entry : await this.#readEntry(rel);
        if (entry === undefined) gone = true;
        now.set(rel, { stamp, entry, same });
      }
      if ((!gone && this.storage.stamp) || round === 5) return { files, now };
      const names = await this.#listNotes();
      if (String(names) === String(files)) return { files, now };
      const listed = new Set(names);
      for (const [rel, { entry }] of now) if (!listed.has(rel) || entry === undefined) now.delete(rel);
      files = names;
    }
  }

  async #idsOnDisk() {
    try { return Object.keys(JSON.parse(await this.storage.read(INDEX_REL_PATH)).entries); } catch { return []; }
  }

  /**
   * The index as the files say it. All of them are looked at, so that any change made in Obsidian is seen; only those that changed are read again: thousands of notes read
   * in one go, every five minutes, made the whole application wait. Nothing changed at all: the index on the disk is left as it is.
   */
  async #rebuildIndexFromStorage({ reading = false } = {}) {
    const entries = {};
    const duplicateIds = [];
    const { files, now } = await this.#readFiles();
    const changed = files.length !== this.#filesRead.size || [...now.values()].some(({ same }) => !same);
    for (const rel of files) {
      const { entry } = now.get(rel);
      if (!entry) continue;
      if (entries[entry.id]) {
        // Conserver les deux fichiers et refuser un upsert ambigu plutôt que perdre un bloc HUMAN.
        duplicateIds.push({ id: String(entry.id), files: [entries[entry.id].path, rel] });
        continue;
      }
      entries[entry.id] = entry;
    }
    // First reading through REST, where it lasts: what the former index knew. In a folder it takes some milliseconds.
    if (!this.#filesRead.size && !this.storage.stamp) for (const id of await this.#idsOnDisk()) this.#known.add(id);
    for (const id of Object.keys(entries)) this.#known.add(id);
    this.#filesRead = now;
    this.lastIntegrity = null; // la reconstruction invalide l'ancien rapport, un nouveau contrôle est nécessaire
    const cached = this.#indexCache;
    const kept = !changed && !this.#indexDirty && cached && cached.sig === this.#builtIndex && cached.sig === await this.#indexSignature();
    const idx = kept ? cached.idx : { schema_version: 1, updated_at: new Date().toISOString(), entries, duplicate_ids: duplicateIds };
    if (!kept) {
      try { await this.#saveIndex(idx, { now: true }); } catch (err) {
        this.#dropIndex();
        if (reading) return idx; // a company page needs it, not its file
        throw err;
      }
      this.#builtIndex = this.#indexCache?.sig ?? null;
    }
    this.#indexLost = false;
    const unread = files.filter((rel) => now.get(rel).entry === undefined);
    this.#scan = { idx, paths: new Set(files), unread, checkedAt: unread.length ? -Infinity : performance.now(), spent: 0 };
    this.#doubtful.clear();
    return idx;
  }

  /** Verrou atomique en filesystem ; REST exige un seul processus écrivain (pas de PUT conditionnel). */
  async #acquireLock() {
    if (this.simulateUnavailable || ACTIVE_LOCKS.has(this.lockKey)) throw lockedError();
    ACTIVE_LOCKS.add(this.lockKey);
    const value = newLock();
    try {
      if (this.storage.acquireLock) {
        if (!(await this.storage.acquireLock(LOCK_REL_PATH, value, LOCK_STALE_MS, LEFT_LOCKS))) throw lockedError();
      } else {
        // The REST API has no atomic operation, and only one program may write. Obsidian closed in the middle of a note leaves the lock behind: it is taken again when this process
        // wrote it, or when it was written on this computer and its writer is gone. Nothing can be looked up on another computer: a person has to.
        const held = await this.storage.read(LOCK_REL_PATH);
        if (held !== null && !LEFT_LOCKS.has(held) && !((isLockFromHere(held) ?? this.storage.local) && isAbandonedLock(held, LOCK_STALE_MS))) throw lockedError();
        try { await this.storage.write(LOCK_REL_PATH, value); } catch (err) { rememberLock(value); throw err; } // the answer may be lost, not the lock
      }
      this.lockValue = value;
    } catch (err) {
      ACTIVE_LOCKS.delete(this.lockKey);
      throw err;
    }
  }

  /** Lecture seule, fin de lot : une écriture de quelques millisecondes en cours fait attendre, elle n'est pas une erreur. */
  async #waitForLock() {
    for (let attempt = 0; ; attempt += 1) {
      try { await this.#acquireLock(); return; }
      catch (err) {
        if (err.code !== 'VAULT_LOCKED' || this.simulateUnavailable || attempt >= 60) throw err;
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
    }
  }

  async #releaseLock() {
    try {
      if (!this.lockValue) return;
      if (this.storage.releaseLock) await this.storage.releaseLock(LOCK_REL_PATH, this.lockValue);
      else if ((await this.storage.read(LOCK_REL_PATH)) === this.lockValue) await this.storage.remove(LOCK_REL_PATH);
    } catch {
      rememberLock(this.lockValue); // it stays there, and is recognised at the next writing
    } finally {
      this.lockValue = null;
      ACTIVE_LOCKS.delete(this.lockKey);
    }
  }

  enqueueWrite(notePayload, lastError = null) {
    if (!this.db) return null;
    const now = new Date().toISOString();
    const qid = `vq_${notePayload.id}`;
    this.db.prepare(`
      INSERT INTO vault_queue (id, note_id, folder, filename, payload_json, attempts, last_error, created, updated)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json, attempts=attempts+1, last_error=excluded.last_error, updated=excluded.updated
    `).run(qid, notePayload.id, notePayload.folder || TYPE_TO_FOLDER[notePayload.type] || '00_Inbox', notePayload.filename, JSON.stringify(notePayload), lastError, now, now);
    return qid;
  }

  async replayQueue({ noteId = null } = {}) {
    if (!this.db) return { replayed: 0, remaining: 0 };
    const rows = noteId === null ? this.db.prepare('SELECT * FROM vault_queue ORDER BY created ASC').all()
      : this.db.prepare('SELECT * FROM vault_queue WHERE note_id = ? ORDER BY created ASC').all(noteId);
    let replayed = 0;
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload_json);
        await this.upsertNote(payload, { skipQueueOnFail: true });
        // Un autre producteur peut avoir mis une nouvelle version en file pendant l'écriture.
        const deleted = this.db.prepare('DELETE FROM vault_queue WHERE id = ? AND payload_json = ?').run(row.id, row.payload_json);
        replayed += Number(deleted.changes);
      } catch (err) {
        this.db.prepare('UPDATE vault_queue SET attempts = attempts + 1, last_error = ?, updated = ? WHERE id = ? AND payload_json = ?')
          .run(err.message, new Date().toISOString(), row.id, row.payload_json);
      }
    }
    const remaining = noteId === null ? this.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c
      : this.db.prepare('SELECT COUNT(*) AS c FROM vault_queue WHERE note_id = ?').get(noteId).c;
    return { replayed, remaining };
  }

  #queueOrThrow(note, err, skipQueueOnFail) {
    if (skipQueueOnFail || !this.db) throw err;
    this.enqueueWrite(note, err.message);
    this.logger?.warn(`Vault write placed in the persistent queue (${note.id})`, {
      job: 'vault_sync',
      errorClass: 'transient',
      context: { note_id: note.id, reason: err.message, mode: this.mode },
    });
    return { queued: true, id: note.id, conflict: false };
  }

  /** Index où la note est repérée. Un index partiel ou un fichier déplacé ne doit jamais recréer une seconde note. */
  async #indexKnowing(id) {
    let idx = await this.#loadIndex();
    const indexed = idx.entries[id];
    if (!indexed || !(await this.storage.exists(normalizeVaultRelPath(indexed.path)))) idx = await this.#completeIndex(idx, { vanished: Boolean(indexed), missing: this.#known.has(String(id)) });
    if (this.#doubtful.has(id)) {
      const entry = idx.entries[id] && await this.#readEntry(normalizeVaultRelPath(idx.entries[id].path));
      if (entry && String(entry.id) === String(id)) { idx.entries[id] = entry; await this.#saveIndex(idx); }
      this.#doubtful.delete(id);
    }
    if ((idx.duplicate_ids || []).some((item) => item.id === id) ||
        (this.lastIntegrity?.duplicate_ids || []).some((item) => item.id === id)) {
      const err = new Error(`Several notes carry the identifier ${id}: reconcile the HUMAN blocks, then rebuild the index.`);
      err.code = 'VAULT_DUPLICATE_ID';
      throw err;
    }
    return idx;
  }

  /** Vérification de conflit sur bloc AUTO : si quelqu'un l'a modifié à la main, sa version est d'abord mise à l'abri. */
  async #saveManualEdit(note, { relPath, sectionName, now, auto, expected }) {
    // An editor on Windows may write every line end again: that is not a change of the text.
    if (!expected || auto === null || [auto, auto.replaceAll('\r\n', '\n')].some((text) => sha256(text.trim()) === expected)) return false;
    const { name, text, excerpt } = conflictNote(note, { relPath, sectionName, auto, now, engineId: this.engineId, link: path.posix.basename(relPath, '.md') });
    // A second change on the same day took the file of the first one, and its text with it. The same text, saved just before a failure, is not saved again.
    let filename = `${name}.md`;
    for (let n = 2; ; n += 1) {
      const saved = await this.storage.read(`00_Inbox/conflicts/${filename}`);
      if (saved === null) { await this.storage.write(`00_Inbox/conflicts/${filename}`, text); break; }
      if (saved.includes(excerpt)) break;
      filename = `${name}--${n}.md`;
    }
    this.logger?.warn(`Conflict detected and logged for ${note.id}`, {
      job: 'vault_sync',
      errorClass: 'transient',
      context: { note_id: note.id, conflict_file: filename },
    });
    return true;
  }

  /** What the latest copy of the notes holds of this one, if it is still the same note. */
  #copyOf(note, relPath) {
    const text = lastCopyOf(this.backupDir, relPath);
    const found = text !== null && String(parseFrontmatter(text).meta?.id) === String(note.id) ? text : null;
    this.logger?.warn(`Note found empty and written again (${note.id})`, { job: 'vault_sync', errorClass: 'transient', context: { note_id: note.id, personal_text: found ? 'taken from the latest copy' : 'no copy holds this note' } });
    return found;
  }

  /**
   * The file of a note, before it is written again. `previous`: what is kept of it, null for a new note. `wiped`: the file holds nothing.
   * It is empty, or full of zeros, when a power cut came before its text reached the disk, or when Obsidian made it because a link without a note was followed. Nobody's text is there; the copy of
   * the night gives back what the person had written. Through Obsidian (REST) there is neither a copy nor a way to see that the note changed meanwhile: an empty answer is refused, below.
   */
  async #readManaged(note, relPath, { indexed }) {
    const diskText = await this.storage.read(relPath);
    const wiped = this.mode === 'filesystem' && isWiped(diskText);
    // It was there an instant ago, or is in the list of the files, or has just been emptied: another program is writing it.
    const beingWritten = wiped ? await this.storage.changedWithin(relPath, SETTLED_MS) : diskText === null && (indexed || this.#scan?.paths.has(relPath));
    if (beingWritten) throw Object.assign(new Error(`${relPath} is being replaced: try again in a few moments.`), { code: 'VAULT_UNAVAILABLE' });
    const text = wiped ? this.#copyOf(note, relPath) : diskText;
    if (text === null) return { diskText, previous: null, wiped };
    const { meta, body } = parseFrontmatter(text);
    // Comparaison en texte : les notes écrites avant les guillemets portent un identifiant relu comme nombre ou booléen.
    if (meta?.id === undefined || String(meta.id) !== String(note.id)) {
      throw Object.assign(new Error(`Name collision: ${relPath} belongs to ${meta?.id || 'a file without an identifier'}, not to ${note.id}.`), { code: 'VAULT_FILENAME_COLLISION' });
    }
    // Régions non administrées : conservées octet pour octet autour des blocs gérés.
    return { diskText, previous: { meta, regions: splitManagedNote(body, relPath), own: ownProperties(text) }, wiped };
  }

  /** Écrit la note et son entrée d'index, sauf si rien n'aurait changé. */
  async #writeManaged(note, { idx, relPath, diskText, previous, conflict, markers, now, skipUnchanged }) {
    // Le corps AUTO peut provenir d'une source externe (Discord, RSS, MCP…) :
    // les marqueurs réservés sont neutralisés avant toute écriture.
    const autoBodyTrimmed = escapeVaultStructuralMarkers(String(note.autoBody || '').trim());
    const autoHash = sha256(autoBodyTrimmed);
    const lists = noteLists(note, previous?.meta);

    if (skipUnchanged && previous && !conflict && isUnchanged(note, previous, { markers, autoHash, lists, engineId: this.engineId })) {
      // Aucune écriture de note : seul l'index est réaligné si une édition HUMAN a changé l'empreinte.
      const diskHash = sha256(diskText);
      const entry = idx.entries[note.id];
      if (!entry || entry.path !== relPath || entry.hash !== diskHash || entry.auto_hash !== autoHash) {
        idx.entries[note.id] = indexEntry(previous.meta, { id: note.id, path: relPath, hash: diskHash, autoHash });
        await this.#saveIndex(idx);
      }
      return { queued: false, id: note.id, path: relPath, conflict: false, unchanged: true, hash: diskHash };
    }

    const composedBody = composeManagedNote(previous?.regions, markers, autoBodyTrimmed);
    const meta = noteMeta(note, previous?.meta, { now, engineId: this.engineId, lists, autoHash, body: composedBody });
    const fullDoc = `${buildFrontmatter(meta, previous?.own)}\n${composedBody}`;
    await this.storage.write(relPath, fullDoc, { over: diskText });
    if (this.#scan?.idx === idx) this.#scan.paths.add(relPath);
    this.#known.add(String(note.id));

    const hash = sha256(fullDoc);
    idx.entries[note.id] = indexEntry(meta, { id: note.id, path: relPath, hash, autoHash });
    await this.#saveIndex(idx);
    this.lastSyncAt = now;

    return { queued: false, id: note.id, path: relPath, conflict, hash };
  }

  /**
   * Upsert idempotent par `id`.
   * - Zéro doublon garanti (lookup dans vault_index.json par `id`)
   * - Préservation OCTET POUR OCTET du bloc HUMAN:START..HUMAN:END
   * - Détection de conflit si le bloc AUTO a été modifié à la main
   * - Tout `filename`/`folder` sortant du vault lève VAULT_PATH_ESCAPE avant toute écriture ou mise en file
   * - `skipUnchanged` : aucune réécriture si le bloc AUTO et les métadonnées gérées sont identiques
   *   (le champ `updated` reste alors stable : deux exécutions produisent des fichiers identiques)
   */
  async upsertNote(note, { skipQueueOnFail = false, skipUnchanged = false } = {}) {
    if (!note || typeof note !== 'object' || !note.id) {
      const err = new Error('Invalid note: `id` is required.');
      err.statusCode = 400;
      throw err;
    }
    if (!note.filename || !String(note.filename).endsWith('.md')) throw invalidFilename(note.filename);
    if (this.batchDepth) await this.#breathe();

    const { requestedRel, sectionName, markers } = noteTarget(note);

    try {
      await this.ensureStructure();
      await this.#acquireLock();
    } catch (err) {
      if (err.code === 'VAULT_LOCKED' || err.code === 'VAULT_UNAVAILABLE') return this.#queueOrThrow(note, err, skipQueueOnFail);
      throw err;
    }

    try {
      const idx = await this.#indexKnowing(note.id);
      const existingEntry = idx.entries[note.id];
      // Seconde barrière : l'entrée d'index (ou un payload rejoué depuis vault_queue) peut avoir été corrompue
      const relPath = existingEntry ? normalizeVaultRelPath(existingEntry.path) : requestedRel;

      const now = new Date().toISOString();

      const { diskText, previous, wiped } = await this.#readManaged(note, relPath, { indexed: Boolean(existingEntry) });
      const conflict = previous !== null && !wiped && await this.#saveManualEdit(note, { relPath, sectionName, now, auto: previous.regions.auto, expected: existingEntry?.auto_hash });

      return await this.#writeManaged(note, { idx, relPath, diskText, previous, conflict, markers, now, skipUnchanged: skipUnchanged && !wiped });
    } catch (err) {
      // L'index a pu être modifié en mémoire avant l'échec : ne jamais le resservir depuis le cache. Dans un lot, un refus
      // prononcé AVANT toute modification (note abîmée, collision) garde l'index : rien n'y a changé.
      // `#indexCache` is empty when it is the writing of the index that failed.
      if (!NOTE_ERRORS.has(err.code)) { if (this.batchDepth && this.#indexCache) this.#doubtful.add(note.id); else this.#dropIndex(); }
      else if (!this.batchDepth && !this.#indexDirty) this.#indexCache = null;
      // Une indisponibilité réseau du backend (Mode 2) est transitoire : on met en file persistante.
      if (err.code === 'VAULT_UNAVAILABLE') return this.#queueOrThrow(note, err, skipQueueOnFail);
      throw err;
    } finally {
      await this.#releaseLock();
    }
  }

  /**
   * §10.2 & §10.5 — Consultation autonome OBLIGATOIRE du vault AVANT chaque analyse.
   */
  async getCompanyContext(ticker) {
    await this.ensureStructure();
    await this.#waitForLock();
    let idx;
    try { idx = await this.#loadIndex({ reading: true }); } finally { await this.#releaseLock(); }
    // A text written by a model is never evidence for an analysis.
    const allEntries = Object.values(idx.entries).filter((e) => e.type !== AI_NOTE_TYPE);
    const named = linkNames(ticker);
    const matching = allEntries.filter((e) => e.ticker === ticker || e.links?.some(named));

    const readNote = async (entry) => {
      let raw;
      try {
        raw = await this.storage.read(entry.path);
      } catch (err) {
        if (err.code === 'VAULT_PATH_ESCAPE') return null; // chemin corrompu, jamais suivi
        throw err; // un vault indisponible ne doit pas autoriser une analyse aveugle
      }
      if (raw === null) return null;
      const { meta, body } = parseFrontmatter(raw);
      const human = extractBlock(body, '<!-- HUMAN:START -->', '<!-- HUMAN:END -->')?.trim() || '';
      return { ...entry, meta, human_notes: human, excerpt: body.slice(0, 600) };
    };

    const notes = (await Promise.all(matching.map(readNote))).filter(Boolean);
    const sorted = sortNotes(notes);
    const exposedStrategies = (await Promise.all(
      allEntries
        .filter((e) => e.type === 'strategy' && e.links?.some(named))
        .map(readNote),
    )).filter(Boolean);

    const context = {
      ticker,
      read_at: new Date().toISOString(),
      vault_path: this.getStatus().path,
      vault_mode: this.mode,
      total_related_notes: notes.length,
      ...sorted,
      exposed_strategies: exposedStrategies,
    };

    this.logger?.info(`Preliminary vault lookup run for ${ticker}`, {
      job: 'vault_context',
      context: {
        ticker,
        total_notes: notes.length,
        lessons: sorted.lessons.length,
        open_forecasts: sorted.open_forecasts.length,
        recent_news: sorted.recent_news.length,
        mode: this.mode,
      },
    });
    return context;
  }

  /**
   * Synchronise toute la DB vers le vault en construisant le réseau de connaissances (§10.6).
   */
  /**
   * Deux sources réelles distinctes peuvent produire le même nom de fichier (même date, titre tronqué
   * identique) : en cas de collision, la note reçoit un suffixe dérivé de son identifiant stable. La note
   * déjà présente n'est jamais modifiée ni renommée (son chemin indexé reste le sien).
   */
  async #upsertWithDistinctName(note, options = {}) {
    try {
      return await this.upsertNote(note, options);
    } catch (err) {
      if (err?.code !== 'VAULT_FILENAME_COLLISION') throw err;
      const suffix = String(note.id).replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase();
      return this.upsertNote({ ...note, filename: note.filename.replace(/\.md$/, `--${suffix}.md`) }, options);
    }
  }

  async syncAllFromDb(db) {
    return this.batch(() => this.#syncAllFromDb(db));
  }

  /** Écrit une note ; un refus propre à cette note est consigné dans `errors` au lieu d'interrompre la synchronisation. */
  async #syncNote(write, note, errors) {
    try { return await write(note); }
    catch (err) {
      if (!NOTE_ERRORS.has(err?.code)) throw err;
      errors.push({ id: note.id, code: err.code, message: err.message });
      this.logger?.warn(`Vault note left as is: to be fixed in Obsidian (${note.id})`, {
        job: 'vault_sync', errorClass: 'permanent', context: { note_id: note.id, code: err.code },
      });
      return null;
    }
  }

  /**
   * Notes that the last synchronisation found up to date: what was to be written, and the file as it was. When both are the same again, there is nothing to do. Without this,
   * each of thousands of notes was read twice, with a lock file made and removed, every five minutes.
   */
  #upToDate = new Map();

  async #syncUnlessUpToDate(write, note, { files, errors }) {
    const file = files.get(note.id);
    const state = file && `${sha256(JSON.stringify(note))} ${file}`;
    if (state && this.#upToDate.get(note.id) === state) return this.#breathe();
    this.#upToDate.delete(note.id);
    const result = await this.#syncNote(write, note, errors);
    if (state && result?.unchanged) this.#upToDate.set(note.id, state);
    return undefined;
  }

  async #syncAllFromDb(db) {
    // Resynchronisation complète idempotente : une note dont le bloc AUTO et les métadonnées
    // gérées sont inchangés n'est pas réécrite (ni `updated`, ni l'index) — un redémarrage
    // sur un vault à jour ne produit aucune écriture.
    const errors = [];
    const options = { skipUnchanged: true };
    // Seules les actualités peuvent porter le même titre le même jour : leur nom de fichier est alors distingué.
    const write = (note) => (note.type === 'news' ? this.#upsertWithDistinctName(note, options) : this.upsertNote(note, options));
    await this.ensureStructure();
    // Détecte également les doublons ajoutés hors de l'application depuis la dernière sync.
    const { entries, duplicate_ids: duplicates } = await this.rebuildIndex();
    // The files as they have just been read. A note present twice is refused by each write: none is left out then.
    const files = new Map(duplicates.length ? [] : Object.values(entries).map((entry) => [String(entry.id), entry.hash]));
    // Rejouer la file persistante d'abord
    if (this.db) await this.replayQueue();

    await this.#breathe(); // the folder has just been looked at, in one go
    const source = readVaultSource(db, this.timezone);
    let written = 0;
    for (const notesOf of NOTE_SECTIONS) {
      for (const note of notesOf(source)) {
        await this.#syncUnlessUpToDate(write, note, { files, errors });
        if (note.id !== COMPANY_INDEX_ID) written += 1;
      }
    }

    // Navigation (§5.11) : accueil + cartes de contenu, idempotentes et non bloquantes.
    const navigation = await this.buildNavigation();

    this.lastCheckedAt = new Date().toISOString();
    this.lastSyncErrors = errors;
    return { written: written - errors.length, errors, synced_at: this.lastSyncAt, mode: this.mode, navigation };
  }

  /**
   * Modèles de `13_Templates/` : création si absents, JAMAIS de réécriture d'un fichier existant
   * (une édition utilisateur, blocs HUMAN compris, reste intacte octet pour octet).
   * Les modèles sont exclus de l'index par conception (leurs `id` sont des placeholders).
   * À appeler sous verrou.
   */
  async #ensureTemplateFiles() {
    const created = [];
    const existing = [];
    for (const spec of TEMPLATE_SPECS) {
      const rel = `${TEMPLATES_FOLDER}/${spec.filename}`;
      if (await this.storage.exists(rel)) { existing.push(rel); continue; }
      await this.storage.write(rel, templateDocument(spec));
      created.push(rel);
    }
    return { created, existing };
  }

  /**
   * Régénère l'accueil `00_Home/MOC--Accueil.md` et une carte de contenu par domaine.
   * - écritures exclusivement via `upsertNote()` (blocs HUMAN préservés, zéro doublon par `id`) ;
   * - liens uniquement vers des fichiers listés dans le vault à cet instant ;
   * - `skipUnchanged` : une seconde exécution sans changement ne réécrit aucun fichier.
   * Une carte en échec (bloc HUMAN invalide, collision de nom…) est signalée sans interrompre la sync.
   */
  async buildNavigation() {
    await this.ensureStructure();
    let templates;
    let files;
    let entries;
    await this.#acquireLock();
    try {
      templates = await this.#ensureTemplateFiles();
      const idx = await this.#loadIndex();
      entries = Object.values(idx.entries);
      files = (await this.storage.list({ excludeDirs: ['14_Attachments'] })).filter((rel) => rel.endsWith('.md'));
    } finally {
      await this.#releaseLock();
    }
    const plan = classifyVaultNotes(files, entries);
    const now = new Date().toISOString();
    const hubs = [];
    const errors = [];
    const write = async (spec, autoBody, links, extraTags) => {
      try {
        const res = await this.upsertNote({
          id: spec.id,
          type: 'moc',
          folder: NAV_FOLDER,
          filename: spec.filename,
          sectionName: NAV_SECTION,
          status: 'active',
          links,
          tags: ['moc', 'navigation', ...extraTags],
          source: { name: 'AEGIS — navigation', url: null, retrieved_at: now },
          autoBody,
        }, { skipUnchanged: true });
        const status = res.queued ? 'queued' : res.unchanged ? 'unchanged' : 'written';
        hubs.push({ id: spec.id, path: res.path || null, status });
        return res.queued ? null : res.path;
      } catch (err) {
        if (err.code === 'VAULT_SYNC_ABORTED') throw err;
        errors.push({ id: spec.id, code: err.code || 'ERROR', message: err.message });
        this.logger?.warn(`Map of content not regenerated (${spec.id})`, {
          job: 'vault_sync', errorClass: 'permanent', context: { note_id: spec.id, code: err.code || null },
        });
        return null;
      }
    };

    const decisionTemplate = plan.hubs.modeles[0].find((rel) => rel.endsWith('/TEMPLATE--decision-architecture.md'));
    const hubLinks = [];
    for (const hub of HUB_SPECS) {
      const body = renderHubBody(hub, plan, { templateLink: decisionTemplate ? wikilink(decisionTemplate, 'architecture decision template') : null });
      const rel = await write(hub, body, [], [hub.key]);
      if (rel) hubLinks.push({ hub, rel });
    }
    const dashboardRel = await write(DASHBOARD_NOTE, renderDashboardsBody(plan), [], ['tableaux-de-bord']);
    const homeLinks = hubLinks.map(({ rel }) => path.posix.basename(rel, '.md'));
    if (dashboardRel) homeLinks.push(path.posix.basename(dashboardRel, '.md'));
    await write(HOME_NOTE, renderHomeBody(plan, hubLinks, { dashboardRel }), homeLinks, ['accueil']);
    return { templates, hubs, errors };
  }

  /** Présence d'un dépôt Git à la racine du vault (Mode 1 uniquement). */
  hasGitRepository() {
    return this.mode === 'filesystem' && fs.existsSync(path.join(this.vaultPath, '.git'));
  }

  /**
   * Backup Git local : Mode 1 uniquement (le Mode 2 n'a pas d'accès shell au vault). Aucun dépôt n'est créé
   * sans accord : `git init` exige le mode `on` ; un dépôt existant est alimenté sauf en mode `off`.
   * Un refus n'est pas une erreur : `skipped` vaut `disabled` ou `consent_required`.
   */
  async gitBackup() {
    if (this.mode !== 'filesystem') return { committed: false, files: 0, skipped: 'rest' };
    if (this.gitBackupMode === 'off') return { committed: false, files: 0, skipped: 'disabled' };
    if (this.gitBackupMode !== 'on' && !this.hasGitRepository()) return { committed: false, files: 0, skipped: 'consent_required' };
    await this.ensureStructure();
    await this.#acquireLock();
    try {
      const gitDir = path.join(this.vaultPath, '.git');
      const opts = { cwd: this.vaultPath, stdio: 'pipe' };
      if (!fs.existsSync(gitDir)) {
        execFileSync('git', ['init', '-q'], opts);
        execFileSync('git', ['config', 'user.email', 'aegis-engine@local'], opts);
        execFileSync('git', ['config', 'user.name', 'AEGIS Engine'], opts);
      }
      // Une ancienne sauvegarde pouvait avoir suivi le verrou : le retirer aussi de l'index,
      // sans supprimer le fichier que nous détenons actuellement.
      execFileSync('git', ['rm', '--cached', '--ignore-unmatch', '-f', '-q', '--', LOCK_REL_PATH, `${LOCK_REL_PATH}.reclaim`], opts);
      execFileSync('git', ['add', '-A', '--', '.', ':(exclude).vault.lock', ':(exclude).vault.lock.reclaim'], opts);
      const staged = execFileSync('git', ['diff', '--cached', '--name-only'], opts).toString().trim();
      if (!staged) return { committed: false, files: 0 };
      const count = staged.split('\n').length;
      execFileSync('git', ['commit', '-q', '-m', `sync: ${count} files`], opts);
      return { committed: true, files: count };
    } finally {
      await this.#releaseLock();
    }
  }

  /** Snapshot Mode 1 distinct à chaque exécution, sans copier le verrou ou le dépôt Git. The old copies are then thinned out (`snapshots.js`). */
  async createSnapshot() {
    if (this.mode !== 'filesystem' || !this.backupDir) return { created: false, skipped: this.mode === 'rest' ? 'rest' : 'no_backup_dir' };
    await this.ensureStructure();
    const source = path.resolve(this.vaultPath);
    const backupRoot = path.resolve(this.backupDir);
    if (backupRoot === source || backupRoot.startsWith(source + path.sep)) throw new Error('The backup folder must be outside the vault.');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `vault-snapshot-${stamp}-${crypto.randomBytes(4).toString('hex')}`;
    const dest = path.join(backupRoot, name);
    const part = path.join(backupRoot, `${PART_PREFIX}${name}`);
    await this.#acquireLock();
    try {
      fs.mkdirSync(part, { recursive: true, mode: 0o700 });
      fs.cpSync(source, part, {
        recursive: true,
        filter: (src) => {
          if (src.split(path.sep).some((part) => part === '.git' || part === LOCK_REL_PATH || part === `${LOCK_REL_PATH}.reclaim`)) return false;
          if (fs.lstatSync(src).isSymbolicLink()) {
            const err = new Error('Snapshot refused: symbolic link in the vault.');
            err.code = 'VAULT_PATH_ESCAPE';
            throw err;
          }
          return true;
        },
      });
      await finishCopy(part, dest);
    } catch (err) {
      fs.rmSync(part, { recursive: true, force: true });
      throw err;
    } finally {
      await this.#releaseLock();
    }
    return { created: true, path: dest, retention: pruneSnapshots(backupRoot) }; // only once the new copy is complete
  }

  async integrityCheck() {
    await this.ensureStructure();
    await this.#acquireLock();
    try {
    const idx = await this.#loadIndex();
    const missingFrontmatter = [];
    const duplicateIds = [];
    const hashMismatches = [];
    const brokenLinks = [];
    const ambiguousLinks = [];
    const malformedHumanBlocks = [];
    const missingIndexEntries = [];
    const seenIds = new Map();
    const targets = new NoteTargets();
    const documents = [];

    const listed = (await this.storage.list({ excludeDirs: ['14_Attachments', 'conflicts'] }))
      .filter((rel) => rel.endsWith('.md'));
    // Les modèles ne sont pas des notes indexées, mais restent des cibles de lien valides (carte « Modèles »).
    const templatePrefix = `${TEMPLATES_FOLDER}/`;
    for (const rel of listed.filter((r) => r.startsWith(templatePrefix))) targets.addNote(rel, null);
    const files = listed.filter((rel) => !rel.startsWith(templatePrefix));
    for (const rel of files) {
      if (this.batchExclusive) await this.#breathe();
      const content = await this.storage.read(rel);
      if (content === null) continue;
      const { meta, body } = parseFrontmatter(content);
      documents.push({ rel, content, meta, body });
      targets.addNote(rel, meta?.aliases);
    }

    for (const { rel, content, meta, body } of documents) {
      if (this.batchExclusive) await this.#breathe();
      if (!meta || !meta.id) {
        missingFrontmatter.push(rel);
        continue;
      }
      if (seenIds.has(meta.id)) duplicateIds.push({ id: meta.id, files: [seenIds.get(meta.id), rel] });
      else seenIds.set(meta.id, rel);
      const indexed = idx.entries[meta.id];
      if (!indexed || indexed.path !== rel) missingIndexEntries.push(rel);
      else if (indexed.hash !== sha256(content)) hashMismatches.push(rel);
      const humanStart = '<!-- HUMAN:START -->';
      const humanEnd = '<!-- HUMAN:END -->';
      if (extractBlock(body, humanStart, humanEnd) === null || body.split(humanStart).length !== 2 || body.split(humanEnd).length !== 2) malformedHumanBlocks.push(rel);
      const autoMatch = body.match(/<!-- AUTO:START:([^>]+?) -->/);
      const auto = autoMatch ? extractBlock(body, autoMatch[0], `<!-- AUTO:END:${autoMatch[1]} -->`) : null;
      if (meta.auto_hash && (auto === null || sha256(auto.trim()) !== meta.auto_hash) && !hashMismatches.includes(rel)) hashMismatches.push(rel);

      for (const target of linkedNotes(meta.links, body)) {
        const found = targets.find(target, rel);
        if (!found) { if (!isAttachment(target)) brokenLinks.push({ from: rel, target }); }
        else if (found.size > 1) ambiguousLinks.push({ from: rel, target, files: [...found] });
      }
    }

    const indexedPaths = new Set(documents.map((d) => d.rel));
    const orphanedIndexEntries = Object.values(idx.entries).filter((entry) => !indexedPaths.has(entry.path)).map((entry) => entry.id);
    const report = {
      checked_at: new Date().toISOString(),
      mode: this.mode,
      total_files: files.length,
      ok: missingFrontmatter.length === 0 && duplicateIds.length === 0 && hashMismatches.length === 0 && malformedHumanBlocks.length === 0 &&
        missingIndexEntries.length === 0 && orphanedIndexEntries.length === 0 && brokenLinks.length === 0 && ambiguousLinks.length === 0,
      missing_frontmatter: missingFrontmatter,
      malformed_human_blocks: malformedHumanBlocks,
      duplicate_ids: duplicateIds,
      hash_mismatches: hashMismatches,
      missing_index_entries: missingIndexEntries,
      orphaned_index_entries: orphanedIndexEntries,
      broken_links_count: brokenLinks.length,
      broken_links: brokenLinks.slice(0, 50),
      ambiguous_links_count: ambiguousLinks.length,
      ambiguous_links: ambiguousLinks.slice(0, 50),
    };
    this.lastIntegrity = report;
    return report;
    } finally {
      await this.#releaseLock();
    }
  }

  getStatus() {
    const pendingWrites = this.db
      ? this.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c
      : 0;
    let safePath = this.vaultPath;
    if (this.mode === 'rest') {
      try { safePath = new URL(this.restUrl).origin; } catch { safePath = null; }
    }
    return {
      mode: this.mode,
      path: safePath,
      synced_at: this.lastSyncAt, // dernière note écrite
      checked_at: this.lastCheckedAt ?? null, // dernière synchronisation complète, même sans rien à écrire
      pending_writes: pendingWrites,
      integrity: this.lastIntegrity ? (this.lastIntegrity.ok ? 'ok' : 'degraded') : 'unchecked',
      available: !this.simulateUnavailable,
      missing: Boolean(this.storage.missing?.()), // folder already used, and gone: the notes wait in the queue
      unreachable: Boolean(this.storage.unreachable?.()), // Obsidian closed, in REST mode
    };
  }
}
