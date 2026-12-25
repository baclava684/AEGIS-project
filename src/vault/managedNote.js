/**
 * Note administrée par AEGIS : un bloc AUTO réécrit par le moteur, un bloc HUMAN qui appartient à l'utilisateur, et tout le reste,
 * qui lui appartient aussi. Fonctions de texte pures : aucune lecture ni écriture de fichier.
 */
import crypto from 'node:crypto';

export const HUMAN_START = '<!-- HUMAN:START -->';
export const HUMAN_END = '<!-- HUMAN:END -->';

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

export function extractBlock(text, startMarker, endMarker) {
  const sIdx = text.indexOf(startMarker);
  const eIdx = text.indexOf(endMarker);
  if (sIdx === -1 || eIdx === -1 || eIdx < sIdx) return null;
  return text.slice(sIdx + startMarker.length, eIdx);
}

function noteError(message, code, statusCode) {
  return Object.assign(new Error(message), { code }, statusCode ? { statusCode } : {});
}

/** Marqueurs du bloc AUTO d'une section. Le nom est interpolé dans un marqueur : il doit rester un identifiant simple. */
export function autoMarkers(sectionName) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sectionName)) throw noteError(`Invalid AUTO section name: ${sectionName}`, 'VAULT_INVALID_SECTION', 400);
  return { start: `<!-- AUTO:START:${sectionName} -->`, end: `<!-- AUTO:END:${sectionName} -->` };
}

/** Une note neuve : rien autour des blocs, sauf le titre de la partie personnelle. */
const EMPTY_NOTE = Object.freeze({ prefix: '', middle: '\n\n## Personal notes\n', human: '\n', suffix: '\n' });

/**
 * Découpe le corps d'une note existante. Un bloc manquant, répété ou mal placé lève une erreur : rien ne doit alors être écrit.
 * Les marqueurs AUTO réellement présents sont repérés : un renommage de type ne doit pas faire perdre les régions
 * personnalisées ni empêcher la détection de conflit.
 */
export function splitManagedNote(body, relPath) {
  const human = extractBlock(body, HUMAN_START, HUMAN_END);
  if (human === null || body.split(HUMAN_START).length !== 2 || body.split(HUMAN_END).length !== 2) {
    throw noteError(`HUMAN block missing, incomplete or ambiguous in ${relPath}; nothing was written.`, 'VAULT_HUMAN_BLOCK_INVALID');
  }
  const starts = [...body.matchAll(/<!-- AUTO:START:([^>]+?) -->/g)];
  const ends = [...body.matchAll(/<!-- AUTO:END:([^>]+?) -->/g)];
  const humanStartIdx = body.indexOf(HUMAN_START);
  const sameSection = starts.length === 1 && ends.length === 1 && starts[0][1] === ends[0][1];
  const autoStart = sameSection ? starts[0][0] : ''; const autoEnd = sameSection ? ends[0][0] : '';
  const autoStartIdx = body.indexOf(autoStart); const autoEndIdx = body.indexOf(autoEnd);
  const inOrder = autoEndIdx >= autoStartIdx + autoStart.length && humanStartIdx >= autoEndIdx + autoEnd.length;
  if (!sameSection || !inOrder) throw noteError(`AUTO/HUMAN structure missing, ambiguous or out of order in ${relPath}; nothing was written.`, 'VAULT_LAYOUT_INVALID');
  // Tout ce qui n'appartient ni au bloc AUTO ni au bloc HUMAN est une région
  // utilisateur : préfixe, section intermédiaire (y compris son titre) et suffixe.
  return {
    prefix: body.slice(0, autoStartIdx),
    middle: body.slice(autoEndIdx + autoEnd.length, humanStartIdx),
    human,
    suffix: body.slice(body.indexOf(HUMAN_END) + HUMAN_END.length),
    autoStart,
    auto: extractBlock(body, autoStart, autoEnd),
  };
}

/** Corps complet : le bloc AUTO est neuf, tout le reste est repris octet pour octet. */
export function composeManagedNote(regions, markers, autoBody) {
  const { prefix, middle, human, suffix } = regions || EMPTY_NOTE;
  return `${prefix}${markers.start}\n${autoBody}\n${markers.end}${middle}${HUMAN_START}${human}${HUMAN_END}${suffix}`;
}

/** Properties written by AEGIS. All the others belong to the user, and are written back as they were. */
export const MANAGED_PROPERTIES = new Set(['id', 'type', 'ticker', 'created', 'updated', 'source', 'status', 'confidence', 'links', 'aliases', 'tags', 'auto_tags', 'schema_version', 'generated_by', 'auto_hash', 'hash']);

/** Tags as the user may have written them: a list, or a text with commas or spaces. */
const tagsOf = (value) => (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []).map((tag) => String(tag).trim()).filter(Boolean);

