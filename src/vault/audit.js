/**
 * Audit du vault Obsidian en LECTURE SEULE (spec §5.11).
 *
 * N'utilise que `storage.list()` et `storage.read()` : aucun verrou, aucun index, aucune
 * écriture, même en mode REST. Le rapport est purement informatif.
 */
import { parseFrontmatter } from './vaultClient.js';
import { HOME_NOTE, NAV_FOLDER, STANDARD_FRONTMATTER_KEYS, TEMPLATES_FOLDER, noteBasename } from './organisation.js';

const LIST_LIMIT = 200;

function linkTargets(meta, body) {
  const refs = Array.isArray(meta?.links) ? meta.links.map(String) : [];
  // Les exemples dans un bloc ou un segment de code ne sont pas des liens.
  const markdown = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const match of markdown.matchAll(/\[\[([^[\]]+)\]\]/g)) refs.push(match[1]);
  const out = new Set();
  for (const ref of refs) {
    const target = String(ref || '').split('|')[0].split('#')[0].split('^')[0].trim().replace(/\.md$/i, '');
    if (target) out.add(target);
  }
  return [...out];
}

function isEmptyBody(body) {
  const rest = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
    .join('')
    .trim();
  return rest.length === 0;
}

function capped(list) {
  return list.slice(0, LIST_LIMIT);
}

/**
 * @param {object} storage backend `FsVaultStorage` ou `RestVaultStorage` (seuls `list` et `read` sont appelés)
 * @returns {Promise<object>} rapport JSON
 */
export async function auditVault(storage) {
  const report = {
    audited_at: new Date().toISOString(),
    mode: storage?.kind || 'unknown',
    read_only: true,
    ok: false,
  };
  let files;
  try {
    files = (await storage.list({ excludeDirs: ['14_Attachments'] })).filter((rel) => rel.endsWith('.md'));
  } catch (err) {
    return { ...report, error: err.code === 'ENOENT' ? 'Vault introuvable.' : `Vault illisible : ${err.message}` };
  }

  const docs = [];
  for (const rel of files) {
    const content = await storage.read(rel);
    if (content === null) continue;
    const { meta, body } = parseFrontmatter(content);
    const top = rel.split('/')[0];
    docs.push({
      rel,
      meta,
      body,
      template: top === TEMPLATES_FOLDER,
      archived: top === '99_Archive',
      conflict: rel.startsWith('00_Inbox/conflicts/'),
    });
  }

  // Cibles résolubles : chemin sans extension, nom de fichier, alias déclarés.
  const targets = new Map();
  const addTarget = (name, rel) => {
    const key = String(name).trim();
    if (!key) return;
    if (!targets.has(key)) targets.set(key, new Set());
    targets.get(key).add(rel);
  };
  for (const doc of docs) {
    addTarget(doc.rel.slice(0, -3), doc.rel);
    addTarget(noteBasename(doc.rel), doc.rel);
    if (Array.isArray(doc.meta?.aliases)) for (const alias of doc.meta.aliases) addTarget(alias, doc.rel);
  }

  const brokenLinks = [];
  const inbound = new Map();
  const missingFrontmatter = [];
  const incompleteFrontmatter = [];
  const emptyNotes = [];
  const ids = new Map();
  const titles = new Map();

  for (const doc of docs) {
    if (doc.template) continue; // placeholders `{{title}}` : ni identifiant réel ni contenu attendu
    for (const target of linkTargets(doc.meta, doc.body)) {
      const resolved = targets.get(target);
      if (!resolved) { brokenLinks.push({ from: doc.rel, target }); continue; }
      for (const rel of resolved) if (rel !== doc.rel) inbound.set(rel, (inbound.get(rel) || 0) + 1);
    }
    if (!doc.meta || !doc.meta.id) missingFrontmatter.push(doc.rel);
    else {
      if (doc.meta.generated_by) {
        const missing = STANDARD_FRONTMATTER_KEYS.filter((key) => doc.meta[key] === undefined);
        if (missing.length) incompleteFrontmatter.push({ file: doc.rel, missing });
      }
      const id = String(doc.meta.id);
      if (!ids.has(id)) ids.set(id, []);
      ids.get(id).push(doc.rel);
    }
    const title = noteBasename(doc.rel).toLowerCase();
    if (!titles.has(title)) titles.set(title, []);
    titles.get(title).push(doc.rel);
    if (isEmptyBody(doc.body)) emptyNotes.push(doc.rel);
  }

  const homeRel = `${NAV_FOLDER}/${HOME_NOTE.filename}`;
  const orphanNotes = docs
    .filter((doc) => !doc.template && !doc.archived && !doc.conflict && doc.rel !== homeRel && doc.meta?.id !== HOME_NOTE.id)
    .filter((doc) => !inbound.get(doc.rel))
    .map((doc) => doc.rel);
  const duplicateIds = [...ids].filter(([, rels]) => rels.length > 1).map(([id, rels]) => ({ id, files: rels }));
  const duplicateTitles = [...titles].filter(([, rels]) => rels.length > 1).map(([title, rels]) => ({ title, files: rels }));

  return {
    ...report,
    ok: brokenLinks.length === 0 && orphanNotes.length === 0 && missingFrontmatter.length === 0 && incompleteFrontmatter.length === 0 &&
      duplicateIds.length === 0 && duplicateTitles.length === 0 && emptyNotes.length === 0,
    totals: {
      markdown_files: docs.length,
      templates: docs.filter((d) => d.template).length,
      archived: docs.filter((d) => d.archived).length,
      conflicts: docs.filter((d) => d.conflict).length,
    },
    counts: {
      broken_links: brokenLinks.length,
      orphan_notes: orphanNotes.length,
      missing_frontmatter: missingFrontmatter.length,
      incomplete_frontmatter: incompleteFrontmatter.length,
      duplicate_ids: duplicateIds.length,
      duplicate_titles: duplicateTitles.length,
      empty_notes: emptyNotes.length,
    },
    broken_links: capped(brokenLinks),
    orphan_notes: capped(orphanNotes),
    missing_frontmatter: capped(missingFrontmatter),
    incomplete_frontmatter: capped(incompleteFrontmatter),
    duplicate_ids: capped(duplicateIds),
    duplicate_titles: capped(duplicateTitles),
    empty_notes: capped(emptyNotes),
  };
}
