import crypto from 'node:crypto';
import { isValidCivilDate } from '../engine/marketQuotes.js';

export const HATVP_CATALOG_URL = 'https://www.hatvp.fr/livraison/opendata/liste.csv';
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
export const POLITICAL_SOURCE_HOSTS = {
  hatvp: 'www.hatvp.fr', house_clerk: 'disclosures-clerk.house.gov', senate_efd: 'efdsearch.senate.gov',
};
export function politicalSourceUrl(value, source) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname === POLITICAL_SOURCE_HOSTS[source] ? url.href : null;
  } catch { return null; }
}

/** CSV RFC4180, séparateur HATVP ; guillemets, CRLF et champs multilignes. */
export function parseDelimited(input, delimiter = ';') {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      if (quoted && input[i + 1] === '"') { field += '"'; i++; }
      else if (quoted || !field) quoted = !quoted;
      else throw new Error('Guillemet CSV invalide.');
    } else if (ch === delimiter && !quoted) { row.push(field); field = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); if (row.some(Boolean)) rows.push(row);
      row = []; field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('Champ CSV non terminé.');
  row.push(field); if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function parseHatvpCatalog(csv, { retrievedAt = new Date().toISOString(), today = retrievedAt.slice(0, 10) } = {}) {
  const [rawHeaders, ...lines] = parseDelimited(String(csv).replace(/^\uFEFF/, ''));
  const headers = rawHeaders || [];
  for (const required of ['prenom', 'nom', 'type_document', 'date_publication', 'date_depot', 'nom_fichier', 'url_dossier']) {
    if (!headers.includes(required)) throw new Error('Schéma catalogue HATVP non reconnu.');
  }
  const items = [];
  let skipped = 0;
  for (const cells of lines) {
    if (cells.length !== headers.length) throw new Error('Ligne CSV HATVP incohérente.');
    const row = Object.fromEntries(headers.map((name, i) => [name, cells[i].trim()]));
    // Exclure les fiches en cours, dispensées, non publiées et les dates futures.
    if (!row.nom_fichier?.endsWith('.pdf') || !isValidCivilDate(row.date_publication) || row.date_publication > today) { skipped++; continue; }
    const url = politicalSourceUrl(new URL(row.url_dossier, HATVP_CATALOG_URL).href, 'hatvp');
    if (!url || !new URL(url).pathname.startsWith('/pages_nominatives/') || !row.prenom || !row.nom) { skipped++; continue; }
    const sourceId = row.nom_fichier;
    const id = `hatvp:${hash(sourceId).slice(0, 32)}`;
    items.push({
      id, source: 'hatvp', source_id: sourceId,
      person_id: `hatvp:${hash(row.url_dossier).slice(0, 24)}`,
      person_name: `${row.prenom} ${row.nom}`, role: row.qualite || null, country: 'FR',
      document_type: row.type_document, record_kind: 'document', ticker: null, asset_name: null,
      transaction_type: null, transaction_date: null,
      filing_date: isValidCivilDate(row.date_depot) ? row.date_depot : null,
      publication_date: row.date_publication,
      amount_min: null, amount_max: null, currency: null,
      source_url: url, verification_status: 'official_catalog',
      provenance_hash: hash(JSON.stringify(row)), retrieved_at: retrievedAt,
    });
  }
  return { items, skipped, total: lines.length };
}

export const OWNER_TYPES = Object.freeze(['self', 'spouse', 'joint', 'dependent']);

/**
 * Lit une fourchette telle qu'imprimée (« $1,001 - $15,000 », « Over $50,000,000 », « $50,000,001 + »).
 * Idée de `parse_amount` (DMulajkar/Quantgress, MIT), réimplémentée : la borne haute d'une fourchette ouverte est
 * null, jamais un point milieu ni une valeur inventée. Retourne null si le texte n'est pas une fourchette lisible.
 */
