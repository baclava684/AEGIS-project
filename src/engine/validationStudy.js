/**
 * Étude de validation AEGIS : stratégies témoins et détecteur de régime, hors échantillon et après coûts.
 *
 * Aucune sélection a posteriori : l'univers est choisi sur la liquidité connue AVANT la première séance testée, les
 * paramètres sont fixés d'avance, et l'intervalle de confiance est corrigé du nombre de stratégies comparées.
 * Limite conservée dans chaque résultat : l'univers local ne contient que des titres encore cotés (biais du survivant).
 */
import { isUntrustedSource } from './marketQuotes.js';
import { mean, mulberry32, standardDeviation } from './statistics.js';
import { runWalkForwardBacktest } from './simulation/validation.js';
import { equalWeightStrategy, inverseVolatilityStrategy, momentumTopKStrategy } from './simulation/strategies.js';
import { REGIME_PARAMS, REGIME_VERSION, basketIndex, classifyRegime } from './intelligence/regime.js';

export const STUDY_VERSION = 'aegis-study-1.0.0';
export const STUDY_CONFIG = Object.freeze({ universe: 40, warmup_sessions: 504, folds: 5, embargo: 5, fee_bps: 10, slippage_bps: 8, max_volume_share: 0.05, initial_cash: 1_000_000, bootstrap: 2000, block: 20, seed: 20261221, min_months: 60 });
const BENCHMARK = 'equal_weight';
/** Rupture de série (regroupement, scission non ajustés) : même seuil que l'univers des allocations (strategies.js). */
const BREAK_LOG_RETURN = Math.log(2.5);
const LIMITATIONS = Object.freeze([
  'Séries rompues par une opération sur titre non ajustée à la source : écartées de l’univers et de la référence (liste dans data.excluded).',
  'Biais du survivant : seuls les titres encore cotés aujourd’hui sont dans la base ; les performances absolues sont surestimées.',
  'Dividendes exclus des rendements, pour les stratégies comme pour la référence.',
  'Résultats passés : ils ne prédisent pas les résultats futurs.',
]);

const round = (v, d = 4) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

/** Univers causal : titres présents dès le début et les plus échangés sur la seule période de chauffe. */
export function loadStudyBars(db, { universe = STUDY_CONFIG.universe, warmup = STUDY_CONFIG.warmup_sessions } = {}) {
  const calendar = db.prepare('SELECT date, COUNT(*) AS c FROM quotes_daily WHERE close > 0 GROUP BY date ORDER BY date').all();
  const busiest = Math.max(0, ...calendar.map((d) => d.c));
  const dates = calendar.filter((d) => d.c >= busiest * 0.3).map((d) => d.date);
  if (dates.length < warmup + 252) return null;
  const start = dates[0]; const warmupEnd = dates[warmup - 1];
  const early = db.prepare('SELECT close, volume, source FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? AND close > 0');
  const ranked = [];
  for (const { ticker } of db.prepare("SELECT ticker FROM companies WHERE currency = 'EUR' ORDER BY ticker").all()) {
    const rows = early.all(ticker, start, warmupEnd);
    if (rows.length < warmup * 0.9 || isUntrustedSource(rows[0].source)) continue;
    ranked.push({ ticker, turnover: median(rows.map((r) => (r.volume > 0 ? r.volume * r.close : 0))) });
  }
  ranked.sort((a, b) => b.turnover - a.turnover || a.ticker.localeCompare(b.ticker));
  const load = db.prepare(`SELECT date, open, high, low, close, volume FROM quotes_daily WHERE ticker = ? AND date >= ?
    AND open > 0 AND low > 0 AND close > 0 AND high >= MAX(open, close, low) AND low <= MIN(open, close) ORDER BY date`);
  const bars = new Map(); const excluded = [];
  for (const { ticker, turnover } of ranked) {
    if (bars.size >= universe || !(turnover > 0)) break;
    const rows = load.all(ticker, start);
    const broken = rows.find((r, i) => i > 0 && Math.abs(Math.log(r.close / rows[i - 1].close)) > BREAK_LOG_RETURN);
    if (broken) excluded.push({ ticker, date: broken.date, reason: 'price_break' });
    else bars.set(ticker, rows.map((b) => ({ ...b, ticker })));
  }
  if (bars.size < 5) return null;
  return { bars, tickers: [...bars.keys()], excluded, start, end: dates.at(-1), warmupEnd };
}

