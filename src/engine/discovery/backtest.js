/**
 * Backtest événementiel de signaux, strictement historique / papier.
 *
 * Un poids cible daté de `t` n'est exécuté qu'à `t + executionLag` (une
 * séance par défaut). Le moteur comptabilise unités, cash, coûts, spread,
 * slippage, impact de marché, participation au volume, turnover et
 * contraintes d'exposition. Aucun ordre réel n'est possible.
 *
 * Les prix d'exécution sont des clôtures : une décision prise sur la clôture
 * de `t` est exécutée à la clôture suivante. C'est plus conservateur qu'un
 * fill au close de `t`, mais cela reste une hypothèse, pas une vérité de
 * marché. Les dividendes, impôts et changements de composition ne sont pas
 * modélisés et sont déclarés dans `methodology.limitations`.
 *
 * A bar marked `stale` repeats the last known price of a stock that is not quoted that day: it counts
 * in the value of the portfolio, and nothing is bought nor sold at it.
 *
 * @module engine/discovery/backtest
 */

import { RATIO_DEFINITION, annualizedSharpe, annualizedSortino, mean, periodicRate, quantileLerp } from '../statistics.js';
import { clamp, standardDeviationDdof } from './canonical.js';
import { sharedPlaces } from './ties.js';

const TRADING_DAYS = 252;

function alignMarket(barsBySymbol) {
  const entries = barsBySymbol instanceof Map ? [...barsBySymbol.entries()] : Object.entries(barsBySymbol || {});
  if (!entries.length) throw new RangeError('No symbol for the backtest.');
  const maps = new Map();
  let common = null;
  for (const [symbol, rows] of entries) {
    if (!Array.isArray(rows) || !rows.length) throw new RangeError(`Empty series: ${symbol}`);
    const byDate = new Map(rows.map((row) => [row.date, row]));
    maps.set(symbol, byDate);
    const dates = new Set(byDate.keys());
    common = common === null ? dates : new Set([...common].filter((date) => dates.has(date)));
  }
  const dates = [...common].sort();
  if (dates.length < 3) throw new RangeError('Fewer than 3 dates common to the symbols.');
  const symbols = [...maps.keys()].sort();
  const aligned = new Map();
  for (const symbol of symbols) {
    const byDate = maps.get(symbol);
    aligned.set(symbol, dates.map((date) => byDate.get(date)));
  }
  return { symbols, dates, bars: aligned };
}

/** Contraintes déterministes sur les poids cibles. */
export function constrainWeights(rawWeights, {
  longOnly = true,
  maxWeight = 0.25,
  grossLeverage = 1,
  maxNetExposure = null,
} = {}) {
  const symbols = Object.keys(rawWeights).sort();
  const weights = {};
  for (const symbol of symbols) {
    let value = Number.isFinite(rawWeights[symbol]) ? rawWeights[symbol] : 0;
    if (longOnly && value < 0) value = 0;
    weights[symbol] = value;
  }
  let gross = symbols.reduce((sum, symbol) => sum + Math.abs(weights[symbol]), 0);
  if (gross > grossLeverage && gross > 0) {
    const scale = grossLeverage / gross;
    for (const symbol of symbols) weights[symbol] *= scale;
  }
  for (const symbol of symbols) weights[symbol] = clamp(weights[symbol], -maxWeight, maxWeight);
  gross = symbols.reduce((sum, symbol) => sum + Math.abs(weights[symbol]), 0);
  if (gross > grossLeverage && gross > 0) {
    const scale = grossLeverage / gross;
    for (const symbol of symbols) weights[symbol] = clamp(weights[symbol] * scale, -maxWeight, maxWeight);
  }
  if (Number.isFinite(maxNetExposure)) {
    const net = symbols.reduce((sum, symbol) => sum + weights[symbol], 0);
    if (Math.abs(net) > maxNetExposure) {
      const adjustment = (Math.abs(net) - maxNetExposure) / symbols.length * Math.sign(net);
      for (const symbol of symbols) weights[symbol] -= adjustment;
    }
  }
  return weights;
}

/**
 * Convertit des scores en poids cibles alignés sur `dates`.
 * `scoresBySymbol` : Map/objet symbole → tableau de scores aligné sur dates.
 * `isAbsent(symbol, index)`: not quoted that day. A stock held then keeps its last score: it was sold the
 * day after and bought back, which cost 28 times more on a stock absent one day in ten.
 */
