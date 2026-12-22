/**
 * Tests de résistance et mesures de risque du portefeuille simulé, sur données locales réelles.
 *
 * Trois familles, jamais mélangées :
 *  - historique : la composition actuelle rejouée sur des crises passées (cours réels) ;
 *  - hypothétique : chocs de marché transmis par le bêta estimé, corrélations portées à 1 ;
 *  - mesuré : VaR/CVaR empiriques, pire écart d'ouverture, délai de liquidation.
 * Une position sans historique suffisant est comptée dans `uncovered`, jamais supposée sans risque.
 */
import { historicalCvar, historicalVar } from '../engine/quant/risk.js';
import { conditionalDrawdownAtRisk, ledoitWolfConstantCorrelation, minimumVariance } from '../engine/quant/allocation.js';
import { annualVolatilityPct, correlation, loadBars, returnsOf } from './marketFacts.js';

export const HISTORICAL_SCENARIOS = Object.freeze([
  { id: 'q4_2018', start: '2018-10-01', end: '2018-12-27' },
  { id: 'covid_2020', start: '2020-02-19', end: '2020-03-18' },
  { id: 'rates_2022', start: '2022-01-05', end: '2022-09-29' },
]);
export const MARKET_SHOCKS = Object.freeze([-0.1, -0.2, -0.35]);
const LOOKBACK = 500;
const MIN_OBSERVATIONS = 100;

const round = (v, d = 4) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

/** Bêta par moindres carrés sur les dates communes ; `null` sous 100 observations. */
export function beta(asset, market) {
  const m = new Map(market.map((r) => [r.date, r.value]));
  const pairs = asset.filter((r) => m.has(r.date)).map((r) => [m.get(r.date), r.value]);
  if (pairs.length < MIN_OBSERVATIONS) return null;
  const mx = mean(pairs.map((p) => p[0])); const my = mean(pairs.map((p) => p[1]));
  const sxx = pairs.reduce((s, [x]) => s + (x - mx) ** 2, 0);
  return sxx > 0 ? pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / sxx : null;
}

/** Marché de référence du risque : moyenne équipondérée des titres suivis (indépendante du moteur d'analyse). */
function marketProxy(db, asOf) {
  const byDate = new Map();
  const tickers = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1').all();
  for (const { ticker } of tickers) for (const r of returnsOf(loadBars(db, ticker, { asOf, limit: LOOKBACK + 1 }))) {
    if (!byDate.has(r.date)) byDate.set(r.date, []);
    byDate.get(r.date).push(r.value);
  }
  return [...byDate].filter(([, v]) => v.length >= Math.max(3, tickers.length / 2)).map(([date, v]) => ({ date, value: mean(v) })).sort((a, b) => a.date.localeCompare(b.date));
}

/** Rendements du portefeuille à composition actuelle, sur les dates où toutes les positions couvertes cotent. */
function portfolioReturns(rows, equity) {
  const maps = rows.map((r) => ({ w: r.value / equity, m: new Map(r.returns.map((x) => [x.date, x.value])) }));
  if (!maps.length) return [];
  return [...maps[0].m.keys()].filter((d) => maps.every((x) => x.m.has(d))).sort().map((date) => ({ date, value: maps.reduce((s, x) => s + x.w * x.m.get(date), 0) }));
}

/**
 * Part de chaque position dans la variance du portefeuille, et poids de volatilité minimale à exposition égale.
 * La baisse de volatilité de cette méthode est mesurée hors échantillon ; aucun gain de rendement ne l'est
 * (docs/research/AEGIS-VALIDATION-2026-12.md). C'est un repère de risque, jamais un ordre.
 */
function riskShares(rows, equity, policy) {
  const covered = rows.filter((r) => r.returns.length >= MIN_OBSERVATIONS);
  if (covered.length < 2) return null;
  const maps = covered.map((r) => new Map(r.returns.map((x) => [x.date, x.value])));
  const dates = [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d))).sort();
  if (dates.length < MIN_OBSERVATIONS) return null;
  const estimate = ledoitWolfConstantCorrelation(maps.map((m) => dates.map((d) => m.get(d))));
  if (!estimate) return null;
  const S = estimate.covariance;
  const w = covered.map((r) => r.value / equity);
  const variance = (x) => x.reduce((s, a, i) => s + a * x.reduce((q, b, j) => q + S[i][j] * b, 0), 0);
  const total = variance(w);
  if (!(total > 0)) return null;
  const gross = w.reduce((a, b) => a + b, 0);
  const calm = minimumVariance(S, Math.min(1, policy.max_position_pct / 100 / gross)).map((x) => x * gross);
  return {
    observations: dates.length, shrinkage: round(estimate.shrinkage, 3), partial: covered.length < rows.length,
    volatility_pct: round(Math.sqrt(total * 252) * 100, 2), calmer_volatility_pct: round(Math.sqrt(variance(calm) * 252) * 100, 2),
    positions: covered.map((r, i) => ({ ticker: r.ticker, weight_pct: round(w[i] * 100, 2), risk_share_pct: round(w[i] * S[i].reduce((s, c, j) => s + c * w[j], 0) / total * 100, 1), calmer_weight_pct: round(calm[i] * 100, 2) })),
  };
}

