import crypto from 'node:crypto';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { computeReliabilityScore, getProviderMetricsMap } from './providerMetrics.js';
import { getProviderQuotaHeadroom } from './providerQuota.js';

/**
 * Routeur intelligent multi-sources & moteur de consensus de cours (migration 026).
 *
 * Résout 4 problèmes critiques des données gratuites :
 * 1. Choisir dynamiquement la meilleure source selon fiabilité mesurée, latence,
 *    état du circuit breaker et marge de quota restante.
 * 2. Détecter anomalies (outliers, splits non ajustés, facteurs 100× GBp/GBP,
 *    devises incohérentes, cours périmés).
 * 3. Pondérer le consensus par fiabilité mesurée des sources (médiane pondérée).
 * 4. Conserver la provenance point-in-time brute (`quote_observations`) et la synthèse
 *    de confiance (`quote_consensus`) pour l'algorithme et l'interface.
 */
export const SOURCE_TO_PROVIDER = Object.freeze({
  quotes_primary: 'stooq',
  quotes_fallback: 'yahoo_chart',
  quotes_fmp: 'fmp',
  quotes_tiingo: 'tiingo',
  quotes_eodhd: 'eodhd',
  quotes_twelve_data: 'twelve_data',
  quotes_finnhub: 'finnhub',
  quotes_alpha_vantage: 'alpha_vantage',
  quotes_polygon: 'polygon_io',
});

const SCALE_FACTORS = Object.freeze([2, 3, 4, 5, 10, 20, 50, 100]);

/**
 * Repère un ratio proche d'un split classique (2:1, 3:1, 4:1, 5:1, 10:1) ou d'un
 * écart d'unité monétaire (100× GBp vs GBP / ZAc vs ZAR). Retourne null sinon.
 */
export function detectScaleRatioHint(value, reference, { tolerance = 0.08 } = {}) {
  const a = Number(value);
  const b = Number(reference);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
  const ratio = a >= b ? a / b : b / a;
  const dir = a >= b ? 'x' : '1/';
  for (const factor of SCALE_FACTORS) {
    if (Math.abs(ratio - factor) / factor <= tolerance) {
      return dir === 'x' ? `${factor}x` : `1/${factor}`;
    }
  }
  return null;
}

function hasTable(db, name) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function weightedMedian(entries) {
  const cleaned = entries
    .map((e) => ({ value: Number(e.value), weight: Math.max(0.05, Number(e.weight) || 1) }))
    .filter((e) => Number.isFinite(e.value))
    .sort((a, b) => a.value - b.value);
  if (!cleaned.length) return null;
  const totalWeight = cleaned.reduce((s, e) => s + e.weight, 0);
  const half = totalWeight / 2;
  let acc = 0;
  for (let i = 0; i < cleaned.length; i++) {
    acc += cleaned[i].weight;
    if (Math.abs(acc - half) <= 1e-12 && i + 1 < cleaned.length) {
      return (cleaned[i].value + cleaned[i + 1].value) / 2;
    }
    if (acc > half) return cleaned[i].value;
  }
  return cleaned.at(-1).value;
}

/**
 * Classe les sources cours par score composite (fiabilité mesurée + marge de quota),
 * tout en écartant les circuits OPEN et les quotas réservés.
 */