/** Différence moyenne annualisée de rendement journalier, appariée par date, par blocs mobiles. */
export function pairedBlockBootstrap(diffs, { iterations = STUDY_CONFIG.bootstrap, block = STUDY_CONFIG.block, alpha = 0.05, seed = STUDY_CONFIG.seed } = {}) {
  if (diffs.length < block * 5) return null;
  const random = mulberry32(seed);
  const stats = [];
  for (let i = 0; i < iterations; i += 1) {
    let sum = 0; let n = 0;
    while (n < diffs.length) {
      const s = Math.floor(random() * diffs.length);
      for (let k = 0; k < block && n < diffs.length; k += 1) { sum += diffs[(s + k) % diffs.length]; n += 1; }
    }
    stats.push(sum / n * 252 * 100);
  }
  stats.sort((a, b) => a - b);
  return { mean_pct: round(mean(diffs) * 252 * 100, 2), ci_low_pct: round(stats[Math.floor(alpha / 2 * iterations)], 2), ci_high_pct: round(stats[Math.min(iterations - 1, Math.floor((1 - alpha / 2) * iterations))], 2), confidence: round(1 - alpha, 4) };
}

/** Régime classé à chaque fin de mois avec les seules barres passées (panier fixe, choisi pendant la chauffe). */
export function monthlyRegimes(bars, startDate) {
  const calendar = [...new Set([...bars.values()].flatMap((rows) => rows.map((r) => r.date)))].sort();
  const lastOfMonth = calendar.filter((d, i) => calendar[i + 1] && calendar[i + 1].slice(0, 7) !== d.slice(0, 7) && d >= startDate);
  const index = basketIndex(bars);
  const position = new Map(index.map((p, i) => [p.date, i]));
  const byTicker = [...bars.values()].map((rows) => ({ rows, at: new Map(rows.map((r, i) => [r.date, i])) }));
  const out = [];
  for (const date of lastOfMonth) {
    const i = position.get(date);
    if (i === undefined || i + 1 < REGIME_PARAMS.min_sessions) continue;
    let above = 0; let n = 0; const ratios = [];
    for (const { rows, at } of byTicker) {
      const k = at.get(date);
      if (k === undefined || k < 199) continue;
      n += 1;
      if (rows[k].close > mean(rows.slice(k - 199, k + 1).map((r) => r.close))) above += 1;
      const t = rows.slice(k - 64, k + 1).map((r) => (r.volume || 0) * r.close);
      const base = median(t.slice(0, 60));
      if (base > 0) ratios.push(median(t.slice(-5)) / base);
    }
    const c = classifyRegime({ index: index.slice(Math.max(0, i + 1 - REGIME_PARAMS.lookback), i + 1), breadth: n >= 5 ? above / n : null, liquidityRatio: ratios.length >= 5 ? median(ratios) : null });
    const forward = index.slice(i + 1, i + 22).map((p) => p.ret);
    out.push({ date, regime: c.regime, volatility_state: c.volatility_state,
      forward_return: forward.length === 21 ? forward.reduce((a, r) => a * (1 + r), 1) - 1 : null,
      forward_vol: forward.length === 21 ? standardDeviation(forward, { sample: true }) * Math.sqrt(252) : null });
  }
  return { months: out, index };
}

function difference(a, b, { seed, iterations = STUDY_CONFIG.bootstrap }) {
  if (a.length < 5 || b.length < 5) return null;
  const random = mulberry32(seed);
  const draw = (v) => mean(Array.from({ length: v.length }, () => v[Math.floor(random() * v.length)]));
  const stats = Array.from({ length: iterations }, () => draw(a) - draw(b)).sort((x, y) => x - y);
  return { mean: round(mean(a) - mean(b), 5), ci_low: round(stats[Math.floor(0.025 * iterations)], 5), ci_high: round(stats[Math.floor(0.975 * iterations)], 5) };
}

export function evaluateRegimes(months) {
  const usable = months.filter((m) => m.forward_return !== null && m.regime !== 'undetermined');
  const summary = (key) => Object.fromEntries([...new Set(usable.map((m) => m[key]))].sort().map((k) => {
    const rows = usable.filter((m) => m[key] === k);
    return [k, { months: rows.length, forward_return_pct: round(mean(rows.map((r) => r.forward_return)) * 100, 2), forward_volatility_pct: round(mean(rows.map((r) => r.forward_vol)) * 100, 2) }];
  }));
  const changes = usable.filter((m, i) => i > 0 && m.regime !== usable[i - 1].regime).length;
  const pick = (fn, key) => usable.filter(fn).map((m) => m[key]);
  return {
    months: usable.length, by_regime: summary('regime'), by_volatility: summary('volatility_state'),
    persistence: usable.length > 1 ? round(1 - changes / (usable.length - 1), 3) : null,
    trend_edge: difference(pick((m) => m.regime === 'bullish', 'forward_return'), pick((m) => ['bearish', 'stress'].includes(m.regime), 'forward_return'), { seed: STUDY_CONFIG.seed }),
    volatility_edge: difference(pick((m) => m.volatility_state === 'high', 'forward_vol'), pick((m) => m.volatility_state === 'low', 'forward_vol'), { seed: STUDY_CONFIG.seed + 1 }),
  };
}

