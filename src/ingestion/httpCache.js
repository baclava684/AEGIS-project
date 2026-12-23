import crypto from 'node:crypto';
import { recordProviderCall } from './providerMetrics.js';
import { consumeProviderQuota } from './providerQuota.js';

/**
 * Cache HTTP conditionnel persistant (ETag / Last-Modified / 304 Not Modified) avec :
 * - Coalescing single-flight (N appels concurrents = 1 seule requête réseau)
 * - Retry borné avec backoff exponentiel + respect de `Retry-After` (429/502/503/504)
 * - Repli `stale-if-error` explicite (sans masquer l'échec dans `provider_metrics`)
 *
 * Clé = condensat SHA-256 sans paramètres secrets (aucune URL brute stockée).
 */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const inFlightRequests = new Map();
const runtimeCounters = {
  coalesced_hits: 0,
  retries_executed: 0,
  stale_fallbacks: 0,
};

function hasCacheTable(db) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='http_cache'").get());
}

export function getRuntimeCacheCounters() {
  return { ...runtimeCounters, in_flight: inFlightRequests.size };
}

export function parseRetryAfterMs(headerValue, { nowMs = Date.now(), maxMs = 2_000 } = {}) {
  if (!headerValue) return null;
  const raw = String(headerValue).trim();
  if (/^\d+$/.test(raw)) return Math.min(maxMs, Math.max(0, Number(raw) * 1000));
  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) return Math.min(maxMs, Math.max(0, parsedDate - nowMs));
  return null;
}

export function sanitizeLogicalUrl(url) {
  try {
    const u = new URL(url);
    for (const k of ['apikey', 'api_key', 'api_token', 'token', 'key']) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return String(url);
  }
}

export function cacheKeyFor(providerId, logicalKey) {
  return `${providerId}:${crypto.createHash('sha256').update(String(logicalKey)).digest('hex').slice(0, 32)}`;
}

/** Lecture directe d'une entrée de cache (utile pour les clients spécialisés comme SEC EDGAR). */
export function readHttpCacheEntry(db, providerId, logicalKey, { now = new Date() } = {}) {
  if (!db || !hasCacheTable(db) || !providerId) return null;
  const key = cacheKeyFor(providerId, sanitizeLogicalUrl(logicalKey));
  const row = db.prepare(
    'SELECT cache_key, etag, last_modified, status_code, content_type, body_text, cached_at, expires_at, hit_count FROM http_cache WHERE cache_key = ?',
  ).get(key);
  if (!row) return null;
  return { ...row, key, fresh: row.expires_at > now.toISOString() };
}

/** Prolonge le TTL et incrémente le compteur de hits (hit frais ou 304 Not Modified). */
export function touchHttpCacheEntry(db, key, { ttlMs = 0, now = new Date() } = {}) {
  if (!db || !hasCacheTable(db) || !key) return;
  if (ttlMs > 0) {
    const nextExp = new Date(now.getTime() + ttlMs).toISOString();
    db.prepare('UPDATE http_cache SET expires_at = ?, hit_count = hit_count + 1 WHERE cache_key = ?').run(nextExp, key);
  } else {
    db.prepare('UPDATE http_cache SET hit_count = hit_count + 1 WHERE cache_key = ?').run(key);
  }
}

/** Écriture/mise à jour idempotente d'une réponse HTTP texte dans `http_cache`. */
export function writeHttpCacheEntry(db, providerId, logicalKey, {
  etag = null,
  lastModified = null,
  status = 200,
  contentType = null,
  bodyText = '',
  ttlMs = 30 * 60_000,
  now = new Date(),
} = {}) {
  if (!db || !hasCacheTable(db) || !providerId || ttlMs <= 0) return;
  const key = cacheKeyFor(providerId, sanitizeLogicalUrl(logicalKey));
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  db.prepare(`
    INSERT INTO http_cache (cache_key, provider_id, etag, last_modified, status_code, content_type, body_text, cached_at, expires_at, hit_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(cache_key) DO UPDATE SET
      etag = COALESCE(excluded.etag, http_cache.etag),
      last_modified = COALESCE(excluded.last_modified, http_cache.last_modified),
      status_code = excluded.status_code,
      content_type = excluded.content_type,
      body_text = excluded.body_text,
      cached_at = excluded.cached_at,
      expires_at = excluded.expires_at
  `).run(key, providerId, etag, lastModified, status, contentType, bodyText, nowIso, expiresAt);
}