export function parseDisclosedRange(text) {
  if (typeof text !== 'string') return null;
  const raw = text.replace(/\s+/g, ' ').trim();
  if (!raw || raw.length > 120) return null;
  const nums = [...raw.matchAll(/\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)].map((m) => Number(m[1].replace(/,/g, '')));
  if (!nums.length || nums.some((n) => !Number.isFinite(n))) return null;
  const openEnded = /^(over|above|more than|plus de|sup[ée]rieur)/i.test(raw) || /\+\s*$/.test(raw);
  if (openEnded && nums.length === 1) return { min: nums[0], max: null, text: raw };
  if (nums.length === 2 && nums[0] <= nums[1]) return { min: nums[0], max: nums[1], text: raw };
  return null;
}

/** Import US volontairement humain : aucune acceptation automatique des conditions eFD. */
export function normalizeUsDisclosure(input, { retrievedAt = new Date().toISOString() } = {}) {
  if (!input || !['house_clerk', 'senate_efd'].includes(input.source)) throw new Error('Source US non autorisée.');
  if (input.reviewed !== true || input.lawful_access_confirmed !== true) throw new Error('Revue humaine et accès licite à confirmer.');
  const sourceUrl = politicalSourceUrl(input.source_url, input.source);
  if (!sourceUrl || !/^[A-Za-z0-9_.:-]{1,150}$/.test(input.source_id || '')) throw new Error('Identité ou URL source invalide.');
  if (['person_name','person_id','document_type'].some((key) => typeof input[key] !== 'string' || !input[key].trim())) throw new Error('Déclarant et document requis.');
  if (!['document', 'transaction'].includes(input.record_kind)) throw new Error('Nature de déclaration invalide.');
  for (const key of ['transaction_date', 'filing_date', 'publication_date']) {
    if (input[key] != null && (!isValidCivilDate(input[key]) || input[key] > retrievedAt.slice(0, 10))) throw new Error(`Date invalide : ${key}`);
  }
  if (!input.filing_date) throw new Error('Date de dépôt requise.');
  if (input.record_kind === 'transaction' && (!input.transaction_date || !['purchase', 'sale', 'exchange', 'other'].includes(input.transaction_type) || !input.asset_name)) throw new Error('Opération incomplète.');
  for (const key of ['amount_min', 'amount_max']) {
    if (input[key] != null && (typeof input[key] !== 'number' || !Number.isFinite(input[key]) || input[key] < 0)) throw new Error('Fourchette de montant invalide.');
  }
  if (input.amount_min != null && input.amount_max != null && input.amount_min > input.amount_max) throw new Error('Fourchette inversée.');
  if (input.ticker != null && (!/^[A-Za-z0-9.^_-]{1,24}$/.test(input.ticker) || input.ticker_verified !== true)) throw new Error('Correspondance ticker à vérifier humainement.');
  if (input.record_kind === 'document' && [input.ticker, input.transaction_date, input.transaction_type, input.amount_min, input.amount_max].some((v) => v != null)) throw new Error('Un document ne doit pas être assimilé à une transaction.');
  if (input.currency != null && !/^[A-Z]{3}$/.test(input.currency)) throw new Error('Devise invalide.');
  if (input.owner_type != null && !OWNER_TYPES.includes(input.owner_type)) throw new Error(`Titulaire invalide (${OWNER_TYPES.join(', ')}).`);
  if (input.record_kind === 'document' && (input.owner_type != null || input.amount_range_text != null)) throw new Error('Un document ne doit pas être assimilé à une transaction.');
  // Fourchette imprimée : conservée mot pour mot ; elle fixe les bornes si elles manquent et doit les confirmer sinon.
  let range = null;
  if (input.amount_range_text != null) {
    range = parseDisclosedRange(input.amount_range_text);
    if (!range) throw new Error('Fourchette imprimée illisible.');
    for (const [key, value] of [['amount_min', range.min], ['amount_max', range.max]]) {
      if (input[key] != null && input[key] !== value) throw new Error(`Fourchette imprimée et ${key} incohérents.`);
    }
    if (range.max === null && input.amount_max != null) throw new Error('Fourchette ouverte : amount_max doit rester vide.');
  }
  const clean = {};
  for (const key of ['person_id', 'person_name', 'role', 'document_type', 'record_kind', 'asset_name', 'transaction_type', 'transaction_date', 'filing_date', 'publication_date', 'amount_min', 'amount_max', 'currency']) {
    clean[key] = input[key] ?? null;
    if (!['amount_min','amount_max'].includes(key) && clean[key] !== null && typeof clean[key] !== 'string') throw new Error('Type de champ invalide.');
    if (typeof clean[key] === 'string' && clean[key].length > 1000) throw new Error('Champ trop long.');
  }
  if (range) {
    clean.amount_min = range.min;
    clean.amount_max = range.max;
  }
  clean.amount_range_text = range ? range.text : null;
  clean.owner_type = input.owner_type ?? null;
  return {
    ...clean, id: `${input.source}:${hash(input.source_id).slice(0, 32)}`,
    person_id: `${input.source}:${input.person_id}`,
    source: input.source, source_id: input.source_id, country: 'US', ticker: input.ticker?.toUpperCase() || null,
    source_url: sourceUrl, verification_status: 'human_reviewed',
    provenance_hash: hash(JSON.stringify(input)), retrieved_at: retrievedAt,
  };
}

