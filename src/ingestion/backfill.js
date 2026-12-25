import { contradictsItsSession } from '../engine/marketQuotes.js';
import { persistRegulatoryFilings } from './amfBdif.js';
import { getProviderUsageSummary } from './providerQuota.js';
import { pruneHttpCache } from './httpCache.js';
import { pruneQuoteObservations } from './quoteRouter.js';
import { buildDataDiagnostics } from './dataDiagnostics.js';
import { runBoundedPool, bulkUpsertQuotes } from './batchPool.js';
import { quotedInSubunit } from './currencyUnits.js';
import { dropPhantomHolidayBars } from './quoteHistory.js';
import { measureRestatement } from './restatement.js';

/**
 * Orchestrateur de backfill historique live haute capacité (Wave 6).
 *
 * Principes :
 * - Aucune donnée fabriquée : si ENABLE_LIVE_FETCH=false, renvoie `status: 'live_disabled'`.
 * - Exécution concurrente bornée (`runBoundedPool`) par titre ET en parallèle sur toutes
 *   les sources macroéconomiques / réglementaires indépendantes.
 * - Upserts SQLite transactionnels par lots (`bulkUpsertQuotes`, 500 lignes/tx).
 * - Télémétrie réelle de débit (`throughput.elapsed_ms`, `rows_per_sec`, `concurrency`).
 */
export const BACKFILL_SECTIONS = Object.freeze([
  'quotes',
  'dividends',
  'earnings',
  'macro',
  'news',
  'amf',
  'political',
]);

/** Bars of a provider that can be stored: no copy of the day before on a holiday, no close that its own session contradicts, and never a price whose unit is not known. */
function usableBars(ticker, answer) {
  if (!Array.isArray(answer)) return [];
  // London, Johannesburg, Tel Aviv: without a currency, pence and pounds cannot be told apart.
  return dropPhantomHolidayBars(answer.filter((row) => !contradictsItsSession(row) && (row.currency || !quotedInSubunit(ticker))), ticker).bars;
}

/** Choisit la fenêtre Yahoo minimale nécessaire selon la dernière date stockée en base. */
export function selectIncrementalRange(latestDate, now = new Date()) {
  if (!latestDate || !/^\d{4}-\d{2}-\d{2}$/.test(latestDate)) return '5y';
  const ageDays = Math.floor((now.getTime() - Date.parse(`${latestDate}T00:00:00Z`)) / 86_400_000);
  if (ageDays <= 20) return '1mo';
  if (ageDays <= 75) return '3mo';
  if (ageDays <= 165) return '6mo';
  if (ageDays <= 340) return '1y';
  if (ageDays <= 700) return '2y';
  return '5y';
}