/** Statistiques agrégées du cache HTTP (inclut volume en octets et entrées expirées). */
export function getCacheStats(db, { now = new Date() } = {}) {
  const runtime = getRuntimeCacheCounters();
  if (!hasCacheTable(db)) {
    return { entries: 0, total_hits: 0, total_bytes: 0, expired_entries: 0, ...runtime, by_provider: {} };
  }
  const nowIso = now.toISOString();
  const rows = db.prepare(`
    SELECT provider_id,
           COUNT(*) AS entries,
           COALESCE(SUM(hit_count), 0) AS hits,
           COALESCE(SUM(LENGTH(CAST(body_text AS BLOB))), 0) AS bytes,
           COALESCE(SUM(CASE WHEN expires_at <= ? THEN 1 ELSE 0 END), 0) AS expired
    FROM http_cache
    GROUP BY provider_id
  `).all(nowIso);
  const byProvider = {};
  let entries = 0;
  let totalHits = 0;
  let totalBytes = 0;
  let expiredEntries = 0;
  for (const r of rows) {
    byProvider[r.provider_id] = { entries: r.entries, hits: r.hits, bytes: r.bytes, expired: r.expired };
    entries += r.entries;
    totalHits += r.hits;
    totalBytes += r.bytes;
    expiredEntries += r.expired;
  }
  return { entries, total_hits: totalHits, total_bytes: totalBytes, expired_entries: expiredEntries, ...runtime, by_provider: byProvider };
}

/** Purge les entrées expirées anciennes et plafonne le nombre total d'entrées en base. */
export function pruneHttpCache(db, { maxAgeDays = 30, maxEntries = 500, now = new Date() } = {}) {
  if (!hasCacheTable(db)) return { deleted_expired: 0, deleted_overflow: 0, remaining: 0 };
  const safeDays = Math.max(0, Math.min(365, Number.isFinite(maxAgeDays) ? maxAgeDays : 30));
  const safeMax = Math.max(10, Math.min(10_000, Number.isInteger(maxEntries) ? maxEntries : 500));
  const cutoff = new Date(now.getTime() - safeDays * 86_400_000).toISOString();
  const delExpired = db.prepare('DELETE FROM http_cache WHERE expires_at <= ?').run(cutoff).changes || 0;
  const count = db.prepare('SELECT COUNT(*) AS n FROM http_cache').get().n;
  let delOverflow = 0;
  if (count > safeMax) {
    const excess = count - safeMax;
    delOverflow = db.prepare(`
      DELETE FROM http_cache
      WHERE cache_key IN (
        SELECT cache_key FROM http_cache ORDER BY expires_at ASC, cached_at ASC LIMIT ?
      )
    `).run(excess).changes || 0;
  }
  const remaining = db.prepare('SELECT COUNT(*) AS n FROM http_cache').get().n;
  return { deleted_expired: delExpired, deleted_overflow: delOverflow, remaining };
}

