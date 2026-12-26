import { rollBack } from '../db/transaction.js';
/**
 * Information réglementée des émetteurs — flux AMF « Info-financière » diffusé par la DILA
 * (plateforme Opendatasoft, API Explore v2.1, jeu `flux-amf-new-prod`).
 *
 * Licence : Licence Ouverte / Etalab (`fr-lo`), réutilisation libre avec mention de la source,
 * vérifiée le 2026-12-16 dans les métadonnées du jeu. Seules les métadonnées sont conservées
 * (émetteur, type, titre, date, lien vers le document publié) : le PDF n'est jamais recopié.
 * La DILA rappelle que les documents peuvent contenir des données personnelles et que les
 * demandes de mise à jour doivent être répercutées : une relecture remplace la ligne (même `id`).
 */

export const AMF_SOURCE = 'amf_info_financiere';
export const AMF_DATASET = 'flux-amf-new-prod';
export const AMF_LICENCE = 'Licence Ouverte 2.0 (Etalab)';
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const LEI_RE = /^[A-Z0-9]{20}$/;
const ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
// Limites Opendatasoft : 100 enregistrements par page, offset + limit ≤ 10 000.
const PAGE_SIZE = 100;
const MAX_RECORDS = 2_000;

const text = (value, max) => {
  if (value === null || value === undefined) return null;
  const out = String(value).replace(/\s+/g, ' ').trim();
  return out ? out.slice(0, max) : null;
};

function subtypeCodes(raw) {
  let list = raw;
  // Le flux publie soit un tableau JSON sérialisé (« ["006000", "001006"] »), soit un code nu (« 013006 »).
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try { list = JSON.parse(trimmed); } catch { list = []; }
    } else list = trimmed.split(/[^0-9A-Z]+/);
  }
  return Array.isArray(list) ? list.map(String).filter((code) => /^[0-9A-Z]{1,12}$/.test(code)).slice(0, 20) : [];
}

/** Lien document : uniquement HTTPS vers le miroir de diffusion DILA déclaré par le jeu. */
function documentUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && url.hostname === 'fr.ftp.opendatasoft.com' ? url.toString() : null;
  } catch { return null; }
}

/**
 * Normalise un enregistrement brut. Retourne null si un champ d'identité manque
 * (identifiant, émetteur, titre, date) : rien n'est complété par défaut.
 */
export function normalizeAmfRecord(raw, { retrievedAt = new Date().toISOString(), tickerByIsin = new Map() } = {}) {
  const id = text(raw?.uin_idt_uin, 64);
  const issuerName = text(raw?.identificationsociete_iso_nom_soc, 200);
  const title = text(raw?.informationdeposee_inf_tit_inf, 500);
  const publishedRaw = text(raw?.uin_dat_amf, 40);
  const publishedDate = publishedRaw && /^\d{4}-\d{2}-\d{2}/.test(publishedRaw) ? publishedRaw.slice(0, 10) : null;
  if (!id || !ID_RE.test(id) || !issuerName || !title || !publishedDate) return null;
  const isinRaw = text(raw.identificationsociete_iso_cd_isi, 12)?.toUpperCase() ?? null;
  const isin = isinRaw && ISIN_RE.test(isinRaw) ? isinRaw : null;
  const leiRaw = text(raw.identificationsociete_iso_cd_lei, 20)?.toUpperCase() ?? null;
  const timezone = text(raw.timezone_uin_dat_amf, 8);
  return {
    id,
    source: AMF_SOURCE,
    ticker: isin ? tickerByIsin.get(isin) ?? null : null,
    issuer_name: issuerName,
    isin,
    lei: leiRaw && LEI_RE.test(leiRaw) ? leiRaw : null,
    issuer_country: text(raw.identificationsociete_iso_pay_ss, 3),
    title,
    type_code: text(raw.informationdeposee_inf_stp_pri, 12),
    subtype_codes: subtypeCodes(raw.informationdeposee_inf_stp_inf),
    type_label_fr: text(raw.type_d_information, 200),
    subtype_label_fr: text(raw.sous_type_d_information, 200),
    type_label_en: text(raw.type_of_information, 200),
    subtype_label_en: text(raw.subtype_of_information, 200),
    published_date: publishedDate,
    // Horodatage conservé tel que publié, avec le fuseau déclaré séparément par la DILA.
    published_at_raw: timezone ? `${publishedRaw} (timezone_uin_dat_amf=${timezone})` : publishedRaw,
    language: text(raw.informationdeposee_inf_lng_inf, 40),
    update_status: text(raw.informationdeposee_inf_upg_inf_inf_upg_sts, 12),
    related_id: text(raw.informationdeposee_inf_upg_inf_inf_upg_rel, 64),
    document_url: documentUrl(raw.url_de_recuperation),
    licence: AMF_LICENCE,
    retrieved_at: retrievedAt,
  };
}