/** Tags that AEGIS changes as time goes by, in the notes written before `auto_tags` existed. That of a forecast is its state. */
const MOVING_TAGS = { forecast: ['1m', '3m', '6m', '1a'], recommendation: ['acheter', 'conserver', 'vendre', 'surveiller'], discord_contributor: ['insufficient_sample', 'weak', 'neutral', 'reliable'] };

/** Tags added by the user. `auto_tags` says which ones AEGIS had written: those of a forecast follow its state, and `open` must go when it is resolved. */
function ownTags(old, written) {
  const theirs = new Set([...written, ...(old?.auto_tags === undefined ? [String(old?.status), ...(MOVING_TAGS[old?.type] ?? [])] : tagsOf(old.auto_tags))]);
  return tagsOf(old?.tags).filter((tag) => !theirs.has(tag));
}

/** Listes de la note, sans doublon. Frontmatter standardisé : toute note générée porte au moins une étiquette (son type). `old`: what the file says now. */
export function noteLists(note, old = null) {
  const autoTags = Array.isArray(note.tags) ? [...new Set(tagsOf(note.tags))] : [];
  if (!autoTags.length) autoTags.push(slugify(note.type || 'note'));
  return {
    links: Array.isArray(note.links) ? [...new Set(note.links)] : [],
    autoTags,
    tags: [...new Set([...autoTags, ...ownTags(old, autoTags)])],
    aliases: Array.isArray(note.aliases) ? note.aliases : [],
  };
}

const sameList = (a, b) => Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b);
/** Whatever their order: the user may have put theirs first. */
const sameTags = (a, b) => { const known = new Set(tagsOf(a)); return known.size === b.length && b.every((tag) => known.has(tag)); };

/** Vrai si réécrire la note ne changerait ni son bloc AUTO ni une métadonnée gérée par le moteur. */
export function isUnchanged(note, { meta: old, regions }, { markers, autoHash, lists, engineId }) {
  const sameText = regions.autoStart === markers.start && regions.auto !== null &&
    sha256(regions.auto.trim()) === autoHash && old.auto_hash === autoHash;
  const sameState = old.type === note.type && (old.ticker ?? null) === (note.ticker ?? null) &&
    old.status === (note.status || 'open') && (old.confidence ?? null) === (note.confidence ?? null) &&
    old.schema_version === 1 && old.generated_by === engineId;
  if (!sameText || !sameState || !sameList(old.links, lists.links) || !sameTags(old.tags, lists.tags)) return false;
  const known = [old.aliases ?? []].flat().map(String);
  return [String(note.id), ...lists.aliases.map(String)].every((alias) => known.includes(alias));
}

/** Métadonnées d'une note. Obsidian résout [[id]] par l'alias, pas par le champ YAML id. */
export function noteMeta(note, oldMeta, { now, engineId, lists, autoHash, body }) {
  const knownAliases = [oldMeta?.aliases ?? []].flat().map(String).filter(Boolean); // a list, or the text of a single one
  return {
    id: note.id,
    type: note.type,
    ticker: note.ticker ?? null,
    created: oldMeta?.created || note.created || now,
    updated: note.updated || now,
    source: note.source || { name: 'AEGIS', url: null, retrieved_at: now },
    status: note.status || 'open',
    confidence: note.confidence ?? null,
    links: lists.links,
    aliases: [...new Set([...knownAliases, ...lists.aliases, String(note.id)])],
    tags: lists.tags,
    auto_tags: lists.autoTags,
    schema_version: 1,
    generated_by: engineId,
    auto_hash: autoHash,
    hash: sha256(body),
  };
}

/** Copie, dans `00_Inbox/conflicts`, d'un bloc AUTO modifié à la main : rien de ce que l'utilisateur a écrit n'est perdu. */
export function conflictNote(note, { relPath, sectionName, auto, now, engineId, link }) {
  const excerpt = `\n${auto.trim()}\n`;
  return { name: `CONFLICT--${now.slice(0, 10)}--${slugify(note.id)}`, excerpt, text: `---
id: conflict_${slugify(note.id)}_${Date.now()}
type: conflict
ticker: ${note.ticker || 'null'}
created: ${now}
updated: ${now}
source: { name: "AEGIS", url: null, retrieved_at: ${JSON.stringify(now)} }
status: open
links: [${JSON.stringify(link)}]
tags: ["conflit"]
generated_by: ${engineId}
---
# Conflict detected on ${relPath}

The \`AUTO:${sectionName}\` block was modified manually outside the engine.
The manual version has been saved below without any loss; the \`HUMAN\` block of the original note was preserved byte for byte.

## Manual excerpt detected in AUTO:${sectionName}
\`\`\`markdown${excerpt}\`\`\`
` };
}