function sleep(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/**
 * Exécute un GET texte avec :
 * - hit cache frais sans appel réseau ;
 * - coalescing single-flight pour requêtes identiques simultanées ;
 * - revalidation conditionnelle (`If-None-Match` / `If-Modified-Since` → 304) ;
 * - retry borné sur erreurs transitoires (429/502/503/504) avec `Retry-After` ;
 * - repli `stale-if-error` explicite si une version expirée valide existe en base.
 */
export async function conditionalFetchText({
  db = null,
  providerId,
  url,
  logicalKey = null,
  ttlMs = 30 * 60_000,
  fetchImpl = fetch,
  headers = {},
  timeoutMs = 10_000,
  maxBytes = 25_000_000,
  maxRetries = 1,
  retryBaseMs = 50,
  allowStaleOnError = true,
  now = () => new Date(),
  bypassFresh = false,
  quota = false, // true: the call counts in the quota of the provider. An answer read from the cache costs nothing.
} = {}) {
  const nowDate = now();
  const canCache = Boolean(db && hasCacheTable(db) && providerId && ttlMs > 0);
  const sanitizedKey = logicalKey || sanitizeLogicalUrl(url);
  const key = canCache ? cacheKeyFor(providerId, sanitizedKey) : null;
  const cached = canCache ? readHttpCacheEntry(db, providerId, sanitizedKey, { now: nowDate }) : null;

  if (cached && !bypassFresh && cached.fresh) {
    touchHttpCacheEntry(db, cached.key, { ttlMs: 0, now: nowDate });
    return {
      text: cached.body_text,
      status: cached.status_code,
      contentType: cached.content_type,
      fromCache: true,
      revalidated: false,
      staleFallback: false,
      latencyMs: 0,
    };
  }

  const flightKey = key || `${providerId || 'src'}:${sanitizedKey}`;
  if (inFlightRequests.has(flightKey)) {
    runtimeCounters.coalesced_hits += 1;
    const shared = await inFlightRequests.get(flightKey);
    return { ...shared, coalesced: true };
  }

  const execute = async () => {
    const reqHeaders = { ...headers };
    if (cached?.etag) reqHeaders['If-None-Match'] = cached.etag;
    if (cached?.last_modified) reqHeaders['If-Modified-Since'] = cached.last_modified;

    const attempts = Math.max(1, 1 + Math.max(0, Math.min(3, Number(maxRetries) || 0)));
    let lastError = null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          headers: reqHeaders,
          redirect: 'error',
          signal: controller.signal,
        });
        const latencyMs = Math.max(0, Date.now() - startedAt);

        if (res.status === 304 && cached) {
          touchHttpCacheEntry(db, cached.key, { ttlMs, now: nowDate });
          recordProviderCall(db, providerId, { ok: true, status: 304, latencyMs, notModified: true, now: nowDate });
          return {
            text: cached.body_text,
            status: 304,
            contentType: cached.content_type,
            fromCache: true,
            revalidated: true,
            staleFallback: false,
            latencyMs,
          };
        }

        if (!res.ok) {
          if (RETRYABLE_STATUSES.has(res.status) && attempt + 1 < attempts) {
            runtimeCounters.retries_executed += 1;
            const retryMs = parseRetryAfterMs(res.headers?.get?.('retry-after')) ?? Math.min(1_000, retryBaseMs * (2 ** attempt));
            await sleep(retryMs);
            continue;
          }
          recordProviderCall(db, providerId, { ok: false, status: res.status, latencyMs, errorCode: `HTTP_${res.status}`, now: nowDate });
          const err = new Error(`HTTP ${res.status} from ${providerId || 'source'}.`);
          const ra = parseRetryAfterMs(res.headers?.get?.('retry-after'), { maxMs: 60 * 60_000 });
          if (ra) err.retryAfterMs = ra;
          lastError = err;
          break;
        }

        const bodyText = await res.text();
        if (Buffer.byteLength(bodyText, 'utf8') > maxBytes) {
          recordProviderCall(db, providerId, { ok: false, status: res.status, latencyMs, errorCode: 'TOO_LARGE', now: nowDate });
          throw new Error(`Response too large from ${providerId || 'source'}.`);
        }

        if (canCache) {
          writeHttpCacheEntry(db, providerId, sanitizedKey, {
            etag: res.headers?.get?.('etag') || null,
            lastModified: res.headers?.get?.('last-modified') || null,
            status: res.status,
            contentType: res.headers?.get?.('content-type') || null,
            bodyText,
            ttlMs,
            now: nowDate,
          });
        }

        recordProviderCall(db, providerId, { ok: true, status: res.status, latencyMs, notModified: false, now: nowDate });
        return {
          text: bodyText,
          status: res.status,
          contentType: res.headers?.get?.('content-type') || null,
          fromCache: false,
          revalidated: false,
          staleFallback: false,
          latencyMs,
        };
      } catch (err) {
        const latencyMs = Math.max(0, Date.now() - startedAt);
        if (/^Response too large/.test(err?.message || '')) throw err;
        const code = err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
        if (attempt + 1 < attempts) {
          runtimeCounters.retries_executed += 1;
          await sleep(Math.min(1_000, retryBaseMs * (2 ** attempt)));
          continue;
        }
        recordProviderCall(db, providerId, { ok: false, status: null, latencyMs, errorCode: code, now: nowDate });
        lastError = new Error(code === 'TIMEOUT' ? `Timeout ${timeoutMs} ms from ${providerId || 'source'}.` : `Connection unavailable (${providerId || 'source'}).`);
      } finally {
        clearTimeout(timer);
      }
    }

    // Repli stale-if-error : renvoie la dernière copie valide expirée en signalant explicitement l'origine.
    if (allowStaleOnError && cached && cached.body_text) {
      runtimeCounters.stale_fallbacks += 1;
      touchHttpCacheEntry(db, cached.key, { ttlMs: 0, now: nowDate });
      return {
        text: cached.body_text,
        status: cached.status_code,
        contentType: cached.content_type,
        fromCache: true,
        revalidated: false,
        staleFallback: true,
        staleError: lastError?.message || 'Source temporarily unavailable',
        latencyMs: 0,
      };
    }

    throw lastError || new Error(`Connection unavailable (${providerId || 'source'}).`);
  };

  if (quota) consumeProviderQuota(db, providerId, { now: nowDate });
  const promise = execute();
  inFlightRequests.set(flightKey, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(flightKey);
  }
}
