import { displayValue } from '../valueLabels.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { FsVaultStorage, RestVaultStorage, normalizeVaultRelPath } from './storage.js';
import { escapeVaultStructuralMarkers } from './structural.js';
import { forecastNoteName, recommendationNoteName } from './noteNames.js';
import {
  DASHBOARD_NOTE, HOME_NOTE, HUB_SPECS, NAV_FOLDER, NAV_SECTION, TEMPLATES_FOLDER, TEMPLATE_SPECS,
  classifyVaultNotes, renderDashboardsBody, renderHomeBody, renderHubBody, templateDocument, wikilink,
} from './organisation.js';
import { getVerifiedContributorScore } from '../engine/discord.js';
import { latestBySeries } from '../engine/macroSnapshot.js';
import { hasVerifiedOutcome, hasVerifiedClose, isDemoSource, marketDate, marketSchedule } from '../engine/marketQuotes.js';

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
/** Refus propres à une note : elle reste intacte, est signalée, et ne doit jamais bloquer les autres. */
export const NOTE_ERRORS = new Set(['VAULT_HUMAN_BLOCK_INVALID', 'VAULT_LAYOUT_INVALID', 'VAULT_DUPLICATE_ID', 'VAULT_FILENAME_COLLISION']);
// Protection des écritures concurrentes au sein d'un même processus, y compris en mode REST.
const ACTIVE_LOCKS = new Set();

export function sha256(text) {
  return `sha256:${crypto.createHash('sha256').update(String(text), 'utf8').digest('hex')}`;
}

export function slugify(input) {
  return String(input || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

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

export function buildFrontmatter(meta) {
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
  lines.push('---');
  return lines.join('\n');
}

export function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: null, body: markdown };
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const rawVal = line.slice(idx + 1).trim();
    if (rawVal === 'null') meta[key] = null;
    else if (rawVal === 'true') meta[key] = true;
    else if (rawVal === 'false') meta[key] = false;
    else if (/^-?\d+(\.\d+)?$/.test(rawVal)) meta[key] = Number(rawVal);
    else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      try { meta[key] = JSON.parse(rawVal); } catch { meta[key] = rawVal.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean); }
    } else if (rawVal.startsWith('"') && rawVal.endsWith('"')) {
      try { meta[key] = JSON.parse(rawVal); } catch { meta[key] = rawVal.slice(1, -1); }
    } else {
      meta[key] = rawVal;
    }
  }
  return { meta, body: markdown.slice(match[0].length) };
}

