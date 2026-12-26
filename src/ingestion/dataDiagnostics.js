import { detectScaleRatioHint } from './quoteRouter.js';
import { buildMacroFeatures } from '../engine/macroFeatures.js';
import { contradictsItsSession } from '../engine/marketQuotes.js';

/**
 * Scanner de préparation algorithmique & détecteur d'anomalies historiques (lecture seule).
 *
 * Inspecte `quotes_daily`, `earnings`, `dividends`, `quote_consensus` et `macro_signals`
 * pour fournir un score de préparation 0–100 par valeur :
 * - Profondeur d'historique (barres journalières disponibles)
 * - Fraîcheur de la dernière clôture
 * - Intégrité OHLC (high < low, close far outside [low, high], prix ≤ 0)
 * - Trous calendaires anormaux (> `maxGapDays`)
 * - Sauts suspects / splits non ajustés (|variation 1 j| ≥ `splitJumpPct`, in the ratio of a split)
 * - Présence de fondamentaux (`earnings`), dividendes (`dividends`) et consensus
 */
function hasTable(db, name) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

function daysBetween(dateA, dateB) {
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function buildDataDiagnostics(db, {
  ticker = null,
  maxStaleDays = 5,
  maxGapDays = 10,
  splitJumpPct = 35,
  now = new Date(),
} = {}) {
  const today = now.toISOString().slice(0, 10);
  const macro = buildMacroFeatures(db, { asOf: now.toISOString() });
  const companies = hasTable(db, 'companies')
    ? (ticker
      ? db.prepare('SELECT ticker, name, sector, currency, watchlist FROM companies WHERE ticker = ?').all(String(ticker).toUpperCase())
      : db.prepare('SELECT ticker, name, sector, currency, watchlist FROM companies WHERE watchlist = 1 ORDER BY ticker').all())
    : [];

  const getQuotes = hasTable(db, 'quotes_daily')
    ? db.prepare('SELECT date, open, high, low, close, volume, source FROM quotes_daily WHERE ticker = ? ORDER BY date ASC')
    : null;
  const getEarnCount = hasTable(db, 'earnings')
    ? db.prepare('SELECT COUNT(*) AS n FROM earnings WHERE ticker = ?')
    : null;
  const getDivCount = hasTable(db, 'dividends')
    ? db.prepare('SELECT COUNT(*) AS n FROM dividends WHERE ticker = ?')
    : null;
  const getConsensus = hasTable(db, 'quote_consensus')
    ? db.prepare('SELECT quote_date, status, confidence, spread_bps, valid_count, providers_count FROM quote_consensus WHERE ticker = ? ORDER BY quote_date DESC LIMIT 1')
    : null;

  const tickers = [];
  for (const co of companies) {
    const rows = getQuotes ? getQuotes.all(co.ticker) : [];
    const bars = rows.length;
    const firstDate = bars ? rows[0].date : null;
    const lastDate = bars ? rows.at(-1).date : null;
    const ageDays = lastDate ? Math.max(0, daysBetween(lastDate, today) ?? 0) : null;
    const isStale = ageDays === null || ageDays > maxStaleDays;

    let ohlcViolations = 0;
    let zeroVolumeCount = 0;
    let maxGap = 0;
    let gapsCount = 0;
    const suspectedSplits = [];

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!Number.isFinite(r.close) || r.close <= 0) ohlcViolations += 1;
      // A close a little outside its session is normal: closing auction, rounding. The limit is the one of the collection (HISTORY-QUALITY.md).
      if ((Number.isFinite(r.high) && Number.isFinite(r.low) && r.high < r.low) || contradictsItsSession(r)) ohlcViolations += 1;
      if (Number.isFinite(r.open) && r.open <= 0) ohlcViolations += 1;
      if (r.volume === 0) zeroVolumeCount += 1;

      if (i > 0) {
        const prev = rows[i - 1];
        const gap = daysBetween(prev.date, r.date);
        if (gap !== null) {
          if (gap > maxGap) maxGap = gap;
          if (gap > maxGapDays) gapsCount += 1;
        }
        if (Number.isFinite(prev.close) && prev.close > 0 && Number.isFinite(r.close) && r.close > 0) {
          const pctMove = Math.abs((r.close - prev.close) / prev.close) * 100;
          // Small companies often move that much in a day: without the ratio of a split, it is only a move (628 of the 726 days seen on ten years of 527 stocks).
          const hint = pctMove >= splitJumpPct ? detectScaleRatioHint(r.close, prev.close) : null;
          if (hint) {
            suspectedSplits.push({
              date: r.date,
              prev_date: prev.date,
              prev_close: prev.close,
              close: r.close,
              move_pct: Number(pctMove.toFixed(1)),
              scale_hint: hint,
            });
          }
        }
      }
    }

    const earningsCount = getEarnCount ? getEarnCount.get(co.ticker).n : 0;
    const dividendsCount = getDivCount ? getDivCount.get(co.ticker).n : 0;
    const consensus = getConsensus ? getConsensus.get(co.ticker) || null : null;

    // Score transparent 0–100 : profondeur (35) + fraîcheur (25) + intégrité OHLC (15) + fondamentaux (15) + consensus (10)
    const depthPts = bars >= 252 ? 35 : bars >= 60 ? 25 : bars >= 20 ? 15 : bars > 0 ? 5 : 0;
    const freshPts = ageDays === null ? 0 : ageDays <= 2 ? 25 : ageDays <= maxStaleDays ? 18 : ageDays <= 14 ? 8 : 0;
    const integrityPts = bars === 0 ? 0 : Math.max(0, 15 - ohlcViolations * 5 - Math.min(suspectedSplits.length, 2) * 3);
    const fundPts = (earningsCount > 0 ? 10 : 0) + (dividendsCount > 0 ? 5 : 0);
    const consPts = !consensus ? 0 : consensus.status === 'consensus' ? 10 : consensus.status === 'single_source' ? 5 : 0;
    const readinessScore = Math.max(0, Math.min(100, depthPts + freshPts + integrityPts + fundPts + consPts));

    tickers.push({
      ticker: co.ticker,
      name: co.name,
      bars,
      first_date: firstDate,
      last_date: lastDate,
      age_days: ageDays,
      stale: isStale,
      ohlc_violations: ohlcViolations,
      zero_volume_count: zeroVolumeCount,
      max_gap_days: maxGap,
      gaps_count: gapsCount,
      suspected_splits: suspectedSplits.slice(-5),
      earnings_count: earningsCount,
      dividends_count: dividendsCount,
      consensus,
      readiness_score: readinessScore,
      algo_ready: readinessScore >= 70 && ohlcViolations === 0 && !isStale,
    });
  }

  return {
    generated_at: now.toISOString(),
    thresholds: { max_stale_days: maxStaleDays, max_gap_days: maxGapDays, split_jump_pct: splitJumpPct },
    summary: {
      watchlist_total: tickers.length,
      algo_ready_count: tickers.filter((t) => t.algo_ready).length,
      stale_tickers: tickers.filter((t) => t.stale).length,
      tickers_with_splits: tickers.filter((t) => t.suspected_splits.length > 0).length,
      tickers_with_ohlc_errors: tickers.filter((t) => t.ohlc_violations > 0).length,
      avg_readiness_score: tickers.length ? Number((tickers.reduce((s, t) => s + t.readiness_score, 0) / tickers.length).toFixed(1)) : 0,
      macro_regime: macro.regime,
      macro_coverage_pct: macro.coverage_pct,
    },
    tickers,
  };
}
