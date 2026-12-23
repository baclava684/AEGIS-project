// @ts-check
import crypto from 'node:crypto';
import zlib from 'node:zlib';

/**
 * Sends the body of an answer: compressed when the browser accepts it, or not at all when the browser already has it (ETag, 304).
 *
 * - Everything is done in memory, at once: a few milliseconds for the largest answers. The fixed files are compressed once and kept.
 * - The ETag is weak (`W/`): the same content has the same ETag, compressed or not.
 * - `Cache-Control` belongs to the caller. An answer of the API stays `no-store`: private data must not reach the disk of the browser.
 */

/** Set on the answer to a HEAD request: same headers as GET, no body (RFC 9110 §9.3.2). */
export const HEAD_REQUEST = Symbol.for('aegis.headRequest');

/**
 * @typedef {import('node:http').ServerResponse & { [HEAD_REQUEST]?: boolean }} Response
 * @typedef {Record<string, string>} Headers
 * @typedef {'br' | 'gzip'} Encoding
 */

/** Below one network packet, compression saves nothing. */
export const MIN_COMPRESSED_BYTES = 1400;
const COMPRESSIBLE = /^(?:text\/|image\/svg\+xml|application\/(?:json|javascript|yaml|xml|manifest\+json)\b)/;

/** @param {string | undefined} header value of `Accept-Encoding` @returns {Encoding | null} */
export function chooseEncoding(header) {
  const weights = new Map((header ?? '').toLowerCase().split(',').map((part) => {
    const [name, ...parameters] = part.split(';').map((s) => s.trim());
    const weight = Number(parameters.find((p) => p.startsWith('q='))?.slice(2) ?? 1);
    return /** @type {const} */ ([name, Number.isFinite(weight) ? weight : 0]);
  }));
  const weightOf = (/** @type {Encoding} */ name) => weights.get(name) ?? weights.get('*') ?? 0;
  if (weightOf('br') > 0 && weightOf('br') >= weightOf('gzip')) return 'br';
  return weightOf('gzip') > 0 ? 'gzip' : null;
}

/** @param {string | Buffer} content */
export const etagOf = (content) => `W/"${crypto.createHash('sha256').update(content).digest('base64url').slice(0, 27)}"`;

/** Weak comparison, the one asked for `If-None-Match` (RFC 9110 §13.1.2). @param {string | undefined} header @param {string} etag */
export function matchesEtag(header, etag) {
  const opaque = (/** @type {string} */ value) => value.trim().replace(/^W\//, '');
  return (header ?? '').split(',').some((value) => value.trim() === '*' || opaque(value) === opaque(etag));
}

/** @param {Buffer} buffer @param {Encoding} encoding @param {boolean} thorough slower and smaller, for what is compressed once */
function compress(buffer, encoding, thorough) {
  if (encoding === 'gzip') return zlib.gzipSync(buffer, { level: thorough ? 9 : 6 });
  const { BROTLI_PARAM_QUALITY: quality, BROTLI_PARAM_SIZE_HINT: size } = zlib.constants;
  return zlib.brotliCompressSync(buffer, { params: { [quality]: thorough ? 9 : 5, [size]: buffer.length } });
}

/** Compressed fixed files, the oldest use first. Only files of the program enter here: never an answer that depends on the visitor. */
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
/** @type {Map<string, Buffer>} */
const fixedFiles = new Map();
const stats = { hits: 0, bytes: 0 };
export const compressedCacheStats = () => ({ ...stats, maxBytes: MAX_CACHE_BYTES });

/** @param {Buffer} buffer @param {Encoding} encoding @param {string} etag */
function compressOnce(buffer, encoding, etag) {
  const key = `${encoding}:${etag}`;
  const known = fixedFiles.get(key);
  if (known) { stats.hits += 1; fixedFiles.delete(key); fixedFiles.set(key, known); return known; }
  const small = compress(buffer, encoding, true);
  fixedFiles.set(key, small); stats.bytes += small.length;
  for (const [oldest, { length }] of fixedFiles) {
    if (stats.bytes <= MAX_CACHE_BYTES) break;
    fixedFiles.delete(oldest); stats.bytes -= length;
  }
  return small;
}

/** Headers that describe the body: a 304 has none. */
const withoutBody = (/** @type {Headers} */ headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => !/^content-(?:type|length|disposition|encoding)$/i.test(name)));

/**
 * @param {Response} res
 * @param {number} status
 * @param {string | Buffer} body
 * @param {Headers} headers with `Content-Type`
 * @param {{ etag?: string, fixed?: boolean }} [options] `etag`: when a part of the body changes with each answer (nonce); its compressed length is then not announced. `fixed`: file of the program
 * @returns {true}
 */
export function sendBody(res, status, body, headers, { etag = undefined, fixed = false } = {}) {
  let buffer = typeof body === 'string' ? Buffer.from(body) : body;
  const { method = '', headers: asked = /** @type {import('node:http').IncomingHttpHeaders} */ ({}) } = res.req ?? {};
  const out = { ...headers };
  if (buffer.length >= MIN_COMPRESSED_BYTES && COMPRESSIBLE.test(headers['Content-Type'] ?? '')) {
    out.Vary = 'Accept-Encoding';
    const tag = etag ?? etagOf(buffer);
    if (status === 200 && (method === 'GET' || method === 'HEAD')) {
      out.ETag = tag;
      if (matchesEtag(asked['if-none-match'], tag)) { res.writeHead(304, withoutBody(out)); res.end(); return true; }
    }
    const accepted = asked['accept-encoding'];
    const encoding = chooseEncoding(Array.isArray(accepted) ? accepted.join(',') : accepted);
    if (encoding) { buffer = fixed ? compressOnce(buffer, encoding, tag) : compress(buffer, encoding, false); out['Content-Encoding'] = encoding; }
  }
  // Two compressions of a page whose nonce changes differ by a few bytes: HEAD must not announce a length that GET would not have.
  if (!(etag && out['Content-Encoding'])) out['Content-Length'] = String(buffer.length);
  res.writeHead(status, out);
  res.end(res[HEAD_REQUEST] ? undefined : buffer);
  return true;
}