export function extractBlock(text, startMarker, endMarker) {
  const sIdx = text.indexOf(startMarker);
  const eIdx = text.indexOf(endMarker);
  if (sIdx === -1 || eIdx === -1 || eIdx < sIdx) return null;
  return text.slice(sIdx + startMarker.length, eIdx);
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

export class ObsidianVaultClient {
  /**
   * @param {object} opts
   * @param {string} opts.vaultPath        racine du vault (Mode 1)
   * @param {string} [opts.backupDir]     dossier des snapshots (Mode 1 uniquement)
   * @param {string} [opts.restUrl]       URL de l'Obsidian Local REST API (Mode 2)
   * @param {string} [opts.restKey]       clé Bearer du plugin REST
   * @param {'auto'|'filesystem'|'rest'} [opts.vaultMode] `auto` : REST si `restUrl` + `restKey` sont fournis
   * @param {object} [opts.storage]       backend injecté (tests)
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
  } = {}) {
    this.db = db;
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
    this.mode = this.storage.kind;
    this.lockKey = this.storage.rootPath || this.storage.baseUrl || String(vaultPath || restUrl);
    this.lastSyncAt = null;
    this.lastIntegrity = null;
    this.#indexCache = null;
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
    if (this.batchDepth) { this.batchDepth += 1; try { return await work(); } finally { this.batchDepth -= 1; } }
    this.batchDepth = 1; this.batchSignal = signal; this.batchExclusive = exclusive;
    try { return await work(); } finally {
      this.batchDepth = 0; this.batchSignal = null; this.batchExclusive = false; this.structureCheckedAt = 0;
      await this.#flushIndex();
    }
  }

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
   * (stockage système de fichiers uniquement) : une modification par un autre processus ou
   * à la main invalide le cache. Le Mode 2 (REST) relit toujours l'index.
   */
  #indexCache = null;

  async #indexSignature() {
    if (typeof this.storage.signature !== 'function') return null;
    try { return await this.storage.signature(INDEX_REL_PATH); } catch { return null; }
  }

  async #loadIndex() {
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
      // Sans empreinte (Mode 2), l'index en mémoire ne peut pas être validé : écriture immédiate, comme hors lot.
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
    const idx = this.#indexDirty;
    if (!idx) return;
    try { await this.#acquireLock(); } catch { return; } // repris à la prochaine écriture ou reconstruction
    try {
      const sig = await this.#indexSignature();
      if (this.#indexCache?.idx === idx && this.#indexCache.sig === sig) await this.#saveIndex(idx, { now: true });
      else this.#indexDirty = null;
    } finally { await this.#releaseLock(); }
  }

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
   *    est un nom inconnu et déclenche la relecture. Dans un lot, cette comparaison a lieu au plus quatre fois par seconde.
   */
  async #completeIndex(idx, { vanished }) {
    const scan = this.#scan;
    if (vanished || !scan || scan.idx !== idx) return this.#rebuildIndexFromStorage();
    if (!this.batchDepth || performance.now() - scan.checkedAt > 250) {
      const files = await this.#listNotes();
      if (files.some((rel) => !scan.paths.has(rel))) return this.#rebuildIndexFromStorage();
      scan.checkedAt = performance.now();
    }
    return idx;
  }

  async rebuildIndex() {
    await this.ensureStructure();
    await this.#acquireLock();
    try { return await this.#rebuildIndexFromStorage(); }
    finally { await this.#releaseLock(); }
  }

  async #rebuildIndexFromStorage() {
    const entries = {};
    const duplicateIds = [];
    const files = await this.#listNotes();
    for (const rel of files) {
      if (this.batchExclusive) await this.#breathe();
      const content = await this.storage.read(rel);
      if (content === null) continue;
      const { meta } = parseFrontmatter(content);
      if (!meta?.id) continue;
      if (entries[meta.id]) {
        // Conserver les deux fichiers et refuser un upsert ambigu plutôt que perdre un bloc HUMAN.
        duplicateIds.push({ id: String(meta.id), files: [entries[meta.id].path, rel] });
        continue;
      }
      entries[meta.id] = {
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
    const idx = { schema_version: 1, updated_at: new Date().toISOString(), entries, duplicate_ids: duplicateIds };
    await this.#saveIndex(idx, { now: true });
    this.#scan = { idx, paths: new Set(files), checkedAt: performance.now() };
    this.lastIntegrity = null; // la reconstruction invalide l'ancien rapport, un nouveau contrôle est nécessaire
    return idx;
  }

  /** Verrou atomique en filesystem ; REST exige un seul processus écrivain (pas de PUT conditionnel). */
  async #acquireLock() {
    if (this.simulateUnavailable || ACTIVE_LOCKS.has(this.lockKey)) throw lockedError();
    ACTIVE_LOCKS.add(this.lockKey);
    const value = `${process.pid}:${Date.now()}:${crypto.randomBytes(12).toString('hex')}`;
    try {
      if (this.storage.acquireLock) {
        if (!(await this.storage.acquireLock(LOCK_REL_PATH, value, LOCK_STALE_MS))) throw lockedError();
      } else {
        // L'API REST ne fournit pas d'opération atomique : un verrou existant, même ancien,
        // doit être examiné manuellement après arrêt du seul écrivain autorisé.
        if ((await this.storage.read(LOCK_REL_PATH)) !== null) throw lockedError();
        await this.storage.write(LOCK_REL_PATH, value);
      }
      this.lockValue = value;
    } catch (err) {
      ACTIVE_LOCKS.delete(this.lockKey);
      throw err;
    }
  }

  async #releaseLock() {
    try {
      if (!this.lockValue) return;
      if (this.storage.releaseLock) await this.storage.releaseLock(LOCK_REL_PATH, this.lockValue);
      else if ((await this.storage.read(LOCK_REL_PATH)) === this.lockValue) await this.storage.remove(LOCK_REL_PATH);
    } catch {
      // REST : un verrou résiduel impose une revue humaine après arrêt de l'écrivain.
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

    // Validation préalable du chemin : un `folder`/`filename` fourni par l'appelant ne doit jamais sortir du vault.
    // Chaque partie est validée SÉPARÉMENT : un `filename` absolu (`/etc/passwd.md`) est refusé au lieu d'être
    // silencieusement imbriqué sous le dossier de la note.
    const safeFolder = normalizeVaultRelPath(note.folder || TYPE_TO_FOLDER[note.type] || '00_Inbox');
    const safeFilename = normalizeVaultRelPath(note.filename);
    const requestedRel = `${safeFolder}/${safeFilename}`;
    const sectionName = String(note.sectionName || note.type || 'main');
    // Le nom de section est interpolé dans un marqueur : il doit rester un identifiant simple.
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sectionName)) {
      const err = new Error(`Invalid AUTO section name: ${sectionName}`);
      err.code = 'VAULT_INVALID_SECTION';
      err.statusCode = 400;
      throw err;
    }
    const autoStart = `<!-- AUTO:START:${sectionName} -->`;
    const autoEnd = `<!-- AUTO:END:${sectionName} -->`;
    const humanStart = '<!-- HUMAN:START -->';
    const humanEnd = '<!-- HUMAN:END -->';

    try {
      await this.ensureStructure();
      await this.#acquireLock();
    } catch (err) {
      if (err.code === 'VAULT_LOCKED' || err.code === 'VAULT_UNAVAILABLE') return this.#queueOrThrow(note, err, skipQueueOnFail);
      throw err;
    }

    try {
      let idx = await this.#loadIndex();
      // Un index partiel ou un fichier déplacé ne doit jamais recréer une seconde note.
      const indexed = idx.entries[note.id];
      if (!indexed || !(await this.storage.exists(normalizeVaultRelPath(indexed.path)))) idx = await this.#completeIndex(idx, { vanished: Boolean(indexed) });
      if ((idx.duplicate_ids || []).some((item) => item.id === note.id) ||
          (this.lastIntegrity?.duplicate_ids || []).some((item) => item.id === note.id)) {
        const err = new Error(`Several notes carry the identifier ${note.id}: reconcile the HUMAN blocks, then rebuild the index.`);
        err.code = 'VAULT_DUPLICATE_ID';
        throw err;
      }
      const existingEntry = idx.entries[note.id];
      // Seconde barrière : l'entrée d'index (ou un payload rejoué depuis vault_queue) peut avoir été corrompue
      const relPath = existingEntry ? normalizeVaultRelPath(existingEntry.path) : requestedRel;

      const now = new Date().toISOString();
      let humanContent = '\n';
      // Régions non administrées : conservées octet pour octet autour des blocs gérés.
      let prefixOutsideAuto = '';
      let middleOutsideAuto = '\n\n## Personal notes\n';
      let suffixOutsideHuman = '\n';
      let conflict = false;
      let created = note.created || now;
      let existingAliases = [];
      let previous = null;

      const diskText = await this.storage.read(relPath);
      if (diskText !== null) {
        const { meta: oldMeta, body: oldBody } = parseFrontmatter(diskText);
        // Comparaison en texte : les notes écrites avant les guillemets portent un identifiant relu comme nombre ou booléen.
        if (oldMeta?.id === undefined || String(oldMeta.id) !== String(note.id)) {
          const err = new Error(`Name collision: ${relPath} belongs to ${oldMeta?.id || 'a file without an identifier'}, not to ${note.id}.`);
          err.code = 'VAULT_FILENAME_COLLISION';
          throw err;
        }
        if (oldMeta?.created) created = oldMeta.created;
        if (Array.isArray(oldMeta?.aliases)) existingAliases = oldMeta.aliases;

        const extractedHuman = extractBlock(oldBody, humanStart, humanEnd);
        if (extractedHuman === null || oldBody.split(humanStart).length !== 2 || oldBody.split(humanEnd).length !== 2) {
          const err = new Error(`HUMAN block missing, incomplete or ambiguous in ${relPath}; nothing was written.`);
          err.code = 'VAULT_HUMAN_BLOCK_INVALID';
          throw err;
        }
        humanContent = extractedHuman;

        // Repérer les marqueurs AUTO réellement présents : un renommage de type ne doit pas
        // faire perdre les régions personnalisées ni empêcher la détection de conflit.
        const autoStarts = [...oldBody.matchAll(/<!-- AUTO:START:([^>]+?) -->/g)];
        const autoEnds = [...oldBody.matchAll(/<!-- AUTO:END:([^>]+?) -->/g)];
        const humanStartIdx = oldBody.indexOf(humanStart);
        const humanEndIdx = oldBody.indexOf(humanEnd);
        const oldAutoStart = autoStarts.length === 1 ? autoStarts[0][0] : null;
        const oldAutoEnd = autoEnds.length === 1 ? autoEnds[0][0] : null;
        const autoStartIdx = oldAutoStart ? oldBody.indexOf(oldAutoStart) : -1;
        const autoEndIdx = oldAutoEnd ? oldBody.indexOf(oldAutoEnd) : -1;
        const sameSection = autoStarts[0]?.[1] === autoEnds[0]?.[1];
        if (!oldAutoStart || !oldAutoEnd || !sameSection || autoStarts.length !== 1 || autoEnds.length !== 1 ||
            autoStartIdx < 0 || autoEndIdx < autoStartIdx + oldAutoStart.length || humanStartIdx < autoEndIdx + oldAutoEnd.length ||
            humanEndIdx < humanStartIdx + humanStart.length) {
          const err = new Error(`AUTO/HUMAN structure missing, ambiguous or out of order in ${relPath}; nothing was written.`);
          err.code = 'VAULT_LAYOUT_INVALID';
          throw err;
        }

        // Tout ce qui n'appartient ni au bloc AUTO ni au bloc HUMAN est une région
        // utilisateur : préfixe, section intermédiaire (y compris son titre) et suffixe.
        prefixOutsideAuto = oldBody.slice(0, autoStartIdx);
        middleOutsideAuto = oldBody.slice(autoEndIdx + oldAutoEnd.length, humanStartIdx);
        suffixOutsideHuman = oldBody.slice(humanEndIdx + humanEnd.length);

        // Vérification de conflit sur bloc AUTO (si quelqu'un a modifié le bloc AUTO à la main)
        const diskAuto = extractBlock(oldBody, oldAutoStart, oldAutoEnd);
        previous = { meta: oldMeta, autoStart: oldAutoStart, diskAuto };
        if (existingEntry && existingEntry.auto_hash && diskAuto !== null) {
          const currentDiskAutoHash = sha256(diskAuto.trim());
          if (currentDiskAutoHash !== existingEntry.auto_hash) {
            conflict = true;
            const conflictName = `CONFLICT--${now.slice(0, 10)}--${slugify(note.id)}.md`;
            const conflictRel = `00_Inbox/conflicts/${conflictName}`;
            await this.storage.write(conflictRel, `---
id: conflict_${slugify(note.id)}_${Date.now()}
type: conflict
ticker: ${note.ticker || 'null'}
created: ${now}
updated: ${now}
source: { name: "AEGIS", url: null, retrieved_at: ${JSON.stringify(now)} }
status: open
links: [${JSON.stringify(path.posix.basename(relPath, '.md'))}]
tags: ["conflit"]
generated_by: ${this.engineId}
---
# Conflict detected on ${relPath}

The \`AUTO:${sectionName}\` block was modified manually outside the engine.
The manual version has been saved below without any loss; the \`HUMAN\` block of the original note was preserved byte for byte.

## Manual excerpt detected in AUTO:${sectionName}
\`\`\`markdown
${diskAuto.trim()}
\`\`\`
`);
            this.logger?.warn(`Conflict detected and logged for ${note.id}`, {
              job: 'vault_sync',
              errorClass: 'transient',
              context: { note_id: note.id, conflict_file: conflictName },
            });
          }
        }

      }

      // Le corps AUTO peut provenir d'une source externe (Discord, RSS, MCP…) :
      // les marqueurs réservés sont neutralisés avant toute écriture.
      const autoBodyTrimmed = escapeVaultStructuralMarkers(String(note.autoBody || '').trim());
      const autoHash = sha256(autoBodyTrimmed);
      const links = Array.isArray(note.links) ? [...new Set(note.links)] : [];
      // Frontmatter standardisé : toute note générée porte au moins une étiquette (son type).
      const tags = Array.isArray(note.tags) && note.tags.length ? [...new Set(note.tags)] : [slugify(note.type || 'note')];

      if (skipUnchanged && previous && !conflict) {
        const old = previous.meta;
        const sameList = (a, b) => Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b);
        const aliases = Array.isArray(old.aliases) ? old.aliases.map(String) : [];
        const unchanged = previous.autoStart === autoStart && previous.diskAuto !== null &&
          sha256(previous.diskAuto.trim()) === autoHash && old.auto_hash === autoHash &&
          old.type === note.type && (old.ticker ?? null) === (note.ticker ?? null) &&
          old.status === (note.status || 'open') && (old.confidence ?? null) === (note.confidence ?? null) &&
          sameList(old.links, links) && sameList(old.tags, tags) && old.schema_version === 1 &&
          old.generated_by === this.engineId &&
          [String(note.id), ...(Array.isArray(note.aliases) ? note.aliases.map(String) : [])].every((a) => aliases.includes(a));
        if (unchanged) {
          // Aucune écriture de note : seul l'index est réaligné si une édition HUMAN a changé l'empreinte.
          const diskHash = sha256(diskText);
          const entry = idx.entries[note.id];
          if (!entry || entry.path !== relPath || entry.hash !== diskHash || entry.auto_hash !== autoHash) {
            idx.entries[note.id] = {
              id: note.id,
              path: relPath,
              type: old.type,
              ticker: old.ticker ?? null,
              status: old.status ?? null,
              updated: old.updated ?? null,
              links: old.links,
              hash: diskHash,
              auto_hash: autoHash,
            };
            await this.#saveIndex(idx);
          }
          return { queued: false, id: note.id, path: relPath, conflict: false, unchanged: true, hash: diskHash };
        }
      }

      const composedBody =
        `${prefixOutsideAuto}${autoStart}\n${autoBodyTrimmed}\n${autoEnd}${middleOutsideAuto}${humanStart}${humanContent}${humanEnd}${suffixOutsideHuman}`;

      const meta = {
        id: note.id,
        type: note.type,
        ticker: note.ticker ?? null,
        created,
        updated: note.updated || now,
        source: note.source || { name: 'AEGIS', url: null, retrieved_at: now },
        status: note.status || 'open',
        confidence: note.confidence ?? null,
        links,
        // Obsidian résout [[id]] par l'alias, pas par le champ YAML id.
        aliases: [...new Set([...existingAliases, ...(Array.isArray(note.aliases) ? note.aliases : []), String(note.id)])],
        tags,
        schema_version: 1,
        generated_by: this.engineId,
        auto_hash: autoHash,
        hash: sha256(composedBody),
      };

      const fullDoc = `${buildFrontmatter(meta)}\n${composedBody}`;
      await this.storage.write(relPath, fullDoc);
      if (this.#scan?.idx === idx) this.#scan.paths.add(relPath);

      idx.entries[note.id] = {
        id: note.id,
        path: relPath,
        type: meta.type,
        ticker: meta.ticker,
        status: meta.status,
        updated: meta.updated,
        links: meta.links,
        hash: sha256(fullDoc),
        auto_hash: autoHash,
      };
      await this.#saveIndex(idx);
      this.lastSyncAt = now;

      return { queued: false, id: note.id, path: relPath, conflict, hash: idx.entries[note.id].hash };
    } catch (err) {
      // L'index a pu être modifié en mémoire avant l'échec : ne jamais le resservir depuis le cache. Dans un lot, un refus
      // prononcé AVANT toute modification (note abîmée, collision) garde l'index : rien n'y a changé.
      if (!this.batchDepth || !NOTE_ERRORS.has(err.code)) { this.#indexCache = null; this.#indexDirty = null; }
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
    // Lecture seule : une écriture de quelques millisecondes en cours fait attendre, elle n'est pas une erreur.
    for (let attempt = 0; ; attempt += 1) {
      try { await this.#acquireLock(); break; }
      catch (err) {
        if (err.code !== 'VAULT_LOCKED' || this.simulateUnavailable || attempt >= 60) throw err;
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
    }
    let idx;
    try { idx = await this.#loadIndex(); } finally { await this.#releaseLock(); }
    const allEntries = Object.values(idx.entries);
    const matching = allEntries.filter((e) => e.ticker === ticker || (e.links && e.links.some((l) => l.includes(ticker))));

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
    const analyses = notes.filter((n) => n.type === 'company' || n.type === 'forecast' || n.type === 'earnings').slice(0, 5);
    const openRecommendations = notes.filter((n) => n.type === 'recommendation' && (n.status === 'open' || n.status === 'en_cours'));
    const openForecasts = notes.filter((n) => n.type === 'forecast' && n.status === 'open');
    const resolvedForecasts = notes.filter((n) => n.type === 'forecast' && n.status === 'resolved');
    const lessons = notes.filter((n) => n.type === 'lesson');
    const cutoff30 = Date.now() - 30 * 86400000;
    const recentNews = notes.filter((n) => n.type === 'news' && (!n.updated || Date.parse(n.updated) >= cutoff30));
    const exposedStrategies = (await Promise.all(
      allEntries
        .filter((e) => e.type === 'strategy' && (e.links?.includes(ticker) || e.links?.some((l) => l.includes(ticker))))
        .map(readNote),
    )).filter(Boolean);

    const context = {
      ticker,
      read_at: new Date().toISOString(),
      vault_path: this.getStatus().path,
      vault_mode: this.mode,
      total_related_notes: notes.length,
      analyses,
      open_recommendations: openRecommendations,
      open_forecasts: openForecasts,
      resolved_forecasts: resolvedForecasts,
      lessons,
      recent_news: recentNews,
      exposed_strategies: exposedStrategies,
    };

    this.logger?.info(`Preliminary vault lookup run for ${ticker}`, {
      job: 'vault_context',
      context: {
        ticker,
        total_notes: notes.length,
        lessons: lessons.length,
        open_forecasts: openForecasts.length,
        recent_news: recentNews.length,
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

  async #syncAllFromDb(db) {
    // Resynchronisation complète idempotente : une note dont le bloc AUTO et les métadonnées
    // gérées sont inchangés n'est pas réécrite (ni `updated`, ni l'index) — un redémarrage
    // sur un vault à jour ne produit aucune écriture.
    const errors = [];
    const syncUpsert = (note) => this.#syncNote((n) => this.upsertNote(n, { skipUnchanged: true }), note, errors);
    await this.ensureStructure();
    // Détecte également les doublons ajoutés hors de l'application depuis la dernière sync.
    await this.rebuildIndex();
    let written = 0;

    // Rejouer la file persistante d'abord
    if (this.db) await this.replayQueue();

    const companies = db.prepare('SELECT * FROM companies ORDER BY ticker ASC').all();
    const strategies = db.prepare('SELECT * FROM strategies').all();
    const newsList = db.prepare('SELECT * FROM news ORDER BY date DESC').all();
    const forecasts = db.prepare('SELECT * FROM forecasts ORDER BY issued_at DESC').all();
    const recos = db.prepare('SELECT * FROM recommendations ORDER BY created DESC').all();
    const dividends = db.prepare('SELECT * FROM dividends ORDER BY ex_date DESC').all();
    const earnings = db.prepare('SELECT * FROM earnings ORDER BY date_publication DESC').all();
    const lessons = db.prepare('SELECT * FROM lessons ORDER BY date DESC').all();
    const macros = db.prepare('SELECT * FROM macro_signals').all();
    const contributors = db.prepare('SELECT * FROM contributors').all();
    const discordFcs = db.prepare('SELECT * FROM discord_forecasts').all();
    const reports = db.prepare('SELECT * FROM weekly_reports ORDER BY week_iso DESC').all();

    // 1. Entreprises (01_Entreprises) + Index vivant
    const indexRows = [];
    for (const c of companies) {
      const quoteToday = marketDate(new Date(), marketSchedule(c.ticker)?.timezone || this.timezone);
      const latestQ = db.prepare('SELECT ticker, close, date, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(c.ticker, quoteToday);
      const quoteLabel = latestQ && isDemoSource(latestQ.source) ? 'demo (fictitious)' : latestQ && hasVerifiedClose(latestQ) ? 'attested close' : 'not attested';
      const coDivs = dividends.filter((d) => d.ticker === c.ticker);
      const coFcs = forecasts.filter((f) => f.ticker === c.ticker);
      const coRecos = recos.filter((r) => r.ticker === c.ticker);
      const coLessons = lessons.filter((l) => l.ticker === c.ticker);
      const exposedStrats = strategies.filter((s) => JSON.parse(s.allocations_json || '[]').some((a) => a.ticker === c.ticker));
      const links = [
        `SECTEUR--${slugify(c.sector)}`,
        ...coFcs.slice(0, 3).map((f) => f.id),
        ...coRecos.slice(0, 2).map((r) => r.id),
        ...exposedStrats.map((s) => `STRAT--${s.slug}`),
      ];
      await syncUpsert({
        id: c.id,
        type: 'company',
        ticker: c.ticker,
        filename: `${c.ticker}.md`,
        status: 'active',
        links,
        tags: [slugify(c.sector), c.country.toLowerCase(), 'entreprise'],
        source: { name: c.source, url: null, retrieved_at: c.updated },
        autoBody: `# ${c.ticker} — ${c.name}

## Context
- Sector: [[SECTEUR--${slugify(c.sector)}]] (${displayValue(c.sector)}) · Country: ${c.country} · ISIN: ${c.isin || 'unknown'}
- Last recorded price: ${latestQ ? `${latestQ.close} ${c.currency} (${latestQ.date}, ${quoteLabel}, source ${latestQ.source})` : 'missing data'}
- Recorded forecasts: ${coFcs.length} · Lessons learned: ${coLessons.length}
- Exposed strategies: ${exposedStrats.map((s) => `[[STRAT--${s.slug}]]`).join(', ') || 'none'}

## Dividends (announcement · ex-dividend date · payment)
${coDivs.map((d) => `- FY${d.fiscal_year} (${displayValue(d.label)}): **${d.amount} ${d.currency}** (${d.yield_pct ?? 'N/A'} %) · status ${d.status}${isDemoSource(d.source) ? ' · demo (fictitious)' : ''} · source ${d.source} · Announcement ${d.announce_date || 'N/A'} · Ex-dividend date ${d.ex_date || 'N/A'} · Payment ${d.pay_date || 'N/A'}`).join('\n') || '- No dividend recorded.'}
`,
      });
      written += 1;
      indexRows.push(`- [[${c.ticker}]] — ${c.name} (${displayValue(c.sector)}) · ${latestQ ? `${latestQ.close} ${c.currency} (${latestQ.date}, ${quoteLabel})` : 'N/A'}`);
    }

    // Mettre à jour 01_Entreprises/_Index.md
    await syncUpsert({
      id: 'index_entreprises',
      type: 'company',
      folder: '01_Entreprises',
      filename: '_Index.md',
      sectionName: 'index',
      status: 'active',
      links: companies.map((c) => c.ticker),
      tags: ['index'],
      autoBody: `# Index of tracked companies\n\n${indexRows.join('\n')}`,
    });

    // 2. Dividendes (04_Dividendes)
    for (const d of dividends) {
      await syncUpsert({
        id: d.id,
        type: 'dividend',
        ticker: d.ticker,
        filename: `DIV--${d.ticker}--${d.fiscal_year}-${slugify(d.label)}${d.ex_date ? `-${d.ex_date}` : ''}.md`,
        status: d.status,
        links: [d.ticker],
        tags: ['dividende', slugify(d.ticker)],
        source: { name: d.source, url: null, retrieved_at: d.updated },
        autoBody: `# Dividend ${d.ticker} — FY${d.fiscal_year} (${displayValue(d.label)})
- Status: ${d.status} · source: ${d.source}${isDemoSource(d.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''}
- Recorded amount: **${d.amount} ${d.currency}** (yield ${d.yield_pct === null ? 'missing data' : `${d.yield_pct} %`})
- Announcement date: ${d.announce_date || 'missing data'}
- Ex-dividend date: ${d.ex_date || 'missing data'}
- Payment date: ${d.pay_date || 'missing data'}`,
      });
      written += 1;
    }

    // 3. Résultats (03_Resultats)
    for (const e of earnings) {
      await syncUpsert({
        id: e.id,
        type: 'earnings',
        ticker: e.ticker,
        filename: `${e.period}--${e.ticker}.md`,
        status: 'published',
        links: [e.ticker],
        tags: ['resultats', slugify(e.ticker)],
        source: { name: e.source, url: null, retrieved_at: e.date_publication },
        autoBody: `# Earnings ${e.ticker} — ${e.period}
- Source: ${e.source}${isDemoSource(e.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''}
- Publication date: ${e.date_publication}
- Revenue: ${e.revenue ?? 'null'} (estimate: ${e.revenue_est ?? 'null'})
- FCF: ${e.fcf ?? 'null'} · Net debt: ${e.net_debt ?? 'null'} · P/E: ${e.per ?? 'null'}
- Guidance: ${e.guidance || 'not disclosed'}`,
      });
      written += 1;
    }

    // 4. Macro & Secteurs (08_Macro_Secteurs)
    const sectorsSet = new Set(companies.map((c) => c.sector));
    // Seuls les secteurs d'au moins une société suivie ont une note : un lien vers un autre secteur
    // serait cassé (contrôle d'intégrité). Les secteurs non suivis restent cités en texte brut.
    const trackedSectorSlugs = new Set([...sectorsSet].map((sec) => slugify(sec)));
    const sectorLinks = (list) => list.filter((sec) => trackedSectorSlugs.has(slugify(sec))).map((sec) => `SECTEUR--${slugify(sec)}`);
    const sectorText = (list) => list.map((sec) => (trackedSectorSlugs.has(slugify(sec)) ? `[[SECTEUR--${slugify(sec)}]]` : `${displayValue(sec)} (untracked sector)`)).join(', ');
    for (const sec of sectorsSet) {
      const secCos = companies.filter((c) => c.sector === sec).map((c) => c.ticker);
      await syncUpsert({
        id: `sector_${slugify(sec)}`,
        type: 'sector',
        filename: `SECTEUR--${slugify(sec)}.md`,
        status: 'active',
        links: secCos,
        tags: ['secteur', slugify(sec)],
        autoBody: `# Sector — ${displayValue(sec)}\n\nTracked companies: ${secCos.map((t) => `[[${t}]]`).join(', ')}`,
      });
      written += 1;
    }
    // Une note par INDICATEUR (dernière période connue) : plusieurs indicateurs partagent un thème
    // (ex. cinq taux de change « Change et liquidité »), et un signal par jour multiplierait les notes.
    const latestByIndicator = new Map();
    for (const m of latestBySeries(macros)) {
      const key = slugify(m.indicator || m.theme);
      const prev = latestByIndicator.get(key);
      if (!prev || String(m.period) > String(prev.period)) latestByIndicator.set(key, m);
    }
    for (const [indicatorSlug, m] of latestByIndicator) {
      const mSectors = JSON.parse(m.sectors_json || '[]');
      await syncUpsert({
        id: `macro_indicator_${indicatorSlug}`,
        type: 'macro',
        filename: `MACRO--${indicatorSlug}.md`,
        status: 'active',
        links: sectorLinks(mSectors),
        tags: ['macro', slugify(m.theme)],
        source: { name: m.source, url: null, retrieved_at: m.updated },
        autoBody: `# Macro — ${m.theme}
- Source: ${m.source}${isDemoSource(m.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''}
- Indicator: ${m.indicator} = **${m.value ?? 'missing data'} ${m.unit || ''}** (${m.period})
- Direction: ${m.direction} · Impact duration: **${m.impact_duration_days} days** · Severity: **${m.severity}**
- Exposed sectors: ${sectorText(mSectors) || 'none'}`,
      });
      written += 1;
    }

    // 5. Actualités (09_Actualites) avec propagation graphe → entreprises → secteurs → prévisions ouvertes → stratégies
    for (const n of newsList) {
      const nTickers = JSON.parse(n.tickers_json || '[]');
      const nSectors = JSON.parse(n.sectors_json || '[]');
      const impactedFcs = forecasts.filter((f) => f.status === 'open' && nTickers.includes(f.ticker));
      const impactedStrats = strategies.filter((s) => {
        const secs = JSON.parse(s.sectors_json || '[]');
        return secs.some((sec) => nSectors.includes(sec));
      });
      const links = [
        ...nTickers,
        ...sectorLinks(nSectors),
        ...impactedFcs.map((f) => f.id),
        ...impactedStrats.map((s) => `STRAT--${s.slug}`),
      ];
      await this.#syncNote((note) => this.#upsertWithDistinctName(note, { skipUnchanged: true }), {
        id: n.id,
        type: 'news',
        ticker: nTickers[0] || null,
        filename: `NEWS--${n.date}--${slugify(n.title)}.md`,
        status: 'published',
        links,
        tags: ['actualite', n.impact, ...(n.regulation ? ['reglementation'] : [])],
        source: { name: n.source, url: n.url, retrieved_at: n.updated },
        autoBody: `# ${n.title}

## Context
- Date: ${n.date} · Source: ${n.source}${isDemoSource(n.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''} · Impact: **${n.impact}** · Sentiment: ${n.sentiment} · Regulatory: ${n.regulation ? 'yes' : 'no'}
- Related companies: ${nTickers.map((t) => `[[${t}]]`).join(', ') || 'none'}
- Open forecasts to review: ${impactedFcs.map((f) => `[[${f.id}]]`).join(', ') || 'none'}
- Exposed strategies: ${impactedStrats.map((s) => `[[STRAT--${s.slug}]]`).join(', ') || 'none'}

## Summary
${n.summary}`,
      }, errors);
      written += 1;
    }

    // 6. Prévisions (05_Previsions)
    for (const f of forecasts) {
      const invalidation = JSON.parse(f.invalidation_json || '[]');
      const drivers = JSON.parse(f.drivers_json || '[]');
      await syncUpsert({
        id: f.id,
        type: 'forecast',
        ticker: f.ticker,
        filename: `${forecastNoteName(f)}.md`,
        status: f.status,
        confidence: f.confidence,
        links: [f.ticker],
        tags: ['prevision', slugify(f.ticker), f.status],
        source: { name: f.source, url: null, retrieved_at: f.issued_at },
        autoBody: `# Forecast ${f.ticker} (${f.horizon}) — ${f.id}

## Context
- Issued on ${f.issued_at} · Target date: ${f.target_date} · Status: **${f.status}** · Source: ${f.source}${isDemoSource(f.source) ? ' · FICTITIOUS DEMO FORECAST' : ''}
- Reference: ${f.reference_price} · Range: P10 **${f.p10}** · P50 **${f.p50}** (${f.expected_return_pct}%) · P90 **${f.p90}**
- Confidence: ${f.confidence} · Degraded mode: ${f.degraded ? 'YES' : 'no'}
${f.status === 'resolved' ? `- Outcome ${hasVerifiedOutcome(f, { timezone: this.timezone }) ? `attested as of ${f.outcome_quote_date} (source ${f.outcome_quote_source})` : 'unverified or demo'}: ${f.outcome_price} · Error: ${f.error_pct}% · Brier: ${hasVerifiedOutcome(f, { timezone: this.timezone }) && f.brier !== null ? f.brier : 'not retained'}` : '- Awaiting resolution at the target date.'}

## Factors & Invalidations
${drivers.map((d) => `- [${displayValue(d.layer)}] direction ${d.direction} (weight ${d.weight}): ${d.label}`).join('\n')}
${invalidation.map((inv) => `- Invalidation: ${inv.condition} → ${inv.action}`).join('\n')}`,
      });
      written += 1;
    }

    // 7. Recommandations (06_Recommandations)
    for (const r of recos) {
      const args = JSON.parse(r.arguments_json || '[]');
      await syncUpsert({
        id: r.id,
        type: 'recommendation',
        ticker: r.ticker,
        filename: `${recommendationNoteName(r)}.md`,
        status: r.status,
        confidence: r.conviction,
        links: [r.ticker, r.forecast_id],
        tags: ['recommandation', r.action, slugify(r.ticker)],
        source: { name: r.source, url: null, retrieved_at: r.updated },
        autoBody: `# Recommendation ${r.ticker}: ${String(displayValue(r.action)).toUpperCase()}

## Context
- Thesis: ${r.thesis}
- Conviction: ${r.conviction} · Invalidation: ${r.invalidation_level} · Review: ${r.review_date}
- Related forecast: [[${r.forecast_id}]]

## Tagged arguments
${args.map((a) => `- [${a.tag}] ${a.text} _(source: ${a.source || 'model'})_`).join('\n')}`,
      });
      written += 1;
    }

    // 8. Stratégies (07_Strategies)
    for (const s of strategies) {
      const allocs = JSON.parse(s.allocations_json || '[]');
      const backtest = db.prepare('SELECT * FROM strategy_backtests WHERE strategy_slug = ? ORDER BY created DESC, id DESC LIMIT 1').get(s.slug);
      const legacy = backtest ? null : db.prepare('SELECT * FROM strategy_runs WHERE strategy_slug = ? ORDER BY created DESC, id DESC LIMIT 1').get(s.slug);
      let performance = 'No historical result recorded.';
      if (backtest) {
        let methodology = {};
        try { methodology = JSON.parse(backtest.methodology_json); } catch { /* signale l'absence de méthode lisible */ }
        const metric = (value) => value === null ? 'missing data' : `${value} %`;
        const limitations = Array.isArray(methodology.limitations) ? methodology.limitations : ['Unreadable methodology: check the database.'];
        performance = `Historical price reconstruction, current allocation — ${backtest.period} · ${backtest.observations} attested observations · return ${metric(backtest.total_return)} · CAGR ${metric(backtest.cagr)} · drawdown ${metric(backtest.max_drawdown)}.\n- ${limitations.join(' ')}`;
      } else if (legacy) performance = 'Old simulation or unverified result: method and sources insufficiently documented, do not interpret as a backtest.';
      await syncUpsert({
        id: s.id,
        type: 'strategy',
        filename: `STRAT--${s.slug}.md`,
        status: s.status,
        links: allocs.map((a) => a.ticker),
        tags: ['strategie', s.author, s.risk_level],
        source: { name: s.source, url: null, retrieved_at: s.updated },
        autoBody: `# Strategy — ${s.name}
- Author: ${s.author} · Horizon: ${s.horizon} · Risk: ${s.risk_level} · Status: ${s.status} · Source: ${s.source}
- Thesis: ${s.thesis}

## Result and method
- ${performance}

## Allocation
${allocs.map((a) => `- [[${a.ticker}]]: **${Math.round(a.weight * 100)} %** — ${a.rationale}`).join('\n')}`,
      });
      written += 1;
    }

    // 9. Discord (10_Discord) : créer les cibles avant de lier les contributeurs.
    const discordServers = [...new Set(contributors.map((c) => c.server).filter(Boolean))];
    for (const server of discordServers) {
      const members = contributors.filter((c) => c.server === server);
      await syncUpsert({
        id: `discord_server_${slugify(server)}`,
        type: 'discord_source',
        filename: `SERVEUR--${slugify(server)}.md`,
        status: 'active',
        links: members.map((c) => c.id),
        tags: ['discord', 'serveur'],
        autoBody: `# Discord server — ${server}\n\nTracked contributors: ${members.map((c) => `[[${c.id}]]`).join(', ') || 'none'}.`,
      });
      written += 1;
    }
    for (const c of contributors) {
      const score = getVerifiedContributorScore(db, c.handle, { timezone: this.timezone });
      await syncUpsert({
        id: c.id,
        type: 'discord_contributor',
        filename: `CONTRIB--${slugify(c.handle)}.md`,
        status: score.reliability_tier,
        confidence: score.shrunk_score,
        links: [`SERVEUR--${slugify(c.server)}`],
        tags: ['discord', score.reliability_tier],
        autoBody: `# Discord contributor — ${c.handle}
- Server: ${c.server} · Eligible directional resolutions: **${score.n_resolved}** · Unattested: ${score.n_unverified} · Other exclusions: ${score.n_ineligible} · Hit rate: ${score.hit_rate ?? 'missing data'}
- Discord Brier: missing data (extraction confidence is not a probability of success).
- Bayesian score (α=20): **${score.shrunk_score}** · Tier: **${score.reliability_tier}** · Layer 7 weight: ${score.layer_weight}`,
      });
      written += 1;
    }
    for (const df of discordFcs) {
      await syncUpsert({
        id: df.id,
        type: 'discord_forecast',
        ticker: df.ticker,
        filename: `DISCORD-FC--${df.posted_at.slice(0, 10)}--${slugify(df.id)}.md`,
        status: df.status,
        confidence: df.extraction_confidence,
        links: [df.ticker, `CONTRIB--${slugify(df.author)}`].filter(Boolean),
        tags: ['discord', 'prevision'],
        autoBody: `# Discord signal — ${df.ticker || 'N/A'} (${df.author})
- Direction: ${df.direction} · Ref. price: ${df.reference_price} · Target: ${df.target_price} · Deadline: ${df.deadline}
- Status: ${df.status} · Extraction confidence: ${df.extraction_confidence}
- Raw text: > ${df.raw_text}`,
      });
      written += 1;
    }

    // 10. Leçons d'apprentissage (11_Apprentissage)
    for (const l of lessons) {
      await syncUpsert({
        id: l.id,
        type: 'lesson',
        ticker: l.ticker,
        filename: `LESSON--${l.date}--${slugify(l.id)}.md`,
        status: l.applied ? 'applied' : 'open',
        links: [l.ticker, l.trigger_forecast].filter(Boolean),
        tags: ['apprentissage', l.responsible_layer, l.error_type],
        autoBody: `# Lesson — ${l.date} (${l.ticker || 'global'})
- Triggering forecast: ${l.trigger_forecast || 'N/A'} · Responsible layer: **${l.responsible_layer}**
- Error type: ${l.error_type} (${l.error_pct ?? 'N/A'} %)
- Analysis: ${l.description}
- Policy change: ${l.policy_change}`,
      });
      written += 1;
    }

    // 11. Rapports hebdomadaires (12_Rapports_Hebdo)
    for (const rep of reports) {
      await syncUpsert({
        id: rep.id,
        type: 'weekly_report',
        filename: `RAPPORT--${rep.week_iso}.md`,
        status: rep.status,
        links: forecasts.slice(0, 5).map((f) => f.id),
        tags: ['rapport-hebdo', rep.week_iso],
        autoBody: rep.markdown,
      });
      written += 1;
    }

    // 12. Navigation (§5.11) : accueil + cartes de contenu, idempotentes et non bloquantes.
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

  /** Snapshot Mode 1 distinct à chaque exécution, sans copier le verrou ou le dépôt Git. */
  async createSnapshot() {
    if (this.mode !== 'filesystem' || !this.backupDir) return { created: false, skipped: this.mode === 'rest' ? 'rest' : 'no_backup_dir' };
    await this.ensureStructure();
    const source = path.resolve(this.vaultPath);
    const backupRoot = path.resolve(this.backupDir);
    if (backupRoot === source || backupRoot.startsWith(source + path.sep)) throw new Error('The backup folder must be outside the vault.');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(backupRoot, `vault-snapshot-${stamp}-${crypto.randomBytes(4).toString('hex')}`);
    await this.#acquireLock();
    try {
      fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
      fs.cpSync(source, dest, {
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
      return { created: true, path: dest };
    } catch (err) {
      fs.rmSync(dest, { recursive: true, force: true });
      throw err;
    } finally {
      await this.#releaseLock();
    }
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
    const targets = new Map();
    const addTarget = (name, rel) => {
      if (!targets.has(name)) targets.set(name, new Set());
      targets.get(name).add(rel);
    };
    const documents = [];

    const listed = (await this.storage.list({ excludeDirs: ['14_Attachments', 'conflicts'] }))
      .filter((rel) => rel.endsWith('.md'));
    // Les modèles ne sont pas des notes indexées, mais restent des cibles de lien valides (carte « Modèles »).
    const templatePrefix = `${TEMPLATES_FOLDER}/`;
    for (const rel of listed.filter((r) => r.startsWith(templatePrefix))) {
      addTarget(path.posix.basename(rel, '.md'), rel);
      addTarget(rel.slice(0, -3), rel);
    }
    const files = listed.filter((rel) => !rel.startsWith(templatePrefix));
    for (const rel of files) {
      if (this.batchExclusive) await this.#breathe();
      const content = await this.storage.read(rel);
      if (content === null) continue;
      const { meta, body } = parseFrontmatter(content);
      documents.push({ rel, content, meta, body });
      addTarget(path.posix.basename(rel, '.md'), rel);
      addTarget(rel.slice(0, -3), rel);
      if (Array.isArray(meta?.aliases)) for (const alias of meta.aliases) addTarget(String(alias), rel);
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

      const refs = Array.isArray(meta.links) ? [...meta.links] : [];
      // Ne pas interpréter les exemples littéraux contenus dans un bloc de code comme des liens.
      const markdown = body.replace(/```[\s\S]*?```/g, '');
      for (const match of markdown.matchAll(/\[\[([^\[\]]+)\]\]/g)) refs.push(match[1]);
      for (const ref of new Set(refs)) {
        const target = String(ref || '').split('|')[0].split('#')[0].trim().replace(/\.md$/i, '');
        if (target && !targets.has(target)) brokenLinks.push({ from: rel, target });
        else if (target && targets.get(target).size > 1) ambiguousLinks.push({ from: rel, target, files: [...targets.get(target)] });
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
    };
  }
}