/**
 * @param {object} db
 * @param {{ equity:number, positions:Array<{ticker:string,value:number,quantity:number}> }} portfolio
 * @param {{ asOf:string, policy:object }} options
 */
export function stressPortfolio(db, portfolio, { asOf, policy }) {
  const { equity } = portfolio;
  const positions = portfolio.positions.filter((p) => p.value > 0);
  if (!positions.length || !(equity > 0)) return null;
  const market = marketProxy(db, asOf);
  const rows = positions.map((p) => {
    const bars = loadBars(db, p.ticker, { asOf, limit: 2600 });
    const returns = returnsOf(bars).slice(-LOOKBACK);
    let gap = null;
    for (let i = 1; i < bars.length; i += 1) if (bars[i].open > 0) { const g = bars[i].open / bars[i - 1].close - 1; if (gap === null || g < gap.value) gap = { value: g, date: bars[i].date }; }
    const volume = median(bars.slice(-20).map((b) => b.volume || 0));
    const daily = volume > 0 ? volume * policy.max_volume_share_pct / 100 : null;
    return { ...p, bars, returns, beta: beta(returns, market), gap, vol: annualVolatilityPct(returns, 250), days_to_liquidate: daily ? p.quantity / daily : null };
  });
  const lossOf = (fn) => {
    let loss = 0; let covered = 0;
    for (const r of rows) { const v = fn(r); if (Number.isFinite(v)) { loss += r.value * v; covered += r.value; } }
    const total = rows.reduce((s, r) => s + r.value, 0);
    return { impact_pct: covered > 0 ? round((loss / equity) * 100, 2) : null, coverage_pct: round((covered / total) * 100, 1) };
  };
  const at = (r, date) => { const bar = r.bars.findLast((b) => b.date <= date); return bar && Date.parse(date) - Date.parse(bar.date) <= 10 * 86_400_000 ? bar.close : null; };
  const scenarios = [
    ...HISTORICAL_SCENARIOS.map((s) => ({ id: s.id, kind: 'historical', start: s.start, end: s.end, ...lossOf((r) => { const a = at(r, s.start); const b = at(r, s.end); return a && b ? b / a - 1 : NaN; }) })),
    ...MARKET_SHOCKS.map((shock) => ({ id: `market_${Math.round(-shock * 100)}`, kind: 'hypothetical', shock_pct: shock * 100, ...lossOf((r) => (r.beta === null ? NaN : Math.max(-1, r.beta * shock))) })),
    { id: 'worst_gap', kind: 'historical', ...lossOf((r) => r.gap?.value ?? NaN) },
  ];

  const covered = rows.filter((r) => r.returns.length >= MIN_OBSERVATIONS);
  const pr = portfolioReturns(covered, equity);
  const values = pr.map((r) => r.value);
  const enough = values.length >= MIN_OBSERVATIONS;
  const vols = rows.every((r) => r.vol !== null);
  return {
    as_of: asOf,
    observations: values.length,
    uncovered: rows.filter((r) => r.returns.length < MIN_OBSERVATIONS).map((r) => r.ticker),
    var_95_1d_pct: enough ? round(historicalVar(values, 0.95) * 100, 2) : null,
    cvar_95_1d_pct: enough ? round(historicalCvar(values, 0.95) * 100, 2) : null,
    cdar_95_pct: enough ? round(conditionalDrawdownAtRisk(values) * 100, 2) : null,
    risk_shares: riskShares(rows, equity, policy),
    volatility_pct: enough ? round(annualVolatilityPct(pr, 250), 2) : null,
    volatility_correlation_one_pct: vols ? round(rows.reduce((s, r) => s + (r.value / equity) * r.vol, 0), 2) : null,
    beta: rows.every((r) => r.beta !== null) ? round(rows.reduce((s, r) => s + (r.value / equity) * r.beta, 0), 2) : null,
    scenarios,
    positions: rows.map((r) => ({ ticker: r.ticker, beta: round(r.beta, 2), volatility_pct: round(r.vol, 1), worst_gap_pct: r.gap ? round(r.gap.value * 100, 2) : null, worst_gap_date: r.gap?.date ?? null, days_to_liquidate: round(r.days_to_liquidate, 2) })),
  };
}

/** Matrice de corrélation (120 séances) ; une paire sans 60 dates communes reste `null`. */
export function correlationMatrix(db, tickers, { asOf, window = 120 }) {
  const list = tickers.slice(0, 24);
  const returns = list.map((t) => returnsOf(loadBars(db, t, { asOf, limit: window + 1 })));
  return { as_of: asOf, window, tickers: list, matrix: list.map((_, i) => list.map((__, j) => (i === j ? (returns[i].length ? 1 : null) : round(correlation(returns[i], returns[j]), 3)))) };
}