export function scoresToTargetWeights(scoresBySymbol, dates, {
  mode = 'top_k',
  topK = 5,
  topFraction = 0.2,
  longOnly = true,
  maxWeight = 0.25,
  grossLeverage = 1,
  positiveScoresOnly = false,
  rebalanceEvery = 1,
  isAbsent = () => false,
} = {}) {
  const scoreEntries = scoresBySymbol instanceof Map ? [...scoresBySymbol.entries()] : Object.entries(scoresBySymbol || {});
  const symbols = scoreEntries.map(([symbol]) => symbol).sort();
  const scoreMap = new Map(scoreEntries.map(([symbol, values]) => [symbol, values]));
  const target = new Map(symbols.map((symbol) => [symbol, new Array(dates.length).fill(0)]));
  let previous = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));
  const lastScore = new Map();
  const scoreOn = (symbol, index) => {
    const score = scoreMap.get(symbol)?.[index];
    if (Number.isFinite(score)) lastScore.set(symbol, score);
    return !Number.isFinite(score) && previous[symbol] !== 0 && isAbsent(symbol, index) ? lastScore.get(symbol) : score;
  };
  for (let index = 0; index < dates.length; index += 1) {
    if (index % rebalanceEvery !== 0) {
      for (const symbol of symbols) target.get(symbol)[index] = previous[symbol];
      continue;
    }
    const values = symbols.map((symbol) => ({ symbol, score: scoreOn(symbol, index) }));
    const finite = values.filter((item) => Number.isFinite(item.score));
    let weights = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));
    if (finite.length) {
      if (mode === 'top_k') {
        const eligible = finite.filter((item) => !positiveScoresOnly || item.score > 0)
          .sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
        const places = Math.max(1, Math.min(topK, eligible.length));
        sharedPlaces(eligible.map((item) => item.score), places).forEach((part, position) => { weights[eligible[position].symbol] = part * grossLeverage / places; });
      } else if (mode === 'long_short') {
        const count = Math.max(1, Math.floor(finite.length * topFraction));
        const ranked = finite.slice().sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
        const reversed = ranked.slice().reverse();
        sharedPlaces(ranked.map((item) => item.score), count).forEach((part, position) => { weights[ranked[position].symbol] += part * grossLeverage / (2 * count); });
        sharedPlaces(reversed.map((item) => item.score), count).forEach((part, position) => { weights[reversed[position].symbol] -= part * grossLeverage / (2 * count); });
      } else if (mode === 'rank') {
        const ranked = finite.slice().sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
        const denominator = ranked.length * (ranked.length + 1) / 2;
        ranked.forEach((item) => {
          // Mean position of the rows that have the same score.
          const position = (ranked.findIndex((other) => other.score === item.score) + ranked.findLastIndex((other) => other.score === item.score)) / 2;
          const weight = longOnly ? ranked.length - position : (ranked.length - 1) / 2 - position;
          weights[item.symbol] = weight / denominator * grossLeverage;
        });
      } else if (mode === 'proportional') {
        const positive = finite.map((item) => ({ symbol: item.symbol, score: longOnly ? Math.max(0, item.score) : item.score }));
        const total = positive.reduce((sum, item) => sum + Math.abs(item.score), 0);
        if (total > 0) for (const item of positive) weights[item.symbol] = item.score / total * grossLeverage;
      } else {
        throw new RangeError(`Unknown portfolio construction mode: ${mode}`);
      }
    }
    weights = constrainWeights(weights, { longOnly: mode === 'long_short' ? false : longOnly, maxWeight, grossLeverage });
    previous = weights;
    for (const symbol of symbols) target.get(symbol)[index] = weights[symbol] || 0;
  }
  return target;
}

