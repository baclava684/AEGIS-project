import crypto from 'node:crypto';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { conditionalFetchText } from './httpCache.js';
import { rollBack } from '../db/transaction.js';

/**
 * Connecteur officiel AMF BDIF — Déclarations des dirigeants (MAR art. 19 / art. L. 621-18-2 CMF).
 * Vérifié sur le schéma JSON réel du 2026-12-15 :
 *   GET https://bdif.amf-france.org/back/api/v1/informations?from=0&size=50&typesInformation=DD
 *   → { result: [{ id, numero, datePublication, dateInformation, langue, typesInformation,
 *                  documents: [{ nomFichier, accessible, path }],
 *                  societes: [{ jeton, raisonSociale, role }] }], total }
 *
 * Limites documentées :
 * - Catalogue de dépôts (PDF non extraits automatiquement) : aucun prix, quantité ni sens d'opération inventé.
 * - Depuis le 28/08/2026, l'AMF publie aussi en anglais (champ `langue`).
 * - Certaines plages IP non européennes peuvent recevoir HTTP 500 côté AMF (documenté dans le registre).
 */
export const AMF_BDIF_API_BASE = 'https://bdif.amf-france.org/back/api/v1';

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function normalizeName(value) {
  return String(value || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(SA|SE|NV|SCA|SAS|S\.A\.|S\.E\.|GROUP|GROUPE|HOLDING)\b/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/**
 * Associe strictement une raison sociale AMF à un ticker local connu uniquement en cas de
 * correspondance exacte et non ambiguë (nom ou alias normalisé). Retourne null sinon.
 */
export function matchIssuerTicker(raisonSociale, companies = []) {
  const target = normalizeName(raisonSociale);
  if (!target || target.length < 3) return null;
  const matches = new Set();
  for (const co of companies) {
    const names = [co.name];
    if (co.aliases_json) {
      try {
        const parsed = JSON.parse(co.aliases_json);
        if (Array.isArray(parsed)) names.push(...parsed);
      } catch { /* aliases illisibles ignorés */ }
    }
    if (names.some((n) => normalizeName(n) === target)) {
      matches.add(co.ticker);
    }
  }
  return matches.size === 1 ? [...matches][0] : null;
}

function extractIsoDate(value) {
  const s = String(value || '').slice(0, 10);
  return isValidCivilDate(s) ? s : null;
}

function safeAmfDocumentUrl(docPath) {
  if (typeof docPath !== 'string' || !docPath.trim() || docPath.includes('..') || !/^[A-Za-z0-9/_\-.]+\.pdf$/i.test(docPath.trim())) {
    return null;
  }
  try {
    const url = new URL(`${AMF_BDIF_API_BASE}/documents/${docPath.replace(/^\/+/, '')}`);
    return url.protocol === 'https:' && url.hostname === 'bdif.amf-france.org' ? url.href : null;
  } catch {
    return null;
  }
}

/** Parse la réponse JSON réelle de `bdif.amf-france.org/back/api/v1/informations`. */
export function parseAmfBdifResponse(payload, { companies = [], retrievedAt = new Date().toISOString() } = {}) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error('Unreadable AMF BDIF response (JSON expected).'); }
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.result)) {
    throw new Error('Unexpected AMF BDIF schema (missing result field).');
  }
  const today = retrievedAt.slice(0, 10);
  const items = [];
  let skipped = 0;

  for (const entry of data.result) {
    if (!entry || typeof entry !== 'object') { skipped += 1; continue; }
    const numero = String(entry.numero || entry.numeroConcatene || '').trim();
    if (!numero || !/^[A-Za-z0-9_-]{4,64}$/.test(numero)) { skipped += 1; continue; }
    const doc = Array.isArray(entry.documents) ? entry.documents.find((d) => d?.accessible !== false && d?.path) : null;
    const documentUrl = doc ? safeAmfDocumentUrl(doc.path) : null;
    if (!documentUrl) { skipped += 1; continue; }

    const society = Array.isArray(entry.societes)
      ? (entry.societes.find((s) => s?.role === 'SocieteConcernee') || entry.societes[0])
      : null;
    const issuerName = String(society?.raisonSociale || '').trim();
    if (!issuerName) { skipped += 1; continue; }

    const pubDate = extractIsoDate(entry.datePublication);
    const infoDate = extractIsoDate(entry.dateInformation);
    if (pubDate && pubDate > today) { skipped += 1; continue; }

    const docType = Array.isArray(entry.typesDocument) && entry.typesDocument[0]
      ? String(entry.typesDocument[0]).slice(0, 80)
      : (Array.isArray(entry.typesInformation) && entry.typesInformation[0] ? String(entry.typesInformation[0]).slice(0, 80) : 'DD');

    items.push({
      id: `amf_bdif:${sha256(numero).slice(0, 32)}`,
      source: 'amf_bdif',
      source_id: numero,
      issuer_name: issuerName.slice(0, 200),
      issuer_token: society?.jeton ? String(society.jeton).slice(0, 40) : null,
      ticker: matchIssuerTicker(issuerName, companies),
      document_type: docType,
      publication_date: pubDate,
      information_date: infoDate,
      document_url: documentUrl,
      filename: doc?.nomFichier ? String(doc.nomFichier).slice(0, 160) : null,
      language: typeof entry.langue === 'string' && entry.langue.trim() ? entry.langue.trim().toUpperCase().slice(0, 8) : null,
      raw_hash: sha256(JSON.stringify(entry)),
      retrieved_at: retrievedAt,
    });
  }

  return { items, skipped, received: data.result.length, total: Number.isInteger(data.total) ? data.total : data.result.length };
}

const MAX_PAGES = 5;