export function rankQuoteSources(candidates, {
  db = null,
  breakers = {},
  priority = 'background',
  reserveRatio = 0.2,
  minSamples = 5,
  now = new Date(),
} = {}) {
  const metrics = db ? getProviderMetricsMap(db) : {};
  const scored = candidates.map((srcName, originalIndex) => {
    const providerId = SOURCE_TO_PROVIDER[srcName] || srcName;
    const breakerState = breakers[srcName]?.status?.().state || 'CLOSED';
    const headroom = db ? getProviderQuotaHeadroom(db, providerId, { reserveRatio, priority, now }) : { allowed: true, headroom_pct: 100 };
    const reliability = computeReliabilityScore(metrics[providerId], {
      quotaHeadroomPct: headroom.headroom_pct,
      breakerState,
      now,
    });
    // Anti-battement : exige `minSamples` appels mesurés avant de rétrograder une source prioritaire.
    const hasTelemetry = (metrics[providerId]?.requests_total || 0) >= minSamples;
    const skippedReason = breakerState === 'OPEN'
      ? 'breaker_open'
      : headroom.allowed ? null : (headroom.reserved_blocked ? 'quota_reserved' : 'quota_exhausted');
    return {
      source: srcName,
      provider_id: providerId,
      score: reliability.score,
      weight: Number(Math.max(0.25, reliability.score / 100).toFixed(3)),
      breaker_state: breakerState,
      skipped_reason: skippedReason,
      allowed: skippedReason === null,
      has_telemetry: hasTelemetry,
      originalIndex,
    };
  });

  return scored
    .filter((entry) => entry.allowed)
    .sort((a, b) => {
      if (a.has_telemetry || b.has_telemetry) {
        if (b.score !== a.score) return b.score - a.score;
      }
      return a.originalIndex - b.originalIndex;
    });
}

/**
 * Calcule un consensus robuste multi-sources (médiane pondérée par fiabilité lorsque
 * `sourceWeights` est fourni) et détecte devises incohérentes, valeurs aberrantes,
 * facteurs de split/unité et cours périmés.
 */
