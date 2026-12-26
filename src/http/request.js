// @ts-check
import net from 'node:net';
import { httpError } from '../errors.js';

// ---------------------------------------------------------------------------
// Lecture de la requête : corps JSON borné, IP cliente, pagination stricte.
// ---------------------------------------------------------------------------

/** Set on a request once it is allowed (`context.js`): asks again for the rights, and throws if they are gone. */
export const RIGHTS = Symbol('rights');

/**
 * Corps JSON d'une requête, `{}` s'il est vide. Le contenu vient du client : à vérifier avant tout usage.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [maxBytes]
 */
export async function readJsonBody(req, maxBytes = 256 * 1024) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  // Un formulaire HTML cross-site peut produire `text/plain` (enctype) mais pas
  // `application/json` : refuser les types « simple request » ferme la porte au CSRF
  // sur les endpoints publics (mode démonstration sans clé).
  if (contentType && contentType !== 'application/json') {
    throw httpError(415, 'Unsupported Content-Type: application/json expected.');
  }
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let bytes = 0, tooLarge = false;
    req.on('data', (/** @type {Buffer | string} */ chunk) => {
      if (tooLarge) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(httpError(413, 'Request body too large'));
        // Ne pas détruire la socket avant l’envoi du 413 ; aucune suite n’est conservée.
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (tooLarge) return;
      // The rights were checked on the headers. A body can take minutes to arrive: a key revoked in the meantime could still create another one, which nothing revoked.
      try { /** @type {{ [RIGHTS]?: () => void }} */ (req)[RIGHTS]?.(); } catch (err) { return reject(err); }
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        // U+0000 ends a text for SQLite: a name made of it passed the checks here, and broke those of the database.
        const body = JSON.parse(raw, raw.includes('\\u0000') ? (_, value) => { if (typeof value === 'string' && value.includes('\0')) throw new Error('U+0000'); return value; } : undefined);
        if (body === null || typeof body !== 'object') return reject(httpError(400, 'JSON object expected.'));
        resolve(body);
      } catch {
        reject(httpError(400, 'Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Address written by a proxy. Some add the port: kept, it would give a new quota to each connection.
 * @param {string} [entry]
 */
function forwardedAddress(entry = '') {
  const [, v6, v4] = /^(?:\[([^\]]+)\](?::\d+)?|(\d+(?:\.\d+){3}):\d+)$/.exec(entry) || [];
  const address = v6 || v4 || entry;
  return net.isIP(address) ? address : null;
}

/**
 * Client address, used by the limits. Each proxy adds the address it saw at the END of `X-Forwarded-For`: only the last `trustProxy` entries
 * come from trusted proxies, everything before them is written by the client. A missing or unreadable entry falls back to the connection.
 * @param {import('node:http').IncomingMessage} req
 * @param {number | boolean} [trustProxy]
 * @returns {string}
 */
export function getClientIp(req, trustProxy = 0) {
  const proxies = Number(trustProxy) || 0; const chain = String(req.headers['x-forwarded-for'] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  return (proxies > 0 && forwardedAddress(chain[chain.length - proxies])) || req.socket?.remoteAddress || 'unknown';
}

/**
 * Pagination stricte : `limit` (≥ 1, plafonné) et `offset` (≥ 0) doivent être des entiers.
 * @param {URL} urlObj
 * @param {{ defaultLimit?: number, maxLimit?: number }} [bounds]
 */
export function parsePagination(urlObj, { defaultLimit = 100, maxLimit = 500 } = {}) {
  const rawLimit = urlObj.searchParams.get('limit');
  const rawOffset = urlObj.searchParams.get('offset');
  const limit = rawLimit === null ? defaultLimit : Number(rawLimit);
  const offset = rawOffset === null ? 0 : Number(rawOffset);
  // Beyond the safe integers, SQLite refuses the number: an internal error in place of an answer.
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(offset) || offset < 0) {
    throw httpError(400, 'Invalid limit/offset parameters (integers required, limit ≥ 1, offset ≥ 0).');
  }
  const capped = Math.min(limit, maxLimit);
  return { limit: capped, offset, page: { limit: capped, offset } };
}

/** @param {{ limit: number, offset: number }} page @param {number} total */
export function pageEnvelope({ limit, offset }, total) {
  return { limit, offset, total, has_more: offset + limit < total };
}

/**
 * @param {import('../db/rows.js').Database} db
 * @param {string} sql requête qui nomme son total `c`
 * @param {...import('node:sqlite').SQLInputValue} params
 */
export function countRows(db, sql, ...params) {
  return /** @type {{ c: number }} */ (db.prepare(sql).get(...params)).c;
}
