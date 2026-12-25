import { rollBack } from '../db/transaction.js';
/**
 * Suivi persistant des appels et garde-fous de quota par fournisseur (migration 025).
 * Les plafonds gratuits reflètent les pages de tarification consultées le 2026-12-16 ;
 * ils restent indicatifs et configurables (chaque fournisseur peut modifier ses règles).
 */
export const PROVIDER_QUOTA_LIMITS = Object.freeze({
  alpha_vantage: { minute: 5, hour: null, day: 25, label: 'Alpha Vantage (free: 5/min, 25/j)' },
  finnhub: { minute: 60, hour: null, day: null, label: 'Finnhub (free: 60/min)' },
  twelve_data: { minute: 8, hour: null, day: 800, label: 'Twelve Data (Basic: 8/min, 800/j)' },
  tiingo: { minute: null, hour: 50, day: 1000, label: 'Tiingo (Starter free: 50/h, 1,000/day, 30+ yrs EOD)' },
  eodhd: { minute: null, hour: null, day: 20, label: 'EODHD (free: 20/day, 1 yr adjusted EOD)' },
  fmp: { minute: null, hour: null, day: 250, label: 'FMP (free: ~250/day, indicative)' },
  stooq: { minute: null, hour: null, day: 100, label: 'Stooq (strict daily quota since 2026)' },
  // One collection asks for 12 series in a row, one call each, then nothing for 6 h.
  fred: { minute: 15, hour: null, day: 120, label: 'Public FRED CSV (no key, local politeness: 15/min, 120/day)' },
  us_treasury: { minute: 5, hour: null, day: 60, label: 'US Treasury CSV (no key, local politeness: 5/min, 60/day)' },
  eurostat: { minute: 5, hour: null, day: 120, label: 'Eurostat JSON-stat 2.0 (no key, local politeness: 5/min, 120/day)' },
  world_bank: { minute: 5, hour: null, day: 60, label: 'World Bank API v2 (no key, local politeness: 5/min, 60/day)' },
  ny_fed_markets: { minute: 5, hour: null, day: 120, label: 'NY Fed Markets API (no key, local politeness: 5/min, 120/day)' },
  imf_sdmx: { minute: 5, hour: null, day: 60, label: 'IMF DataMapper v1 (no key, local politeness: 5/min, 60/day)' },
  bis_stats: { minute: 5, hour: null, day: 60, label: 'BIS SDMX v2 (no key, local politeness: 5/min, 60/day)' },
  oecd_sdmx: { minute: 5, hour: null, day: 60, label: 'OECD SDMX CSV (no key, local politeness: 5/min, 60/day)' },
  bls_public: { minute: 5, hour: null, day: 25, label: 'US BLS Public v2 (no key: 25/day)' },
  insee_bdm: { minute: 5, hour: null, day: 60, label: 'INSEE BDM SDMX (no key, local politeness: 5/min, 60/day)' },
  coingecko_public: { minute: 5, hour: null, day: 120, label: 'CoinGecko Public v3 (no key, local politeness: 5/min, 120/day)' },
  polygon_io: { minute: 5, hour: null, day: 1000, label: 'Polygon.io (free: 5/min)' },
  eia_open_data: { minute: 5, hour: null, day: 250, label: 'US EIA API v2 (free key: 250/day, indicative)' },
});

function minuteKey(date) {
  return date.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM (UTC)
}
function hourKey(date) {
  return date.toISOString().slice(0, 13); // YYYY-MM-DDTHH (UTC)
}
function dayKey(date) {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function hasUsageTable(db) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='provider_usage'").get());
}
function hasHourlyTable(db) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='provider_hourly_usage'").get());
}

/**
 * Calcule la marge restante et vérifie si un appel est autorisé compte tenu de la réserve
 * de priorité (par défaut 20 % du quota quotidien gardé pour les appels interactifs).
 */
