/**
 * "Local" is a promise: the notes and the portfolio never leave the computer. The address is checked here, before any request, and a redirection is refused.
 */
import net from 'node:net';
import { LocalAiError } from './errors.js';

const MAX_BYTES = 32 * 1024 * 1024;

function isLoopback(host) {
  return host === 'localhost' || host === '::1' || (net.isIPv4(host) && host.startsWith('127.'));
}

/** Addresses that are never routed on the internet, and names without a dot, which a public DNS does not answer (a container, a NAS). */
function isPrivate(host) {
  if (net.isIPv4(host)) {
    const [a, b] = host.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (net.isIPv6(host)) return /^f[cd]/i.test(host);
  return host === 'host.docker.internal' || /^[a-z0-9-]+$/i.test(host);
}

/** @param {string} raw @param {{ allowPrivateNetwork?: boolean }} [options] @returns {string} address without a final slash */
export function localBaseUrl(raw, { allowPrivateNetwork = false } = {}) {
  let url;
  try { url = new URL(raw); } catch { throw new LocalAiError('AI_NOT_LOCAL', 'LOCAL_AI_BASE_URL is not an address.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new LocalAiError('AI_NOT_LOCAL', 'LOCAL_AI_BASE_URL must be a plain http(s) address.');
  if (!isLoopback(host) && !(allowPrivateNetwork && isPrivate(host))) {
    throw new LocalAiError('AI_NOT_LOCAL', allowPrivateNetwork ? 'Only this computer and a private network are accepted.' : 'Only this computer is accepted (LOCAL_AI_ALLOW_PRIVATE_NETWORK=true for a private network).');
  }
  return url.href.replace(/\/+$/, '');
}

/** Body read up to a limit: a broken server must not fill the memory. */
async function readBounded(res) {
  const chunks = []; let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new LocalAiError('AI_INVALID_OUTPUT', 'Answer too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function transportError(err) {
  if (err instanceof LocalAiError) return err;
  return new LocalAiError(['TimeoutError', 'AbortError'].includes(err?.name) ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE');
}

function statusError(status) {
  if (status === 404) return new LocalAiError('AI_MODEL_MISSING');
  if (status === 429) return new LocalAiError('AI_BUSY');
  if (status >= 500) return new LocalAiError('AI_UNAVAILABLE', `HTTP ${status}.`);
  if (status === 401 || status === 403) return new LocalAiError('AI_UNAVAILABLE', 'Key refused (LOCAL_AI_API_KEY).');
  return new LocalAiError('AI_INVALID_OUTPUT', `HTTP ${status}.`);
}

/** Client of one server. @param {{ baseUrl: string, apiKey?: string, fetchImpl?: typeof fetch }} options */
export function localClient({ baseUrl, apiKey = '', fetchImpl = fetch }) {
  return async function request(path, { body = undefined, timeoutMs }) {
    try {
      const res = await fetchImpl(`${baseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error', // a local server has no reason to send the text elsewhere
        signal: AbortSignal.timeout(timeoutMs),
      });
      const raw = await readBounded(res);
      if (!res.ok) throw statusError(res.status);
      try { return JSON.parse(raw); } catch { throw new LocalAiError('AI_INVALID_OUTPUT', 'The server did not answer in JSON.'); }
    } catch (err) { throw transportError(err); }
  };
}