export async function runLiveBackfill({
  db,
  ingestion,
  config,
  tickers = null,
  sections = BACKFILL_SECTIONS,
  range = '5y',
  incremental = false,
  concurrency = null,
  dryRun = false,
  logger = null,
} = {}) {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const activeSections = sections.filter((s) => BACKFILL_SECTIONS.includes(s));
  const effConcurrency = Math.max(1, Math.min(16, Number(concurrency ?? config?.backfillConcurrency ?? 4) || 4));

  if (!config?.enableLiveFetch && !dryRun) {
    return {
      status: 'live_disabled',
      message: 'ENABLE_LIVE_FETCH=false: no network call made. Set ENABLE_LIVE_FETCH=true in .env to populate the database with real data.',
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      sections: activeSections,
      sources: {},
      totals: { written: 0, errors: 0 },
      throughput: { elapsed_ms: 0, rows_per_sec: 0, concurrency: effConcurrency, peak_concurrency: 0 },
      usage: getProviderUsageSummary(db),
    };
  }

  const targetTickers = Array.isArray(tickers) && tickers.length
    ? tickers.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
    : db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((r) => r.ticker);

  if (dryRun) {
    return {
      status: 'dry_run',
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      enable_live_fetch: Boolean(config?.enableLiveFetch),
      enable_political_fetch: Boolean(config?.enablePoliticalFetch),
      sec_contact_configured: Boolean(config?.secContactEmail),
      concurrency: effConcurrency,
      tickers: targetTickers,
      sections: activeSections,
      sources: {},
      totals: { written: 0, errors: 0 },
      throughput: { elapsed_ms: 0, rows_per_sec: 0, concurrency: effConcurrency, peak_concurrency: 0 },
      usage: getProviderUsageSummary(db),
    };
  }

  const sources = {};
  let totalWritten = 0;
  let totalErrors = 0;
  let peakConcurrency = 1;
  const record = (name, entry) => {
    sources[name] = entry;
    totalWritten += Number(entry.written || 0);
    if (entry.status === 'error') totalErrors += 1;
  };
  const safeErr = (err) => String(err?.message || 'Unknown error').slice(0, 180);

  // 1. Historique OHLCV concurrent borné + bulk upsert SQLite (500 lignes/tx)
  if (activeSections.includes('quotes')) {
    let written = 0;
    const perTicker = {};
    const maxDateStmt = db.prepare("SELECT MAX(date) AS max_date FROM quotes_daily WHERE ticker = ? AND source NOT LIKE 'seed:%'");
    const knownStmt = db.prepare('SELECT 1 FROM companies WHERE ticker = ?');
    const poolRes = await runBoundedPool(targetTickers, async (ticker) => {
      // Sans société en base, aucun cours ne peut être enregistré : inutile de consommer un quota.
      if (!knownStmt.get(ticker)) return { ticker, ok: false, provider: null, range: null, written: 0, error: 'unknown_ticker' };
      const latestReal = incremental ? maxDateStmt.get(ticker)?.max_date : null;
      const effectiveRange = incremental ? selectIncrementalRange(latestReal) : range;
      const providers = [
        ['history_tiingo', (t) => ingestion.adapters.history_tiingo?.(t, incremental && latestReal ? latestReal : '2016-01-01')],
        ['history_yahoo', (t) => ingestion.adapters.history_yahoo?.(t, effectiveRange)],
        ['history_twelve_data', (t) => ingestion.adapters.history_twelve_data?.(t, incremental && latestReal ? 180 : 1500)],
        ['history_eodhd', (t) => ingestion.adapters.history_eodhd?.(t, incremental && latestReal ? latestReal : undefined)],
        ['history_alpha_vantage', (t) => ingestion.adapters.history_alpha_vantage?.(t)],
      ];
      let otherBasis = false;
      for (const [name, run] of providers) {
        if (typeof ingestion.adapters[name] !== 'function') continue;
        if (ingestion.configuredSources?.[name] === false) continue;
        try {
          const answer = await run(ticker);
          const rows = usableBars(ticker, answer);
          // Prices before and after a split do not mix: another source may do, and the collection of the evening replaces the whole history when it is the stored one that is old.
          if (measureRestatement(db, ticker, rows)) {
            otherBasis = true;
            logger?.warn?.(`Price backfill (${name}) for ${ticker}: not on the same basis as the stored history, left out`, { job: 'backfill' });
          } else if (rows.length) {
            const bulk = bulkUpsertQuotes(db, rows, { defaultTicker: ticker });
            // Réponse sans aucune ligne exploitable : la source suivante est essayée.
            if (bulk.usable) return { ticker, ok: true, provider: name, range: effectiveRange, written: bulk.written, kept: bulk.kept, from: bulk.from, to: bulk.to };
          }
        } catch (err) {
          logger?.warn?.(`Price backfill (${name}) failed for ${ticker}`, { job: 'backfill', context: { error: safeErr(err) } });
        }
      }
      return { ticker, ok: false, provider: null, range: effectiveRange, written: 0, error: otherBasis ? 'other_price_basis' : 'unavailable' };
    }, { concurrency: effConcurrency });

    peakConcurrency = Math.max(peakConcurrency, poolRes.stats.peak_concurrency);
    for (const r of poolRes.results) {
      const v = r.value || { ticker: r.item, provider: null, written: 0, error: r.error };
      written += v.written || 0;
      perTicker[v.ticker] = v;
    }
    const failed = Object.values(perTicker).filter((v) => !v.provider).length;
    record('quotes', {
      status: failed === targetTickers.length && targetTickers.length > 0 ? 'error' : (failed > 0 ? 'partial' : 'ok'),
      written,
      failed_tickers: failed,
      pool_stats: poolRes.stats,
      tickers: perTicker,
    });
  }

  // 2. Dividendes
  if (activeSections.includes('dividends')) {
    try {
      const res = await ingestion.fetchDividends();
      const written = ingestion.persistDividends(res.items || []);
      record('dividends', { status: res.degraded ? 'partial' : 'ok', written, sources_down: res.sourcesDown || [] });
    } catch (err) {
      record('dividends', { status: 'error', written: 0, error: safeErr(err) });
    }
  }

  // 3. Résultats trimestriels & annuels (SEC XBRL en pool borné + flux/FMP)
  if (activeSections.includes('earnings')) {
    let written = 0;
    const secFailed = [];
    if (config.secContactEmail && typeof ingestion.adapters.sec_companyfacts === 'function') {
      const usTickers = targetTickers.filter((t) => !t.includes('.'));
      const secPool = await runBoundedPool(usTickers, async (ticker) => {
        const rows = await ingestion.adapters.sec_companyfacts(ticker);
        return ingestion.persistEarnings(rows || []);
      }, { concurrency: Math.min(3, effConcurrency) });
      for (const r of secPool.results) {
        if (r.ok) written += r.value || 0;
        else secFailed.push(r.item);
      }
      record('sec_companyfacts', {
        status: secFailed.length && written === 0 ? 'error' : (secFailed.length ? 'partial' : 'ok'),
        written,
        failed_tickers: secFailed,
      });
    } else {
      record('sec_companyfacts', { status: 'skipped', written: 0, reason: 'SEC_CONTACT_EMAIL not set' });
    }
    try {
      const res = await ingestion.fetchEarnings();
      const feedWritten = ingestion.persistEarnings(res.items || []);
      record('earnings_feed', { status: res.degraded ? 'partial' : 'ok', written: feedWritten, sources_down: res.sourcesDown || [] });
    } catch (err) {
      record('earnings_feed', { status: 'error', written: 0, error: safeErr(err) });
    }
  }

  // 4. Macro — exécution simultanée de TOUS les fournisseurs indépendants (Frankfurter, BCE, UST, FRED, Eurostat, Global, EIA)
  if (activeSections.includes('macro')) {
    const macroTasks = [];
    const runMacro = (name, fn, mapResult) => {
      macroTasks.push((async () => {
        try {
          const out = await fn();
          record(name, mapResult(out));
        } catch (err) {
          record(name, { status: 'error', written: 0, error: safeErr(err) });
        }
      })());
    };
    runMacro('macro_frankfurter', () => ingestion.fetchMacro(), (fx) => ({
      status: fx.disabled ? 'disabled' : (fx.degraded ? 'error' : 'ok'),
      written: (fx.items || []).length,
    }));
    if (typeof ingestion.fetchEcbMacro === 'function') {
      runMacro('macro_ecb', () => ingestion.fetchEcbMacro(), (ecb) => ({
        status: ecb.disabled ? 'disabled' : (ecb.degraded ? 'partial' : 'ok'),
        written: ecb.written || (ecb.items || []).length,
        sources_down: ecb.sourcesDown || [],
      }));
    }
    if (typeof ingestion.fetchUsTreasuryMacro === 'function') {
      runMacro('macro_us_treasury', () => ingestion.fetchUsTreasuryMacro(), (ust) => ({
        status: ust.disabled ? 'disabled' : (ust.degraded ? 'error' : 'ok'),
        written: ust.written || 0,
      }));
    }
    if (typeof ingestion.fetchFredMacro === 'function') {
      runMacro('macro_fred', () => ingestion.fetchFredMacro(), (fred) => ({
        status: fred.disabled ? 'disabled' : (fred.degraded ? 'partial' : 'ok'),
        written: fred.written || 0,
        sources_down: fred.sourcesDown || [],
      }));
    }
    if (typeof ingestion.fetchEurostatMacro === 'function') {
      runMacro('macro_eurostat', () => ingestion.fetchEurostatMacro(), (est) => ({
        status: est.disabled ? 'disabled' : (est.degraded ? 'partial' : 'ok'),
        written: est.written || 0,
        sources_down: est.sourcesDown || [],
      }));
    }
    if (typeof ingestion.fetchGlobalMacro === 'function') {
      runMacro('macro_global', () => ingestion.fetchGlobalMacro(), (glb) => ({
        status: glb.disabled ? 'disabled' : (glb.degraded ? 'partial' : 'ok'),
        written: glb.written || 0,
        sources_down: glb.sourcesDown || [],
      }));
    }
    if (typeof ingestion.fetchEnergyMacro === 'function') {
      runMacro('macro_eia', () => ingestion.fetchEnergyMacro(), (eia) => ({
        status: eia.disabled ? 'disabled' : (eia.degraded ? 'partial' : 'ok'),
        written: eia.written || 0,
        sources_down: eia.sourcesDown || [],
      }));
    }
    peakConcurrency = Math.max(peakConcurrency, macroTasks.length);
    await Promise.allSettled(macroTasks);
  }

  // 5..7 Actualités, AMF BDIF & déclarations politiques en parallèle
  const auxTasks = [];
  if (activeSections.includes('news')) {
    auxTasks.push((async () => {
      try {
        const news = await ingestion.fetchNews();
        const written = ingestion.persistNews(news.items || []);
        record('news', { status: news.degraded ? 'partial' : 'ok', written, sources_down: news.sourcesDown || [] });
      } catch (err) {
        record('news', { status: 'error', written: 0, error: safeErr(err) });
      }
    })());
  }
  if (activeSections.includes('amf') && typeof ingestion.fetchAmfBdif === 'function') {
    auxTasks.push((async () => {
      try {
        const amf = await ingestion.fetchAmfBdif();
        const written = amf.written ?? persistRegulatoryFilings(db, amf.items || []);
        record('amf_bdif', { status: amf.disabled ? 'disabled' : (amf.degraded ? 'error' : 'ok'), written });
      } catch (err) {
        record('amf_bdif', { status: 'error', written: 0, error: safeErr(err) });
      }
    })());
  }
  if (activeSections.includes('political')) {
    if (!config.enablePoliticalFetch) {
      record('political', { status: 'skipped', written: 0, reason: 'ENABLE_POLITICAL_FETCH=false' });
    } else {
      auxTasks.push((async () => {
        try {
          const hatvp = await ingestion.fetchPolitical();
          const written = ingestion.persistPolitical(hatvp.items || []);
          record('political_hatvp', { status: hatvp.degraded ? 'error' : 'ok', written });
        } catch (err) {
          record('political_hatvp', { status: 'error', written: 0, error: safeErr(err) });
        }
      })());
      if (typeof ingestion.fetchHouseClerk === 'function') {
        auxTasks.push((async () => {
          try {
            const hc = await ingestion.fetchHouseClerk();
            const written = ingestion.persistPolitical(hc.items || []);
            record('political_house_clerk', { status: hc.degraded ? 'error' : 'ok', written });
          } catch (err) {
            record('political_house_clerk', { status: 'error', written: 0, error: safeErr(err) });
          }
        })());
      }
    }
  }
  if (auxTasks.length) await Promise.allSettled(auxTasks);

  const cachePruned = pruneHttpCache(db);
  const observationsPruned = pruneQuoteObservations(db);
  const diagnostics = buildDataDiagnostics(db);
  const elapsedMs = Math.max(1, Date.now() - startedMs);

  return {
    status: totalErrors > 0 && totalWritten === 0 ? 'error' : (Object.values(sources).some((s) => ['error', 'partial'].includes(s.status)) ? 'partial' : 'ok'),
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    tickers: targetTickers,
    sections: activeSections,
    sources,
    totals: { written: totalWritten, errors: totalErrors },
    throughput: {
      elapsed_ms: elapsedMs,
      rows_per_sec: Number(((totalWritten / elapsedMs) * 1000).toFixed(2)),
      concurrency: effConcurrency,
      peak_concurrency: peakConcurrency,
    },
    maintenance: { cache_pruned: cachePruned, observations_pruned: observationsPruned },
    diagnostics_summary: diagnostics.summary,
    usage: getProviderUsageSummary(db),
  };
}
