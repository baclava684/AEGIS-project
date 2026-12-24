import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { latestYearlyFile } from './yearlyFile.js';

/**
 * Catalogue public des déclarations financières de la Chambre des représentants US (STOCK Act).
 * Source officielle domaine public, sans compte ni acceptation de conditions (contrairement à Senate eFD) :
 *   https://disclosures-clerk.house.gov/public_disc/financial-pdfs/{YEAR}FD.zip
 *   → contient {YEAR}FD.xml ; filtre strict sur FilingType === 'P' (Periodic Transaction Report).
 *   → lien PDF officiel : https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/{YEAR}/{DocID}.pdf
 *
 * Catalogue uniquement (`record_kind: 'document'`, `verification_status: 'official_catalog'`) :
 * aucun montant, ticker ni sens d'opération n'est déduit ou inventé depuis le PDF.
 */
const MAX_ZIP_BYTES = 16_000_000;
const MAX_XML_BYTES = 24_000_000;
const hash = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

export function houseCatalogUrl(year) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2012 || y > 2100) throw new Error('Invalid House Clerk year.');
  return `https://disclosures-clerk.house.gov/public_disc/financial-pdfs/${y}FD.zip`;
}

/**
 * Extraction ZIP minimale en pur Node.js (`node:zlib`) — zéro dépendance externe.
 * Lit le Central Directory pour localiser l'unique entrée XML attendue, avec garde-fous
 * stricts contre les bombes de décompression et la traversée de chemin.
 */
export function extractXmlFromZip(zipBuffer, { maxOutputBytes = MAX_XML_BYTES } = {}) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  if (buf.length < 22) throw new Error('Truncated House Clerk ZIP archive.');

  // Recherche du marqueur End of Central Directory (0x06054b50) depuis la fin (commentaire ≤ 65535 octets).
  const minOffset = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Invalid House Clerk ZIP archive (EOCD missing).');

  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entryCount === 0 || entryCount > 50 || cdOffset >= buf.length) {
    throw new Error('Suspicious House Clerk ZIP archive.');
  }

  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP Central Directory entry.');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (!/^[A-Za-z0-9_.-]+\.xml$/i.test(name) || name.includes('..')) continue;
    if (uncompSize > maxOutputBytes || compSize > MAX_ZIP_BYTES) {
      throw new Error('House Clerk XML too large.');
    }
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('Invalid ZIP local header.');
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    if (compressed.length !== compSize) throw new Error('Truncated ZIP data.');

    if (method === 0) {
      if (compressed.length > maxOutputBytes) throw new Error('House Clerk XML too large.');
      return compressed.toString('utf8');
    }
    if (method === 8) {
      const inflated = zlib.inflateRawSync(compressed, { maxOutputLength: maxOutputBytes });
      return inflated.toString('utf8');
    }
    throw new Error(`Unsupported ZIP compression method (${method}).`);
  }
  throw new Error('No XML file found in the House Clerk archive.');
}

function xmlTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  return m[1]
    .replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (e) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" }[e]))
    .trim();
}

function parseUsDate(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value || '').trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return isValidCivilDate(iso) ? iso : null;
}

/** Parse le XML `<FinancialDisclosure><Member>...</Member></FinancialDisclosure>` de House Clerk. */
export function parseHouseClerkXml(xml, { retrievedAt = new Date().toISOString(), limit = 200 } = {}) {
  const text = String(xml || '');
  if (text.length > MAX_XML_BYTES || /<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new Error('Unsupported House Clerk XML.');
  }
  const today = retrievedAt.slice(0, 10);
  const items = [];
  let skipped = 0;
  let total = 0;

  for (const match of text.matchAll(/<Member>([\s\S]*?)<\/Member>/gi)) {
    total += 1;
    const block = match[1];
    const filingType = xmlTag(block, 'FilingType');
    if (filingType !== 'P') { skipped += 1; continue; } // Uniquement PTR (Periodic Transaction Reports).
    const docId = xmlTag(block, 'DocID');
    const year = xmlTag(block, 'Year');
    const first = xmlTag(block, 'First');
    const last = xmlTag(block, 'Last');
    const prefix = xmlTag(block, 'Prefix');
    const stateDst = xmlTag(block, 'StateDst');
    const filingDate = parseUsDate(xmlTag(block, 'FilingDate'));

    if (!/^[0-9]{4,16}$/.test(docId) || !/^[0-9]{4}$/.test(year) || !last || !filingDate || filingDate > today) {
      skipped += 1;
      continue;
    }

    const fullName = [prefix, first, last].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const personKey = `${last}|${first}|${stateDst}`.toLowerCase();
    const sourceUrl = `https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/${year}/${docId}.pdf`;
    items.push({
      id: `house_clerk:${hash(docId).slice(0, 32)}`,
      source: 'house_clerk',
      source_id: docId,
      person_id: `house_clerk:${hash(personKey).slice(0, 24)}`,
      person_name: fullName.slice(0, 160),
      role: stateDst ? `US Representative (${stateDst})` : 'US Representative',
      country: 'US',
      document_type: 'PTR',
      record_kind: 'document',
      ticker: null,
      asset_name: null,
      transaction_type: null,
      transaction_date: null,
      filing_date: filingDate,
      publication_date: filingDate,
      amount_min: null,
      amount_max: null,
      currency: null,
      source_url: sourceUrl,
      verification_status: 'official_catalog',
      provenance_hash: hash(`${docId}|${fullName}|${filingDate}|${year}`),
      retrieved_at: retrievedAt,
      owner_type: null,
      amount_range_text: null,
    });
  }

  items.sort((a, b) => (b.filing_date || '').localeCompare(a.filing_date || '') || b.source_id.localeCompare(a.source_id));
  const capped = items.slice(0, Math.max(1, Math.min(1000, limit)));
  return { items: capped, skipped, total };
}

/** Télécharge l'archive officielle annuelle House Clerk et extrait les derniers PTR. */
export async function fetchHouseClerkCatalog({ year = null, now = new Date(), fetchImpl = fetch, timeoutMs = 20_000, limit = 200 } = {}) {
  if (year === null) return latestYearlyFile((y) => fetchHouseClerkCatalog({ year: y, now, fetchImpl, timeoutMs, limit }), { now, isEmpty: (catalog) => !catalog.items.length });
  const url = houseCatalogUrl(year);
  const res = await fetchImpl(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/zip, application/octet-stream', 'User-Agent': 'AEGIS/1.0 (public-disclosure-catalog)' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from House Clerk (${year}).`);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_ZIP_BYTES) {
      await res.body.cancel?.().catch(() => {});
      throw new Error('House Clerk archive too large.');
    }
    chunks.push(Buffer.from(chunk));
  }
  const xml = extractXmlFromZip(Buffer.concat(chunks, size));
  return parseHouseClerkXml(xml, { limit, retrievedAt: now.toISOString() });
}
