/**
 * Télémétrie persistante & score de fiabilité des fournisseurs (migration 026).
 *
 * Calcule un score déterministe 0–100 à partir de faits mesurés localement :
 * - Taux de succès pondéré (45 pts) — lissage bêta (prior neutre si faible volume)
 * - Latence EWMA (20 pts) — ≤ 250 ms = 100 %, ≥ 5 000 ms = 0 %
 * - Marge de quota restante (15 pts) — évite de saturer les paliers gratuits
 * - État circuit breaker (10 pts) — CLOSED=10, HALF_OPEN=5, OPEN=0
 * - Fraîcheur du dernier succès (10 pts) — décroissance douce sur 72 h
 */
function hasMetricsTable(db) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='provider_metrics'").get());
}

const EWMA_ALPHA = 0.25;

export function recordProviderCall(db, providerId, {
  ok = false,
  status = null,
  latencyMs = null,
  notModified = false,
  quotaBlocked = false,
  errorCode = null,
  now = new Date(),
} = {}) {
  if (!db || !providerId || !hasMetricsTable(db)) return;
  const ts = now.toISOString();
  const prev = db.prepare('SELECT * FROM provider_metrics WHERE provider_id = ?').get(providerId);
  const validLat = Number.isFinite(latencyMs) && latencyMs >= 0 ? latencyMs : null;
  const nextLat = validLat === null
    ? (prev?.ewma_latency_ms ?? null)
    : (prev?.ewma_latency_ms == null ? validLat : Number((EWMA_ALPHA * validLat + (1 - EWMA_ALPHA) * prev.ewma_latency_ms).toFixed(1)));

  const incTotal = quotaBlocked ? 0 : 1;
  const incOk = !quotaBlocked && ok ? 1 : 0;
  const incErr = !quotaBlocked && !ok ? 1 : 0;
  const inc304 = notModified ? 1 : 0;
  const incBlocked = quotaBlocked ? 1 : 0;

  db.prepare(`
    INSERT INTO provider_metrics (
      provider_id, requests_total, requests_ok, requests_error, requests_304,
      requests_quota_blocked, ewma_latency_ms, last_ok_at, last_error_at,
      last_error_code, last_http_status, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider_id) DO UPDATE SET
      requests_total = provider_metrics.requests_total + excluded.requests_total,
      requests_ok = provider_metrics.requests_ok + excluded.requests_ok,
      requests_error = provider_metrics.requests_error + excluded.requests_error,
      requests_304 = provider_metrics.requests_304 + excluded.requests_304,
      requests_quota_blocked = provider_metrics.requests_quota_blocked + excluded.requests_quota_blocked,
      ewma_latency_ms = excluded.ewma_latency_ms,
      last_ok_at = COALESCE(excluded.last_ok_at, provider_metrics.last_ok_at),
      last_error_at = COALESCE(excluded.last_error_at, provider_metrics.last_error_at),
      last_error_code = CASE WHEN excluded.requests_error > 0 THEN excluded.last_error_code ELSE provider_metrics.last_error_code END,
      last_http_status = COALESCE(excluded.last_http_status, provider_metrics.last_http_status),
      updated_at = excluded.updated_at
  `).run(
    providerId, incTotal, incOk, incErr, inc304, incBlocked, nextLat,
    incOk ? ts : null,
    incErr ? ts : null,
    incErr ? (errorCode ? String(errorCode).slice(0, 48) : 'ERROR') : null,
    Number.isInteger(status) ? status : null,
    ts,
  );
}

export function getProviderMetricsMap(db) {
  if (!db || !hasMetricsTable(db)) return {};
  const rows = db.prepare('SELECT * FROM provider_metrics').all();
  const out = {};
  for (const r of rows) out[r.provider_id] = r;
  return out;
}

