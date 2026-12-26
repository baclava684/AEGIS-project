import { recordProviderCall } from './providerMetrics.js';

/** Sources whose connector keeps no count of its calls. The others do it themselves (`httpCache.js`, `extraAdapters.js`, `secFacts.js`…) and must not be counted twice. */
const UNCOUNTED = Object.freeze({
  'www.info-financiere.gouv.fr': 'amf_info_financiere',
  'fr.ftp.opendatasoft.com': 'amf_info_financiere', // where that archive keeps its files
  'api.frankfurter.dev': 'frankfurter',
  'api.frankfurter.app': 'frankfurter',
  'api.gleif.org': 'gleif',
  'api.openfigi.com': 'openfigi',
  'api.gdeltproject.org': 'gdelt',
});

export const uncountedProvider = (url) => UNCOUNTED[URL.canParse(String(url)) ? new URL(String(url)).hostname : ''] ?? null;

/**
 * A `fetch` that records each call in the reliability figures of its provider, without changing anything to the answer or to the error.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {typeof fetch} fetchImpl
 * @param {(url: unknown) => string | null} providerOf `null`: not counted here
 * @returns {typeof fetch}
 */
export function countedFetch(db, fetchImpl, providerOf = uncountedProvider) {
  return async (url, options) => {
    const provider = providerOf(url);
    if (!provider) return fetchImpl(url, options);
    const started = performance.now();
    const record = (call) => {
      try { recordProviderCall(db, provider, { ...call, latencyMs: Math.round(performance.now() - started) }); } catch { /* database closed by a shutdown: the call itself matters more */ }
    };
    try {
      const response = await fetchImpl(url, options);
      record({ ok: response.ok, status: response.status, notModified: response.status === 304, errorCode: response.ok ? null : `HTTP_${response.status}` });
      return response;
    } catch (err) {
      record({ ok: false, errorCode: 'FETCH_ERROR' });
      throw err;
    }
  };
}