/** Page de réponse Explore v2.1 → { total, records } ; lève si la forme n'est pas reconnue. */
export function parseAmfPage(payload, options = {}) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error('Unreadable Info-financière response (JSON expected).'); }
  }
  if (!data || !Array.isArray(data.results) || !Number.isInteger(data.total_count)) {
    throw new Error('Unexpected Info-financière response (results/total_count missing).');
  }
  const records = data.results.map((raw) => normalizeAmfRecord(raw, options)).filter(Boolean);
  return { total: data.total_count, received: data.results.length, records };
}

/** URL d'une page : émetteurs suivis (ISIN) publiés depuis `sinceDate`, du plus récent au plus ancien. */
export function amfRecordsUrl(baseUrl, { isins, sinceDate, offset = 0, limit = PAGE_SIZE }) {
  const valid = [...new Set(isins)].filter((isin) => ISIN_RE.test(isin));
  if (!valid.length) throw new Error('No valid ISIN to query.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDate)) throw new Error('Invalid start date.');
  const url = new URL(`${String(baseUrl).replace(/\/$/, '')}/catalog/datasets/${AMF_DATASET}/records`);
  url.searchParams.set('where', `identificationsociete_iso_cd_isi IN (${valid.map((isin) => `"${isin}"`).join(',')}) AND uin_dat_amf >= date'${sinceDate}'`);
  url.searchParams.set('order_by', 'uin_dat_amf desc');
  url.searchParams.set('limit', String(Math.min(PAGE_SIZE, Math.max(1, limit))));
  url.searchParams.set('offset', String(Math.max(0, offset)));
  return url.toString();
}

/**
 * Collecte paginée et bornée (MAX_RECORDS). `fetchText` est l'utilitaire réseau commun
 * (délai, redirections refusées, erreurs assainies).
 */
export async function fetchAmfPublications({ baseUrl, isins, sinceDate, fetchText, fetchImpl, timeoutMs, tickerByIsin, now = () => new Date() }) {
  const retrievedAt = now().toISOString();
  const records = [];
  let total = 0;
  for (let offset = 0; offset < MAX_RECORDS; offset += PAGE_SIZE) {
    const body = await fetchText(amfRecordsUrl(baseUrl, { isins, sinceDate, offset }), { fetchImpl, timeoutMs, headers: { Accept: 'application/json' } });
    const page = parseAmfPage(body, { retrievedAt, tickerByIsin });
    total = page.total;
    records.push(...page.records);
    if (page.received < PAGE_SIZE || offset + PAGE_SIZE >= total) break;
  }
  return { records, total, truncated: total > MAX_RECORDS, retrievedAt };
}

/** Upsert idempotent (clé `id`) ; renvoie le nombre de lignes écrites. */
export function persistRegulatoryPublications(db, items, { now = new Date().toISOString() } = {}) {
  const stmt = db.prepare(`
    INSERT INTO regulatory_publications
      (id, source, ticker, issuer_name, isin, lei, issuer_country, title, type_code, subtype_codes_json,
       type_label_fr, subtype_label_fr, type_label_en, subtype_label_en, published_date, published_at_raw,
       language, update_status, related_id, document_url, licence, retrieved_at, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      ticker = COALESCE(excluded.ticker, regulatory_publications.ticker), issuer_name = excluded.issuer_name,
      isin = excluded.isin, lei = excluded.lei, issuer_country = excluded.issuer_country, title = excluded.title,
      type_code = excluded.type_code, subtype_codes_json = excluded.subtype_codes_json,
      type_label_fr = excluded.type_label_fr, subtype_label_fr = excluded.subtype_label_fr,
      type_label_en = excluded.type_label_en, subtype_label_en = excluded.subtype_label_en,
      published_date = excluded.published_date, published_at_raw = excluded.published_at_raw,
      language = excluded.language, update_status = excluded.update_status, related_id = excluded.related_id,
      document_url = excluded.document_url, licence = excluded.licence, retrieved_at = excluded.retrieved_at,
      updated = excluded.updated
  `);
  let written = 0;
  db.exec('BEGIN');
  try {
    for (const item of items || []) {
      if (!item?.id || item.source !== AMF_SOURCE) continue;
      stmt.run(
        item.id, item.source, item.ticker ?? null, item.issuer_name, item.isin ?? null, item.lei ?? null,
        item.issuer_country ?? null, item.title, item.type_code ?? null, JSON.stringify(item.subtype_codes || []),
        item.type_label_fr ?? null, item.subtype_label_fr ?? null, item.type_label_en ?? null, item.subtype_label_en ?? null,
        item.published_date, item.published_at_raw, item.language ?? null, item.update_status ?? null,
        item.related_id ?? null, item.document_url ?? null, item.licence || AMF_LICENCE, item.retrieved_at || now, now, now,
      );
      written += 1;
    }
    db.exec('COMMIT');
  } catch (err) {
    rollBack(db);
    throw err;
  }
  return written;
}

/** Lecture API : plus récentes d'abord, filtrables par ticker suivi ; total pour la pagination. */
export function listRegulatoryPublications(db, { ticker = null, limit = 50, offset = 0 } = {}) {
  const bounded = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
  const skip = Math.max(0, Number.parseInt(offset, 10) || 0);
  const where = ticker ? 'WHERE ticker = ?' : '';
  const params = ticker ? [ticker] : [];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM regulatory_publications ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT * FROM regulatory_publications ${where} ORDER BY published_date DESC, published_at_raw DESC, id DESC LIMIT ? OFFSET ?`).all(...params, bounded, skip);
  return {
    data: rows.map(({ subtype_codes_json: codes, ...row }) => ({ ...row, subtype_codes: JSON.parse(codes || '[]') })),
    meta: { total, limit: bounded, offset: skip, source: AMF_SOURCE, licence: AMF_LICENCE, attribution: 'Source: AMF / DILA — info-financiere.gouv.fr' },
  };
}

/** What a company says of its business: inside information, accounts and quarterly figures. Counts of votes and purchases of its own shares, most of the filings, are not news. */
const NEWS_CODES = ['001', '002', '003', '004', '005', '015'];
/** Some companies file these two under the code of inside information. */
const NOT_NEWS = /(?:nombre|number)\b.{0,60}(?:droits de vote|voting rights)|share capital and voting rights|transactions?\s+(?:sur|in|on)\s+(?:actions propres|own shares)/i;
const MOST_FILINGS = 1000;

/** A release in the language that was not asked for goes with the closest one, in time, of the same company, day and type in the wanted language. One that is left without a pair stays. */
function pairsOf(rows, wanted) {
  const at = (row) => Date.parse(String(row.published_at_raw).split(' ')[0]) || 0; const free = new Set(rows.filter(wanted)); const pairs = [];
  for (const other of rows.filter((row) => !wanted(row))) for (const row of free) if (row.ticker === other.ticker && row.published_date === other.published_date && row.type_code === other.type_code) pairs.push({ other, row, gap: Math.abs(at(row) - at(other)) });
  const translated = new Map();
  for (const { other, row } of pairs.sort((a, b) => a.gap - b.gap)) if (free.has(row) && !translated.has(other)) { free.delete(row); translated.set(other, row); }
  return translated;
}
const onceEach = (rows, wanted) => { const translated = pairsOf(rows, wanted); return rows.filter((row) => !translated.has(row)); };

/** French title of each release filed in English too between two days. */
export function frenchTitles(db, { from, to }) {
  const rows = db.prepare(`SELECT ticker, published_date, published_at_raw, title, type_code, language FROM regulatory_publications WHERE source = ? AND ticker IS NOT NULL AND published_date BETWEEN ? AND ? LIMIT 5000`).all(AMF_SOURCE, from, to);
  return new Map([...pairsOf(rows, (row) => /^(?:angl|engl)/i.test(row.language ?? ''))].map(([french, english]) => [english.title, french.title]));
}

/** The last releases of several companies together, for a page in each language: at most three for one company, so that a busy one does not hide the others. */
export function latestReleases(db, tickers, { from, to, limit = 6 }) {
  const list = (english) => tickers.flatMap((ticker) => officialReleases(db, ticker, { from, to, english, limit: 3 }).map((release) => ({ ticker, ...release }))).sort((a, b) => b.date.localeCompare(a.date) || a.ticker.localeCompare(b.ticker)).slice(0, limit);
  return { 'fr-FR': list(false), en: list(true) };
}

/**
 * Official releases of a company between two days, the latest first. Most are filed in French and in English on the same day: one of them is kept, the French one unless `english` is
 * asked for. `knownAt`: only what was collected by then.
 * @returns {{ date: string, title: string, source: string, url: string | null }[]}
 */
export function officialReleases(db, ticker, { from, to, english = false, knownAt = null, limit = 60 }) {
  const rows = db.prepare(`SELECT published_date, published_at_raw, title, type_code, language, document_url FROM regulatory_publications WHERE ticker = ? AND source = ? AND published_date BETWEEN ? AND ?
      AND substr(type_code, 1, 3) IN (${NEWS_CODES.map(() => '?').join(', ')}) AND (? IS NULL OR julianday(created) <= julianday(?))
    ORDER BY published_date DESC, published_at_raw DESC, id DESC LIMIT ${MOST_FILINGS}`).all(ticker, AMF_SOURCE, from, to, ...NEWS_CODES, knownAt, knownAt).filter((row) => !NOT_NEWS.test(row.title));
  const language = english ? /^(?:angl|engl)/i : /^fran/i;
  return onceEach(rows, (row) => language.test(row.language ?? '')).slice(0, limit).map((row) => ({ date: row.published_date, title: row.title, source: AMF_SOURCE, url: row.document_url ?? null }));
}
