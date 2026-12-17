import { assertCurrentJobLease } from '../scheduler/writeFence.js';
import { trySecPermit } from './secQuota.js';

/** Transport EDGAR : contact isolé, quota commun au processus, lecture et annulation bornées. */
const INTERVAL_MS = 150; // 6,67 départs/s, sous la limite SEC de 10 req/s.
let nextRequestAt = 0;

export function secError(code, message) {
  return Object.assign(new Error(message), { code });
}

/** Interrompt aussi les transports/flux de test qui ignorent le signal natif. */
export function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason || secError('SEC_ABORTED', 'Collecte SEC interrompue.'));
    if (signal.aborted) { Promise.resolve(promise).catch(() => {}); aborted(); return; }
    signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
  });
}

async function waitForSlot(signal, db) {
  if(db) {
    while(true) {
      signal.throwIfAborted();
      const delay=trySecPermit(db);
      if(!delay)return;
      let timer;
      try {await abortable(new Promise((resolve)=>{timer=setTimeout(resolve,Math.min(delay,1000));}),signal);}
      finally {clearTimeout(timer);}
    }
  }
  signal.throwIfAborted();
  const slot = Math.max(Date.now(), nextRequestAt);
  nextRequestAt = slot + INTERVAL_MS;
  const ms = Math.max(0, slot - Date.now());
  if (!ms) return;
  let timer;
  try { await abortable(new Promise((resolve) => { timer = setTimeout(resolve, ms); }), signal); }
  finally { clearTimeout(timer); }
}

function cancelBody(body) {
  if (body && typeof body.cancel === 'function') {
    try { Promise.resolve(body.cancel()).catch(() => {}); } catch { /* Nettoyage best effort. */ }
  }
}

export function createSecClient({ contact, fetchImpl = fetch, timeoutMs = 8000, maxResponseBytes = 5_000_000, quotaDb = null } = {}) {
  const validContact = typeof contact === 'string' && contact.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || !Number.isInteger(maxResponseBytes) || maxResponseBytes < 1) throw new Error('Limites SEC invalides.');
  const performFetch = async (value, { signal, headers = {}, allow304 = false } = {}) => {
    if (!validContact) throw secError('SEC_CONTACT_REQUIRED', 'SEC_CONTACT_EMAIL requis pour EDGAR.');
    let url;
    try { url = new URL(value); } catch { throw secError('SEC_URL_INVALID', 'URL SEC invalide.'); }
    if (url.protocol !== 'https:' || !['www.sec.gov','data.sec.gov'].includes(url.hostname) || url.username || url.password || url.port) throw secError('SEC_URL_INVALID', 'URL SEC invalide.');
    const controller = new AbortController();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(secError('SEC_TIMEOUT', `Timeout ${timeoutMs} ms from SEC EDGAR`)), timeoutMs);
    let reader;
    let complete = false;
    try {
      // Le timeout englobe attente du quota, connexion ET lecture du corps.
      await waitForSlot(combined, quotaDb);
      combined.throwIfAborted();
      const res = await abortable(Promise.resolve().then(() => {
        combined.throwIfAborted();
        assertCurrentJobLease();
        return fetchImpl(url.href, { headers: { ...headers, 'User-Agent': `Meridien/1.0 (${contact})`, Accept: '*/*' }, redirect: 'error', signal: combined });
      }).then((response) => {
        if (combined.aborted) cancelBody(response?.body);
        return response;
      }), combined);
      if (allow304 && res.status === 304) {
        cancelBody(res.body);
        return {
          text: null,
          status: 304,
          etag: res.headers?.get?.('etag') || null,
          lastModified: res.headers?.get?.('last-modified') || null,
          contentType: res.headers?.get?.('content-type') || null,
        };
      }
      if (!res.ok) { cancelBody(res.body); throw secError('SEC_HTTP', `HTTP ${res.status} from SEC EDGAR`); }
      const length = Number(res.headers?.get('content-length'));
      if (Number.isFinite(length) && length > maxResponseBytes) { cancelBody(res.body); throw secError('SEC_TOO_LARGE', 'Réponse SEC trop volumineuse.'); }
      if (!res.body || typeof res.body.getReader !== 'function') throw secError('SEC_BODY_INVALID', 'Corps SEC illisible.');
      reader = res.body.getReader();
      const chunks = []; let size = 0;
      while (true) {
        const { value: chunk, done } = await abortable(reader.read(), combined);
        combined.throwIfAborted();
        if (done) { complete = true; break; }
        size += chunk.byteLength;
        if (size > maxResponseBytes) throw secError('SEC_TOO_LARGE', 'Réponse SEC trop volumineuse.');
        chunks.push(Buffer.from(chunk));
      }
      return {
        text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)),
        status: res.status ?? 200,
        etag: res.headers?.get?.('etag') || null,
        lastModified: res.headers?.get?.('last-modified') || null,
        contentType: res.headers?.get?.('content-type') || null,
      };
    } catch (err) {
      if (signal?.aborted) throw secError('SEC_ABORTED', 'Collecte SEC interrompue.');
      if (controller.signal.aborted) throw controller.signal.reason;
      if (['SEC_HTTP','SEC_TOO_LARGE','SEC_BODY_INVALID'].includes(err?.code)) throw err;
      throw secError('SEC_UNAVAILABLE', 'SEC EDGAR connection unavailable.');
    } finally {
      clearTimeout(timer);
      if (reader) {
        if (!complete) { try { Promise.resolve(reader.cancel()).catch(() => {}); } catch { /* Lecteur déjà fermé. */ } }
        try { reader.releaseLock(); } catch { /* Lecture abandonnée encore en attente. */ }
      }
    }
  };
  const client = {
    async text(value, options) {
      return (await performFetch(value, options)).text;
    },
    fetchWithMeta(value, options) {
      return performFetch(value, { ...options, allow304: true });
    },
  };
  return Object.freeze(client);
}