/**
 * Déclarations de dirigeants publiées dans AMF BDIF depuis la dernière collecte (cache HTTP conditionnel ETag / 304). Les plus récentes viennent d'abord : on lit page
 * après page jusqu'à retrouver une déclaration déjà enregistrée. Une seule page ne suffit pas après une journée chargée ou quelques jours sans AEGIS.
 * `complete: false` : la limite de pages est atteinte, ou une page suivante n'a pas répondu ; ce qui a été lu est rendu.
 */
export async function fetchAmfBdifDeclarations({
  companies = [],
  baseUrl = AMF_BDIF_API_BASE,
  db = null,
  ttlMs = 30 * 60_000,
  fetchImpl = fetch,
  timeoutMs = 12_000,
  size = 100,
} = {}) {
  const safeSize = Math.max(1, Math.min(100, Number.isInteger(size) ? size : 100));
  const cleanBase = String(baseUrl || AMF_BDIF_API_BASE).replace(/\/$/, '');
  const readPage = async (page) => {
    try {
      const res = await conditionalFetchText({
        db,
        providerId: 'amf_info_financiere',
        url: `${cleanBase}/informations?from=${page * safeSize}&size=${safeSize}&typesInformation=DD`,
        ttlMs,
        fetchImpl,
        timeoutMs,
        maxBytes: 5_000_000,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AEGIS/1.0 (regulatory-research)',
        },
      });
      return parseAmfBdifResponse(res.text, { companies });
    } catch (err) {
      if (page > 0) return null; // les pages déjà lues restent bonnes
      if (/HTTP 500 from amf_info_financiere/.test(err?.message || '')) {
        throw new Error('HTTP 500 from AMF BDIF (some non-EU IP addresses are filtered by the AMF).');
      }
      throw err;
    }
  };
  const stored = db?.prepare("SELECT 1 FROM regulatory_filings WHERE source = 'amf_bdif' AND source_id = ?");
  const items = new Map();
  let skipped = 0;
  let total = 0;
  let complete = false;
  for (let page = 0; page < MAX_PAGES && !complete; page += 1) {
    const read = await readPage(page);
    if (!read) break;
    for (const item of read.items) items.set(item.source_id, item);
    skipped += read.skipped;
    total = read.total;
    complete = read.received < safeSize || read.items.some((item) => stored?.get(item.source_id));
  }
  return { items: [...items.values()], skipped, total, complete };
}

/** Déclarations déjà enregistrées d'une société suivie depuis : elles reçoivent son symbole. */
export function matchStoredFilings(db, companies) {
  const names = db.prepare("SELECT DISTINCT issuer_name FROM regulatory_filings WHERE source = 'amf_bdif' AND ticker IS NULL").all();
  const update = db.prepare("UPDATE regulatory_filings SET ticker = ? WHERE source = 'amf_bdif' AND ticker IS NULL AND issuer_name = ?");
  let matched = 0;
  for (const { issuer_name: name } of names) {
    const ticker = matchIssuerTicker(name, companies);
    if (ticker) matched += Number(update.run(ticker, name).changes);
  }
  return matched;
}

/** Persistance idempotente dans `regulatory_filings`. */
export function persistRegulatoryFilings(db, items = []) {
  if (!items.length) return 0;
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='regulatory_filings'").get();
  if (!hasTable) return 0;
  const stmt = db.prepare(`
    INSERT INTO regulatory_filings (
      id, source, source_id, issuer_name, issuer_token, ticker, document_type,
      publication_date, information_date, document_url, filename, language,
      raw_hash, retrieved_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, source_id) DO UPDATE SET
      issuer_name = excluded.issuer_name,
      issuer_token = excluded.issuer_token,
      ticker = COALESCE(excluded.ticker, regulatory_filings.ticker),
      document_type = excluded.document_type,
      publication_date = excluded.publication_date,
      information_date = excluded.information_date,
      document_url = excluded.document_url,
      filename = excluded.filename,
      language = excluded.language,
      raw_hash = excluded.raw_hash,
      retrieved_at = excluded.retrieved_at,
      updated_at = excluded.updated_at
  `);
  let written = 0;
  const ownTx = !db.isTransaction;
  if (ownTx) db.exec('BEGIN IMMEDIATE');
  try {
    for (const item of items) {
      stmt.run(
        item.id, item.source, item.source_id, item.issuer_name, item.issuer_token ?? null,
        item.ticker ?? null, item.document_type, item.publication_date ?? null,
        item.information_date ?? null, item.document_url, item.filename ?? null,
        item.language ?? null, item.raw_hash, item.retrieved_at, item.retrieved_at, item.retrieved_at,
      );
      written += 1;
    }
    if (ownTx) db.exec('COMMIT');
  } catch (err) {
    if (ownTx) rollBack(db);
    throw err;
  }
  return written;
}

/** Lecture des dépôts réglementaires EU/FR pour `/api/v1/insider`. */
export function listRegulatoryFilings(db, { ticker = null, source = null, limit = 50, offset = 0 } = {}) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='regulatory_filings'").get();
  if (!hasTable) return { data: [], total: 0 };
  const where = [];
  const params = [];
  if (ticker) { where.push('ticker = ?'); params.push(String(ticker).toUpperCase()); }
  if (source) { where.push('source = ?'); params.push(String(source)); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM regulatory_filings ${clause}`).get(...params).n;
  const data = db.prepare(`
    SELECT id, source, source_id, issuer_name, issuer_token, ticker, document_type,
      publication_date, information_date, document_url, filename, language, retrieved_at
    FROM regulatory_filings ${clause}
    ORDER BY COALESCE(publication_date, information_date) DESC, id DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  return { data, total };
}
