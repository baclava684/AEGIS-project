import {
  addCalendarDays,
  hasVerifiedClose,
  marketDate,
} from './marketQuotes.js';
import { FIRST_LIST_YEAR, purchaseTax } from './purchaseTax.js';
import { rollingVarBacktest } from './riskModel.js';
import { benchmarkStats, ratioStats } from './quant/portfolioStats.js';
import {
  annualizedSharpe,
  annualizedSortino,
  clamp,
  downsideDeviation,
  hashSeed,
  historicalExpectedShortfall,
  maxDrawdown,
  mean,
  mulberry32,
  omegaRatio,
  periodicRate,
  quantile,
  RATIO_DEFINITION,
  standardDeviation,
  ulcerIndex,
} from './statistics.js';

const DAY_MS = 86400000;

function round(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function isRebalanceDate(previousDate, currentDate, frequency) {
  if (!previousDate || frequency === 'none') return false;
  if (frequency === 'daily') return true;
  if (frequency === 'monthly') return previousDate.slice(0, 7) !== currentDate.slice(0, 7);
  if (frequency === 'quarterly') {
    const previousQuarter = Math.floor((Number(previousDate.slice(5, 7)) - 1) / 3);
    const currentQuarter = Math.floor((Number(currentDate.slice(5, 7)) - 1) / 3);
    return previousDate.slice(0, 4) !== currentDate.slice(0, 4) || previousQuarter !== currentQuarter;
  }
  if (frequency === 'annually') return previousDate.slice(0, 4) !== currentDate.slice(0, 4);
  throw new Error(`Unknown rebalancing frequency: ${frequency}`);
}

function monthlyReturns(dates, values) {
  const months = new Map();
  for (let index = 1; index < values.length; index += 1) {
    const month = dates[index].slice(0, 7);
    if (!months.has(month)) months.set(month, { start: values[index - 1], end: values[index] });
    else months.get(month).end = values[index];
  }
  return [...months.entries()].map(([month, item]) => ({ month, return_pct: Number(((item.end / item.start - 1) * 100).toFixed(4)) }));
}

function bootstrapConfidence(returns, { samples, seed }) {
  if (!samples || returns.length < 12) return null;
  const random = mulberry32(seed);
  const blockLength = clamp(Math.round(Math.sqrt(returns.length)), 2, 12);
  const totalReturns = [];
  const drawdowns = [];
  for (let sample = 0; sample < samples; sample += 1) {
    const simulated = [];
    while (simulated.length < returns.length) {
      const start = Math.floor(random() * returns.length);
      for (let offset = 0; offset < blockLength && simulated.length < returns.length; offset += 1) {
        simulated.push(returns[(start + offset) % returns.length]);
      }
    }
    let value = 100;
    const path = [value];
    for (const dailyReturn of simulated) {
      value *= 1 + dailyReturn;
      path.push(value);
    }
    totalReturns.push((value / 100 - 1) * 100);
    drawdowns.push(maxDrawdown(path).max_drawdown * 100);
  }
  return {
    method: 'moving_block_bootstrap',
    samples,
    block_length: blockLength,
    total_return_pct_ci90: [round(quantile(totalReturns, 0.05)), round(quantile(totalReturns, 0.95))],
    max_drawdown_pct_ci90: [round(quantile(drawdowns, 0.05)), round(quantile(drawdowns, 0.95))],
    probability_positive_pct: round(totalReturns.filter((value) => value > 0).length / totalReturns.length * 100),
    note: 'Bootstrap on reconstructed returns: corrects neither selection bias nor look-ahead bias.',
  };
}

function advancedRiskMetrics(dates, values, returns, { maxDrawdownValue, cagr, rebalanceTurnover, sortino }) {
  const dailyVolatility = standardDeviation(returns);
  const downside = downsideDeviation(returns, 0, 252);
  const expectedShortfall = historicalExpectedShortfall(returns, 0.05);
  const monthly = monthlyReturns(dates, values);
  const monthlyValues = monthly.map((item) => item.return_pct / 100);
  const avgMonthly = mean(monthlyValues);
  const positiveMonths = monthlyValues.filter((value) => value > 0).length;
  const lowerTail = quantile(returns, 0.05);
  const upperTail = quantile(returns, 0.95);
  return {
    sortino: round(sortino, 4),
    ratio_definition: RATIO_DEFINITION,
    calmar: cagr !== null && maxDrawdownValue < 0 ? round(cagr / Math.abs(maxDrawdownValue)) : null,
    daily_volatility_pct: dailyVolatility === null ? null : round(dailyVolatility * 100, 4),
    downside_volatility_annualized_pct: downside === null ? null : round(downside * 100),
    value_at_risk_95_daily_pct: expectedShortfall.value_at_risk === null ? null : round(expectedShortfall.value_at_risk * 100, 4),
    expected_shortfall_95_daily_pct: expectedShortfall.expected_shortfall === null ? null : round(expectedShortfall.expected_shortfall * 100, 4),
    tail_ratio: lowerTail !== null && upperTail !== null && Math.abs(lowerTail) > 1e-12 ? round(upperTail / Math.abs(lowerTail), 4) : null,
    // Ratio d'Omega (gain seuil 0 %) : agrège tout le bilan rendement/risque
    // en un seul nombre au-dessus de 1. Méthode issue de Vibe-Trading (MIT),
    // agent/backtest/metrics.py `omega_ratio`.
    omega_ratio: omegaRatio(returns, 0),
    ulcer_index_pct: round(ulcerIndex(values), 4),
    best_day_pct: returns.length ? round(Math.max(...returns) * 100, 4) : null,
    worst_day_pct: returns.length ? round(Math.min(...returns) * 100, 4) : null,
    positive_days_pct: returns.length ? round(returns.filter((value) => value > 0).length / returns.length * 100) : null,
    positive_months_pct: monthly.length ? round(positiveMonths / monthly.length * 100) : null,
    average_month_pct: avgMonthly === null ? null : round(avgMonthly * 100, 4),
    monthly_returns: monthly,
    turnover_pct: round(rebalanceTurnover * 100, 4),
    risk_metrics_observations: returns.length,
    risk_free_rate_modeled: false,
    // Validation hors échantillon du modèle de risque : la VaR historique
    // glissante (fenêtre 250 j, 95 %) est confrontée aux rendements réalisés
    // (Kupiec, Christoffersen, couverture conditionnelle). `null` si
    // l'échantillon est trop court — jamais un verdict inventé.
    var_model_validation: rollingVarBacktest(returns, { confidence: 0.95, window: 250 }),
  };
}

/**
 * Value of the portfolio on each date, from 100. The first purchase is not free: its costs are taken before the first session that is valued. A rebalancing pays the fees on what it sells
 * and on what it buys, and the tax of each country on what it buys only.
 * @param {(share: any, date: string) => number} taxOn tax on a purchase, as a fraction of its amount
 */
function valuePath(series, dates, { rebalance, transactionCostBps, taxOn }) {
  const initial = dates[0];
  const initialTax = series.reduce((sum, share) => sum + share.weight * taxOn(share, initial), 0);
  const free = { values: [], turnover: 0, rebalanceCount: 0, initialTax, tax: initialTax };
  if (rebalance === 'none' && transactionCostBps === 0 && initialTax === 0) {
    return { ...free, values: dates.map((date) => 100 * series.reduce((sum, s) => sum + s.weight * s.byDate.get(date).close / s.byDate.get(initial).close, 0)) };
  }
  // L'indice reste ancré à 100 (capital initial) ; le coût d'entrée se matérialise sur la première séance valorisée, pas dans la base de calcul.
  const investedValue = Math.max(0.0001, 100 * (1 - transactionCostBps / 10000 - initialTax));
  let units = series.map((item) => item.weight * investedValue / item.byDate.get(initial).close);
  const path = { ...free, values: [100] };
  for (let index = 1; index < dates.length; index += 1) {
    const date = dates[index];
    const prices = series.map((item) => item.byDate.get(date).close);
    let value = units.reduce((sum, quantity, assetIndex) => sum + quantity * prices[assetIndex], 0);
    if (isRebalanceDate(dates[index - 1], date, rebalance)) {
      const moves = series.map((item, assetIndex) => item.weight * value - units[assetIndex] * prices[assetIndex]);
      const turnover = value > 0 ? moves.reduce((sum, move) => sum + Math.abs(move), 0) / (2 * value) : 0;
      const tax = value > 0 ? moves.reduce((sum, move, assetIndex) => sum + Math.max(0, move) * taxOn(series[assetIndex], date), 0) / value : 0;
      // `turnover` is half of what is exchanged: what is sold pays, and what is bought with it pays too, like the first purchase and like every simulated order.
      value = Math.max(0.0001, value * (1 - 2 * turnover * transactionCostBps / 10000 - tax));
      units = series.map((item, assetIndex) => item.weight * value / prices[assetIndex]);
      path.turnover += turnover; path.tax += tax; path.rebalanceCount += 1;
    }
    path.values.push(value);
  }
  return path;
}

/** What the figures leave out, said with each result. */
function costLimit({ rebalance, transactionCostBps, purchaseTaxes }) {
  if (purchaseTaxes) return `Raw closes, excluding dividends and FX; fees of ${transactionCostBps} bp and the taxes on purchases are simulated.`;
  if (rebalance === 'none' && transactionCostBps === 0) return 'Raw closes, excluding dividends, fees, taxes and FX; no total performance.';
  return rebalance === 'none' ? `Raw closes, excluding dividends, taxes and FX; only the flat entry cost of ${transactionCostBps} bp is simulated.`
    : 'Raw closes, excluding dividends, taxes and FX; only flat entry and rebalancing fees are simulated.';
}
export const PURCHASE_TAX_LIMIT = `Taxes on purchases of French, Italian and British shares, at the rate of the day of each purchase; before ${FIRST_LIST_YEAR}, with the French list of ${FIRST_LIST_YEAR}. Those of other countries are not counted.`;

/**
 * Valorise une allocation fixe sur les dates communes des clôtures disponibles.
 * Ce calcul rétrospectif ne reconstitue pas les signaux connus à l'époque : il subit
 * donc un biais d'anticipation. Aucun dividende, frais, fiscalité ou taux sans risque
 * n'est imputé par défaut ; aucune donnée manquante n'est remplacée par une valeur fictive.
 *
 * Le mode par défaut (`rebalance: 'none'`, coût nul) reproduit exactement la
 * reconstitution historique historique d’AEGIS. Les options de
 * rééquilibrage et de frais sont explicites et consignées dans la méthodologie.
 */
/**
 * Comparaison à une référence explicite (un titre présent en base, cours attestés) alignée sur
 * les dates du portefeuille. Jamais d'indice reconstruit ni de valeur supposée : statut et motif
 * explicites lorsque la comparaison est impossible.
 */
function benchmarkComparison(db, ticker, dates, returns, { now, timezone, rfPerPeriod, comparableCurrency, currency, regularEnough }) {
  if (!ticker) return { status: 'not_requested', ticker: null };
  const clean = String(ticker).trim();
  if (!/^[A-Za-z0-9.^_=-]{1,32}$/.test(clean)) return { status: 'invalid_ticker', ticker: null };
  const company = db.prepare('SELECT currency FROM companies WHERE ticker = ?').get(clean);
  const benchCurrency = company?.currency ?? null;
  if (!comparableCurrency || (benchCurrency && benchCurrency !== currency)) {
    return { status: 'incompatible_currencies', ticker: clean, currency: benchCurrency };
  }
  if (dates.length < 21 || !regularEnough) return { status: 'insufficient_data', ticker: clean };
  const rows = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? ORDER BY date ASC')
    .all(clean, dates[0], dates.at(-1)).filter((r) => Number.isFinite(r.close) && r.close > 0 && hasVerifiedClose(r, { now, timezone }));
  const byDate = new Map(rows.map((r) => [r.date, r.close]));
  if (!dates.every((d) => byDate.has(d))) {
    const missing = dates.filter((d) => !byDate.has(d)).length;
    return { status: 'insufficient_data', ticker: clean, missing_dates: missing };
  }
  const benchReturns = dates.slice(1).map((d, i) => byDate.get(d) / byDate.get(dates[i]) - 1);
  const stats = benchmarkStats(returns, benchReturns, { A: 252, rf: rfPerPeriod });
  const portfolioTotal = returns.reduce((acc, r) => acc * (1 + r), 1) - 1;
  const benchmarkTotal = benchReturns.reduce((acc, r) => acc * (1 + r), 1) - 1;
  return {
    status: 'calculated',
    ticker: clean,
    observations: dates.length,
    benchmark_total_return_pct: benchmarkTotal * 100,
    excess_total_return_pct: (portfolioTotal - benchmarkTotal) * 100,
    statistics: stats,
  };
}

export function historicalBacktest(db, allocations, {
  now = new Date(),
  years = 3,
  reinvestDividends = true,
  timezone = 'Europe/Paris',
  rebalance = 'none',
  transactionCostBps = 0,
  riskFreeRatePct = null,
  bootstrapSamples = 0,
  benchmarkTicker = null,
  purchaseTaxes = false,
} = {}) {
  if (!Array.isArray(allocations) || !allocations.length || allocations.some((a) => !a.ticker || !Number.isFinite(a.weight) || a.weight <= 0) ||
      new Set(allocations.map((a) => a.ticker)).size !== allocations.length || Math.abs(allocations.reduce((sum, a) => sum + a.weight, 0) - 1) > 0.001) {
    throw new Error('Invalid allocation: positive weights must sum to 1 and tickers must be unique.');
  }
  if (!['none', 'daily', 'monthly', 'quarterly', 'annually'].includes(rebalance)) throw new Error('Invalid rebalancing frequency.');
  if (!Number.isFinite(transactionCostBps) || transactionCostBps < 0 || transactionCostBps > 500) throw new Error('Invalid transaction cost.');
  const end = addCalendarDays(marketDate(now, timezone), -1); // exclut la séance en cours
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - years);
  const start = startDate.toISOString().slice(0, 10);
  const query = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? ORDER BY date ASC');
  const companyQuery = db.prepare('SELECT currency, isin FROM companies WHERE ticker = ?');
  const companies = new Map(allocations.map((a) => [a.ticker, companyQuery.get(a.ticker)]));
  const currencies = [...new Set(allocations.map((a) => companies.get(a.ticker)?.currency || null))];
  const taxOf = (ticker, date) => purchaseTax({ ticker, isin: companies.get(ticker)?.isin }, date);
  const taxOn = (share, date) => (purchaseTaxes ? taxOf(share.ticker, date).bps / 10000 : 0);
  const comparableCurrency = currencies.length === 1 && currencies[0] !== null;
  const series = allocations.map((a) => {
    const rows = query.all(a.ticker, start, end).filter((r) => Number.isFinite(r.close) && r.close > 0 && hasVerifiedClose(r, { now, timezone }));
    return { ticker: a.ticker, weight: a.weight, rows, byDate: new Map(rows.map((r) => [r.date, r])) };
  });
  const dates = series.length ? series[0].rows.map((r) => r.date).filter((date) => series.every((s) => s.byDate.has(date))) : [];
  const sourceNames = [...new Set(series.flatMap((s) => s.rows.map((r) => r.source)).filter(Boolean))].sort();
  const demo = sourceNames.some((s) => /seed:|demo|démonstration/i.test(s));
  const methodology = {
    kind: 'historical_price_only',
    label: 'Historical price reconstruction — current allocation',
    model: 'aegis-backtest-2.2.0',
    status: !comparableCurrency ? 'incompatible_currencies' : (dates.length >= 2 ? 'calculated' : 'insufficient_data'),
    requested_start: start,
    requested_end: end,
    currency: comparableCurrency ? currencies[0] : null,
    sources: sourceNames,
    demo_data: demo,
    dates,
    rebalancing: {
      frequency: rebalance,
      transaction_cost_bps: transactionCostBps,
      initial_cost_bps: transactionCostBps,
      // Rate on the last day of the period, for each stock; `null` when the taxes were not asked for.
      purchase_taxes: purchaseTaxes ? allocations.map(({ ticker }) => { const { bps, status } = taxOf(ticker, end); return { ticker, bps, status }; }) : null,
      note: `${rebalance === 'none'
        ? `Initial purchase (entry cost ${transactionCostBps} bp), then weights drift freely, with no rebalancing.`
        : `${rebalance} rebalancing on common dates, with ${transactionCostBps} bp on every purchase and on every sale.`}${purchaseTaxes ? ' Taxes on purchases are added.' : ''}`,
    },
    limitations: [
      'Current allocation applied retrospectively: look-ahead and selection bias.',
      costLimit({ rebalance, transactionCostBps, purchaseTaxes }),
      ...(purchaseTaxes ? [PURCHASE_TAX_LIMIT] : []),
      'Only attested closes and dates common to all securities are kept; missing sessions are not invented.',
      'CAGR provided only over at least 365 days; annualized volatility is approximate, over at least 20 returns and a sufficiently regular series.',
      ...(!comparableCurrency ? ['Different or unknown currencies: no aggregation without verified exchange rates.'] : []),
      'Sharpe and benchmark comparison not computed without a verified rate and reference history.',
      'The VaR validation (Kupiec/Christoffersen) applies to a rolling 95% historical VaR; it measures the coverage of the risk model, not the quality of the allocation.',
      ...(reinvestDividends ? ['The requested dividend reinvestment is not modeled in this calculation.'] : []),
      ...(demo ? ['Some quotes come from the demo dataset: the results do not describe the real market.'] : []),
      ...(rebalance !== 'none' ? [`${rebalance} rebalancing simulated; the flat cost of ${transactionCostBps} bp covers neither spread, slippage nor market impact.`] : []),
    ],
  };
  if (dates.length < 2 || !comparableCurrency) {
    return {
      period: comparableCurrency ? 'Insufficient attested history' : 'Incompatible currencies',
      start_date: dates[0] || null,
      end_date: dates.at(-1) || null,
      observations: dates.length,
      total_return: null,
      cagr: null,
      volatility: null,
      sharpe: null,
      max_drawdown: null,
      dividend_yield: null,
      vs_benchmark: null,
      benchmark_name: null,
      curve: [],
      methodology,
    };
  }

  const initial = dates[0];
  const { values, turnover: rebalanceTurnover, rebalanceCount, initialTax, tax } = valuePath(series, dates, { rebalance, transactionCostBps, taxOn });
  const curve = values.map((value) => round(value, 4));
  const returns = values.slice(1).map((value, i) => value / values[i] - 1);
  const avg = mean(returns);
  const variance = returns.reduce((a, r) => a + (r - avg) ** 2, 0) / Math.max(1, returns.length);
  const drawdown = maxDrawdown(values);
  const maxDrawdownValue = drawdown.max_drawdown * 100;
  const days = Math.round((Date.parse(`${dates.at(-1)}T00:00:00Z`) - Date.parse(`${initial}T00:00:00Z`)) / DAY_MS);
  const ratio = values.at(-1) / values[0];
  const gaps = dates.slice(1).map((date, i) => (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dates[i]}T00:00:00Z`)) / DAY_MS);
  const regularEnough = days > 0 && returns.length / days * 365.25 >= 200 && gaps.every((gap) => gap <= 7);
  const cagr = days >= 365 ? (ratio ** (365.25 / days) - 1) * 100 : null;
  const volatility = returns.length >= 20 && regularEnough ? Math.sqrt(variance * 252) * 100 : null;
  // Un taux inconnu n'est pas un taux nul ; sous un an ou sur une série irrégulière, rien n'est annualisé.
  const rfPerPeriod = Number.isFinite(riskFreeRatePct) ? periodicRate(riskFreeRatePct) : 0;
  const annualizable = Number.isFinite(riskFreeRatePct) && cagr !== null && volatility !== null;
  const sharpe = annualizable ? annualizedSharpe(returns, { rfPerPeriod }) : null;
  const riskMetrics = advancedRiskMetrics(dates, values, returns, {
    maxDrawdownValue,
    cagr,
    rebalanceTurnover,
    sortino: annualizable ? annualizedSortino(returns, { rfPerPeriod }) : null,
  });
  riskMetrics.risk_free_rate_modeled = Number.isFinite(riskFreeRatePct);
  riskMetrics.risk_free_rate_pct = Number.isFinite(riskFreeRatePct) ? riskFreeRatePct : null;
  riskMetrics.rebalance_count = rebalanceCount;
  riskMetrics.initial_cost_pct = Number((transactionCostBps / 100).toFixed(4));
  // Sums of shares of the value of the day: what the taxes took from the performance, about.
  riskMetrics.initial_tax_pct = purchaseTaxes ? round(initialTax * 100, 4) : null;
  riskMetrics.purchase_tax_pct = purchaseTaxes ? round(tax * 100, 4) : null;
  riskMetrics.longest_drawdown_observations = drawdown.longest_duration_observations;
  methodology.risk_metrics = riskMetrics;
  if (Number.isFinite(riskFreeRatePct)) methodology.limitations.push(`Sharpe computed with a supplied risk-free rate of ${riskFreeRatePct}%, not verified by AEGIS.`);
  // Statistiques détaillées (docs/PORTFOLIO-STATISTICS.md), même définition ; le taux utilisé est dit, y compris quand il vaut 0 faute de mieux.
  methodology.ratio_statistics = returns.length >= 20 && regularEnough
    ? { ...ratioStats(returns, { A: 252, rf: rfPerPeriod, mar: rfPerPeriod }), risk_free_rate_pct: Number.isFinite(riskFreeRatePct) ? riskFreeRatePct : 0 }
    : null;
  methodology.benchmark = benchmarkComparison(db, benchmarkTicker, dates, returns, { now, timezone, rfPerPeriod, comparableCurrency, currency: comparableCurrency ? currencies[0] : null, regularEnough });
  if (bootstrapSamples > 0 && returns.length >= 12) {
    methodology.bootstrap = bootstrapConfidence(returns, {
      samples: clamp(Math.round(bootstrapSamples), 50, 2000),
      seed: hashSeed(`${allocations.map((a) => `${a.ticker}:${a.weight}`).join('|')}|${dates[0]}|${dates.at(-1)}`),
    });
  }
  return {
    period: `${initial} to ${dates.at(-1)}`,
    start_date: initial,
    end_date: dates.at(-1),
    observations: dates.length,
    total_return: round((ratio - 1) * 100),
    cagr: round(cagr),
    volatility: round(volatility),
    sharpe: round(sharpe, 4),
    max_drawdown: round(maxDrawdownValue),
    dividend_yield: null,
    vs_benchmark: methodology.benchmark?.status === 'calculated' ? round(methodology.benchmark.excess_total_return_pct) : null,
    benchmark_name: methodology.benchmark?.status === 'calculated' ? methodology.benchmark.ticker : null,
    curve,
    methodology,
  };
}