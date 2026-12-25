import { isYetToCome, withoutImpossible } from '../engine/marketQuotes.js';
import { rollBack } from '../db/transaction.js';
/**
 * Moteur de traitement concurrent borné & écritures SQLite par lots (« Hyper-Scale Processing Engine »).
 *
 * Zéro dépendance externe ; isolation stricte par tâche (une source ou un titre en erreur
 * n'interrompt jamais le lot), ordonnancement déterministe et télémétrie de débit réelle.
 */

export function chunkArray(items, chunkSize = 500) {
  const size = Math.max(1, Math.floor(Number(chunkSize) || 500));
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Limiteur de débit lissé (token bucket) par fournisseur afin de saturer les quotas gratuits
 * sans rafales HTTP 429 lors d'exécutions parallèles.
 */
export function createTokenBucket({ ratePerSec = 5, burst = 5 } = {}) {
  const rate = Math.max(0.1, Number(ratePerSec) || 5);
  const cap = Math.max(1, Number(burst) || 5);
  let tokens = cap;
  let lastRefill = Date.now();

  const refill = (now = Date.now()) => {
    const elapsedSec = Math.max(0, (now - lastRefill) / 1000);
    tokens = Math.min(cap, tokens + elapsedSec * rate);
    lastRefill = now;
  };

  return {
    available(now = Date.now()) {
      refill(now);
      return tokens;
    },
    async acquire(cost = 1, { signal = null } = {}) {
      const need = Math.max(0.01, Number(cost) || 1);
      while (true) {
        if (signal?.aborted) throw signal.reason || new Error('Aborted');
        refill();
        if (tokens >= need) {
          tokens -= need;
          return;
        }
        const waitMs = Math.max(5, Math.ceil(((need - tokens) / rate) * 1000));
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, waitMs);
          if (signal) {
            const onAbort = () => {
              clearTimeout(timer);
              reject(signal.reason || new Error('Aborted'));
            };
            signal.addEventListener('abort', onAbort, { once: true });
          }
        });
      }
    },
  };
}

/**
 * Exécute un lot de tâches avec concurrence bornée, isolation d'erreur et ordre déterministe.
 */
export async function runBoundedPool(items, worker, {
  concurrency = 6,
  signal = null,
  onItem = null,
} = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return {
      results: [],
      stats: {
        total: 0,
        succeeded: 0,
        failed: 0,
        concurrency: Math.max(1, Math.floor(Number(concurrency) || 1)),
        peak_concurrency: 0,
        elapsed_ms: 0,
        items_per_sec: 0,
      },
    };
  }
  const limit = Math.max(1, Math.min(list.length, Math.floor(Number(concurrency) || 6)));
  const results = new Array(list.length);
  let nextIdx = 0;
  let active = 0;
  let peak = 0;
  let succeeded = 0;
  let failed = 0;
  const startedAt = Date.now();

  const runner = async () => {
    while (true) {
      if (signal?.aborted) break;
      const idx = nextIdx++;
      if (idx >= list.length) break;
      active += 1;
      if (active > peak) peak = active;
      try {
        const value = await worker(list[idx], idx);
        results[idx] = { ok: true, index: idx, item: list[idx], value };
        succeeded += 1;
        if (onItem) await onItem(results[idx], idx);
      } catch (err) {
        results[idx] = { ok: false, index: idx, item: list[idx], error: err instanceof Error ? err.message : String(err) };
        failed += 1;
        if (onItem) await onItem(results[idx], idx);
      } finally {
        active -= 1;
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runner()));
  const elapsedMs = Math.max(1, Date.now() - startedAt);
  const done = succeeded + failed;
  return {
    results,
    stats: {
      total: list.length,
      succeeded,
      failed,
      concurrency: limit,
      peak_concurrency: peak,
      elapsed_ms: elapsedMs,
      items_per_sec: Number(((done / elapsedMs) * 1000).toFixed(2)),
    },
  };
}

/**
 * Ordonnanceur parallèle par domaine/fournisseur : lance tous les fournisseurs distincts
 * simultanément tout en plafonnant la concurrence par hôte et globale.
 */
export async function runParallelByProvider(tasks, {
  globalConcurrency = 10,
  perProviderConcurrency = 2,
  signal = null,
} = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  const gCap = Math.max(1, Math.floor(Number(globalConcurrency) || 10));
  const pCap = Math.max(1, Math.floor(Number(perProviderConcurrency) || 2));
  const pending = list.map((t, index) => ({ ...t, index }));
  const results = new Array(list.length);
  const activeByProvider = new Map();
  let activeTotal = 0;
  let peakTotal = 0;
  let succeeded = 0;
  let failed = 0;
  const startedAt = Date.now();

  await new Promise((resolve) => {
    const pump = () => {
      if (signal?.aborted && activeTotal === 0) return resolve();
      if (!pending.length && activeTotal === 0) return resolve();

      while (!signal?.aborted && activeTotal < gCap && pending.length > 0) {
        const idx = pending.findIndex((t) => (activeByProvider.get(t.providerId || 'default') || 0) < pCap);
        if (idx === -1) break;
        const [task] = pending.splice(idx, 1);
        const pid = task.providerId || 'default';
        activeTotal += 1;
        activeByProvider.set(pid, (activeByProvider.get(pid) || 0) + 1);
        if (activeTotal > peakTotal) peakTotal = activeTotal;

        Promise.resolve()
          .then(() => task.run())
          .then((value) => {
            results[task.index] = { ok: true, id: task.id || pid, providerId: pid, value };
            succeeded += 1;
          })
          .catch((err) => {
            results[task.index] = { ok: false, id: task.id || pid, providerId: pid, error: err instanceof Error ? err.message : String(err) };
            failed += 1;
          })
          .finally(() => {
            activeTotal -= 1;
            activeByProvider.set(pid, Math.max(0, (activeByProvider.get(pid) || 1) - 1));
            pump();
          });
      }
    };
    pump();
  });

  const elapsedMs = Math.max(1, Date.now() - startedAt);
  return {
    results,
    stats: {
      total: list.length,
      succeeded,
      failed,
      global_concurrency: gCap,
      per_provider_concurrency: pCap,
      peak_concurrency: peakTotal,
      elapsed_ms: elapsedMs,
      tasks_per_sec: Number((((succeeded + failed) / elapsedMs) * 1000).toFixed(2)),
    },
  };
}

