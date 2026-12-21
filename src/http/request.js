// ---------------------------------------------------------------------------
// Lecture de la requête : corps JSON borné, IP cliente, pagination stricte.
// ---------------------------------------------------------------------------

export async function readJsonBody(req, maxBytes = 256 * 1024) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  // Un formulaire HTML cross-site peut produire `text/plain` (enctype) mais pas
  // `application/json` : refuser les types « simple request » ferme la porte au CSRF
  // sur les endpoints publics (mode démonstration sans clé).
  if (contentType && contentType !== 'application/json') {
    const err = new Error('Content-Type non supporté : application/json attendu.');
    err.statusCode = 415;
    throw err;
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0, tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        const err = new Error('Corps de requête trop volumineux');
        err.statusCode = 413;
        reject(err);
        // Ne pas détruire la socket avant l’envoi du 413 ; aucune suite n’est conservée.
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch {
        const err = new Error('JSON invalide');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * IP cliente. `X-Forwarded-For` n'est honoré QUE si `TRUST_PROXY=true` (reverse proxy déclaré) :
 * sinon n'importe quel client forge l'en-tête et contourne le rate-limit par IP.
 */
export function getClientIp(req, trustProxy = false) {
  if (trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

/** Pagination stricte : `limit` (≥ 1, plafonné) et `offset` (≥ 0) doivent être des entiers. */
export function parsePagination(urlObj, { defaultLimit = 100, maxLimit = 500 } = {}) {
  const rawLimit = urlObj.searchParams.get('limit');
  const rawOffset = urlObj.searchParams.get('offset');
  const limit = rawLimit === null ? defaultLimit : Number(rawLimit);
  const offset = rawOffset === null ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) {
    const err = new Error('Paramètres limit/offset invalides (entiers requis, limit ≥ 1, offset ≥ 0).');
    err.statusCode = 400;
    throw err;
  }
  const capped = Math.min(limit, maxLimit);
  return { limit: capped, offset, page: { limit: capped, offset } };
}

export function pageEnvelope({ limit, offset }, total) {
  return { limit, offset, total, has_more: offset + limit < total };
}

export function countRows(db, sql, ...params) {
  return db.prepare(sql).get(...params).c;
}