export function computeQuoteConsensus(observations, {
  outlierBps = 200,
  maxStaleDays = 5,
  sourceWeights = null,
  today = new Date().toISOString().slice(0, 10),
} = {}) {
  const normalized = [];
  const rejected = [];

  for (const obs of observations || []) {
    const close = Number(obs?.close);
    const date = String(obs?.date || obs?.quote_date || '');
    if (!Number.isFinite(close) || close <= 0 || !isValidCivilDate(date) || date > today) {
      rejected.push({ ...obs, anomaly_flag: 'invalid', deviation_bps: null });
      continue;
    }
    normalized.push({ ...obs, date, close });
  }

  if (!normalized.length) return null;

  const latestDate = normalized.reduce((max, o) => (o.date > max ? o.date : max), normalized[0].date);
  const latestMs = Date.parse(`${latestDate}T00:00:00Z`);

  const fresh = [];
  const stale = [];
  for (const o of normalized) {
    const ageDays = Math.round((latestMs - Date.parse(`${o.date}T00:00:00Z`)) / 86_400_000);
    if (ageDays > maxStaleDays) {
      stale.push({ ...o, anomaly_flag: 'stale', deviation_bps: null });
    } else {
      fresh.push(o);
    }
  }

  const onLatest = fresh.filter((o) => o.date === latestDate);
  let pool = onLatest.length ? onLatest : fresh;

  // Garde-fou devise : ne jamais calculer une médiane entre GBX (pence) et GBP (livres) ou USD et EUR.
  const currencyCounts = new Map();
  for (const o of pool) {
    const ccy = typeof o.currency === 'string' && o.currency.trim() ? o.currency.trim().toUpperCase() : null;
    if (ccy) currencyCounts.set(ccy, (currencyCounts.get(ccy) || 0) + 1);
  }
  const currencyMismatchList = [];
  let currencyTie = false;
  let dominantCurrency = null;
  if (currencyCounts.size > 1) {
    const rankedCcy = [...currencyCounts.entries()].sort((a, b) => b[1] - a[1]);
    if (rankedCcy[0][1] > rankedCcy[1][1]) {
      dominantCurrency = rankedCcy[0][0];
      const nextPool = [];
      for (const o of pool) {
        const ccy = typeof o.currency === 'string' && o.currency.trim() ? o.currency.trim().toUpperCase() : null;
        if (!ccy || ccy === dominantCurrency) nextPool.push(o);
        else currencyMismatchList.push({ ...o, anomaly_flag: 'currency_mismatch', deviation_bps: null });
      }
      if (nextPool.length) pool = nextPool;
    } else {
      currencyTie = true;
    }
  } else if (currencyCounts.size === 1) {
    dominantCurrency = [...currencyCounts.keys()][0];
  }

  const weightFor = (o) => {
    const pid = o.provider_id || SOURCE_TO_PROVIDER[o.source_name] || o.source_name || 'unknown';
    if (sourceWeights && Number.isFinite(Number(sourceWeights[pid]))) {
      return Math.max(0.1, Number(sourceWeights[pid]));
    }
    return 1;
  };

  const rawMedian = median(pool.map((o) => o.close));

  const valid = [];
  const outliers = [];
  for (const o of pool) {
    const devBps = rawMedian > 0 ? Math.abs((o.close - rawMedian) / rawMedian) * 10_000 : 0;
    const roundedDev = Number(devBps.toFixed(1));
    if (currencyTie) {
      outliers.push({
        ...o,
        anomaly_flag: 'currency_mismatch',
        deviation_bps: roundedDev,
        scale_hint: detectScaleRatioHint(o.close, rawMedian),
      });
    } else if (pool.length >= 2 && devBps > outlierBps) {
      outliers.push({
        ...o,
        anomaly_flag: 'outlier',
        deviation_bps: roundedDev,
        scale_hint: detectScaleRatioHint(o.close, rawMedian),
      });
    } else {
      valid.push({ ...o, anomaly_flag: null, deviation_bps: roundedDev });
    }
  }

  const effective = valid.length ? valid : pool;
  const consensusRaw = sourceWeights
    ? weightedMedian(effective.map((o) => ({ value: o.close, weight: weightFor(o) })))
    : median(effective.map((o) => o.close));
  const consensusClose = Number(consensusRaw.toFixed(6));
  const minC = Math.min(...pool.map((o) => o.close));
  const maxC = Math.max(...pool.map((o) => o.close));
  const spreadBps = consensusClose > 0 ? Number((((maxC - minC) / consensusClose) * 10_000).toFixed(1)) : 0;

  let status;
  if (currencyTie) status = 'disputed';
  else if (valid.length >= 2) status = 'consensus';
  else if (pool.length >= 2 && outliers.length >= 1) status = 'disputed';
  else if (pool.length === 2 && spreadBps > outlierBps) status = 'disputed';
  else status = 'single_source';

  const baseConf = status === 'consensus'
    ? Math.min(1, 0.72 + Math.min(valid.length - 1, 3) * 0.08 - Math.min(spreadBps / 1000, 0.2))
    : status === 'disputed' ? 0.35 : 0.65;
  const confidence = Number(Math.max(0.1, Math.min(1, baseConf)).toFixed(3));

  const annotated = [
    ...valid,
    ...outliers,
    ...currencyMismatchList,
    ...fresh.filter((o) => !pool.includes(o) && !currencyMismatchList.some((m) => m.close === o.close && m.date === o.date && (m.provider_id || m.source_name) === (o.provider_id || o.source_name))).map((o) => ({ ...o, anomaly_flag: 'stale', deviation_bps: null })),
    ...stale,
    ...rejected,
  ];

  const best = [...effective].sort((a, b) => Math.abs(a.close - consensusClose) - Math.abs(b.close - consensusClose))[0];
  const scaleHints = outliers.filter((o) => o.scale_hint).map((o) => ({ provider_id: o.provider_id || o.source_name || 'unknown', hint: o.scale_hint }));

  return {
    quote_date: latestDate,
    consensus_close: consensusClose,
    open: best?.open ?? null,
    high: best?.high ?? null,
    low: best?.low ?? null,
    volume: best?.volume ?? null,
    currency: dominantCurrency || best?.currency || null,
    currency_mismatch: currencyTie || currencyMismatchList.length > 0,
    weighted: Boolean(sourceWeights),
    scale_hints: scaleHints,
    spread_bps: spreadBps,
    providers_count: normalized.length,
    valid_count: valid.length,
    outliers_count: outliers.length + currencyMismatchList.length,
    confidence,
    status,
    contributing: effective.map((o) => ({
      provider_id: o.provider_id || SOURCE_TO_PROVIDER[o.source_name] || o.source_name || 'unknown',
      source_name: o.source_name || o.source || 'unknown',
      close: o.close,
      date: o.date,
      deviation_bps: o.deviation_bps ?? 0,
      weight: weightFor(o),
    })),
    observations: annotated,
  };
}