export function getProviderQuotaHeadroom(db, providerId, {
  cost = 1,
  now = new Date(),
  reserveRatio = 0.2,
  priority = 'priority',
  limits = PROVIDER_QUOTA_LIMITS,
} = {}) {
  const spec = limits[providerId] || { minute: null, hour: null, day: null };
  if (!db || !hasUsageTable(db)) {
    return { allowed: true, headroom_pct: 100, minute_used: 0, minute_limit: spec.minute ?? null, hour_used: 0, hour_limit: spec.hour ?? null, day_used: 0, day_limit: spec.day ?? null, reserved_blocked: false };
  }
  const getUsage = db.prepare('SELECT request_count FROM provider_usage WHERE provider_id = ? AND bucket_kind = ? AND bucket_key = ?');
  const minUsed = getUsage.get(providerId, 'minute', minuteKey(now))?.request_count || 0;
  const dayUsed = getUsage.get(providerId, 'day', dayKey(now))?.request_count || 0;
  const hrUsed = hasHourlyTable(db)
    ? (db.prepare('SELECT request_count FROM provider_hourly_usage WHERE provider_id = ? AND hour_key = ?').get(providerId, hourKey(now))?.request_count || 0)
    : 0;

  const minCap = spec.minute ?? null;
  const hrCap = spec.hour ?? null;
  const dayCap = spec.day ?? null;

  let allowed = true;
  let reservedBlocked = false;
  if (minCap !== null && minUsed + cost > minCap) allowed = false;
  if (hrCap !== null && hrUsed + cost > hrCap) allowed = false;
  if (dayCap !== null) {
    if (dayUsed + cost > dayCap) allowed = false;
    else if (priority === 'background' && reserveRatio > 0) {
      const effectiveCap = Math.floor(dayCap * (1 - Math.max(0, Math.min(0.8, reserveRatio))));
      if (dayUsed + cost > effectiveCap) {
        allowed = false;
        reservedBlocked = true;
      }
    }
  }

  const pcts = [];
  if (minCap) pcts.push(((minCap - minUsed) / minCap) * 100);
  if (hrCap) pcts.push(((hrCap - hrUsed) / hrCap) * 100);
  if (dayCap) pcts.push(((dayCap - dayUsed) / dayCap) * 100);
  const headroomPct = pcts.length ? Math.max(0, Math.min(100, Number(Math.min(...pcts).toFixed(1)))) : 100;

  return {
    allowed,
    reserved_blocked: reservedBlocked,
    headroom_pct: headroomPct,
    minute_used: minUsed,
    minute_limit: minCap,
    hour_used: hrUsed,
    hour_limit: hrCap,
    day_used: dayUsed,
    day_limit: dayCap,
  };
}

/**
 * Réserve atomiquement 1 appel (ou `cost` crédits) si les plafonds connus le permettent.
 * Lève une erreur `PROVIDER_QUOTA_EXCEEDED` sans effectuer de requête réseau si le plafond est atteint.
 */
export function consumeProviderQuota(db, providerId, { cost = 1, now = new Date(), limits = PROVIDER_QUOTA_LIMITS, priority = 'priority', reserveRatio = 0 } = {}) {
  if (!db || !hasUsageTable(db)) return { tracked: false, allowed: true };
  if (!Number.isInteger(cost) || cost < 1 || cost > 100) throw new Error('Invalid quota cost.');
  const spec = limits[providerId] || { minute: null, hour: null, day: null };
  const ts = now.toISOString();
  const minK = minuteKey(now);
  const hrK = hourKey(now);
  const dK = dayKey(now);
  const buckets = [
    ['minute', minK, spec.minute ?? null],
    ['day', dK, spec.day ?? null],
  ];

  const getRow = db.prepare('SELECT request_count FROM provider_usage WHERE provider_id = ? AND bucket_kind = ? AND bucket_key = ?');
  const upsert = db.prepare(`
    INSERT INTO provider_usage (provider_id, bucket_kind, bucket_key, request_count, quota_limit, last_request_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider_id, bucket_kind, bucket_key) DO UPDATE SET
      request_count = provider_usage.request_count + excluded.request_count,
      quota_limit = excluded.quota_limit,
      last_request_at = excluded.last_request_at
  `);
  const useHourly = hasHourlyTable(db);

  const ownTx = !db.isTransaction;
  if (ownTx) db.exec('BEGIN IMMEDIATE');
  try {
    for (const [kind, key, limit] of buckets) {
      if (limit !== null && limit !== undefined) {
        const current = getRow.get(providerId, kind, key)?.request_count || 0;
        const effective = (kind === 'day' && priority === 'background' && reserveRatio > 0)
          ? Math.floor(limit * (1 - Math.max(0, Math.min(0.8, reserveRatio))))
          : limit;
        if (current + cost > effective) {
          if (ownTx) rollBack(db);
          const err = new Error(`Local quota reached for ${providerId} (${current}/${limit} per ${kind === 'minute' ? 'minute' : 'day'}).`);
          err.code = 'PROVIDER_QUOTA_EXCEEDED';
          err.statusCode = 429;
          throw err;
        }
      }
    }
    if (useHourly && spec.hour !== null && spec.hour !== undefined) {
      const hrCur = db.prepare('SELECT request_count FROM provider_hourly_usage WHERE provider_id = ? AND hour_key = ?').get(providerId, hrK)?.request_count || 0;
      if (hrCur + cost > spec.hour) {
        if (ownTx) rollBack(db);
        const err = new Error(`Local quota reached for ${providerId} (${hrCur}/${spec.hour} per hour).`);
        err.code = 'PROVIDER_QUOTA_EXCEEDED';
        err.statusCode = 429;
        throw err;
      }
    }
    for (const [kind, key, limit] of buckets) {
      upsert.run(providerId, kind, key, cost, limit, ts);
    }
    if (useHourly) {
      db.prepare(`
        INSERT INTO provider_hourly_usage (provider_id, hour_key, request_count, quota_limit, last_request_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(provider_id, hour_key) DO UPDATE SET
          request_count = provider_hourly_usage.request_count + excluded.request_count,
          quota_limit = excluded.quota_limit,
          last_request_at = excluded.last_request_at
      `).run(providerId, hrK, cost, spec.hour ?? null, ts);
    }
    if (ownTx) db.exec('COMMIT');
    return { tracked: true, allowed: true, provider_id: providerId, cost };
  } catch (err) {
    if (ownTx) rollBack(db);
    throw err;
  }
}

