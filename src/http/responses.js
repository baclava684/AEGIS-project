// @ts-check
// ---------------------------------------------------------------------------
// Réponses HTTP : en-têtes de sécurité, envoi JSON/texte/CSV et suppression du corps pour HEAD.
// Chaque helper renvoie `true` : les modules de routes l'utilisent comme signal « requête traitée ».
// ---------------------------------------------------------------------------
import { csvFilename, toCsv } from '../web/csvCore.js';
import { sendBody } from './body.js';

export { HEAD_REQUEST } from './body.js';

/** En-têtes de sécurité (toutes les réponses). */
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=(), usb=()',
  'X-DNS-Prefetch-Control': 'off',
};

/**
 * @typedef {import('./body.js').Response} Response
 * @typedef {import('./body.js').Headers} Headers
 */

/**
 * @param {Response} res
 * @param {number} status
 * @param {unknown} payload
 * @param {Headers} [extraHeaders]
 */
export function sendJson(res, status, payload, extraHeaders = {}) {
  return sendBody(res, status, JSON.stringify(payload), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
}

/**
 * @param {Response} res
 * @param {number} status
 * @param {string} text
 * @param {string} [contentType]
 * @param {Headers} [extraHeaders]
 * @param {{ etag?: string, fixed?: boolean }} [options] see `sendBody`
 */
export function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}, options = {}) {
  return sendBody(res, status, text, { 'Content-Type': contentType, ...extraHeaders }, options);
}

/**
 * Variante tabulaire d'une réponse JSON : `format=csv` (RFC 4180, séparateur virgule) ou
 * `format=excel` (séparateur point-virgule, virgule décimale, BOM UTF-8). Les objets imbriqués sont
 * sérialisés en JSON dans une cellule ; une donnée manquante reste une cellule vide.
 */
const TABULAR_FORMATS = new Set(['json', 'csv', 'excel']);
/** @param {URL} urlObj */
export function tabularFormat(urlObj) {
  const raw = urlObj.searchParams.get('format');
  if (raw === null) return 'json';
  const format = raw.toLowerCase();
  return TABULAR_FORMATS.has(format) ? format : null;
}

/**
 * Envoie des lignes en CSV (noyau partagé src/web/csvCore.js, anti-injection de formule) en pièce jointe.
 * @param {Response} res
 * @param {Array<Record<string, unknown>>} rows
 * @param {{ format?: string | null, filenameParts?: Array<string | null>, columns?: string[] | null }} [options]
 */
export function sendCsv(res, rows, { format = 'csv', filenameParts = ['export'], columns = null } = {}) {
  const body = toCsv(rows, { columns: columns ?? undefined, profile: format === 'excel' ? 'excel' : 'csv' });
  return sendText(res, 200, body, 'text/csv; charset=utf-8', {
    'Content-Disposition': `attachment; filename="${csvFilename(filenameParts)}"`,
    'Cache-Control': 'no-store',
  });
}
