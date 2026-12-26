// @ts-check
/**
 * Tests de résistance et mesures de risque du portefeuille simulé, sur données locales réelles.
 *
 * Trois familles, jamais mélangées :
 *  - historique : la composition actuelle rejouée sur des crises passées (cours réels) ;
 *  - hypothétique : chocs de marché transmis par le bêta estimé, corrélations portées à 1 ;
 *  - mesuré : VaR/CVaR empiriques, pire écart d'ouverture, délai de liquidation.
 * Une position sans historique suffisant est comptée dans `uncovered`, jamais supposée sans risque. So is a stock that has stopped: the loss is measured on the days that all the positions
 * share, and one stopped stock, even of 1 %, ended those days for the whole portfolio. The last year of a market that had become six times more agitated was then left out of its risk.
 */
import { historicalCvar, historicalVar } from '../engine/quant/risk.js';
import { arithmeticMean, median } from '../engine/statistics.js';
import { hasStopped } from '../engine/stoppedStocks.js';
import { conditionalDrawdownAtRisk, ledoitWolfConstantCorrelation, minimumVariance } from '../engine/quant/allocation.js';
import { annualVolatilityPct, correlation, loadBars, returnsOf } from './marketFacts.js';
import { isNumber, round } from './numbers.js';

/**
 * @typedef {import('./marketFacts.js').DatedReturn} DatedReturn
 * @typedef {import('./marketFacts.js').Bar} Bar
 * @typedef {import('./policy.js').RiskPolicy} RiskPolicy
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {{ ticker: string, value: number, quantity: number }} StressPosition
 * @typedef {StressPosition & { bars: Bar[], returns: DatedReturn[], beta: number | null, gap: DatedReturn | null, vol: number | null, days_to_liquidate: number | null, stopped: boolean }} MeasuredPosition
 */

export const HISTORICAL_SCENARIOS = Object.freeze([
  { id: 'q4_2018', start: '2018-10-01', end: '2018-12-27' },
  { id: 'covid_2020', start: '2020-02-19', end: '2020-03-18' },
  { id: 'rates_2022', start: '2022-01-05', end: '2022-09-29' },
]);
export const MARKET_SHOCKS = Object.freeze([-0.1, -0.2, -0.35]);
const LOOKBACK = 500;
const MIN_OBSERVATIONS = 100;

/**
 * Bêta par moindres carrés sur les dates communes ; `null` sous 100 observations.
 * @param {DatedReturn[]} asset
 * @param {DatedReturn[]} market
 * @returns {number | null}
 */
export function beta(asset, market) {
  const m = new Map(market.map((r) => [r.date, r.value]));
  /** @type {Array<[number, number]>} */
  const pairs = [];
  for (const r of asset) { const value = m.get(r.date); if (value !== undefined) pairs.push([value, r.value]); }
  if (pairs.length < MIN_OBSERVATIONS) return null;
  const mx = arithmeticMean(pairs.map((p) => p[0])); const my = arithmeticMean(pairs.map((p) => p[1]));
  const sxx = pairs.reduce((s, [x]) => s + (x - mx) ** 2, 0);
  return sxx > 0 ? pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / sxx : null;
}

/**
 * Marché de référence du risque : moyenne équipondérée des titres suivis (indépendante du moteur d'analyse).
 * @param {Database} db
 * @param {string} asOf
 */
function marketProxy(db, asOf) {
  /** @type {Map<string, number[]>} */
  const byDate = new Map();
  const tickers = /** @type {Array<{ ticker: string }>} */ (db.prepare('SELECT ticker FROM companies WHERE watchlist = 1').all());
  for (const { ticker } of tickers) for (const r of returnsOf(loadBars(db, ticker, { asOf, limit: LOOKBACK + 1 }))) {
    const values = byDate.get(r.date);
    if (values) values.push(r.value); else byDate.set(r.date, [r.value]);
  }
  return [...byDate].filter(([, v]) => v.length >= Math.max(3, tickers.length / 2)).map(([date, v]) => ({ date, value: arithmeticMean(v) })).sort((a, b) => a.date.localeCompare(b.date));
}

/** @param {MeasuredPosition} row */
const isCovered = (row) => !row.stopped && row.returns.length >= MIN_OBSERVATIONS;

/**
 * Rendements du portefeuille à composition actuelle, sur les dates où toutes les positions couvertes cotent.
 * @param {MeasuredPosition[]} rows
 * @param {number} equity
 */
function portfolioReturns(rows, equity) {
  const maps = rows.map((r) => ({ w: r.value / equity, m: new Map(r.returns.map((x) => [x.date, x.value])) }));
  if (!maps.length) return [];
  return [...maps[0].m.keys()].filter((d) => maps.every((x) => x.m.has(d))).sort().map((date) => ({ date, value: maps.reduce((s, x) => s + x.w * (x.m.get(date) ?? NaN), 0) }));
}

/**
 * Part de chaque position dans la variance du portefeuille, et poids de volatilité minimale à exposition égale.
 * La baisse de volatilité de cette méthode est mesurée hors échantillon ; aucun gain de rendement ne l'est
 * (docs/research/AEGIS-VALIDATION-2026-12.md). C'est un repère de risque, jamais un ordre.
 * @param {MeasuredPosition[]} rows
 * @param {number} equity
 * @param {RiskPolicy} policy
 */