/** An absent or empty value is not zero. */
const givenNumber = (value) => (value === null || value === undefined || (typeof value === 'string' && !value.trim()) ? NaN : Number(value));

/**
 * Insertion/upsert SQLite par lots transactionnels (500 lignes/tx) pour `quotes_daily`.
 * ~50× plus rapide qu'une écriture autocommit ligne à ligne. An attested close stays: these rows are not attested, and replacing it would leave its attestation on another price.
 */
export function bulkUpsertQuotes(db, rows, { defaultTicker = null, chunkSize = 500, now = new Date() } = {}) {
  if (!db || !Array.isArray(rows) || !rows.length) return { written: 0, from: null, to: null, batches: 0, elapsed_ms: 0 };
  const startedAt = Date.now();
  const ts = now.toISOString();
  const stmt = db.prepare(`
    INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(ticker, date) DO UPDATE SET
      open = COALESCE(excluded.open, quotes_daily.open),
      high = COALESCE(excluded.high, quotes_daily.high),
      low = COALESCE(excluded.low, quotes_daily.low),
      close = excluded.close,
      volume = COALESCE(excluded.volume, quotes_daily.volume),
      adj_close = COALESCE(excluded.adj_close, quotes_daily.adj_close),
      source = excluded.source,
      updated = excluded.updated
    WHERE quotes_daily.close_verified_at IS NULL
  `);

  // Une date reçue deux fois ne compte que pour une ligne.
  const stored = new Set();
  const kept = new Set();
  let from = null;
  let to = null;
  let batches = 0;
  const chunks = chunkArray(rows, chunkSize);
  for (const chunk of chunks) {
    const ownTx = !db.isTransaction;
    if (ownTx) db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of chunk) {
        const ticker = (r?.ticker || defaultTicker || '').toUpperCase();
        const close = givenNumber(r?.close);
        if (!ticker || !r?.date || isYetToCome(r.date, now) || !Number.isFinite(close) || close <= 0) continue;
        const { open, high, low, volume, adj_close: adjusted } = withoutImpossible(r);
        const { changes } = stmt.run(
          `q_${ticker}_${r.date}`,
          ticker,
          r.date,
          open,
          high,
          low,
          close,
          volume,
          adjusted,
          r.source || 'bulk',
          ts,
          ts,
        );
        (changes ? stored : kept).add(`${ticker}|${r.date}`);
        if (!from || r.date < from) from = r.date;
        if (!to || r.date > to) to = r.date;
      }
      if (ownTx) db.exec('COMMIT');
      batches += 1;
    } catch (err) {
      if (ownTx) rollBack(db);
      throw err;
    }
  }
  return { written: stored.size, kept: kept.size, usable: stored.size + kept.size, from, to, batches, elapsed_ms: Math.max(0, Date.now() - startedAt) };
}

/**
 * Insertion/upsert SQLite par lots transactionnels (500 lignes/tx) pour `macro_signals`.
 */
export function bulkUpsertMacroSignals(db, rows, { chunkSize = 500, now = new Date() } = {}) {
  if (!db || !Array.isArray(rows) || !rows.length) return { written: 0, batches: 0, elapsed_ms: 0 };
  const startedAt = Date.now();
  const ts = now.toISOString();
  const stmt = db.prepare(`
    INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      value = excluded.value,
      unit = excluded.unit,
      period = excluded.period,
      direction = excluded.direction,
      severity = excluded.severity,
      source = excluded.source,
      updated = excluded.updated
  `);

  let written = 0;
  let batches = 0;
  for (const chunk of chunkArray(rows, chunkSize)) {
    const ownTx = !db.isTransaction;
    if (ownTx) db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of chunk) {
        if (!r?.id || r.value === null || r.value === undefined || (typeof r.value === 'string' && !r.value.trim()) || !Number.isFinite(Number(r.value)) || !r?.period) continue;
        stmt.run(
          r.id,
          r.theme || 'Macro',
          r.indicator || r.id,
          Number(r.value),
          r.unit || '',
          String(r.period),
          Number.isFinite(Number(r.direction)) ? Number(r.direction) : 0,
          Number.isInteger(Number(r.impact_duration_days)) ? Number(r.impact_duration_days) : 30,
          Number.isFinite(Number(r.severity)) ? Number(r.severity) : 0.4,
          typeof r.sectors_json === 'string' ? r.sectors_json : JSON.stringify(r.sectors || []),
          r.source || 'bulk',
          ts,
          ts,
        );
        written += 1;
      }
      if (ownTx) db.exec('COMMIT');
      batches += 1;
    } catch (err) {
      if (ownTx) rollBack(db);
      throw err;
    }
  }
  return { written, batches, elapsed_ms: Math.max(0, Date.now() - startedAt) };
}
