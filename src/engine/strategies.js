import { displayValue } from '../valueLabels.js';
import { computeDividendYields, epsOfTwelveMonths, latestDividend } from './dividends.js';
import crypto from 'node:crypto';
import { slugify } from '../vault/vaultClient.js';
import { httpError } from '../errors.js';
import { historicalBacktest } from './backtest.js';
import { buildMarketFeatures } from './forecasting.js';
import {
  constrainedScoreTiltedHrp,
  correlationBetween,
  covarianceFromReturns,
  groupExposures,
  portfolioVolatilityPct,
  returnsFromCommonCloses,
  riskContributions,
} from './portfolio.js';
import { filingCurrency, hasVerifiedClose, isDemoSource, isUntrustedSource, marketDate, marketSchedule } from './marketQuotes.js';
import { clamp, mean, median, simpleReturns, standardDeviation, medianAbsoluteDeviation } from './statistics.js';
import { rollBack } from '../db/transaction.js';
import { LATEST_PERIOD_FIRST } from './yearBefore.js';

const STRATEGY_MODEL = 'aegis-multifactor-hrp-1.0.0';

function finiteMean(values) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? mean(clean) : null;
}

function robustZScores(valuesByTicker, tickers) {
  const values = tickers.map((ticker) => valuesByTicker[ticker]).filter(Number.isFinite);
  const center = median(values);
  const mad = medianAbsoluteDeviation(values);
  const deviation = standardDeviation(values);
  const scale = Math.max(mad || 0, deviation || 0, 1e-9);
  const result = {};
  for (const ticker of tickers) {
    const value = valuesByTicker[ticker];
    result[ticker] = Number.isFinite(value) && center !== null
      ? Number(clamp((value - center) / scale, -3, 3).toFixed(4))
      : null;
  }
  return result;
}

function selectionScore({ factors, factorWeights, quality, riskLevel, targetVolatility }) {
  const totalWeight = Object.values(factorWeights).reduce((sum, value) => sum + value, 0);
  let weightedZ = 0;
  let availableWeight = 0;
  const contributions = {};
  for (const [name, weight] of Object.entries(factorWeights)) {
    const z = factors[name]?.z;
    if (Number.isFinite(z)) {
      weightedZ += z * weight;
      availableWeight += weight;
      contributions[name] = Number((z * weight / totalWeight).toFixed(4));
    } else {
      contributions[name] = null;
    }
  }
  const coverage = totalWeight > 0 ? availableWeight / totalWeight : 0;
  const normalizedSignal = totalWeight > 0 ? weightedZ / totalWeight : 0;
  const information = clamp(coverage * (0.55 + 0.45 * quality), 0, 1);
  let score = 50 + 18 * normalizedSignal * information - 7 * (1 - information);
  const volatility = factors.low_risk?.raw === null || factors.low_risk?.raw === undefined ? null : -factors.low_risk.raw;
  if (volatility !== null) {
    const coefficient = riskLevel === 'faible' ? 0.80 : riskLevel === 'moderee' ? 0.40 : 0.15;
    score -= Math.max(0, volatility * 100 - targetVolatility) * coefficient;
  } else {
    score -= riskLevel === 'faible' ? 6 : riskLevel === 'moderee' ? 3 : 1;
  }
  return {
    score: Number(clamp(score, 1, 99).toFixed(3)),
    coverage: Number(coverage.toFixed(4)),
    information: Number(information.toFixed(4)),
    contributions,
  };
}

/**
 * Corrélation de deux séries de clôtures **sur leurs dates communes**.
 *
 * `correlationBetween` apparie les rendements par indice : deux séries de
 * longueurs différentes (séances manquantes, introduction récente) seraient
 * comparées à des dates différentes. Avant le 2026-12-03, la pénalité de
 * corrélation de la sélection utilisait cet appariement par indice et pouvait
 * donc mesurer une corrélation qui n'existe pas.
 *
 * @param {Map<string, number>} closesA  date → clôture
 * @param {Map<string, number>} closesB  date → clôture
 * @returns {number|null} Corrélation, ou `null` si moins de 4 dates communes.
 */
function alignedCorrelation(closesA, closesB) {
  if (!closesA || !closesB) return null;
  const dates = [...closesA.keys()].filter((date) => closesB.has(date)).sort();
  if (dates.length < 4) return null;
  return correlationBetween(
    simpleReturns(dates.map((date) => closesA.get(date))),
    simpleReturns(dates.map((date) => closesB.get(date))),
  );
}

