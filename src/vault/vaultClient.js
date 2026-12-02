import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { FsVaultStorage, RestVaultStorage, normalizeVaultRelPath } from './storage.js';

export const VAULT_FOLDERS = [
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
};

const INDEX_REL_PATH = 'vault_index.json';
const LOCK_REL_PATH = '.vault.lock';
const LOCK_STALE_MS = 30_000;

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
  if (/[:#\[\]{},\n]/.test(s) || s === '') return JSON.stringify(s);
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
  const err = new Error('Vault temporairement verrouillé ou indisponible');
  err.code = 'VAULT_LOCKED';
  return err;
}

function invalidFilename(filename) {
  const err = new Error(`Nom de fichier de note invalide (attendu : « nom.md ») : ${String(filename)}`);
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
    engineId = 'méridien-engine@1.0.0',
    storage = null,
  } = {}) {
    this.vaultPath = vaultPath;
    this.backupDir = backupDir;
    this.restUrl = restUrl;
    this.restKey = restKey;
    this.db = db;
    this.logger = logger;
    this.engineId = engineId;
    this.lastSyncAt = null;
    this.lastIntegrity = null;
    this.simulateUnavailable = false;

    const mode = String(vaultMode || 'auto').toLowerCase();
    const wantsRest = mode === 'rest' || (mode === 'auto' && Boolean(restUrl) && Boolean(restKey));
    if (mode === 'rest' && !restUrl) {
      throw new Error('OBSIDIAN_VAULT_MODE=rest exige OBSIDIAN_REST_URL (et OBSIDIAN_REST_KEY).');
    }
    this.storage = storage || (wantsRest
      ? new RestVaultStorage({ baseUrl: restUrl, apiKey: restKey, timeoutMs: restTimeoutMs, rejectUnauthorized: restTlsVerify })
      : new FsVaultStorage(vaultPath));
    this.mode = this.storage.kind;
  }

  async ensureStructure() {
    await this.storage.mkdirs(VAULT_FOLDERS);
    await this.#writeTemplates();
    if (!(await this.storage.exists(INDEX_REL_PATH))) {
      await this.#saveIndex({ schema_version: 1, updated_at: new Date().toISOString(), entries: {} });
    }
    const indexMd = '01_Entreprises/_Index.md';
    if (!(await this.storage.exists(indexMd))) {
      // Même structure que `upsertNote` (frontmatter + AUTO/HUMAN) : sans cela, `integrityCheck()`
      // signalerait à tort un frontmatter manquant sur un vault tout neuf.
      const now = new Date().toISOString();
      const autoBody = '# Index des entreprises suivies\n\n_(En attente de synchronisation)_';
      const composedBody = `<!-- AUTO:START:index -->\n${autoBody}\n<!-- AUTO:END:index -->\n\n## Notes personnelles\n<!-- HUMAN:START -->\n\n<!-- HUMAN:END -->\n`;
      const meta = {
        id: 'index_entreprises',
        type: 'company',
        ticker: null,
        created: now,
        updated: now,
        source: { name: 'Méridien', url: null, retrieved_at: now },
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
    }
  }

  async #writeTemplates() {
    const tplRel = '13_Templates/TEMPLATE--note-meridien.md';
    if (await this.storage.exists(tplRel)) return;
    await this.storage.write(tplRel, `---
id: template_note
type: company
ticker: null
created: 2026-12-01T00:00:00+01:00
updated: 2026-12-01T00:00:00+01:00
source: { name: "Méridien", url: null, retrieved_at: null }
status: open
confidence: null
links: []
tags: []
schema_version: 1
generated_by: ${this.engineId}
hash: sha256:template
---
<!-- AUTO:START:main -->
## Contexte
- Contenu généré automatiquement.
<!-- AUTO:END:main -->

## Notes personnelles
<!-- HUMAN:START -->
Espace réservé à l'utilisateur : jamais modifié par le moteur.
<!-- HUMAN:END -->
`);
  }

  async #loadIndex() {
    const raw = await this.storage.read(INDEX_REL_PATH);
    if (raw === null) {
      return { schema_version: 1, updated_at: new Date().toISOString(), entries: {} };
    }
    try {
      return JSON.parse(raw);
    } catch {
      return this.rebuildIndex();
    }
  }

  async #saveIndex(idx) {
    idx.updated_at = new Date().toISOString();
    await this.storage.write(INDEX_REL_PATH, JSON.stringify(idx, null, 2));
  }

  async rebuildIndex() {
    await this.ensureStructure();
    const entries = {};
    const files = await this.storage.list({ excludeDirs: ['13_Templates', '14_Attachments'] });
    for (const rel of files) {
      const base = rel.split('/').pop();
      if (!rel.endsWith('.md') || base.startsWith('_')) continue;
      const content = await this.storage.read(rel);
      if (content === null) continue;
      const { meta } = parseFrontmatter(content);
      if (meta && meta.id) {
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
    }
    const idx = { schema_version: 1, updated_at: new Date().toISOString(), entries };
    await this.#saveIndex(idx);
    return idx;
  }

  /**
   * Verrou d'écriture inter-processus. Le contenu porte l'horodatage d'acquisition : un verrou
   * abandonné après crash (> 30 s) est purgé automatiquement, y compris en Mode 2 (REST) où le
   * `mtime` du fichier n'est pas exposé par l'API.
   */
  async #acquireLock() {
    if (this.simulateUnavailable) throw lockedError();
    const existing = await this.storage.read(LOCK_REL_PATH);
    if (existing !== null) {
      const acquiredAt = Number(String(existing).split(':')[1]);
      if (Number.isFinite(acquiredAt) && Date.now() - acquiredAt < LOCK_STALE_MS) {
        const err = new Error('Verrou vault actif (.vault.lock)');
        err.code = 'VAULT_LOCKED';
        throw err;
      }
    }
    await this.storage.write(LOCK_REL_PATH, `${process.pid}:${Date.now()}`);
  }

  async #releaseLock() {
    try {
      await this.storage.remove(LOCK_REL_PATH);
    } catch {
      // ignore : un verrou périmé sera purgé au prochain cycle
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

  async replayQueue() {
    if (!this.db) return { replayed: 0, remaining: 0 };
    const rows = this.db.prepare('SELECT * FROM vault_queue ORDER BY created ASC').all();
    let replayed = 0;
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload_json);
        await this.upsertNote(payload, { skipQueueOnFail: true });
        this.db.prepare('DELETE FROM vault_queue WHERE id = ?').run(row.id);
        replayed += 1;
      } catch (err) {
        this.db.prepare('UPDATE vault_queue SET attempts = attempts + 1, last_error = ?, updated = ? WHERE id = ?')
          .run(err.message, new Date().toISOString(), row.id);
      }
    }
    const remaining = this.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c;
    return { replayed, remaining };
  }

  #queueOrThrow(note, err, skipQueueOnFail) {
    if (skipQueueOnFail || !this.db) throw err;
    this.enqueueWrite(note, err.message);
    this.logger?.warn(`Écriture vault mise en file persistante (${note.id})`, {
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
   */
  async upsertNote(note, { skipQueueOnFail = false } = {}) {
    if (!note || typeof note !== 'object' || !note.id) {
      const err = new Error('Note invalide : `id` obligatoire.');
      err.statusCode = 400;
      throw err;
    }
    if (!note.filename || !String(note.filename).endsWith('.md')) throw invalidFilename(note.filename);

    // Validation préalable du chemin : un `folder`/`filename` fourni par l'appelant ne doit jamais sortir du vault.
    // Chaque partie est validée SÉPARÉMENT : un `filename` absolu (`/etc/passwd.md`) est refusé au lieu d'être
    // silencieusement imbriqué sous le dossier de la note.
    const safeFolder = normalizeVaultRelPath(note.folder || TYPE_TO_FOLDER[note.type] || '00_Inbox');
    const safeFilename = normalizeVaultRelPath(note.filename);
    const requestedRel = `${safeFolder}/${safeFilename}`;
    const sectionName = note.sectionName || note.type || 'main';
    const autoStart = `<!-- AUTO:START:${sectionName} -->`;
    const autoEnd = `<!-- AUTO:END:${sectionName} -->`;
    const humanStart = '<!-- HUMAN:START -->';
    const humanEnd = '<!-- HUMAN:END -->';

    try {
      await this.ensureStructure();
      await this.#acquireLock();
    } catch (err) {
      return this.#queueOrThrow(note, err, skipQueueOnFail);
    }

    try {
      const idx = await this.#loadIndex();
      const existingEntry = idx.entries[note.id];
      // Seconde barrière : l'entrée d'index (ou un payload rejoué depuis vault_queue) peut avoir été corrompue
      const relPath = existingEntry ? normalizeVaultRelPath(existingEntry.path) : requestedRel;

      const now = new Date().toISOString();
      let humanContent = '\n';
      let extraOutsideHuman = '';
      let conflict = false;
      let created = note.created || now;

      const diskText = await this.storage.read(relPath);
      if (diskText !== null) {
        const { meta: oldMeta, body: oldBody } = parseFrontmatter(diskText);
        if (oldMeta?.created) created = oldMeta.created;

        const extractedHuman = extractBlock(oldBody, humanStart, humanEnd);
        if (extractedHuman !== null) {
          humanContent = extractedHuman;
        }

        // Vérification de conflit sur bloc AUTO (si quelqu'un a modifié le bloc AUTO à la main)
        const diskAuto = extractBlock(oldBody, autoStart, autoEnd);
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
status: open
links: [${JSON.stringify(path.posix.basename(relPath, '.md'))}]
---
# Conflit détecté sur ${relPath}

Le bloc \`AUTO:${sectionName}\` a été modifié manuellement hors moteur.
La version manuelle a été sauvegardée ci-dessous sans aucune perte ; le bloc \`HUMAN\` de la note d'origine a été préservé octet pour octet.

## Extrait manuel détecté dans AUTO:${sectionName}
\`\`\`markdown
${diskAuto.trim()}
\`\`\`
`);
            this.logger?.warn(`Conflit détecté et journalisé pour ${note.id}`, {
              job: 'vault_sync',
              errorClass: 'transient',
              context: { note_id: note.id, conflict_file: conflictName },
            });
          }
        }

        // Préserver toute section personnalisée ajoutée hors AUTO et hors "## Notes personnelles"
        const afterAutoIdx = oldBody.indexOf(autoEnd);
        const humanHeadingIdx = oldBody.indexOf('## Notes personnelles');
        if (afterAutoIdx !== -1 && humanHeadingIdx !== -1 && humanHeadingIdx > afterAutoIdx + autoEnd.length) {
          const middle = oldBody.slice(afterAutoIdx + autoEnd.length, humanHeadingIdx).trim();
          if (middle) extraOutsideHuman = `\n\n${middle}`;
        }
      }

      const autoBodyTrimmed = String(note.autoBody || '').trim();
      const autoHash = sha256(autoBodyTrimmed);

      const composedBody =
        `${autoStart}\n${autoBodyTrimmed}\n${autoEnd}${extraOutsideHuman}\n\n## Notes personnelles\n${humanStart}${humanContent}${humanEnd}\n`;

      const meta = {
        id: note.id,
        type: note.type,
        ticker: note.ticker ?? null,
        created,
        updated: note.updated || now,
        source: note.source || { name: 'Méridien', url: null, retrieved_at: now },
        status: note.status || 'open',
        confidence: note.confidence ?? null,
        links: Array.isArray(note.links) ? [...new Set(note.links)] : [],
        tags: Array.isArray(note.tags) ? [...new Set(note.tags)] : [],
        schema_version: 1,
        generated_by: this.engineId,
        auto_hash: autoHash,
        hash: sha256(composedBody),
      };

      const fullDoc = `${buildFrontmatter(meta)}\n${composedBody}`;
      await this.storage.write(relPath, fullDoc);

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
    const idx = await this.#loadIndex();
    const allEntries = Object.values(idx.entries);
    const matching = allEntries.filter((e) => e.ticker === ticker || (e.links && e.links.some((l) => l.includes(ticker))));

    const readNote = async (entry) => {
      let raw;
      try {
        raw = await this.storage.read(entry.path);
      } catch {
        return null; // entrée d'index corrompue pointant hors du vault (ou illisible) : ignorée plutôt que lue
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
      vault_path: this.mode === 'filesystem' ? this.vaultPath : this.restUrl,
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

    this.logger?.info(`Consultation vault préalable exécutée pour ${ticker}`, {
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
  async syncAllFromDb(db) {
    await this.ensureStructure();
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
      const latestQ = db.prepare('SELECT close, date FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 1').get(c.ticker);
      const coDivs = dividends.filter((d) => d.ticker === c.ticker);
      const coFcs = forecasts.filter((f) => f.ticker === c.ticker);
      const coRecos = recos.filter((r) => r.ticker === c.ticker);
      const coLessons = lessons.filter((l) => l.ticker === c.ticker);
      const exposedStrats = strategies.filter((s) => JSON.parse(s.allocations_json || '[]').some((a) => a.ticker === c.ticker));
      const links = [
        `SECTEUR--${slugify(c.sector)}`,
        ...coFcs.slice(0, 3).map((f) => `FC--${f.issued_at.slice(0, 10)}--${c.ticker}`),
        ...coRecos.slice(0, 2).map((r) => `RECO--${r.created.slice(0, 10)}--${c.ticker}`),
        ...exposedStrats.map((s) => `STRAT--${s.slug}`),
      ];
      await this.upsertNote({
        id: c.id,
        type: 'company',
        ticker: c.ticker,
        filename: `${c.ticker}.md`,
        status: 'active',
        links,
        tags: [slugify(c.sector), c.country.toLowerCase(), 'entreprise'],
        source: { name: c.source, url: null, retrieved_at: c.updated },
        autoBody: `# ${c.ticker} — ${c.name}

## Contexte
- Secteur : [[SECTEUR--${slugify(c.sector)}]] (${c.sector}) · Pays : ${c.country} · ISIN : ${c.isin || 'inconnu'}
- Dernier cours connu : ${latestQ ? `${latestQ.close} ${c.currency} (${latestQ.date})` : 'donnée manquante'}
- Prévisions enregistrées : ${coFcs.length} · Leçons apprises : ${coLessons.length}
- Stratégies exposées : ${exposedStrats.map((s) => `[[STRAT--${s.slug}]]`).join(', ') || 'aucune'}

## Dividendes (annonce · détachement · versement)
${coDivs.map((d) => `- FY${d.fiscal_year} (${d.label}) : **${d.amount} ${d.currency}** (${d.yield_pct ?? 'N/A'} %) · Annonce ${d.announce_date || 'N/A'} · Détachement ${d.ex_date || 'N/A'} · Versement ${d.pay_date || 'N/A'}`).join('\n') || '- Aucun dividende enregistré.'}
`,
      });
      written += 1;
      indexRows.push(`- [[${c.ticker}]] — ${c.name} (${c.sector}) · ${latestQ ? `${latestQ.close} ${c.currency}` : 'N/A'}`);
    }

    // Mettre à jour 01_Entreprises/_Index.md
    await this.upsertNote({
      id: 'index_entreprises',
      type: 'company',
      folder: '01_Entreprises',
      filename: '_Index.md',
      sectionName: 'index',
      status: 'active',
      links: companies.map((c) => c.ticker),
      tags: ['index'],
      autoBody: `# Index des entreprises suivies\n\n${indexRows.join('\n')}`,
    });

    // 2. Dividendes (04_Dividendes)
    for (const d of dividends) {
      await this.upsertNote({
        id: d.id,
        type: 'dividend',
        ticker: d.ticker,
        filename: `DIV--${d.ticker}--${d.fiscal_year}-${slugify(d.label)}.md`,
        status: d.status,
        links: [d.ticker],
        tags: ['dividende', slugify(d.ticker)],
        source: { name: d.source, url: null, retrieved_at: d.updated },
        autoBody: `# Dividende ${d.ticker} — FY${d.fiscal_year} (${d.label})
- Montant annoncé : **${d.amount} ${d.currency}** (rendement ${d.yield_pct ?? 'null'} %)
- Date d'annonce : ${d.announce_date || 'donnée manquante'}
- Date de détachement (ex-dividende) : ${d.ex_date || 'donnée manquante'}
- Date de versement : ${d.pay_date || 'donnée manquante'}`,
      });
      written += 1;
    }

    // 3. Résultats (03_Resultats)
    for (const e of earnings) {
      await this.upsertNote({
        id: e.id,
        type: 'earnings',
        ticker: e.ticker,
        filename: `${e.period}--${e.ticker}.md`,
        status: 'published',
        links: [e.ticker],
        tags: ['resultats', slugify(e.ticker)],
        source: { name: e.source, url: null, retrieved_at: e.date_publication },
        autoBody: `# Résultats ${e.ticker} — ${e.period}
- Date de publication : ${e.date_publication}
- Chiffre d'affaires : ${e.revenue ?? 'null'} (estimation : ${e.revenue_est ?? 'null'})
- FCF : ${e.fcf ?? 'null'} · Dette nette : ${e.net_debt ?? 'null'} · PER : ${e.per ?? 'null'}
- Guidance : ${e.guidance || 'non communiquée'}`,
      });
      written += 1;
    }

    // 4. Macro & Secteurs (08_Macro_Secteurs)
    const sectorsSet = new Set(companies.map((c) => c.sector));
    for (const sec of sectorsSet) {
      const secCos = companies.filter((c) => c.sector === sec).map((c) => c.ticker);
      await this.upsertNote({
        id: `sector_${slugify(sec)}`,
        type: 'sector',
        filename: `SECTEUR--${slugify(sec)}.md`,
        status: 'active',
        links: secCos,
        tags: ['secteur', slugify(sec)],
        autoBody: `# Secteur — ${sec}\n\nEntreprises suivies : ${secCos.map((t) => `[[${t}]]`).join(', ')}`,
      });
      written += 1;
    }
    for (const m of macros) {
      const mSectors = JSON.parse(m.sectors_json || '[]');
      await this.upsertNote({
        id: m.id,
        type: 'macro',
        filename: `MACRO--${slugify(m.theme)}.md`,
        status: 'active',
        links: mSectors.map((s) => `SECTEUR--${slugify(s)}`),
        tags: ['macro', slugify(m.theme)],
        source: { name: m.source, url: null, retrieved_at: m.updated },
        autoBody: `# Macro — ${m.theme}
- Indicateur : ${m.indicator} = **${m.value ?? 'null'} ${m.unit || ''}** (${m.period})
- Direction : ${m.direction} · Durée d'impact : **${m.impact_duration_days} jours** · Degré de sérieux : **${m.severity}**
- Secteurs exposés : ${mSectors.map((s) => `[[SECTEUR--${slugify(s)}]]`).join(', ')}`,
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
        ...nSectors.map((s) => `SECTEUR--${slugify(s)}`),
        ...impactedFcs.map((f) => `FC--${f.issued_at.slice(0, 10)}--${f.ticker}`),
        ...impactedStrats.map((s) => `STRAT--${s.slug}`),
      ];
      await this.upsertNote({
        id: n.id,
        type: 'news',
        ticker: nTickers[0] || null,
        filename: `NEWS--${n.date}--${slugify(n.title)}.md`,
        status: 'published',
        links,
        tags: ['actualite', n.impact, ...(n.regulation ? ['reglementation'] : [])],
        source: { name: n.source, url: n.url, retrieved_at: n.updated },
        autoBody: `# ${n.title}

## Contexte
- Date : ${n.date} · Impact : **${n.impact}** · Sentiment : ${n.sentiment} · Réglementaire : ${n.regulation ? 'oui' : 'non'}
- Entreprises liées : ${nTickers.map((t) => `[[${t}]]`).join(', ') || 'aucune'}
- Prévisions ouvertes à revoir : ${impactedFcs.map((f) => `[[FC--${f.issued_at.slice(0, 10)}--${f.ticker}]]`).join(', ') || 'aucune'}
- Stratégies exposées : ${impactedStrats.map((s) => `[[STRAT--${s.slug}]]`).join(', ') || 'aucune'}

## Synthèse
${n.summary}`,
      });
      written += 1;
    }

    // 6. Prévisions (05_Previsions)
    for (const f of forecasts) {
      const invalidation = JSON.parse(f.invalidation_json || '[]');
      const drivers = JSON.parse(f.drivers_json || '[]');
      await this.upsertNote({
        id: f.id,
        type: 'forecast',
        ticker: f.ticker,
        filename: `FC--${f.issued_at.slice(0, 10)}--${f.ticker}--${slugify(f.id).slice(-8)}.md`,
        status: f.status,
        confidence: f.confidence,
        links: [f.ticker],
        tags: ['prevision', slugify(f.ticker), f.status],
        source: { name: f.source, url: null, retrieved_at: f.issued_at },
        autoBody: `# Prévision ${f.ticker} (${f.horizon}) — ${f.id}

## Contexte
- Émise le ${f.issued_at} · Échéance : ${f.target_date} · Statut : **${f.status}**
- Référence : ${f.reference_price} · Fourchette : P10 **${f.p10}** · P50 **${f.p50}** (${f.expected_return_pct}%) · P90 **${f.p90}**
- Confiance : ${f.confidence} · Mode dégradé : ${f.degraded ? 'OUI' : 'non'}
${f.status === 'resolved' ? `- Résultat réel : ${f.outcome_price} · Erreur : ${f.error_pct}% · Brier : ${f.brier}` : '- En attente de résolution à échéance.'}

## Facteurs & Invalidations
${drivers.map((d) => `- [${d.layer}] direction ${d.direction} (poids ${d.weight}) : ${d.label}`).join('\n')}
${invalidation.map((inv) => `- Invalidation : ${inv.condition} → ${inv.action}`).join('\n')}`,
      });
      written += 1;
    }

    // 7. Recommandations (06_Recommandations)
    for (const r of recos) {
      const args = JSON.parse(r.arguments_json || '[]');
      await this.upsertNote({
        id: r.id,
        type: 'recommendation',
        ticker: r.ticker,
        filename: `RECO--${r.created.slice(0, 10)}--${r.ticker}--${slugify(r.id).slice(-6)}.md`,
        status: r.status,
        confidence: r.conviction,
        links: [r.ticker, r.forecast_id],
        tags: ['recommandation', r.action, slugify(r.ticker)],
        source: { name: r.source, url: null, retrieved_at: r.updated },
        autoBody: `# Recommandation ${r.ticker} : ${r.action.toUpperCase()}

## Contexte
- Thèse : ${r.thesis}
- Conviction : ${r.conviction} · Invalidation : ${r.invalidation_level} · Revue : ${r.review_date}
- Prévision liée : [[${r.forecast_id}]]

## Arguments étiquetés
${args.map((a) => `- [${a.tag}] ${a.text} _(source : ${a.source || 'modèle'})_`).join('\n')}`,
      });
      written += 1;
    }

    // 8. Stratégies (07_Strategies)
    for (const s of strategies) {
      const allocs = JSON.parse(s.allocations_json || '[]');
      await this.upsertNote({
        id: s.id,
        type: 'strategy',
        filename: `STRAT--${s.slug}.md`,
        status: s.status,
        links: allocs.map((a) => a.ticker),
        tags: ['strategie', s.author, s.risk_level],
        autoBody: `# Stratégie — ${s.name}
- Auteur : ${s.author} · Horizon : ${s.horizon} · Risque : ${s.risk_level} · Statut : ${s.status}
- Thèse : ${s.thesis}

## Allocation
${allocs.map((a) => `- [[${a.ticker}]] : **${Math.round(a.weight * 100)} %** — ${a.rationale}`).join('\n')}`,
      });
      written += 1;
    }

    // 9. Discord (10_Discord)
    for (const c of contributors) {
      await this.upsertNote({
        id: c.id,
        type: 'discord_contributor',
        filename: `CONTRIB--${slugify(c.handle)}.md`,
        status: c.reliability_tier,
        confidence: c.shrunk_score,
        links: [`SERVEUR--${slugify(c.server)}`],
        tags: ['discord', c.reliability_tier],
        autoBody: `# Contributeur Discord — ${c.handle}
- Serveur : ${c.server} · Résolues : **${c.n_resolved}** · Hit rate : ${c.hit_rate ?? 'null'}
- Score bayésien (α=20) : **${c.shrunk_score}** · Tier : **${c.reliability_tier}** · Poids couche 7 : ${c.layer_weight}`,
      });
      written += 1;
    }
    for (const df of discordFcs) {
      await this.upsertNote({
        id: df.id,
        type: 'discord_forecast',
        ticker: df.ticker,
        filename: `DISCORD-FC--${df.posted_at.slice(0, 10)}--${slugify(df.id)}.md`,
        status: df.status,
        confidence: df.extraction_confidence,
        links: [df.ticker, `CONTRIB--${slugify(df.author)}`].filter(Boolean),
        tags: ['discord', 'prevision'],
        autoBody: `# Signal Discord — ${df.ticker || 'N/A'} (${df.author})
- Direction : ${df.direction} · Prix réf. : ${df.reference_price} · Cible : ${df.target_price} · Échéance : ${df.deadline}
- Statut : ${df.status} · Confiance extraction : ${df.extraction_confidence}
- Texte brut : > ${df.raw_text}`,
      });
      written += 1;
    }

    // 10. Leçons d'apprentissage (11_Apprentissage)
    for (const l of lessons) {
      await this.upsertNote({
        id: l.id,
        type: 'lesson',
        ticker: l.ticker,
        filename: `LESSON--${l.date}--${slugify(l.id)}.md`,
        status: l.applied ? 'applied' : 'open',
        links: [l.ticker, l.trigger_forecast].filter(Boolean),
        tags: ['apprentissage', l.responsible_layer, l.error_type],
        autoBody: `# Enseignement — ${l.date} (${l.ticker || 'global'})
- Prévision déclencheuse : ${l.trigger_forecast || 'N/A'} · Couche responsable : **${l.responsible_layer}**
- Type d'erreur : ${l.error_type} (${l.error_pct ?? 'N/A'} %)
- Analyse : ${l.description}
- Changement de politique : ${l.policy_change}`,
      });
      written += 1;
    }

    // 11. Rapports hebdomadaires (12_Rapports_Hebdo)
    for (const rep of reports) {
      await this.upsertNote({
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

    return { written, synced_at: this.lastSyncAt, mode: this.mode };
  }

  /** Backup Git local : Mode 1 uniquement (le Mode 2 n'a pas d'accès shell au vault). */
  async gitBackup() {
    if (this.mode !== 'filesystem') return { committed: false, files: 0, skipped: 'rest' };
    await this.ensureStructure();
    const gitDir = path.join(this.vaultPath, '.git');
    const opts = { cwd: this.vaultPath, stdio: 'pipe' };
    if (!fs.existsSync(gitDir)) {
      execFileSync('git', ['init', '-q'], opts);
      execFileSync('git', ['config', 'user.email', 'meridien-engine@local'], opts);
      execFileSync('git', ['config', 'user.name', 'Méridien Engine'], opts);
    }
    execFileSync('git', ['add', '-A'], opts);
    const status = execFileSync('git', ['status', '--porcelain'], opts).toString().trim();
    if (!status) return { committed: false, files: 0 };
    const count = status.split('\n').length;
    execFileSync('git', ['commit', '-q', '-m', `sync: ${count} fichiers`], opts);
    return { committed: true, files: count };
  }

  /** Snapshot quotidien : Mode 1 uniquement. */
  async createSnapshot() {
    if (this.mode !== 'filesystem' || !this.backupDir) return { created: false, skipped: this.mode === 'rest' ? 'rest' : 'no_backup_dir' };
    await this.ensureStructure();
    const stamp = new Date().toISOString().slice(0, 10);
    const dest = path.join(this.backupDir, `vault-snapshot-${stamp}`);
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(this.vaultPath, dest, {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}.git`),
    });
    return { created: true, path: dest };
  }

  async integrityCheck() {
    await this.ensureStructure();
    const idx = await this.#loadIndex();
    const missingFrontmatter = [];
    const duplicateIds = [];
    const hashMismatches = [];
    const brokenLinks = [];
    const seenIds = new Map();
    const existingBasenames = new Set();

    const files = (await this.storage.list({ excludeDirs: ['13_Templates', '14_Attachments', '00_Inbox'] }))
      .filter((rel) => rel.endsWith('.md'));
    for (const rel of files) existingBasenames.add(path.posix.basename(rel, '.md'));

    for (const rel of files) {
      const content = await this.storage.read(rel);
      if (content === null) continue;
      const { meta } = parseFrontmatter(content);
      if (!meta || !meta.id) {
        missingFrontmatter.push(rel);
        continue;
      }
      if (seenIds.has(meta.id)) {
        duplicateIds.push({ id: meta.id, files: [seenIds.get(meta.id), rel] });
      } else {
        seenIds.set(meta.id, rel);
      }
      const indexed = idx.entries[meta.id];
      if (indexed && indexed.hash !== sha256(content)) {
        hashMismatches.push(rel);
      }
      if (Array.isArray(meta.links)) {
        for (const l of meta.links) {
          if (!l) continue;
          const matchesId = Boolean(idx.entries[l]);
          const matchesFile = existingBasenames.has(l);
          if (!matchesId && !matchesFile) {
            brokenLinks.push({ from: rel, target: l });
          }
        }
      }
    }

    const report = {
      checked_at: new Date().toISOString(),
      mode: this.mode,
      total_files: files.length,
      ok: missingFrontmatter.length === 0 && duplicateIds.length === 0,
      missing_frontmatter: missingFrontmatter,
      duplicate_ids: duplicateIds,
      hash_mismatches: hashMismatches,
      broken_links: brokenLinks.slice(0, 50),
    };
    this.lastIntegrity = report;
    return report;
  }

  getStatus() {
    const pendingWrites = this.db
      ? this.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c
      : 0;
    return {
      mode: this.mode,
      path: this.mode === 'filesystem' ? this.vaultPath : this.restUrl,
      synced_at: this.lastSyncAt,
      pending_writes: pendingWrites,
      integrity: this.lastIntegrity ? (this.lastIntegrity.ok ? 'ok' : 'degraded') : 'unchecked',
      available: !this.simulateUnavailable,
    };
  }
}
