/**
 * Étude de validation AEGIS : stratégies témoins et détecteur de régime, hors échantillon et après coûts.
 *
 * Aucune sélection a posteriori : l'univers est choisi sur la liquidité connue AVANT la première séance testée, les
 * paramètres sont fixés d'avance, et l'intervalle de confiance est corrigé du nombre de stratégies comparées.
 * Limite conservée dans chaque résultat : l'univers local ne contient que des titres encore cotés (biais du survivant).
 */
import { isUntrustedSource } from './marketQuotes.js';
import { PURCHASE_TAX_LIMIT } from './backtest.js';
import { purchaseTax } from './purchaseTax.js';
import { mean, median, mulberry32, standardDeviation } from './statistics.js';
import { runWalkForwardBacktest } from './simulation/validation.js';
import { equalWeightStrategy, inverseVolatilityStrategy, momentumTopKStrategy } from './simulation/strategies.js';
import { conditionalDrawdownAtRisk } from './quant/allocation.js';
import { ossDefinitions } from './research/ossStrategies.js';
import { REGIME_PARAMS, REGIME_VERSION, basketIndex, classifyRegime } from './intelligence/regime.js';

export const STUDY_VERSION = 'aegis-study-2.2.0';
export const STUDY_CONFIG = Object.freeze({ universe: 40, warmup_sessions: 504, folds: 5, embargo: 5, fee_bps: 10, slippage_bps: 8, purchase_taxes: true, max_volume_share: 0.05, initial_cash: 1_000_000, bootstrap: 10_000, block: 20, drawdown_block: 60, seed: 20261221, min_months: 60 });
const BENCHMARK = 'equal_weight';
/** Rupture de série (regroupement, scission non ajustés) : même seuil que l'univers des allocations (strategies.js). */
const BREAK_LOG_RETURN = Math.log(2.5);
const LIMITATIONS = Object.freeze([
  'Series broken by a corporate action not adjusted at the source: excluded from the universe and the benchmark (list in data.excluded).',
  'Survivorship bias: only securities still listed today are in the database; absolute performance is overstated.',
  'Dividends excluded from returns, for the strategies as for the benchmark.',
  PURCHASE_TAX_LIMIT,
  'Past results: they do not predict future results.',
]);

const round = (v, d = 4) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