/**
 * Sélection gloutonne diversifiée : pénalité sectorielle et pénalité de
 * corrélation moyenne avec les titres déjà retenus. Une corrélation n'est
 * calculée que sur les dates communes des clôtures attestées ; sans historique
 * suffisant, aucune pénalité n'est inventée.
 */
function diversifiedSelection(scored, limit = 4, { closesByTicker = new Map(), correlationPenalty = 6 } = {}) {
  const remaining = scored.slice();
  const selected = [];
  const selectionDiagnostics = [];
  while (remaining.length && selected.length < Math.min(limit, scored.length)) {
    let bestIndex = 0;
    let bestAdjusted = -Infinity;
    let bestDetail = null;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      const sameSector = selected.filter((item) => item.co.sector === candidate.co.sector).length;
      const correlations = selected
        .map((item) => alignedCorrelation(closesByTicker.get(candidate.co.ticker), closesByTicker.get(item.co.ticker)))
        .filter((value) => Number.isFinite(value));
      const averageCorrelation = correlations.length ? mean(correlations) : null;
      const correlationDrag = averageCorrelation === null ? 0 : Math.max(0, averageCorrelation) * correlationPenalty;
      const adjusted = candidate.score - sameSector * 5.5 - correlationDrag;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIndex = index;
        bestDetail = { sector_penalty: Number((sameSector * 5.5).toFixed(3)), average_correlation: averageCorrelation, correlation_penalty: Number(correlationDrag.toFixed(3)) };
      }
    }
    const chosen = remaining.splice(bestIndex, 1)[0];
    selected.push(chosen);
    selectionDiagnostics.push({ ticker: chosen.co.ticker, adjusted_score: Number(bestAdjusted.toFixed(3)), ...bestDetail });
  }
  return { selected, selectionDiagnostics };
}

function allocationRationale(item) {
  const factors = item.factor_scores;
  const strengths = Object.entries(factors)
    .filter(([, value]) => Number.isFinite(value?.z))
    .sort((a, b) => Math.abs(b[1].z) - Math.abs(a[1].z))
    .slice(0, 2)
    .map(([name, value]) => `${name} ${value.z >= 0 ? 'favorable' : 'unfavorable'} (z=${value.z})`);
  return `Yield ${item.divYield === null ? 'missing data' : `${item.divYield.toFixed(2)}%`}, volatility ${item.vol === null ? 'missing data' : `${item.vol.toFixed(1)}%`}, sector ${displayValue(item.co.sector)}. Multifactor score ${item.model_score}/100${strengths.length ? `; ${strengths.join(', ')}` : ''}${item.quality === 'demo' ? '; demo data' : item.quality === 'unverified' ? '; provenance to be verified' : ''}.`;
}

/** Short name that no strategy has: four characters are 65,536 possibilities, and two strategies of the same name drew the same one from time to time. */
function freeSlug(db, name) {
  const taken = db.prepare('SELECT 1 FROM strategies WHERE slug = ?');
  let slug;
  do slug = `${name}-${crypto.randomBytes(2).toString('hex')}`; while (taken.get(slug));
  return slug;
}

/** Sociétés de l'univers élargi aux données assez longues, continues et liquides pour une allocation. */
export function eligibleUniverseCompanies(db, { minSessions = 500, minMedianTurnover = 1_000_000, breakLogReturn = Math.log(2.5) } = {}) {
  const rowsStmt = db.prepare("SELECT close, volume FROM quotes_daily WHERE ticker = ? AND close > 0 AND source NOT LIKE 'seed:%' ORDER BY date DESC LIMIT 756");
  return db.prepare('SELECT * FROM companies WHERE watchlist = 0').all().filter((c) => {
    const rows = rowsStmt.all(c.ticker);
    if (rows.length < Math.min(minSessions, 756)) return false;
    for (let k = 1; k < rows.length; k += 1) if (Math.abs(Math.log(rows[k - 1].close / rows[k].close)) > breakLogReturn) return false;
    const turnover = rows.filter((r) => Number.isFinite(r.volume) && r.volume > 0).map((r) => r.close * r.volume).sort((a, b) => a - b);
    if (turnover.length < rows.length / 2) return false;
    return turnover[Math.floor(turnover.length / 2)] >= minMedianTurnover;
  });
}