function annualizedReturn(equity, dates) {
  if (equity.length < 2) return null;
  const days = (Date.parse(`${dates.at(-1)}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / 86400000;
  if (!(days >= 365)) return null;
  return (equity.at(-1) / equity[0]) ** (365.25 / days) - 1;
}

function maxDrawdown(equity) {
  let peak = equity[0];
  let worst = 0;
  let longest = 0;
  let peakIndex = 0;
  for (let index = 0; index < equity.length; index += 1) {
    if (equity[index] >= peak) { peak = equity[index]; peakIndex = index; }
    else longest = Math.max(longest, index - peakIndex);
    worst = Math.min(worst, equity[index] / peak - 1);
  }
  return { max_drawdown: worst, longest_duration_observations: longest };
}

/** Métriques de performance d'une courbe de capital journalière. */
export function performanceMetrics(dates, equity, { riskFreeRatePct = 0, turnover = 0, costs = 0 } = {}) {
  const returns = equity.slice(1).map((value, index) => equity[index] > 0 ? value / equity[index] - 1 : 0);
  const sd = standardDeviationDdof(returns, { ddof: 1 });
  const cagr = annualizedReturn(equity, dates);
  const rate = { rfPerPeriod: periodicRate(riskFreeRatePct), minObservations: 2 };
  const drawdown = maxDrawdown(equity);
  const var95 = quantileLerp(returns, 0.05);
  const tail = returns.filter((value) => value <= var95);
  return {
    observations: equity.length,
    start_date: dates[0],
    end_date: dates.at(-1),
    total_return_pct: (equity.at(-1) / equity[0] - 1) * 100,
    cagr_pct: cagr === null ? null : cagr * 100,
    annualized_volatility_pct: sd === null ? null : sd * Math.sqrt(TRADING_DAYS) * 100,
    sharpe: annualizedSharpe(returns, rate),
    sortino: cagr === null ? null : annualizedSortino(returns, rate),
    ratio_definition: RATIO_DEFINITION,
    calmar: cagr !== null && drawdown.max_drawdown < 0 ? cagr / Math.abs(drawdown.max_drawdown) : null,
    max_drawdown_pct: drawdown.max_drawdown * 100,
    longest_drawdown_observations: drawdown.longest_duration_observations,
    daily_var_95_pct: var95 === null ? null : var95 * 100,
    daily_expected_shortfall_95_pct: tail.length ? mean(tail) * 100 : null,
    positive_days_pct: returns.length ? returns.filter((value) => value > 0).length / returns.length * 100 : null,
    best_day_pct: returns.length ? Math.max(...returns) * 100 : null,
    worst_day_pct: returns.length ? Math.min(...returns) * 100 : null,
    turnover: turnover,
    costs: costs,
    final_equity: equity.at(-1),
    risk_free_rate_pct: riskFreeRatePct,
  };
}

/** What is not quoted today can neither be bought nor sold: it stays, takes its place, and the others share the rest. */
function keepUnquoted(desired, current, isStale, grossLeverage) {
  const symbols = Object.keys(desired); const kept = symbols.filter(isStale); if (!kept.length) return desired;
  const total = (list, weights) => list.reduce((sum, symbol) => sum + Math.abs(weights[symbol]), 0); const free = symbols.filter((symbol) => !isStale(symbol));
  const room = Math.max(0, grossLeverage - total(kept, current)); const wanted = total(free, desired); const scale = wanted > room ? room / wanted : 1;
  return Object.fromEntries(symbols.map((symbol) => [symbol, isStale(symbol) ? current[symbol] : desired[symbol] * scale]));
}

/**
 * Equal amounts on the first day, then nothing more. It was put back to equal amounts every day before, without any cost, under the same name: on prices that jump and come back, that alone
 * earns a lot. Stocks not quoted on the first day are left out.
 */
function buyAndHold(symbols, bars, dates, initialCapital) {
  const held = symbols.filter((symbol) => !bars.get(symbol)[0].stale);
  return dates.map((_, index) => initialCapital * (held.length ? mean(held.map((symbol) => bars.get(symbol)[index].close / bars.get(symbol)[0].close)) : 1));
}

/**
 * Exécute un backtest. `targetWeights` est une Map symbole → poids cible
 * aligné sur les dates communes, où l'indice `i` est le signal connu à la
 * clôture de `dates[i]`.
 */
export function runBacktest({ barsBySymbol, targetWeights, ...options } = {}) {
  const config = {
    initialCapital: 100000,
    executionLag: 1,
    transactionCostBps: 5,
    slippageBps: 2,
    impactCoefficientBps: 10,
    participationRate: 0.1,
    advWindow: 20,
    maxWeight: 0.25,
    grossLeverage: 1,
    longOnly: true,
    maxTurnoverPerRebalance: null,
    riskFreeRatePct: 0,
    rebalanceEvery: 1,
    ...options,
  };
  const { symbols, dates, bars } = alignMarket(barsBySymbol);
  const weightsMap = targetWeights instanceof Map ? targetWeights : new Map(Object.entries(targetWeights || {}));
  for (const symbol of symbols) {
    const values = weightsMap.get(symbol);
    if (!values || values.length !== dates.length) throw new RangeError(`Target weights not aligned for ${symbol}.`);
  }
  const units = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));
  let cash = config.initialCapital;
  const daily = [];
  const trades = [];
  let totalCost = 0;
  let totalSlippage = 0;
  let totalTurnover = 0;
  let totalTradedNotional = 0;
  let previousEquity = config.initialCapital;
  let previousTargets = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));

  for (let index = 0; index < dates.length; index += 1) {
    const date = dates[index];
    const prices = Object.fromEntries(symbols.map((symbol) => [symbol, bars.get(symbol)[index].close]));
    const signalIndex = index - config.executionLag;
    let desired = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));
    if (signalIndex >= 0 && signalIndex % config.rebalanceEvery === 0) {
      for (const symbol of symbols) desired[symbol] = weightsMap.get(symbol)[signalIndex] ?? 0;
      desired = constrainWeights(desired, { longOnly: config.longOnly, maxWeight: config.maxWeight, grossLeverage: config.grossLeverage });
      const currentNotional = symbols.reduce((sum, symbol) => sum + units[symbol] * prices[symbol], 0);
      const equityBefore = cash + currentNotional;
      const currentWeights = Object.fromEntries(symbols.map((symbol) => [symbol, equityBefore > 0 ? units[symbol] * prices[symbol] / equityBefore : 0]));
      desired = keepUnquoted(desired, currentWeights, (symbol) => bars.get(symbol)[index].stale === true, config.grossLeverage);
      let oneWayTurnover = symbols.reduce((sum, symbol) => sum + Math.abs(desired[symbol] - currentWeights[symbol]), 0) / 2;
      if (config.maxTurnoverPerRebalance !== null && oneWayTurnover > config.maxTurnoverPerRebalance && oneWayTurnover > 0) {
        const blend = config.maxTurnoverPerRebalance / oneWayTurnover;
        for (const symbol of symbols) desired[symbol] = currentWeights[symbol] + (desired[symbol] - currentWeights[symbol]) * blend;
        oneWayTurnover = config.maxTurnoverPerRebalance;
      }
      totalTurnover += oneWayTurnover;
      const tradePlan = symbols.map((symbol) => {
        const targetNotional = desired[symbol] * equityBefore;
        const current = units[symbol] * prices[symbol];
        return { symbol, delta: targetNotional - current, price: prices[symbol] };
      });
      // Ventes d'abord : elles financent les achats sans levier implicite.
      tradePlan.sort((left, right) => left.delta - right.delta);
      for (const plan of tradePlan) {
        if (Math.abs(plan.delta) < 1e-8 || bars.get(plan.symbol)[index].stale) continue;
        const adv = (() => {
          const start = Math.max(0, index - config.advWindow);
          if (index <= start) return null;
          const values = [];
          for (let position = start; position < index; position += 1) {
            const bar = bars.get(plan.symbol)[position];
            if (!bar.stale && Number.isFinite(bar.volume) && Number.isFinite(bar.close) && bar.close > 0) values.push(bar.volume * bar.close);
          }
          return values.length ? mean(values) : null;
        })();
        const maxNotional = Number.isFinite(adv) && adv >= 0 ? config.participationRate * adv : Infinity;
        const requested = Math.abs(plan.delta);
        const executed = Math.min(requested, maxNotional);
        if (!(executed > 0)) continue;
        const participation = Number.isFinite(adv) && adv > 0 ? executed / adv : 0;
        const impactBps = config.impactCoefficientBps * Math.sqrt(participation);
        const totalSlippageBps = Math.max(0, config.slippageBps) + impactBps;
        const side = plan.delta > 0 ? 1 : -1;
        const executionPrice = plan.price * (1 + side * totalSlippageBps / 10000);
        const cost = executed * config.transactionCostBps / 10000;
        const quantity = executed / executionPrice;
        units[plan.symbol] += side * quantity;
        cash -= side * executed + cost;
        const slippageCost = executed * totalSlippageBps / 10000;
        totalCost += cost;
        totalSlippage += slippageCost;
        totalTradedNotional += executed;
        trades.push({
          date,
          symbol: plan.symbol,
          side: side > 0 ? 'buy' : 'sell',
          requested_notional: requested,
          executed_notional: executed,
          unfilled_notional: requested - executed,
          reference_price: plan.price,
          execution_price: executionPrice,
          quantity,
          participation,
          cost,
          slippage_cost: slippageCost,
          signal_date: dates[signalIndex],
        });
      }
      previousTargets = desired;
    } else if (signalIndex >= 0) {
      for (const symbol of symbols) desired[symbol] = previousTargets[symbol];
    }
    const equity = cash + symbols.reduce((sum, symbol) => sum + units[symbol] * prices[symbol], 0);
    const grossExposure = symbols.reduce((sum, symbol) => sum + Math.abs(units[symbol] * prices[symbol]), 0) / Math.max(equity, 1e-9);
    const netExposure = symbols.reduce((sum, symbol) => sum + units[symbol] * prices[symbol], 0) / Math.max(equity, 1e-9);
    daily.push({
      date,
      equity,
      return: previousEquity > 0 ? equity / previousEquity - 1 : 0,
      cash,
      gross_exposure: grossExposure,
      net_exposure: netExposure,
      positions: Object.fromEntries(symbols.map((symbol) => [symbol, units[symbol]])),
    });
    previousEquity = equity;
  }

  const equityCurve = daily.map((row) => row.equity);
  const metrics = performanceMetrics(dates, equityCurve, {
    riskFreeRatePct: config.riskFreeRatePct,
    turnover: totalTurnover,
    costs: totalCost + totalSlippage,
  });
  metrics.total_transaction_costs = totalCost;
  metrics.total_slippage_costs = totalSlippage;
  metrics.total_traded_notional = totalTradedNotional;
  metrics.trade_count = trades.length;
  metrics.average_gross_exposure = mean(daily.map((row) => row.gross_exposure));
  metrics.average_net_exposure = mean(daily.map((row) => row.net_exposure));

  // Benchmark sans coût.
  const benchmarkEquity = buyAndHold(symbols, bars, dates, config.initialCapital);
  const benchmarkMetrics = performanceMetrics(dates, benchmarkEquity, { riskFreeRatePct: config.riskFreeRatePct });

  return {
    status: 'ok',
    config,
    symbols,
    dates,
    daily,
    trades,
    metrics,
    benchmark: { kind: 'equal_weight_buy_and_hold', metrics: benchmarkMetrics, equity: benchmarkEquity },
    methodology: {
      kind: 'event_driven_signal_backtest',
      execution: `signal at close t, execution at close t+${config.executionLag}`,
      initial_capital: config.initialCapital,
      transaction_cost_bps: config.transactionCostBps,
      slippage_bps: config.slippageBps,
      impact_model: `${config.impactCoefficientBps} pb * sqrt(participation)`,
      participation_rate: config.participationRate,
      adv_window: config.advWindow,
      constraints: {
        long_only: config.longOnly,
        max_weight: config.maxWeight,
        gross_leverage: config.grossLeverage,
        max_turnover_per_rebalance: config.maxTurnoverPerRebalance,
      },
      limitations: [
        'Closes only: no order book, no historical spread, no intraday latency.',
        'Dividends, taxes, FX and corporate actions are not modeled.',
        'A stock that stops being quoted keeps its last price: the loss or the gain of a delisting is not counted.',
        'ADV is computed on strictly earlier trading sessions; missing volumes lift the participation cap and are flagged by the data.',
        'Execution at the next close does not guarantee an achievable price; cost scenarios must be compared.',
        'No real orders: historical and paper simulation only.',
      ],
    },
  };
}

/** Sensibilité aux coûts et au slippage (multiplicateurs explicites). */
export function costScenarios(input, { multipliers = [0, 1, 2, 5], ...config } = {}) {
  return multipliers.map((multiplier) => {
    const result = runBacktest({
      ...input,
      ...config,
      transactionCostBps: (config.transactionCostBps ?? 5) * multiplier,
      slippageBps: (config.slippageBps ?? 2) * multiplier,
      impactCoefficientBps: (config.impactCoefficientBps ?? 10) * multiplier,
    });
    return {
      multiplier,
      total_return_pct: result.metrics.total_return_pct,
      sharpe: result.metrics.sharpe,
      max_drawdown_pct: result.metrics.max_drawdown_pct,
      costs: result.metrics.costs,
    };
  });
}
