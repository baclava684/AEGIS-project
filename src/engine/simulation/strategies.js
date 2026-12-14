/**
 * Stratégies de référence pour le simulateur événementiel.
 *
 * Elles servent de témoins : une stratégie complexe doit battre ces règles
 * simples après coûts, pas seulement un indice arbitraire. Toutes les
 * décisions utilisent exclusivement `context.history`.
 *
 * @module engine/simulation/strategies
 */

import { runEventBacktest } from './engine.js';
import { trailingVolatility } from './market.js';

function monthKey(date) {
  return date.slice(0, 7);
}

/**
 * Achat initial puis dérive libre des poids. `weights` peut laisser du cash.
 */
export function buyAndHoldStrategy(weights) {
  const targets = { ...weights };
  return (context) => {
    if (context.state.initialized) return undefined;
    context.state.initialized = true;
    return { targets };
  };
}

/** Équipondération reconstituée au premier jour de chaque mois. */
export function equalWeightStrategy(tickers, { rebalanceMonthly = true } = {}) {
  const universe = [...tickers];
  const weight = universe.length ? 1 / universe.length : 0;
  return (context) => {
    const month = monthKey(context.date);
    if (context.state.initialized && (!rebalanceMonthly || context.state.month === month)) return undefined;
    context.state.initialized = true;
    context.state.month = month;
    return { targets: Object.fromEntries(universe.map((ticker) => [ticker, weight])) };
  };
}

/**
 * Sélection momentum top-k, recalculée en début de mois sur les seules
 * clôtures passées. En mode absolu, un titre à momentum négatif est exclu ;
 * sans titre éligible, le portefeuille reste en cash (ou actif défensif).
 */
export function momentumTopKStrategy(tickers, {
  lookback = 126,
  skip = 0,
  topK = 3,
  absolute = false,
  defensiveTicker = null,
} = {}) {
  const universe = [...tickers];
  return (context) => {
    const month = monthKey(context.date);
    if (context.state.month === month) return undefined;
    context.state.month = month;
    const scored = [];
    for (const ticker of universe) {
      const rows = context.history.window(ticker, lookback + skip + 1);
      if (rows.length < lookback + skip + 1) continue;
      const end = rows.length - 1 - skip;
      const start = end - lookback;
      if (start < 0 || !(rows[start].close > 0)) continue;
      const score = rows[end].close / rows[start].close - 1;
      if (Number.isFinite(score)) scored.push({ ticker, score });
    }
    scored.sort((left, right) => right.score - left.score || left.ticker.localeCompare(right.ticker));
    let selected = scored.slice(0, Math.max(0, topK));
    if (absolute) selected = selected.filter((item) => item.score > 0);
    if (!selected.length) {
      if (defensiveTicker && context.history.has(defensiveTicker)) return { targets: { [defensiveTicker]: 1 } };
      return { targets: {} };
    }
    const weight = 1 / selected.length;
    return { targets: Object.fromEntries(selected.map((item) => [item.ticker, weight])) };
  };
}

/**
 * Portefeuille inverse-volatilité sur les titres disposant d'assez
 * d'historique, reconstitué mensuellement. Les volatilités nulles sont
 * exclues plutôt que remplacées par zéro.
 */
export function inverseVolatilityStrategy(tickers, { lookback = 63, topK = null } = {}) {
  const universe = [...tickers];
  return (context) => {
    const month = monthKey(context.date);
    if (context.state.month === month) return undefined;
    context.state.month = month;
    const measured = [];
    for (const ticker of universe) {
      const volatility = trailingVolatility(context.history, ticker, lookback);
      if (volatility !== null && volatility > 0) measured.push({ ticker, volatility });
    }
    measured.sort((left, right) => left.volatility - right.volatility || left.ticker.localeCompare(right.ticker));
    const selected = topK ? measured.slice(0, topK) : measured;
    if (!selected.length) return { targets: {} };
    const inverse = selected.map((item) => ({ ticker: item.ticker, weight: 1 / item.volatility }));
    const total = inverse.reduce((sum, item) => sum + item.weight, 0);
    return { targets: Object.fromEntries(inverse.map((item) => [item.ticker, item.weight / total])) };
  };
}

/**
 * Compare plusieurs stratégies sur exactement les mêmes barres et coûts.
 * Chaque exécution repart du même capital et ne partage aucun état.
 */
export function compareStrategies({ bars, strategies, ...config }) {
  if (!strategies || !Object.keys(strategies).length) throw new RangeError('Au moins une stratégie est requise.');
  const runs = {};
  for (const [name, strategy] of Object.entries(strategies)) {
    runs[name] = runEventBacktest({ bars, strategy, ...config });
  }
  return {
    model: 'meridien-strategy-comparison',
    version: '1.0.0',
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    runs,
    summary: Object.fromEntries(Object.entries(runs).map(([name, run]) => [name, {
      status: run.status,
      total_return_pct: run.metrics.total_return_pct,
      cagr_pct: run.metrics.cagr_pct,
      volatility_annualized_pct: run.metrics.volatility_annualized_pct,
      sharpe: run.metrics.sharpe,
      max_drawdown_pct: run.metrics.max_drawdown_pct,
      total_fees: run.metrics.total_fees,
      total_slippage: run.metrics.total_slippage,
      total_turnover_pct: run.metrics.total_turnover_pct,
      fills: run.metrics.fills,
    }])),
  };
}

/** Utilitaire de signal momentum exporté pour les expériences. */
export function momentumScore(history, ticker, { lookback = 126, skip = 0 } = {}) {
  if (!Number.isInteger(lookback) || lookback < 1 || !Number.isInteger(skip) || skip < 0) {
    throw new RangeError('lookback doit être positif et skip doit être un entier positif ou nul.');
  }
  const required = lookback + skip + 1;
  const rows = history.window(ticker, required);
  if (rows.length < required) return null;
  const end = rows.length - 1 - skip;
  const start = end - lookback;
  if (start < 0 || !(rows[start].close > 0) || !(rows[end].close > 0)) return null;
  return rows[end].close / rows[start].close - 1;
}
/**
 * Stratégies témoins minimales. Elles ne constituent pas des recommandations :
 * elles donnent un point de comparaison honnête à toute règle plus complexe.
 */
export function baselineStrategies(tickers, { monthlyRebalance = true } = {}) {
  const universe = [...tickers];
  const equalWeights = Object.fromEntries(universe.map((ticker) => [ticker, universe.length ? 1 / universe.length : 0]));
  return {
    cash: () => ({ targets: {} }),
    buy_and_hold_equal: buyAndHoldStrategy(equalWeights),
    equal_weight: equalWeightStrategy(universe, { rebalanceMonthly: monthlyRebalance }),
  };
}