/** Retourne l'utilisation courante (minute, heure & jour UTC) pour affichage /admin et /donnees. */
export function getProviderUsageSummary(db, { now = new Date(), limits = PROVIDER_QUOTA_LIMITS } = {}) {
  if (!db || !hasUsageTable(db)) return {};
  const minK = minuteKey(now);
  const hrK = hourKey(now);
  const dayK = dayKey(now);
  const rows = db.prepare(`
    SELECT provider_id, bucket_kind, bucket_key, request_count, quota_limit, last_request_at
    FROM provider_usage
    WHERE (bucket_kind = 'minute' AND bucket_key = ?) OR (bucket_kind = 'day' AND bucket_key = ?)
  `).all(minK, dayK);
  const hourlyRows = hasHourlyTable(db)
    ? db.prepare('SELECT provider_id, request_count, last_request_at FROM provider_hourly_usage WHERE hour_key = ?').all(hrK)
    : [];

  const out = {};
  for (const [id, spec] of Object.entries(limits)) {
    out[id] = {
      minute_used: 0, minute_limit: spec.minute ?? null,
      hour_used: 0, hour_limit: spec.hour ?? null,
      day_used: 0, day_limit: spec.day ?? null,
      headroom_pct: 100,
      last_request_at: null,
      note: spec.label,
    };
  }
  for (const row of rows) {
    const entry = (out[row.provider_id] ||= {
      minute_used: 0, minute_limit: limits[row.provider_id]?.minute ?? null,
      hour_used: 0, hour_limit: limits[row.provider_id]?.hour ?? null,
      day_used: 0, day_limit: limits[row.provider_id]?.day ?? null,
      headroom_pct: 100,
      last_request_at: null,
      note: limits[row.provider_id]?.label ?? null,
    });
    if (row.bucket_kind === 'minute') entry.minute_used = row.request_count;
    if (row.bucket_kind === 'day') entry.day_used = row.request_count;
    if (!entry.last_request_at || row.last_request_at > entry.last_request_at) entry.last_request_at = row.last_request_at;
  }
  for (const h of hourlyRows) {
    if (!out[h.provider_id]) continue;
    out[h.provider_id].hour_used = h.request_count;
    if (!out[h.provider_id].last_request_at || h.last_request_at > out[h.provider_id].last_request_at) {
      out[h.provider_id].last_request_at = h.last_request_at;
    }
  }
  for (const entry of Object.values(out)) {
    const pcts = [];
    if (entry.minute_limit) pcts.push(((entry.minute_limit - entry.minute_used) / entry.minute_limit) * 100);
    if (entry.hour_limit) pcts.push(((entry.hour_limit - entry.hour_used) / entry.hour_limit) * 100);
    if (entry.day_limit) pcts.push(((entry.day_limit - entry.day_used) / entry.day_limit) * 100);
    entry.headroom_pct = pcts.length ? Math.max(0, Math.min(100, Number(Math.min(...pcts).toFixed(1)))) : 100;
  }
  return out;
}