export function persistQuoteConsensusResult(db, ticker, consensus, { now = new Date() } = {}) {
  if (!db || !consensus || !hasTable(db, 'quote_observations') || !hasTable(db, 'quote_consensus')) return;
  const ts = now.toISOString();
  const insObs = db.prepare(`
    INSERT INTO quote_observations (
      id, ticker, quote_date, provider_id, source_name, close, open, high, low,
      volume, currency, latency_ms, anomaly_flag, deviation_bps, retrieved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const obs of consensus.observations || []) {
    if (!Number.isFinite(obs.close) || obs.close <= 0 || !isValidCivilDate(obs.date)) continue;
    const providerId = obs.provider_id || SOURCE_TO_PROVIDER[obs.source_name] || obs.source_name || 'unknown';
    const id = `qobs_${crypto.randomBytes(8).toString('hex')}`;
    insObs.run(
      id, ticker, obs.date, providerId, obs.source_name || obs.source || providerId,
      obs.close, obs.open ?? null, obs.high ?? null, obs.low ?? null,
      Number.isFinite(obs.volume) ? Math.round(obs.volume) : null,
      obs.currency || null,
      Number.isFinite(obs.latency_ms) ? Math.round(obs.latency_ms) : null,
      obs.anomaly_flag || null,
      Number.isFinite(obs.deviation_bps) ? obs.deviation_bps : null,
      ts,
    );
  }

  db.prepare(`
    INSERT INTO quote_consensus (
      ticker, quote_date, consensus_close, spread_bps, providers_count, valid_count,
      outliers_count, confidence, contributing_json, status, computed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticker, quote_date) DO UPDATE SET
      consensus_close = excluded.consensus_close,
      spread_bps = excluded.spread_bps,
      providers_count = excluded.providers_count,
      valid_count = excluded.valid_count,
      outliers_count = excluded.outliers_count,
      confidence = excluded.confidence,
      contributing_json = excluded.contributing_json,
      status = excluded.status,
      computed_at = excluded.computed_at
  `).run(
    ticker, consensus.quote_date, consensus.consensus_close, consensus.spread_bps,
    consensus.providers_count, consensus.valid_count, consensus.outliers_count,
    consensus.confidence, JSON.stringify(consensus.contributing), consensus.status, ts,
  );
}

export function listQuoteConsensus(db, { ticker = null, limit = 50 } = {}) {
  if (!db || !hasTable(db, 'quote_consensus')) return [];
  const cap = Math.max(1, Math.min(200, Number(limit) || 50));
  const rows = ticker
    ? db.prepare('SELECT * FROM quote_consensus WHERE ticker = ? ORDER BY quote_date DESC LIMIT ?').all(String(ticker).toUpperCase(), cap)
    : db.prepare('SELECT * FROM quote_consensus ORDER BY computed_at DESC, ticker ASC LIMIT ?').all(cap);
  return rows.map((r) => ({
    ...r,
    contributing: (() => { try { return JSON.parse(r.contributing_json || '[]'); } catch { return []; } })(),
    contributing_json: undefined,
  }));
}

export function listQuoteObservations(db, { ticker = null, providerId = null, limit = 100 } = {}) {
  if (!db || !hasTable(db, 'quote_observations')) return [];
  const cap = Math.max(1, Math.min(500, Number(limit) || 100));
  const clauses = [];
  const params = [];
  if (ticker) { clauses.push('ticker = ?'); params.push(String(ticker).toUpperCase()); }
  if (providerId) { clauses.push('provider_id = ?'); params.push(String(providerId)); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM quote_observations ${where} ORDER BY retrieved_at DESC LIMIT ?`).all(...params, cap);
}

/** Purge les observations brutes anciennes tout en préservant l'historique `quote_consensus`. */
export function pruneQuoteObservations(db, { maxAgeDays = 90, now = new Date() } = {}) {
  if (!db || !hasTable(db, 'quote_observations')) return 0;
  const safeDays = Math.max(1, Math.min(3650, Number.isFinite(maxAgeDays) ? maxAgeDays : 90));
  const cutoff = new Date(now.getTime() - safeDays * 86_400_000).toISOString();
  return db.prepare('DELETE FROM quote_observations WHERE retrieved_at < ?').run(cutoff).changes || 0;
}