function riskShares(rows, equity, policy) {
  const covered = rows.filter(isCovered);
  if (covered.length < 2) return null;
  const maps = covered.map((r) => new Map(r.returns.map((x) => [x.date, x.value])));
  const dates = [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d))).sort();
  if (dates.length < MIN_OBSERVATIONS) return null;
  const estimate = ledoitWolfConstantCorrelation(maps.map((m) => dates.map((d) => m.get(d) ?? NaN)));
  if (!estimate) return null;
  const S = estimate.covariance;
  const w = covered.map((r) => r.value / equity);
  /** @param {number[]} x */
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
 * @param {Database} db
 * @param {{ equity: number, positions: StressPosition[] }} portfolio
 * @param {{ asOf: string, policy: RiskPolicy }} options
 */
export function stressPortfolio(db, portfolio, { asOf, policy }) {
  const { equity } = portfolio;
  const positions = portfolio.positions.filter((p) => p.value > 0);
  if (!positions.length || !(equity > 0)) return null;
  const market = marketProxy(db, asOf);
  const held = positions.map((p) => ({ ...p, bars: loadBars(db, p.ticker, { asOf, limit: 2600 }) }));
  const newest = [market.at(-1)?.date ?? '', ...held.map((p) => p.bars.at(-1)?.date ?? '')].reduce((a, b) => (a > b ? a : b));
  const rows = held.map((p) => {
    /** @type {DatedReturn | null} */
    let gap = null;
    const { bars } = p; const last = bars.at(-1);
    const stopped = last !== undefined && hasStopped(last.date, newest);
    const returns = returnsOf(bars).slice(-LOOKBACK);
    for (let i = 1; i < bars.length; i += 1) { const { open, date } = bars[i]; if (open && open > 0) { const g = open / bars[i - 1].close - 1; if (gap === null || g < gap.value) gap = { value: g, date }; } }
    const volume = median(bars.slice(-20).map((b) => b.volume || 0));
    const daily = !stopped && volume !== null && volume > 0 ? volume * policy.max_volume_share_pct / 100 : null;
    return { ...p, stopped, returns, beta: beta(returns, market), gap, vol: annualVolatilityPct(returns, 250), days_to_liquidate: daily ? p.quantity / daily : null };
  });
  /** @param {(row: MeasuredPosition) => number} fn */
  const lossOf = (fn) => {
    let loss = 0; let covered = 0;
    for (const r of rows) { const v = fn(r); if (isNumber(v)) { loss += r.value * v; covered += r.value; } }
    const total = rows.reduce((s, r) => s + r.value, 0);
    return { impact_pct: covered > 0 ? round((loss / equity) * 100, 2) : null, coverage_pct: round((covered / total) * 100, 1) };
  };
  /** @param {MeasuredPosition} r @param {string} date */
  const at = (r, date) => { const bar = r.bars.findLast((b) => b.date <= date); return bar && Date.parse(date) - Date.parse(bar.date) <= 10 * 86_400_000 ? bar.close : null; };
  const scenarios = [
    ...HISTORICAL_SCENARIOS.map((s) => ({ id: s.id, kind: 'historical', start: s.start, end: s.end, ...lossOf((r) => { const a = at(r, s.start); const b = at(r, s.end); return a && b ? b / a - 1 : NaN; }) })),
    ...MARKET_SHOCKS.map((shock) => ({ id: `market_${Math.round(-shock * 100)}`, kind: 'hypothetical', shock_pct: shock * 100, ...lossOf((r) => (r.beta === null ? NaN : Math.max(-1, r.beta * shock))) })),
    { id: 'worst_gap', kind: 'historical', ...lossOf((r) => r.gap?.value ?? NaN) },
  ];

  const covered = rows.filter(isCovered);
  const pr = portfolioReturns(covered, equity);
  const values = pr.map((r) => r.value);
  const enough = values.length >= MIN_OBSERVATIONS;
  const cdar = enough ? conditionalDrawdownAtRisk(values) : null;
  // Une seule mesure absente rend la somme absente : jamais comptée comme nulle.
  /** @param {(row: MeasuredPosition) => number | null} measure */
  const weighted = (measure) => rows.reduce((/** @type {number | null} */ s, r) => { const v = measure(r); return s === null || v === null ? null : s + (r.value / equity) * v; }, 0);
  return {
    as_of: asOf,
    observations: values.length,
    uncovered: rows.filter((r) => !isCovered(r)).map((r) => r.ticker),
    var_95_1d_pct: enough ? round(historicalVar(values, 0.95) * 100, 2) : null,
    cvar_95_1d_pct: enough ? round(historicalCvar(values, 0.95) * 100, 2) : null,
    cdar_95_pct: cdar === null ? null : round(cdar * 100, 2),
    risk_shares: riskShares(rows, equity, policy),
    volatility_pct: enough ? round(annualVolatilityPct(pr, 250), 2) : null,
    volatility_correlation_one_pct: round(weighted((r) => r.vol), 2),
    beta: round(weighted((r) => r.beta), 2),
    scenarios,
    positions: rows.map((r) => ({ ticker: r.ticker, beta: round(r.beta, 2), volatility_pct: round(r.vol, 1), worst_gap_pct: r.gap ? round(r.gap.value * 100, 2) : null, worst_gap_date: r.gap?.date ?? null, days_to_liquidate: round(r.days_to_liquidate, 2) })),
  };
}

/**
 * Matrice de corrélation (120 séances) ; une paire sans 60 dates communes reste `null`.
 * @param {Database} db
 * @param {string[]} tickers
 * @param {{ asOf: string, window?: number }} options
 */
export function correlationMatrix(db, tickers, { asOf, window = 120 }) {
  const list = tickers.slice(0, 24);
  const returns = list.map((t) => returnsOf(loadBars(db, t, { asOf, limit: window + 1 })));
  return { as_of: asOf, window, tickers: list, matrix: list.map((_, i) => list.map((__, j) => (i === j ? (returns[i].length ? 1 : null) : round(correlation(returns[i], returns[j]), 3)))) };
}