/** Exécute toute l'étude. Lecture seule ; l'enregistrement appartient à `modelRegistry.js`. */
export function runValidationStudy(db, { config = STUDY_CONFIG } = {}) {
  const data = loadStudyBars(db, { universe: config.universe, warmup: config.warmup_sessions });
  if (!data) return { status: 'insufficient_history', study_version: STUDY_VERSION };
  const { months } = monthlyRegimes(data.bars, data.start);
  const riskOn = new Map(months.map((m) => [m.date, !['bearish', 'stress'].includes(m.regime)]));
  const regimeDates = [...riskOn.keys()];
  const { tickers } = data;
  const definitions = {
    equal_weight: { parameters: { rebalance: 'monthly' }, build: () => equalWeightStrategy(tickers) },
    momentum_12_1_top10: { parameters: { lookback: 231, skip: 21, top_k: 10, rebalance: 'monthly' }, build: () => momentumTopKStrategy(tickers, { lookback: 231, skip: 21, topK: 10 }) },
    momentum_absolute_top10: { parameters: { lookback: 231, skip: 21, top_k: 10, absolute: true, rebalance: 'monthly' }, build: () => momentumTopKStrategy(tickers, { lookback: 231, skip: 21, topK: 10, absolute: true }) },
    inverse_volatility: { parameters: { lookback: 63, rebalance: 'monthly' }, build: () => inverseVolatilityStrategy(tickers, { lookback: 63 }) },
    regime_filter: {
      parameters: { rule: 'équipondéré, liquide si le régime connu est baissier ou de stress', regime_engine: REGIME_VERSION, rebalance: 'monthly' },
      build: () => (context) => {
        const month = context.date.slice(0, 7);
        if (context.state.month === month) return undefined;
        context.state.month = month;
        const known = regimeDates.findLast((d) => d <= context.date);
        return { targets: known && riskOn.get(known) === false ? {} : Object.fromEntries(tickers.map((t) => [t, 1 / tickers.length])) };
      },
    },
  };
  const rate = db.prepare("SELECT AVG(value) AS v FROM macro_observations WHERE series_id = 'ecb_dfr' AND period_date BETWEEN ? AND ?").get(data.warmupEnd, data.end).v;
  const runs = {};
  for (const [name, def] of Object.entries(definitions)) {
    runs[name] = runWalkForwardBacktest({ bars: data.bars, strategyFactory: def.build, folds: config.folds, trainSize: config.warmup_sessions, testSize: Math.floor((data.bars.get(tickers[0]).length - config.warmup_sessions - config.embargo) / config.folds), embargo: config.embargo,
      initialCash: config.initial_cash, feeBps: config.fee_bps, slippageBps: config.slippage_bps, maxVolumeShare: config.max_volume_share, riskFreeRatePct: rate });
  }
  const bench = runs[BENCHMARK];
  const benchByDate = new Map(bench.out_of_sample.daily.map((d) => [d.date, d.daily_return]));
  const compared = Object.keys(definitions).length - 1;
  const strategies = Object.entries(runs).map(([name, run]) => {
    const m = run.out_of_sample.metrics;
    const diffs = run.out_of_sample.daily.filter((d) => benchByDate.has(d.date)).map((d) => d.daily_return - benchByDate.get(d.date));
    return {
      name, parameters: definitions[name].parameters, benchmark: name === BENCHMARK ? null : BENCHMARK,
      metrics: Object.fromEntries(['total_return_pct', 'cagr_pct', 'volatility_annualized_pct', 'sharpe', 'sortino', 'max_drawdown_pct', 'average_exposure_pct', 'total_turnover_pct', 'total_fees', 'total_slippage', 'expected_shortfall_95_daily_pct', 'fills'].map((k) => [k, m[k]])),
      folds: run.folds.map((f, i) => ({ start: f.test.start, end: f.test.end, return_pct: f.metrics.total_return_pct, max_drawdown_pct: f.metrics.max_drawdown_pct, excess_pct: name === BENCHMARK ? null : round(f.metrics.total_return_pct - bench.folds[i].metrics.total_return_pct, 2) })),
      excess: name === BENCHMARK ? null : pairedBlockBootstrap(diffs, { alpha: 0.05 / compared }),
      curve: run.out_of_sample.daily.filter((_, i, a) => i % 5 === 0 || i === a.length - 1).map((d) => [d.date, round(d.equity / config.initial_cash * 100, 2)]),
    };
  });
  return {
    status: 'completed', study_version: STUDY_VERSION, config, limitations: LIMITATIONS,
    data: { ...bench.data, first_date: data.start, test_start: bench.folds[0].test.start, test_end: bench.folds.at(-1).test.end, risk_free_pct: round(rate, 3), universe: tickers, excluded: data.excluded },
    strategies, regime: evaluateRegimes(months), regime_months: months.map((m) => ({ date: m.date, regime: m.regime, volatility_state: m.volatility_state })),
  };
}