/** Univers causal : titres présents dès le début et les plus échangés sur la seule période de chauffe. */
export function loadStudyBars(db, { universe = STUDY_CONFIG.universe, warmup = STUDY_CONFIG.warmup_sessions, skip = 0 } = {}) {
  const calendar = db.prepare('SELECT date, COUNT(*) AS c FROM quotes_daily WHERE close > 0 GROUP BY date ORDER BY date').all();
  const busiest = Math.max(0, ...calendar.map((d) => d.c));
  const dates = calendar.filter((d) => d.c >= busiest * 0.3).map((d) => d.date);
  if (dates.length < warmup + 252) return null;
  const start = dates[0]; const warmupEnd = dates[warmup - 1];
  const early = db.prepare('SELECT close, volume, source FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? AND close > 0');
  const ranked = [];
  for (const { ticker, isin } of db.prepare("SELECT ticker, isin FROM companies WHERE currency = 'EUR' ORDER BY ticker").all()) {
    const rows = early.all(ticker, start, warmupEnd);
    if (rows.length < warmup * 0.9 || isUntrustedSource(rows[0].source)) continue;
    ranked.push({ ticker, isin, turnover: median(rows.map((r) => (r.volume > 0 ? r.volume * r.close : 0))) });
  }
  ranked.sort((a, b) => b.turnover - a.turnover || a.ticker.localeCompare(b.ticker));
  const load = db.prepare(`SELECT date, open, high, low, close, volume FROM quotes_daily WHERE ticker = ? AND date >= ?
    AND open > 0 AND low > 0 AND close > 0 AND high >= MAX(open, close, low) AND low <= MIN(open, close) ORDER BY date`);
  const bars = new Map(); const isins = new Map(); const excluded = []; let skipped = 0;
  for (const { ticker, isin, turnover } of ranked) {
    if (bars.size >= universe || !(turnover > 0)) break;
    const rows = load.all(ticker, start);
    const broken = rows.find((r, i) => i > 0 && Math.abs(Math.log(r.close / rows[i - 1].close)) > BREAK_LOG_RETURN);
    if (broken) excluded.push({ ticker, date: broken.date, reason: 'price_break' });
    else if (skipped < skip) skipped += 1;
    else { bars.set(ticker, rows.map((b) => ({ ...b, ticker }))); isins.set(ticker, isin); }
  }
  if (bars.size < 5) return null;
  return { bars, isins, tickers: [...bars.keys()], excluded, start, end: dates.at(-1), warmupEnd };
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

/**
 * Protection réelle ou simple mise en liquidités ? La référence est ramenée à la même exposition moyenne, puis la
 * différence de CDaR 95 % (pertes depuis le sommet) est mesurée sur des tirages appariés par blocs.
 */
export function compareProtection(strategy, benchmark, exposureRatio, { iterations = STUDY_CONFIG.bootstrap, block = STUDY_CONFIG.drawdown_block, alpha = 0.05, seed = STUDY_CONFIG.seed } = {}) {
  if (strategy.length !== benchmark.length || strategy.length < block * 5 || !(exposureRatio > 0)) return null;
  const matched = benchmark.map((v) => v * exposureRatio);
  const random = mulberry32(seed); const stats = []; const n = strategy.length;
  const runs = Math.min(iterations, 4000); const a = new Float64Array(n); const b = new Float64Array(n);
  for (let i = 0; i < runs; i += 1) {
    let c = 0;
    while (c < n) { const s = Math.floor(random() * n); for (let k = 0; k < block && c < n; k += 1, c += 1) { a[c] = strategy[(s + k) % n]; b[c] = matched[(s + k) % n]; } }
    stats.push(conditionalDrawdownAtRisk(a) - conditionalDrawdownAtRisk(b));
  }
  stats.sort((x, y) => x - y);
  const own = conditionalDrawdownAtRisk(strategy); const ref = conditionalDrawdownAtRisk(matched);
  return { exposure_ratio: round(exposureRatio, 3), cdar_95_pct: round(own * 100, 2), matched_cdar_95_pct: round(ref * 100, 2), difference_pct: round((own - ref) * 100, 2),
    ci_low_pct: round(stats[Math.floor(alpha / 2 * runs)] * 100, 2), ci_high_pct: round(stats[Math.min(runs - 1, Math.floor((1 - alpha / 2) * runs))] * 100, 2), confidence: round(1 - alpha, 4) };
}

/** Écart de volatilité annuelle avec la référence ramenée à la même exposition, par blocs appariés. */
export function compareVolatility(strategy, benchmark, exposureRatio, { iterations = STUDY_CONFIG.bootstrap, block = STUDY_CONFIG.block, alpha = 0.05, seed = STUDY_CONFIG.seed } = {}) {
  const n = strategy.length;
  if (n !== benchmark.length || n < block * 5 || !(exposureRatio > 0)) return null;
  const random = mulberry32(seed); const stats = new Float64Array(iterations);
  const annual = (s, q) => Math.sqrt(Math.max(0, (q - s * s / n) / (n - 1)) * 252) * 100;
  for (let i = 0; i < iterations; i += 1) {
    let a = 0; let aa = 0; let b = 0; let bb = 0; let c = 0;
    while (c < n) { const s = Math.floor(random() * n); for (let k = 0; k < block && c < n; k += 1, c += 1) { const x = strategy[(s + k) % n]; const y = benchmark[(s + k) % n] * exposureRatio; a += x; aa += x * x; b += y; bb += y * y; } }
    stats[i] = annual(a, aa) - annual(b, bb);
  }
  stats.sort();
  const vol = (v, f = 1) => standardDeviation(v.map((x) => x * f), { sample: true }) * Math.sqrt(252) * 100;
  return { exposure_ratio: round(exposureRatio, 3), volatility_pct: round(vol(strategy), 2), matched_volatility_pct: round(vol(benchmark, exposureRatio), 2),
    ci_low_pct: round(stats[Math.floor(alpha / 2 * iterations)], 2), ci_high_pct: round(stats[Math.min(iterations - 1, Math.floor((1 - alpha / 2) * iterations))], 2), confidence: round(1 - alpha, 4) };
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

const replay = (data, build, config, rate) => runWalkForwardBacktest({ bars: data.bars, strategyFactory: build, folds: config.folds, trainSize: config.warmup_sessions,
  testSize: Math.floor((data.bars.get(data.tickers[0]).length - config.warmup_sessions - config.embargo) / config.folds), embargo: config.embargo,
  initialCash: config.initial_cash, feeBps: config.fee_bps, slippageBps: config.slippage_bps, maxVolumeShare: config.max_volume_share, riskFreeRatePct: rate,
  purchaseTaxBps: config.purchase_taxes ? (ticker, date) => purchaseTax({ ticker, isin: data.isins.get(ticker) }, date).bps : null });
const averageRate = (db, data) => db.prepare("SELECT AVG(value) AS v FROM macro_observations WHERE series_id = 'ecb_dfr' AND period_date BETWEEN ? AND ?").get(data.warmupEnd, data.end).v;

/** Méthodes et univers fixés par docs/research/PREENREGISTREMENT-CONFIRMATION-2026-12-22.md. Ne pas modifier sans nouveau pré-enregistrement. */
export const CONFIRMATION = Object.freeze({ methods: ['min_volatility', 'min_cdar'], universes: 2 });

/**
 * Test de confirmation sur des titres jamais utilisés par l'étude principale.
 * Without the taxes on purchases: its protocol was written before the computation, and counted none. Counting them would be another test.
 */
export function runConfirmation(db, { config: given = STUDY_CONFIG } = {}) {
  const config = { ...given, purchase_taxes: false };
  const universes = [];
  for (let u = 1; u <= CONFIRMATION.universes; u += 1) {
    const data = loadStudyBars(db, { universe: config.universe, warmup: config.warmup_sessions, skip: u * config.universe });
    // Univers incomplet : le test n'est pas mesuré, il n'est jamais fait sur un panier réduit.
    if (!data || data.tickers.length < config.universe) return null;
    const rate = averageRate(db, data);
    const definitions = ossDefinitions(data.bars);
    const bench = replay(data, () => equalWeightStrategy(data.tickers), config, rate); const bm = bench.out_of_sample.metrics;
    const benchByDate = new Map(bench.out_of_sample.daily.map((d) => [d.date, d.daily_return]));
    universes.push({ ranks: [u * config.universe + 1, (u + 1) * config.universe], tickers: data.tickers, data_hash: bench.data.hash,
      benchmark: { cagr_pct: bm.cagr_pct, volatility_pct: bm.volatility_annualized_pct, sharpe: bm.sharpe, max_drawdown_pct: bm.max_drawdown_pct },
      methods: Object.fromEntries(CONFIRMATION.methods.map((name) => {
        const run = replay(data, definitions[name].build, config, rate); const m = run.out_of_sample.metrics;
        const ratio = m.average_exposure_pct / bm.average_exposure_pct;
        const paired = run.out_of_sample.daily.filter((d) => benchByDate.has(d.date));
        return [name, { cagr_pct: m.cagr_pct, sharpe: m.sharpe, max_drawdown_pct: m.max_drawdown_pct, sharpe_gain: round(m.sharpe - bm.sharpe, 3),
          drawdown_saved_pct: run.folds.map((f, i) => round(f.metrics.max_drawdown_pct - bench.folds[i].metrics.max_drawdown_pct * ratio, 2)),
          volatility: compareVolatility(paired.map((d) => d.daily_return), paired.map((d) => benchByDate.get(d.date)), ratio, { iterations: config.bootstrap, alpha: 0.05 / (CONFIRMATION.methods.length * CONFIRMATION.universes) }) }];
      })) });
  }
  return { protocol: 'docs/research/PREENREGISTREMENT-CONFIRMATION-2026-12-22.md', universes };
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
      parameters: { rule: 'equal-weighted, cash if the known regime is bearish or stress', regime_engine: REGIME_VERSION, rebalance: 'monthly' },
      build: () => (context) => {
        const month = context.date.slice(0, 7);
        if (context.state.month === month) return undefined;
        context.state.month = month;
        const known = regimeDates.findLast((d) => d <= context.date);
        return { targets: known && riskOn.get(known) === false ? {} : Object.fromEntries(tickers.map((t) => [t, 1 / tickers.length])) };
      },
    },
    ...ossDefinitions(data.bars),
  };
  const rate = averageRate(db, data);
  const runs = {};
  for (const [name, def] of Object.entries(definitions)) {
    runs[name] = replay(data, def.build, config, rate);
  }
  const bench = runs[BENCHMARK];
  const benchByDate = new Map(bench.out_of_sample.daily.map((d) => [d.date, d.daily_return]));
  const compared = Object.keys(definitions).length - 1;
  const strategies = Object.entries(runs).map(([name, run]) => {
    const m = run.out_of_sample.metrics;
    const diffs = run.out_of_sample.daily.filter((d) => benchByDate.has(d.date)).map((d) => d.daily_return - benchByDate.get(d.date));
    const role = definitions[name].role ?? 'return';
    const paired = run.out_of_sample.daily.filter((d) => benchByDate.has(d.date));
    const ratio = m.average_exposure_pct / bench.out_of_sample.metrics.average_exposure_pct;
    return {
      name, role, protection: role === 'protection' ? compareProtection(paired.map((d) => d.daily_return), paired.map((d) => benchByDate.get(d.date)), ratio, { iterations: config.bootstrap, alpha: 0.05 / compared }) : null,
      sharpe_gain: name === BENCHMARK ? null : round(m.sharpe - bench.out_of_sample.metrics.sharpe, 3),
      parameters: definitions[name].parameters, benchmark: name === BENCHMARK ? null : BENCHMARK,
      metrics: Object.fromEntries(['total_return_pct', 'cagr_pct', 'volatility_annualized_pct', 'sharpe', 'sortino', 'ratio_definition', 'max_drawdown_pct', 'average_exposure_pct', 'total_turnover_pct', 'total_fees', 'total_taxes', 'total_slippage', 'expected_shortfall_95_daily_pct', 'fills'].map((k) => [k, m[k]])),
      folds: run.folds.map((f, i) => ({ start: f.test.start, end: f.test.end, return_pct: f.metrics.total_return_pct, max_drawdown_pct: f.metrics.max_drawdown_pct, excess_pct: name === BENCHMARK ? null : round(f.metrics.total_return_pct - bench.folds[i].metrics.total_return_pct, 2),
        // Repli évité par rapport à la référence de même exposition (positif = mieux protégé).
        drawdown_saved_pct: role === 'protection' ? round(f.metrics.max_drawdown_pct - bench.folds[i].metrics.max_drawdown_pct * ratio, 2) : null })),
      excess: name === BENCHMARK ? null : pairedBlockBootstrap(diffs, { iterations: config.bootstrap, alpha: 0.05 / compared }),
      curve: run.out_of_sample.daily.filter((_, i, a) => i % 5 === 0 || i === a.length - 1).map((d) => [d.date, round(d.equity / config.initial_cash * 100, 2)]),
    };
  });
  return {
    status: 'completed', study_version: STUDY_VERSION, config, limitations: LIMITATIONS,
    data: { ...bench.data, first_date: data.start, test_start: bench.folds[0].test.start, test_end: bench.folds.at(-1).test.end, risk_free_pct: round(rate, 3), universe: tickers, excluded: data.excluded },
    strategies, regime: evaluateRegimes(months), regime_months: months.map((m) => ({ date: m.date, regime: m.regime, volatility_state: m.volatility_state })),
  };
}