export async function proposeStrategy(db, vault, constraints = {}, { timezone = 'Europe/Paris', benchmarkTicker = null } = {}) {
  const {
    name = null, risk_level = 'moderee', max_drawdown_pct = 15, target_volatility = 14,
    sectors = [], exclusions = [], horizon = '3A', yield_ratio = 40,
    reinvest_dividends = true, author = 'engine', universe = false,
  } = constraints;
  if (!['faible', 'moderee', 'elevee'].includes(risk_level) || !['engine', 'user'].includes(author) || !['1A', '3A', '5A'].includes(horizon) || typeof reinvest_dividends !== 'boolean') {
    throw httpError(400, 'Invalid risk level, horizon, reinvestment or author.');
  }
  if (!Array.isArray(sectors) || !Array.isArray(exclusions)) throw httpError(400, 'Sectors and exclusions must be lists.');
  if (typeof universe !== 'boolean') throw httpError(400, 'universe must be a boolean.');
  if (!Number.isFinite(Number(yield_ratio)) || Number(yield_ratio) < 0 || Number(yield_ratio) > 100 ||
      !Number.isFinite(Number(max_drawdown_pct)) || Number(max_drawdown_pct) <= 0 ||
      !Number.isFinite(Number(target_volatility)) || Number(target_volatility) <= 0) {
    throw httpError(400, 'Invalid numeric constraints.');
  }

  const yieldRatio = Number(yield_ratio);
  const targetVolatility = Number(target_volatility);
  const maxDrawdownTarget = Number(max_drawdown_pct);
  const exclSet = new Set(exclusions.map((e) => String(e).trim().toUpperCase()).filter(Boolean));
  const sectorFilter = sectors.map((s) => String(s).toLowerCase().trim()).filter(Boolean);
  // Liste de suivi par défaut ; `universe: true` ajoute l'univers élargi, filtré sur la qualité des données
  // (≥ 500 séances, aucune rupture non ajustée sur 3 ans, capitaux échangés médians ≥ 1 M€/jour).
  const companies = db.prepare('SELECT * FROM companies WHERE watchlist = 1').all();
  if (universe) companies.push(...eligibleUniverseCompanies(db));
  const pool = companies.filter((c) => !exclSet.has(c.ticker.toUpperCase()) &&
    (sectorFilter.length === 0 || sectorFilter.some((s) => c.sector.toLowerCase().includes(s) || String(displayValue(c.sector)).toLowerCase().includes(s))));
  if (pool.length === 0) throw httpError(422, 'No company matches the requested sectors and exclusions.');

  const now = new Date();
  const nowIso = now.toISOString();
  const today = marketDate(now, timezone);
  const featureByTicker = new Map();
  const rawFactors = new Map();
  const qualityByTicker = new Map();

  const baseRows = pool.map((co) => {
    const div = latestDividend(db, co.ticker, { today, nowIso });
    const earn = db.prepare(`SELECT ebit_margin_pct, revenue, revenue_est, eps, eps_est, fcf, per, source FROM earnings WHERE ticker = ? AND date_publication <= ? AND julianday(created) <= julianday(?) ${LATEST_PERIOD_FIRST} LIMIT 1`).get(co.ticker, today, nowIso);
    const fc = db.prepare("SELECT expected_return_pct, confidence, source, sources_json FROM forecasts WHERE ticker = ? AND status = 'open' AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC LIMIT 1").get(co.ticker, nowIso);
    const quoteToday = marketDate(now, marketSchedule(co.ticker)?.timezone || timezone);
    const quoteRows = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 280').all(co.ticker, quoteToday);
    const features = buildMarketFeatures(quoteRows, { now, ticker: co.ticker, timezone });
    const verifiedRows = quoteRows.filter((quote) => Number.isFinite(quote.close) && quote.close > 0 && hasVerifiedClose(quote, { now }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const measuredVolatility = features.volatility.measured && verifiedRows.length >= 21
      ? Number((features.volatility.annualized * 100).toFixed(2))
      : null;
    // Rendement publié s'il existe ; sinon rendement 12 mois glissants recalculé sur les détachements réels
    // (même calcul que l'onglet Dividendes, sources démo/non vérifiées exclues).
    let divYield = div?.yield_pct ?? null;
    if (divYield === null) {
      const ttm = computeDividendYields(db, { asOf: today, ticker: co.ticker, limit: 1 }).data?.[0];
      // Rendement signalé « élevé, à vérifier » (≥ 8 % : versement exceptionnel probable, ex. Bolloré 2026)
      // ou fenêtre à double comptage : non récurrent, il ne doit pas piloter une allocation → inconnu.
      const unreliable = (ttm?.flags || []).some((f) => f.startsWith('high_yield') || f.startsWith('window_may_double_count'));
      if (Number.isFinite(ttm?.yield_pct) && !unreliable) divYield = Number(ttm.yield_pct.toFixed(2));
    }
    const revenue = Number.isFinite(earn?.revenue) ? earn.revenue : null;
    const fcfMargin = Number.isFinite(earn?.fcf) && revenue && revenue > 0 ? earn.fcf / revenue * 100 : null;
    const margin = Number.isFinite(earn?.ebit_margin_pct) ? earn.ebit_margin_pct : null;
    const qualityRaw = finiteMean([margin, fcfMargin]);
    const surprise = Number.isFinite(earn?.eps) && Number.isFinite(earn?.eps_est) && earn.eps_est !== 0
      ? (earn.eps - earn.eps_est) / Math.abs(earn.eps_est) * 100
      : Number.isFinite(earn?.revenue) && Number.isFinite(earn?.revenue_est) && earn.revenue_est !== 0
        ? (earn.revenue - earn.revenue_est) / Math.abs(earn.revenue_est) * 100
        : null;
    const growthRaw = finiteMean([
      Number.isFinite(fc?.expected_return_pct) && Number.isFinite(fc?.confidence) ? fc.expected_return_pct * fc.confidence : null,
      Number.isFinite(margin) ? margin / 4 : null,
      surprise,
    ]);
    // PER publié ; sinon rendement bénéficiaire dérivé du BPA de douze mois (jamais celui d'un seul trimestre) et de la dernière
    // clôture attestée, UNIQUEMENT si la devise du dépôt est celle de la cotation (aucune conversion de change n'est inventée).
    // Dépôts européens seulement : pour les comptes américains, une division antérieure à l'installation n'est pas connue.
    const earningsCurrency = filingCurrency(earn?.source);
    let earningsYield = Number.isFinite(earn?.per) && earn.per > 0 ? 100 / earn.per : null;
    if (earningsYield === null && verifiedRows.length) {
      const eps = epsOfTwelveMonths(db, co.ticker, today, { only: 'live:esef' });
      const lastClose = verifiedRows[verifiedRows.length - 1].close;
      if (eps.value > 0 && eps.declared[0] === co.currency && lastClose > 0) earningsYield = (eps.value / lastClose) * 100;
    }
    // Same rule for free cash flow; a source without a declared currency is in the listing currency.
    const fcfYield = (earningsCurrency ?? co.currency) === co.currency && Number.isFinite(earn?.fcf) && Number.isFinite(co.market_cap) && co.market_cap > 0 ? earn.fcf / co.market_cap * 100 : null;
    const valueRaw = finiteMean([earningsYield, fcfYield]);
    const momentumRaw = features.volatility.measured && features.momentum.m63 !== null
      ? (Number.isFinite(features.momentum.risk_adjusted_63) ? features.momentum.risk_adjusted_63 : features.momentum.m63)
      : null;
    const lowRiskRaw = measuredVolatility === null ? null : -measuredVolatility / 100;
    let forecastSources = [];
    if (fc?.sources_json) {
      try {
        const parsed = JSON.parse(fc.sources_json);
        forecastSources = Array.isArray(parsed) ? parsed.flatMap((item) => {
          const names = typeof item === 'string' ? [item] : [item?.name, item?.source];
          const valid = names.filter((name) => typeof name === 'string' && name.trim());
          return valid.length ? valid : ['unverified:legacy / invalid forecast source'];
        }) : ['unverified:legacy / invalid forecast source list'];
      } catch { forecastSources = ['unverified:legacy / invalid forecast source list']; }
    }
    const inputs = [co.source, div?.source, earn?.source, fc?.source, ...forecastSources, ...quoteRows.map((q) => q.source)].filter(Boolean);
    const quality = inputs.some(isDemoSource) ? 'demo' : inputs.some(isUntrustedSource) ? 'unverified' : 'declared';
    const sourceQualityScore = quality === 'demo' ? 0.45 : quality === 'unverified' ? 0.65 : 1;
    const modelDataQuality = clamp(features.quality.score * 0.5 + sourceQualityScore * 0.5, 0, 1);
    featureByTicker.set(co.ticker, { features, verifiedRows });
    qualityByTicker.set(co.ticker, modelDataQuality);
    rawFactors.set(co.ticker, {
      dividend: { raw: divYield },
      quality: { raw: qualityRaw },
      growth: { raw: growthRaw },
      value: { raw: valueRaw },
      momentum: { raw: momentumRaw },
      low_risk: { raw: lowRiskRaw },
    });
    return { co, divYield, vol: measuredVolatility, quality, inputs, modelDataQuality, features, verifiedRows };
  });

  const tickers = baseRows.map((row) => row.co.ticker);
  const yWeight = yieldRatio / 100;
  const baseFactorWeights = {
    dividend: 0.05 + 0.50 * yWeight,
    quality: 0.23,
    growth: Math.max(0.05, 0.18 - 0.08 * yWeight),
    value: 0.12,
    momentum: risk_level === 'elevee' ? 0.15 : 0.10,
    low_risk: risk_level === 'faible' ? 0.28 : risk_level === 'moderee' ? 0.16 : 0.06,
  };
  const factorWeightSum = Object.values(baseFactorWeights).reduce((sum, value) => sum + value, 0);
  const factorWeights = Object.fromEntries(Object.entries(baseFactorWeights).map(([name, weight]) => [name, weight / factorWeightSum]));
  const zByFactor = {};
  for (const factorName of Object.keys(factorWeights)) {
    const values = Object.fromEntries(tickers.map((ticker) => [ticker, rawFactors.get(ticker)[factorName].raw]));
    zByFactor[factorName] = robustZScores(values, tickers);
  }

  const scored = baseRows.map((row) => {
    const ticker = row.co.ticker;
    const factors = {};
    for (const factorName of Object.keys(factorWeights)) {
      factors[factorName] = { raw: rawFactors.get(ticker)[factorName].raw, z: zByFactor[factorName][ticker] };
    }
    const result = selectionScore({
      factors,
      factorWeights,
      quality: qualityByTicker.get(ticker),
      riskLevel: risk_level,
      targetVolatility,
    });
    return {
      ...row,
      factors,
      factor_scores: factors,
      model_score: result.score,
      score: result.score,
      score_coverage: result.coverage,
      score_information: result.information,
      score_contributions: result.contributions,
    };
  }).sort((a, b) => b.score - a.score || a.co.ticker.localeCompare(b.co.ticker));

  // Clôtures attestées de tout le pool classé, par date : la sélection peut
  // ainsi tenir compte de la corrélation réelle, pas seulement du secteur déclaré.
  const candidateCloses = new Map(scored.map((item) => [item.co.ticker,
    new Map(item.verifiedRows.map((row) => [row.date, row.close]))]));
  const selection = diversifiedSelection(scored, 4, { closesByTicker: candidateCloses });
  const selected = selection.selected;
  const selectedTickers = selected.map((item) => item.co.ticker);
  const selectedScores = Object.fromEntries(selected.map((item) => [item.co.ticker, item.model_score]));
  const sectorByTicker = Object.fromEntries(selected.map((item) => [item.co.ticker, item.co.sector]));
  // Les rendements servant à la covariance sont calculés sur les dates
  // strictement communes : corréler des séries décalées fabriquerait un risque
  // qui n'existe pas.
  const closesByTicker = new Map(selected.map((item) => [item.co.ticker,
    item.verifiedRows.map((row) => ({ date: row.date, close: row.close }))]));
  const aligned = returnsFromCommonCloses(closesByTicker, selectedTickers);
  const returnsByTicker = aligned.returns;
  const basePositionCap = risk_level === 'faible' ? 0.25 : risk_level === 'moderee' ? 0.35 : 0.45;
  // Une cible de drawdown plus serrée que 15 % doit **réduire** la
  // concentration, une cible plus large l'augmenter. Le rapport était inversé
  // avant le 2026-12-03 : demander 5 % de drawdown maximum relevait le plafond
  // de position de 30 %, et en demander 35 % le réduisait de 40 %.
  const drawdownAdjustment = clamp(maxDrawdownTarget / 15, 0.60, 1.30);
  const positionCap = clamp(basePositionCap * drawdownAdjustment, 0.20, 0.50);
  const sectorCap = risk_level === 'faible' ? 0.45 : risk_level === 'moderee' ? 0.55 : 0.65;
  const portfolio = constrainedScoreTiltedHrp({
    returnsByTicker,
    tickers: selectedTickers,
    scores: selectedScores,
    sectors: sectorByTicker,
    positionCap,
    sectorCap,
    riskLevel: risk_level,
  });
  const covariance = covarianceFromReturns(returnsByTicker, selectedTickers);
  const estimatedPortfolioVolatility = portfolioVolatilityPct(portfolio.weights, covariance);
  const contributions = riskContributions(portfolio.weights, covariance, selectedTickers);
  const contributionByTicker = new Map(contributions.map((item) => [item.ticker, item.contribution_pct]));
  const sectorExposures = groupExposures(portfolio.weights, selectedTickers, sectorByTicker);

  const allocations = selected.map((item, index) => ({
    ticker: item.co.ticker,
    name: item.co.name,
    sector: item.co.sector,
    weight: portfolio.weights[index],
    dividend_yield: item.divYield,
    volatility: item.vol,
    source_quality: item.quality,
    model_score: item.model_score,
    score_coverage: item.score_coverage,
    data_quality: Number(item.modelDataQuality.toFixed(4)),
    factor_scores: item.factor_scores,
    score_contributions: item.score_contributions,
    risk_contribution_pct: contributionByTicker.get(item.co.ticker) ?? null,
    rationale: allocationRationale(item),
  }));

  const years = ({ '1A': 1, '3A': 3, '5A': 5 })[horizon] || 3;
  const run = historicalBacktest(db, allocations, {
    now,
    years,
    reinvestDividends: reinvest_dividends,
    timezone,
    rebalance: 'quarterly',
    transactionCostBps: 10,
    purchaseTaxes: true,
    bootstrapSamples: 200,
    benchmarkTicker,
  });
  // La sélection de l'allocation dépend de tout le pool classé, pas seulement des valeurs retenues.
  const selectionSources = [...new Set(scored.flatMap((s) => s.inputs))].sort();
  const selectionDemo = selectionSources.some(isDemoSource);
  const selectionUnverified = selectionSources.some((source) => isUntrustedSource(source) && !isDemoSource(source));
  run.methodology.selection_model = STRATEGY_MODEL;
  run.methodology.selection_sources = selectionSources;
  run.methodology.selection_demo_data = selectionDemo;
  run.methodology.selection_unverified_data = selectionUnverified;
  run.methodology.selection_factor_weights = factorWeights;
  run.methodology.selection_diversification = {
    diagnostics: selection.selectionDiagnostics,
    average_pairwise_correlation: (() => {
      const values = [];
      for (let i = 0; i < selectedTickers.length; i += 1) {
        for (let j = i + 1; j < selectedTickers.length; j += 1) {
          const correlation = alignedCorrelation(candidateCloses.get(selectedTickers[i]), candidateCloses.get(selectedTickers[j]));
          if (Number.isFinite(correlation)) values.push(correlation);
        }
      }
      const average = mean(values);
      return average === null ? null : Number(average.toFixed(3));
    })(),
  };
  run.methodology.selection_ranking = scored.map((item) => ({
    ticker: item.co.ticker,
    score: item.model_score,
    coverage: item.score_coverage,
    data_quality: Number(item.modelDataQuality.toFixed(4)),
    factors: item.factor_scores,
  }));
  const positionCapRaised = 1 / selectedTickers.length > positionCap + 1e-9; // not the published cap: rounded, 32.67 % was “raised to 32.67 %”
  const sectorCapRaised = portfolio.diagnostics.sector_cap > sectorCap + 1e-9;
  if (positionCapRaised) {
    run.methodology.limitations.push(`Requested position cap ${(positionCap * 100).toFixed(2)}% infeasible with ${selectedTickers.length} positions: raised to ${(portfolio.diagnostics.position_cap * 100).toFixed(2)}% (1 / number of positions).`);
  }
  if (sectorCapRaised) {
    run.methodology.limitations.push(`Requested sector cap ${(sectorCap * 100).toFixed(2)}% infeasible with ${new Set(Object.values(sectorByTicker)).size} distinct sectors and at most ${(portfolio.diagnostics.position_cap * 100).toFixed(2)}% per position: raised to ${(portfolio.diagnostics.sector_cap * 100).toFixed(2)}%.`);
  }
  run.methodology.risk_constraints = {
    requested: { risk_level, max_drawdown_pct: maxDrawdownTarget, target_volatility_pct: targetVolatility, position_cap_pct: Number((positionCap * 100).toFixed(2)), sector_cap_pct: Number((sectorCap * 100).toFixed(2)) },
    aligned_common_dates: aligned.dates.length,
    applied: {
      position_cap_pct: Number((portfolio.diagnostics.position_cap * 100).toFixed(2)),
      sector_cap_pct: Number((portfolio.diagnostics.sector_cap * 100).toFixed(2)),
      rebalancing: 'quarterly',
      transaction_cost_bps: 10,
    },
    estimated_portfolio_volatility_pct: estimatedPortfolioVolatility,
    target_volatility_respected: estimatedPortfolioVolatility === null ? null : estimatedPortfolioVolatility <= targetVolatility,
    sector_exposures: sectorExposures,
    portfolio_construction: portfolio.diagnostics,
  };
  run.methodology.demo_data ||= selectionDemo;
  if (selectionDemo) run.methodology.limitations.push('Allocation selection uses demo data; this proposal does not represent the real market.');
  if (selectionUnverified) run.methodology.limitations.push('Allocation selection uses uncertain historical provenance that requires human review.');
  run.methodology.selection_missing_volatility = selected.filter((item) => item.vol === null).map((item) => item.co.ticker);
  run.methodology.limitations.push('Robust multifactor score (dividend, quality, growth, valuation, momentum, low risk) and constrained HRP allocation; missing factors reduce coverage and are not replaced by zero.');
  run.methodology.limitations.push('Selection volatility computed on at least 20 recent, regular returns from attested closes.');
  if (run.methodology.selection_missing_volatility.length) {
    run.methodology.limitations.push(`Missing volatility for ${run.methodology.selection_missing_volatility.join(', ')}: the ranking applies no volatility penalty to these securities; the requested risk level cannot be verified.`);
  }
  if (estimatedPortfolioVolatility === null) {
    run.methodology.limitations.push('Portfolio volatility cannot be computed without sufficient common attested history; risk contributions are zero.');
  } else if (estimatedPortfolioVolatility > targetVolatility) {
    run.methodology.limitations.push(`Portfolio volatility estimated at ${estimatedPortfolioVolatility}%, above the ${targetVolatility}% target: no leverage or risk-free asset is invented to hide it.`);
  }
  const strategySource = selectionDemo ? 'seed:derived-strategy / strategy-engine'
    : selectionUnverified ? 'unverified:legacy-derived / strategy-engine' : 'strategy-engine';
  const backtestSource = selectionDemo ? 'seed:derived-backtest / quotes_daily'
    : selectionUnverified ? 'unverified:legacy-derived / quotes_daily' : 'quotes_daily';
  const [risk, span] = [displayValue(risk_level), `${Number.parseInt(horizon, 10)} year${horizon === '1A' ? '' : 's'}`];
  const stratName = name || `Strategy, ${risk} risk · ${span} (${yield_ratio}% div.)`;
  const slug = freeSlug(db, slugify(stratName));
  const id = `strat_${slug}`;
  const runId = `backtest_${slug}`;
  const usedSectors = [...new Set(allocations.map((a) => a.sector))];
  const thesis = `Allocation ${author === 'engine' ? 'proposed by the engine' : 'defined by the user'} over ${span}, ${risk} risk, using multifactor score and hierarchical risk parity. Target drawdown ${max_drawdown_pct}% and target volatility ${target_volatility}%: indicative objectives not guaranteed by the ranking.`;
  const storedConstraints = { max_drawdown_pct, target_volatility, sectors, exclusions, yield_ratio, reinvest_dividends };
  db.exec('BEGIN;');
  try {
    db.prepare(`
      INSERT INTO strategies
      (id, slug, name, author, thesis, horizon, risk_level, sectors_json, constraints_json, allocations_json, status, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposée', ?, 1, ?, ?)
    `).run(id, slug, stratName, author, thesis, horizon, risk_level, JSON.stringify(usedSectors), JSON.stringify(storedConstraints), JSON.stringify(allocations), strategySource, nowIso, nowIso);
    db.prepare(`
      INSERT INTO strategy_backtests
      (id, strategy_slug, period, start_date, end_date, observations, total_return, cagr, volatility, sharpe, max_drawdown, dividend_yield, vs_benchmark, benchmark_name, holdings_json, curve_json, methodology_json, source, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(runId, slug, run.period, run.start_date, run.end_date, run.observations, run.total_return, run.cagr, run.volatility,
      run.sharpe, run.max_drawdown, run.dividend_yield, run.vs_benchmark, run.benchmark_name, JSON.stringify(allocations),
      JSON.stringify(run.curve), JSON.stringify(run.methodology), backtestSource, nowIso, nowIso);
    db.exec('COMMIT;');
  } catch (err) {
    rollBack(db);
    throw err;
  }

  if (vault) {
    const metric = (value) => value === null ? 'missing data' : `${value} %`;
    await vault.upsertNote({
      id, type: 'strategy', filename: `STRAT--${slug}.md`, status: 'proposée',
      links: allocations.map((a) => a.ticker), tags: ['strategie', author, risk_level],
      source: { name: strategySource, url: null, retrieved_at: nowIso },
      autoBody: `# Strategy — ${stratName}\n\n## Thesis & constraints\n- ${thesis}\n\n## Historical price reconstruction\n- ${run.period} · ${run.observations} observations · return ${metric(run.total_return)} · CAGR ${metric(run.cagr)} · drawdown ${metric(run.max_drawdown)}.\n- ${run.methodology.limitations.join(' ')}\n\n## Portfolio construction\n- Model ${STRATEGY_MODEL}, constrained HRP, quarterly rebalancing, simulated cost 10 bp.\n- Estimated volatility: ${metric(estimatedPortfolioVolatility)} · target ${target_volatility}%.\n- Sector exposure: ${sectorExposures.map((item) => `${item.group} ${(item.weight * 100).toFixed(1)}%`).join(', ')}.\n\n## Justified allocation\n${allocations.map((a) => `- [[${a.ticker}]]: **${(a.weight * 100).toFixed(1)}%** — ${a.rationale}`).join('\n')}`,
    });
  }
  return {
    id,
    slug,
    name: stratName,
    author,
    status: 'proposée',
    thesis,
    horizon,
    risk_level,
    source: strategySource,
    sectors: usedSectors,
    allocations,
    run: { id: runId, ...run },
  };
}

/** Dernier calcul historique, ou ancien résultat étiqueté comme simulation non vérifiée. */
export function listStrategies(db) {
  return db.prepare(`
    SELECT s.*,
      CASE WHEN b.id IS NOT NULL THEN b.cagr ELSE r.cagr END AS cagr,
      CASE WHEN b.id IS NOT NULL THEN b.volatility ELSE r.volatility END AS volatility,
      CASE WHEN b.id IS NOT NULL THEN b.sharpe ELSE r.sharpe END AS sharpe,
      CASE WHEN b.id IS NOT NULL THEN b.max_drawdown ELSE r.max_drawdown END AS max_drawdown,
      CASE WHEN b.id IS NOT NULL THEN b.dividend_yield ELSE r.dividend_yield END AS dividend_yield,
      CASE WHEN b.id IS NOT NULL THEN b.vs_benchmark ELSE r.vs_benchmark END AS vs_benchmark,
      CASE WHEN b.id IS NOT NULL THEN b.benchmark_name ELSE r.benchmark_name END AS benchmark_name,
      CASE WHEN b.id IS NOT NULL THEN b.curve_json ELSE r.curve_json END AS curve_json,
      CASE WHEN b.id IS NOT NULL THEN b.period ELSE r.period END AS period,
      b.start_date, b.end_date, b.observations, b.total_return, b.methodology_json,
      CASE WHEN b.id IS NOT NULL THEN 'historical_price_only' WHEN r.id IS NOT NULL THEN 'legacy_simulation' ELSE 'missing' END AS run_kind
    FROM strategies s
    LEFT JOIN strategy_backtests b ON b.id = (SELECT id FROM strategy_backtests WHERE strategy_slug = s.slug ORDER BY created DESC, id DESC LIMIT 1)
    LEFT JOIN strategy_runs r ON r.id = (SELECT id FROM strategy_runs WHERE strategy_slug = s.slug ORDER BY created DESC, id DESC LIMIT 1)
    ORDER BY s.created DESC
  `).all().map((row) => ({
    ...row,
    methodology: row.methodology_json ? JSON.parse(row.methodology_json) : {
      kind: row.run_kind,
      label: row.run_kind === 'legacy_simulation' ? 'Unverified earlier simulation or result' : 'Missing data',
      limitations: row.run_kind === 'legacy_simulation' ? ['Earlier result: sources and method unverified, not to be read as a backtest.'] : [],
    },
  }));
}