export function computeReliabilityScore(metric, {
  quotaHeadroomPct = 100,
  breakerState = 'CLOSED',
  now = new Date(),
} = {}) {
  const total = metric?.requests_total || 0;
  const ok = metric?.requests_ok || 0;
  // Lissage bêta (prior 3 succès / 4 essais = 75 %) pour éviter qu'un seul appel fige le score à 0 ou 100.
  const successRate = (ok + 3) / (total + 4);
  const successPts = successRate * 45;

  const lat = metric?.ewma_latency_ms;
  let latencyPts = 14; // neutral si non mesuré
  if (Number.isFinite(lat)) {
    latencyPts = lat <= 250 ? 20 : lat >= 5000 ? 0 : (1 - (lat - 250) / 4750) * 20;
  }

  const clampedHeadroom = Math.max(0, Math.min(100, Number.isFinite(quotaHeadroomPct) ? quotaHeadroomPct : 100));
  const quotaPts = (clampedHeadroom / 100) * 15;

  const breakerPts = breakerState === 'CLOSED' ? 10 : breakerState === 'HALF_OPEN' ? 5 : 0;

  let freshnessPts = 6; // neutral si jamais appelé
  if (metric?.last_ok_at) {
    const ageHours = Math.max(0, (now.getTime() - Date.parse(metric.last_ok_at)) / 3_600_000);
    freshnessPts = ageHours <= 1 ? 10 : ageHours >= 72 ? 2 : 10 - ((ageHours - 1) / 71) * 8;
  }

  const score = Math.round(Math.max(0, Math.min(100, successPts + latencyPts + quotaPts + breakerPts + freshnessPts)));
  const cacheHitRatePct = total > 0 ? Math.round(((metric?.requests_304 || 0) / total) * 100) : null;
  return {
    score,
    success_rate_pct: total > 0 ? Number(((ok / total) * 100).toFixed(1)) : null,
    ewma_latency_ms: Number.isFinite(lat) ? Number(lat.toFixed(1)) : null,
    cache_304_rate_pct: cacheHitRatePct,
    freshness_hours: metric?.last_ok_at ? Number(((now.getTime() - Date.parse(metric.last_ok_at)) / 3_600_000).toFixed(2)) : null,
  };
}

/**
 * Construit le tableau de bord unifié des fournisseurs (zéro secret exposé) :
 * score de fiabilité 0–100, latence EWMA, taux 304, marge quota, état circuit breaker, cache HTTP.
 */
export function buildProviderHealthSummary({ db, providers = null, ingestion = null, usage = {}, cacheStats = { entries: 0, total_hits: 0, by_provider: {} }, now = new Date() } = {}) {
  const metrics = getProviderMetricsMap(db);
  const catalog = providers?.list?.() || [];
  const breakers = ingestion?.breakers || {};
  const list = catalog.map((p) => {
    const m = metrics[p.id] || null;
    const u = usage[p.id] || null;
    const srcStates = (p.sources || []).map((s) => breakers[s]?.status?.().state || 'CLOSED');
    const breakerState = srcStates.includes('OPEN') ? 'OPEN' : srcStates.includes('HALF_OPEN') ? 'HALF_OPEN' : 'CLOSED';
    const rel = computeReliabilityScore(m, {
      quotaHeadroomPct: u?.headroom_pct ?? 100,
      breakerState,
      now,
    });
    const cache = cacheStats.by_provider?.[p.id] || { entries: 0, hits: 0 };
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      priority: p.priority ?? 3,
      auth_type: p.auth_type,
      enabled: p.enabled,
      connection_state: p.connection_state,
      pricing: p.pricing,
      docs_url: p.docs_url,
      signup_url: p.signup_url,
      breaker_state: breakerState,
      // Without a single call the score is only the neutral value that helps to choose a source: it is not a measure, so it is not shown.
      reliability_score: m?.requests_total > 0 ? rel.score : null,
      success_rate_pct: rel.success_rate_pct,
      ewma_latency_ms: rel.ewma_latency_ms,
      cache_304_rate_pct: rel.cache_304_rate_pct,
      freshness_hours: rel.freshness_hours,
      requests_total: m?.requests_total || 0,
      requests_ok: m?.requests_ok || 0,
      requests_error: m?.requests_error || 0,
      requests_304: m?.requests_304 || 0,
      requests_quota_blocked: m?.requests_quota_blocked || 0,
      last_ok_at: m?.last_ok_at || null,
      last_error_code: m?.last_error_code || null,
      quota: u ? {
        minute_used: u.minute_used, minute_limit: u.minute_limit,
        hour_used: u.hour_used ?? 0, hour_limit: u.hour_limit ?? null,
        day_used: u.day_used, day_limit: u.day_limit,
        headroom_pct: u.headroom_pct ?? 100,
      } : null,
      cache_entries: cache.entries,
      cache_hits: cache.hits,
    };
  });
  list.sort((a, b) => (a.priority - b.priority) || ((b.reliability_score ?? -1) - (a.reliability_score ?? -1)) || a.name.localeCompare(b.name));
  return {
    generated_at: now.toISOString(),
    total_providers: list.length,
    zero_key_count: list.filter((p) => p.auth_type !== 'api_key').length,
    free_key_count: list.filter((p) => p.auth_type === 'api_key').length,
    cache: {
      entries: cacheStats.entries,
      total_hits: cacheStats.total_hits,
      total_bytes: cacheStats.total_bytes || 0,
      expired_entries: cacheStats.expired_entries || 0,
      coalesced_hits: cacheStats.coalesced_hits || 0,
      retries_executed: cacheStats.retries_executed || 0,
      stale_fallbacks: cacheStats.stale_fallbacks || 0,
    },
    providers: list,
  };
}