const FIELDS = ['id', 'source', 'source_id', 'person_id', 'person_name', 'country', 'role', 'document_type', 'record_kind', 'ticker', 'asset_name', 'transaction_type', 'transaction_date', 'filing_date', 'publication_date', 'amount_min', 'amount_max', 'currency', 'source_url', 'verification_status', 'provenance_hash', 'retrieved_at', 'owner_type', 'amount_range_text'];
export function persistPolitical(db, items, { catalogSnapshot = false } = {}) {
  const statement = db.prepare(`INSERT INTO political_disclosures (${FIELDS.join(',')},created_at,updated_at)
    VALUES (${FIELDS.map(() => '?').join(',')},?,?)
    ON CONFLICT(source,source_id) DO UPDATE SET ${FIELDS.filter((f) => !['id','source','source_id'].includes(f)).map((f) => `${f}=excluded.${f}`).join(',')},updated_at=excluded.updated_at,is_current=1`);
  db.exec('SAVEPOINT political_import');
  try {
    if (catalogSnapshot) {
      if (!items.length || items.some((item) => item.source !== 'hatvp')) throw new Error('Snapshot HATVP incomplet ou vide.');
      db.prepare("UPDATE political_disclosures SET is_current=0 WHERE source='hatvp'").run();
    }
    for (const item of items) statement.run(...FIELDS.map((f) => item[f] ?? null), item.retrieved_at, item.retrieved_at);
    db.exec('RELEASE political_import');
    return items.length;
  } catch (err) {
    db.exec('ROLLBACK TO political_import'); db.exec('RELEASE political_import'); throw err;
  }
}

/** Corps borné, pas de redirection, timeout couvrant aussi la lecture. */
export async function fetchHatvpCatalog({ fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const response = await fetchImpl(HATVP_CATALOG_URL, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'text/csv' } });
  if (!response.ok) throw new Error('Catalogue HATVP indisponible.');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 32_000_000) { await response.body.cancel?.().catch(() => {}); throw new Error('Catalogue HATVP trop volumineux.'); }
    chunks.push(Buffer.from(chunk));
  }
  const result = parseHatvpCatalog(Buffer.concat(chunks).toString('utf8'));
  if (!result.items.length) throw new Error('Catalogue HATVP vide : aucune désactivation automatique.');
  return { ...result, snapshot_complete: true };
}

export function listPolitical(db, { limit = 50, offset = 0, personId, ticker, country, kind, search } = {}) {
  const where = ['is_current=1'], params = [];
  for (const [column, value] of [['person_id', personId], ['ticker', ticker?.toUpperCase()], ['country', country], ['record_kind', kind]]) {
    if (value) { where.push(`${column} = ?`); params.push(value); }
  }
  if (search) { where.push("instr(lower(person_name),lower(?)) > 0"); params.push(search); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM political_disclosures${clause}`).get(...params).n;
  const data = db.prepare(`SELECT * FROM political_disclosures${clause} ORDER BY COALESCE(publication_date,filing_date) DESC,id LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { data, meta: { total, limit, offset }, coverage: { fr: 'hatvp_catalog_documents_only', us: 'human_reviewed_imports_only', transactions_exhaustive: false } };
}
