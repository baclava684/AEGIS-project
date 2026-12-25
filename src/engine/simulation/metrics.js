/**
 * Mesures de performance d'une simulation événementielle.
 *
 * Les métriques sont calculées sur la courbe de capitaux réellement constatée
 * après frais, slippage et exécutions partielles. Aucun indicateur ne dépend
 * des poids cibles : seuls le cash et les positions comptabilisés comptent.
 *
 * @module engine/simulation/metrics
 */

import {
  RATIO_DEFINITION,
  annualizedSharpe,
  annualizedSortino,
  historicalExpectedShortfall,
  maxDrawdown,
  mean,
  omegaRatio,
  periodicRate,
  standardDeviation,
  ulcerIndex,
} from '../statistics.js';

const DAY_MS = 86400000;
const round = (value, digits = 4) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

const returnsAlong = (path) => path.slice(1).map((value, index) => (path[index] > 0 ? value / path[index] - 1 : null)).filter(Number.isFinite);

/**
 * @param {Object} input
 * @param {string[]} input.dates
 * @param {number[]} input.equity
 * @param {number[]} input.cash
 * @param {number[]} input.positionsValue
 * @param {number[]} input.turnover
 * @param {number[]} input.fees
 * @param {number[]} input.taxes paid by the buyer, apart from the fees
 * @param {number[]} input.slippage
 * @param {Object[]} input.orders
 * @param {Object[]} input.fills
 * @param {number} input.initialCash
 * @param {number|null} input.riskFreeRatePct
 * @param {number} [input.startingEquity] value just before the first date, when the first date is itself a day of results (the test part of a walk-forward): without
 *   it, a loss of that day is in the total return, but not in the drawdown nor in the volatility
 */
export function summarizeSimulation({
  dates,
  equity,
  cash,
  positionsValue,
  turnover,
  fees,
  taxes,
  slippage,
  orders,
  fills,
  initialCash,
  riskFreeRatePct = null,
  startingEquity,
}) {
  const path = [startingEquity, ...equity].filter(Number.isFinite);
  const returns = returnsAlong(path);
  const days = dates.length > 1
    ? Math.round((Date.parse(`${dates.at(-1)}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / DAY_MS)
    : 0;
  const totalReturn = equity.length && initialCash > 0 ? equity.at(-1) / initialCash - 1 : null;
  const cagr = totalReturn !== null && days >= 365 && equity.at(-1) > 0
    ? ((1 + totalReturn) ** (365.25 / days) - 1) * 100
    : null;
  const dailyVolatility = standardDeviation(returns, { sample: true });
  const volatility = dailyVolatility !== null && returns.length >= 20 ? dailyVolatility * Math.sqrt(252) * 100 : null;
  const drawdown = maxDrawdown(path);
  const annualizable = cagr !== null && Number.isFinite(riskFreeRatePct);
  const rate = { rfPerPeriod: annualizable ? periodicRate(riskFreeRatePct) : 0 };
  const tail = historicalExpectedShortfall(returns, 0.05);
  const exposures = equity.map((value, index) => (value > 0 ? positionsValue[index] / value : 0));
  const cashRatios = equity.map((value, index) => (value > 0 ? cash[index] / value : 1));
  const rejected = orders.filter((order) => ['rejected', 'expired', 'cancelled'].includes(order.status));
  return {
    observations: equity.length,
    start_date: dates[0] || null,
    end_date: dates.at(-1) || null,
    calendar_days: days,
    initial_cash: round(initialCash, 2),
    final_equity: round(equity.at(-1), 2),
    total_return_pct: totalReturn === null ? null : round(totalReturn * 100),
    cagr_pct: cagr === null ? null : round(cagr),
    volatility_annualized_pct: volatility === null ? null : round(volatility),
    sharpe: annualizable ? round(annualizedSharpe(returns, rate)) : null,
    sortino: annualizable ? round(annualizedSortino(returns, rate)) : null,
    ratio_definition: RATIO_DEFINITION,
    calmar: cagr !== null && drawdown?.max_drawdown < 0 ? round(cagr / Math.abs(drawdown.max_drawdown * 100)) : null,
    max_drawdown_pct: drawdown ? round(drawdown.max_drawdown * 100) : null,
    longest_drawdown_observations: drawdown?.longest_duration_observations ?? null,
    value_at_risk_95_daily_pct: tail.value_at_risk === null ? null : round(tail.value_at_risk * 100),
    expected_shortfall_95_daily_pct: tail.expected_shortfall === null ? null : round(tail.expected_shortfall * 100),
    omega_ratio: omegaRatio(returns, 0),
    ulcer_index_pct: equity.length ? round(ulcerIndex(path)) : null,
    positive_days_pct: returns.length ? round(returns.filter((value) => value > 0).length / returns.length * 100, 2) : null,
    average_exposure_pct: exposures.length ? round(mean(exposures) * 100, 2) : null,
    average_cash_pct: cashRatios.length ? round(mean(cashRatios) * 100, 2) : null,
    total_turnover_pct: round(turnover.reduce((sum, value) => sum + value, 0) * 100, 2),
    average_daily_turnover_pct: turnover.length ? round(mean(turnover) * 100, 4) : null,
    total_fees: round(fees.reduce((sum, value) => sum + value, 0), 2),
    total_taxes: round(taxes.reduce((sum, value) => sum + value, 0), 2),
    total_slippage: round(slippage.reduce((sum, value) => sum + value, 0), 2),
    orders: orders.length,
    filled_orders: orders.filter((order) => order.status === 'filled').length,
    partially_filled_orders: orders.filter((order) => order.status === 'partial').length,
    rejected_or_expired_orders: rejected.length,
    fills: fills.length,
    risk_free_rate_pct: Number.isFinite(riskFreeRatePct) ? riskFreeRatePct : null,
    methodology: {
      returns: 'close_to_close_on_marked_equity',
      annualization: 252,
      risk_free_rate_source: Number.isFinite(riskFreeRatePct) ? 'user_supplied_unverified' : null,
      limitations: [
        'The metrics describe this simulation, not future performance.',
        'Prices must be adjusted for splits and dividends upstream; the engine does not reconstruct them.',
        'Slippage is a deterministic model, not a guarantee of market execution.',
      ],
    },
  };
}
