import {
  addCalendarDays,
  hasVerifiedClose,
  marketDate,
} from './marketQuotes.js';
import { rollingVarBacktest } from './riskModel.js';
import { benchmarkStats, ratioStats } from './quant/portfolioStats.js';
import {
  clamp,
  downsideDeviation,
  hashSeed,
  historicalExpectedShortfall,
  maxDrawdown,
  mean,
  mulberry32,
  omegaRatio,
  quantile,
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
  throw new Error(`Fréquence de rééquilibrage inconnue : ${frequency}`);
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
    note: 'Bootstrap sur les rendements reconstitués : ne corrige ni le biais de sélection ni le biais d’anticipation.',
  };
}

function advancedRiskMetrics(dates, values, returns, { maxDrawdownValue, cagr, rebalanceTurnover }) {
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
    sortino: downside > 0 && cagr !== null ? round(cagr / (downside * 100)) : null,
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
 * Valorise une allocation fixe sur les dates communes des clôtures disponibles.
 * Ce calcul rétrospectif ne reconstitue pas les signaux connus à l'époque : il subit
 * donc un biais d'anticipation. Aucun dividende, frais, fiscalité ou taux sans risque
 * n'est imputé par défaut ; aucune donnée manquante n'est remplacée par une valeur fictive.
 *
 * Le mode par défaut (`rebalance: 'none'`, coût nul) reproduit exactement la
 * reconstitution historique historique de Méridien. Les options de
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
} = {}) {
  if (!Array.isArray(allocations) || !allocations.length || allocations.some((a) => !a.ticker || !Number.isFinite(a.weight) || a.weight <= 0) ||
      new Set(allocations.map((a) => a.ticker)).size !== allocations.length || Math.abs(allocations.reduce((sum, a) => sum + a.weight, 0) - 1) > 0.001) {
    throw new Error('Allocation invalide : les poids positifs doivent totaliser 1 et les tickers être uniques.');
  }
  if (!['none', 'daily', 'monthly', 'quarterly', 'annually'].includes(rebalance)) throw new Error('Fréquence de rééquilibrage invalide.');
  if (!Number.isFinite(transactionCostBps) || transactionCostBps < 0 || transactionCostBps > 500) throw new Error('Coût de transaction invalide.');
  const end = addCalendarDays(marketDate(now, timezone), -1); // exclut la séance en cours
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - years);
  const start = startDate.toISOString().slice(0, 10);
  const query = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? ORDER BY date ASC');
  const companyQuery = db.prepare('SELECT currency FROM companies WHERE ticker = ?');
  const currencies = [...new Set(allocations.map((a) => companyQuery.get(a.ticker)?.currency || null))];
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
    label: 'Reconstitution historique des cours — allocation actuelle',
    model: 'meridien-backtest-2.0.0',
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
      note: rebalance === 'none'
        ? `Achat initial (coût d'entrée ${transactionCostBps} pb) puis dérive libre des poids, sans rééquilibrage.`
        : `Rééquilibrage ${rebalance} aux dates communes, avec ${transactionCostBps} pb de coût d'entrée et sur le turnover.`,
    },
    limitations: [
      'Allocation actuelle appliquée rétrospectivement : biais d’anticipation et de sélection.',
      rebalance === 'none' && transactionCostBps === 0
        ? 'Clôtures brutes, sans dividendes, frais, impôts ni change ; aucune performance totale.'
        : rebalance === 'none'
          ? `Clôtures brutes, sans dividendes, impôts ni change ; seul le coût d'entrée forfaitaire de ${transactionCostBps} pb est simulé.`
          : 'Clôtures brutes, sans dividendes, impôts ni change ; seuls les frais d’entrée et de rééquilibrage forfaitaires sont simulés.',
      'Seules les clôtures attestées et les dates communes aux valeurs sont retenues ; les séances absentes ne sont pas inventées.',
      'CAGR fourni uniquement sur au moins 365 jours ; volatilité annualisée approximative sur au moins 20 rendements et une série suffisamment régulière.',
      ...(!comparableCurrency ? ['Devises différentes ou inconnues : aucune agrégation sans taux de change vérifiés.'] : []),
      'Sharpe et comparaison à un indice non calculés sans taux et historique de référence vérifiés.',
      'La validation VaR (Kupiec/Christoffersen) porte sur une VaR historique glissante à 95 % ; elle mesure la couverture du modèle de risque, pas la qualité de l’allocation.',
      ...(reinvestDividends ? ['Le réinvestissement des dividendes demandé n’est pas modélisé dans ce calcul.'] : []),
      ...(demo ? ['Des cours proviennent du jeu de démonstration : les résultats ne décrivent pas le marché réel.'] : []),
      ...(rebalance !== 'none' ? [`Rééquilibrage ${rebalance} simulé ; le coût forfaitaire de ${transactionCostBps} pb ne couvre ni spread, ni slippage, ni impact de marché.`] : []),
    ],
  };
  if (dates.length < 2 || !comparableCurrency) {
    return {
      period: comparableCurrency ? 'Historique attesté insuffisant' : 'Devises incompatibles',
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
  let values;
  let rebalanceTurnover = 0;
  let rebalanceCount = 0;
  if (rebalance === 'none' && transactionCostBps === 0) {
    values = dates.map((date) => 100 * series.reduce((sum, s) => sum + s.weight * s.byDate.get(date).close / s.byDate.get(initial).close, 0));
  } else {
    // L'achat initial n'est pas gratuit : le coût d'entrée est prélevé avant
    // la première séance valorisée, puis les frais de rééquilibrage s'ajoutent.
    const entryCost = 100 * transactionCostBps / 10000;
    const investedValue = Math.max(0.0001, 100 - entryCost);
    // L'indice reste ancré à 100 (capital initial) ; le coût d'entrée se
    // matérialise sur la première séance valorisée, pas dans la base de calcul.
    let units = series.map((item) => item.weight * investedValue / item.byDate.get(initial).close);
    values = [100];
    for (let index = 1; index < dates.length; index += 1) {
      const date = dates[index];
      const prices = series.map((item) => item.byDate.get(date).close);
      let value = units.reduce((sum, quantity, assetIndex) => sum + quantity * prices[assetIndex], 0);
      if (isRebalanceDate(dates[index - 1], date, rebalance)) {
        const targetValues = series.map((item) => item.weight * value);
        const currentValues = units.map((quantity, assetIndex) => quantity * prices[assetIndex]);
        const turnover = value > 0 ? currentValues.reduce((sum, current, assetIndex) => sum + Math.abs(targetValues[assetIndex] - current), 0) / (2 * value) : 0;
        const cost = value * turnover * transactionCostBps / 10000;
        value = Math.max(0.0001, value - cost);
        units = series.map((item, assetIndex) => item.weight * value / prices[assetIndex]);
        rebalanceTurnover += turnover;
        rebalanceCount += 1;
      }
      values.push(value);
    }
  }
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
  const sharpe = Number.isFinite(riskFreeRatePct) && cagr !== null && volatility !== null && volatility > 0
    ? (cagr - riskFreeRatePct) / volatility
    : null;
  const riskMetrics = advancedRiskMetrics(dates, values, returns, {
    maxDrawdownValue,
    cagr,
    rebalanceTurnover,
  });
  riskMetrics.risk_free_rate_modeled = Number.isFinite(riskFreeRatePct);
  riskMetrics.risk_free_rate_pct = Number.isFinite(riskFreeRatePct) ? riskFreeRatePct : null;
  riskMetrics.rebalance_count = rebalanceCount;
  riskMetrics.initial_cost_pct = Number((transactionCostBps / 100).toFixed(4));
  riskMetrics.longest_drawdown_observations = drawdown.longest_duration_observations;
  methodology.risk_metrics = riskMetrics;
  if (Number.isFinite(riskFreeRatePct)) methodology.limitations.push(`Sharpe calculé avec un taux sans risque fourni de ${riskFreeRatePct} %, non vérifié par Méridien.`);
  // Statistiques Lean / vectorbt (convention arithmétique, voir docs/PORTFOLIO-STATISTICS.md) :
  // complémentaires du Sharpe historique ci-dessus (fondé sur le TCAC), sans le remplacer.
  const rfPerPeriod = Number.isFinite(riskFreeRatePct) ? (1 + riskFreeRatePct / 100) ** (1 / 252) - 1 : 0;
  methodology.ratio_statistics = returns.length >= 20 && regularEnough ? ratioStats(returns, { A: 252, rf: rfPerPeriod }) : null;
  methodology.benchmark = benchmarkComparison(db, benchmarkTicker, dates, returns, { now, timezone, rfPerPeriod, comparableCurrency, currency: comparableCurrency ? currencies[0] : null, regularEnough });
  if (bootstrapSamples > 0 && returns.length >= 12) {
    methodology.bootstrap = bootstrapConfidence(returns, {
      samples: clamp(Math.round(bootstrapSamples), 50, 2000),
      seed: hashSeed(`${allocations.map((a) => `${a.ticker}:${a.weight}`).join('|')}|${dates[0]}|${dates.at(-1)}`),
    });
  }
  return {
    period: `${initial} au ${dates.at(-1)}`,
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