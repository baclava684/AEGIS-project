import { displayValue } from '../../valueLabels.js';
import { buildCalibrationProfile, empiricalIntervalCalibration } from '../calibration.js';
import { declaredFiscalYear } from '../dividends.js';
import { detectMarketRegime, modelExplanation, projectForecastDistribution } from '../forecasting.js';
import { isDemoSource } from '../marketQuotes.js';
import { attestedForecasts } from '../resolvedForecasts.js';
import { MIN_REPLAYS_FOR_CALIBRATION, replayCalibrationRows } from '../walkForward.js';
import { addDaysIso } from './shared.js';
import { readable } from '../readable.js';

/** Résultats attestés les plus proches du titre analysé : le titre s'il y en a assez, sinon le régime, sinon tous. */
function attestedOutcomes(db, { ticker, horizon, regime, now }) {
  const verified = attestedForecasts(db, { now });
  const sameTicker = verified.filter((row) => row.ticker === ticker && row.horizon === horizon);
  if (sameTicker.length >= 20) return { scope: 'ticker_horizon', rows: sameTicker };
  const sameRegime = verified.filter((row) => row.regime === regime);
  if (sameRegime.length >= 30) return { scope: 'regime', rows: sameRegime };
  return { scope: 'global', rows: verified };
}

/**
 * ÉTAGE 4, calibration strictement rétrospective : seuls des résultats antérieurs à `now` sont retenus.
 *
 * - Confidence: from the forecasts published by this installation, once resolved and attested.
 * - Width of the band: from the replays of the market model on the past prices of all stocks together (ADR-044). The published forecasts of one stock are not enough: made
 *   every day for three months ahead, twenty of them overlap almost entirely and count as about one observation.
 * - Median: never shifted. The past error of the median says nothing of the next one (ADR-044), and its direction is not validated (ADR-019).
 */
function calibrate(db, run, marketFeatures) {
  const { horizon, now, timezone } = run;
  const regimeVolatility = marketFeatures.volatility.measured ? marketFeatures.volatility.annualized : null;
  const { scope, rows } = attestedOutcomes(db, run);
  const profile = buildCalibrationProfile(rows, { now, timezone, regimeVolatility });
  const replayed = replayCalibrationRows(db, { horizon, now });
  const enough = replayed.length >= MIN_REPLAYS_FOR_CALIBRATION;
  let intervals = empiricalIntervalCalibration(enough ? replayed : [], { now, regimeVolatility });
  // Avec une preuve large (≥ 100 prévisions effectives), le resserrement est moins bridé.
  if (intervals.effective_sample_size >= 100) intervals = empiricalIntervalCalibration(replayed, { now, regimeVolatility, maximumNarrowing: 0.3, narrowingResistance: 1 });
  profile.intervals = { ...intervals, location_bias: 0, basis: enough ? 'walk_forward_universe' : 'none' };
  profile.scope = enough ? `${scope}+walk_forward_universe` : scope;
  return profile;
}

/** Distribution projetée, avec la calibration et le régime de marché qui l'expliquent. */
export function projectForecast(db, run, market, analysis) {
  const { marketFeatures } = market;
  const calibration = calibrate(db, run, marketFeatures);
  const projection = projectForecastDistribution(marketFeatures, {
    compositeScore: analysis.compositeScore,
    signalCoverage: analysis.signalCoverage,
    horizonDays: run.horizonDays,
    regime: run.regime,
    calibration,
    lessonPenalty: analysis.lessonPenalty,
    now: run.now,
  });
  return { projection, calibration, marketRegime: detectMarketRegime(marketFeatures) };
}

/** Qualité du cours de référence, écrite dans la prévision et dans la note. */
export function referenceLabel({ reference, referenceVerified }, unattested) {
  if (isDemoSource(reference.source)) return 'Demo (fictitious)';
  return referenceVerified ? 'Attested close' : unattested;
}

const financialYear = (dividend) => { const year = declaredFiscalYear(dividend); return year === null ? '' : ` FY${year}`; };

/** [FAIT] : ce qui est enregistré, avec sa source et sa date. */
function statedFacts(run, market, { latestEarn, latestDiv }, { latestConsensus, macroFeatures }) {
  const { currency, sector } = run.company; const { reference, refPrice } = market; const demo = (row) => (isDemoSource(row.source) ? ' (demo, fictitious)' : '');
  const facts = [
    `${referenceLabel(market, 'Recorded but unattested')} reference price on ${reference.date}: ${readable(refPrice)} ${currency} (source: ${reference.source || 'SQLite'}).`,
    latestEarn ? `Latest publication in the database${demo(latestEarn)} ${latestEarn.period} (${latestEarn.date_publication}): ${latestEarn.guidance || 'no guidance provided'}.` : `Company classified in the ${displayValue(sector)} sector.`,
    latestDiv ? `Recorded dividend${demo(latestDiv)}${financialYear(latestDiv)}: ${latestDiv.amount} ${latestDiv.currency} (yield ${latestDiv.yield_pct === null ? 'missing data' : `${latestDiv.yield_pct}%`}), status ${latestDiv.status}, ex-dividend ${latestDiv.ex_date || 'N/A'}.` : 'No dividend paid or announced is recorded.',
  ];
  if (latestConsensus) facts.push(`Multi-source price consensus on ${latestConsensus.quote_date}: ${latestConsensus.consensus_close} ${currency} (${latestConsensus.valid_count}/${latestConsensus.providers_count} valid sources, spread ${latestConsensus.spread_bps} bps, status ${latestConsensus.status}).`);
  if (macroFeatures.regime !== 'unknown') facts.push(`Observed macro regime (coverage ${macroFeatures.observed_count}/${macroFeatures.total_features}): ${macroFeatures.regime}${macroFeatures.regime_reasons.length ? ` (${macroFeatures.regime_reasons.join(', ')})` : ''}.`);
  return facts;
}

/** [HYPOTHÈSE] : ce que la prévision suppose sans pouvoir le vérifier. */
function statedHypotheses(run, { verifiedLessons, lessonPenalty, latestConsensus }, { calibration, marketRegime }) {
  return [
    // The state is the one of this stock (its volatility, its trend, its fall from the peak), not the one of the market, which the home page gives.
    `A “${displayValue(run.regime)}” market is assumed over the ${run.horizon} horizon; current state of this stock: ${displayValue(marketRegime.regime)} (${marketRegime.reason.replace(/\.$/, '').replace(/^./, (first) => first.toLowerCase())}).`,
    ...(latestConsensus?.status === 'disputed' ? [`Warning: the latest price consensus (${latestConsensus.quote_date}) is disputed (spread ${latestConsensus.spread_bps} bps) — check for a split or currency issue before deciding.`] : []),
    verifiedLessons.length > 0
      ? `Confidence discount of −${(lessonPenalty * 100).toFixed(0)} pts applied following the ${verifiedLessons.length} lesson(s) linked to attested outcomes.`
      : 'No unforeseen regulatory shock outside the published calendar.',
    calibration.n
      ? `${calibration.scope} calibration on ${calibration.n} attested outcome(s), without using outcomes after issuance.`
      : 'Historical calibration unavailable: the parameters are model assumptions, not a demonstrated statistical edge.',
  ];
}

/** Provenance de chaque donnée lue, une ligne par source. */
function listSources({ company, nowIso }, { reference, quotes }, inputs) {
  const rows = [reference, company, inputs.latestEarn, inputs.latestDiv, ...inputs.weightRows, ...inputs.allMacros, ...inputs.recentNews, ...quotes].filter(Boolean);
  return [...new Map(rows.filter((row) => row.source).map((row) => [row.source,
    { name: row.source, url: null, retrieved_at: row.updated || row.date || nowIso }])).values()];
}

/** ÉTAGE 4 — FORECAST (P10 / P50 / P90, scénarios, invalidations, épistémique) */
export function composeForecast(id, run, { market, inputs, analysis, outlook }) {
  const { projection, calibration, marketRegime } = outlook;
  const { p10, p50, p90 } = projection;
  const { currency } = run.company;
  return {
    id,
    ticker: run.ticker,
    issued_at: run.nowIso,
    horizon: run.horizon,
    target_date: addDaysIso(run.horizonDays, run.now, run.timezone),
    reference_price: market.refPrice,
    p10,
    p50,
    p90,
    expected_return_pct: projection.expected_return_pct,
    confidence: projection.confidence,
    scenarios: {
      base: { probability: projection.scenarios.base, thesis: `Central path toward ${p50} ${currency} driven by fundamentals and the sector cycle.`, triggers: ['Published guidance maintained'] },
      bull: { probability: projection.scenarios.bull, thesis: `Extension toward ${p90} ${currency} on a positive margin surprise or rate easing.`, triggers: ['Earnings surprise > +5%'] },
      bear: { probability: projection.scenarios.bear, thesis: `Pullback toward ${p10} ${currency} in case of a macro shock or operational deterioration.`, triggers: [`Close below ${p10} ${currency}`] },
    },
    drivers: analysis.drivers,
    invalidation: [
      { condition: `close < ${p10} ${currency} two consecutive sessions`, action: 'review the thesis and recompute the weights' },
      { condition: `downward revision of annual guidance > 8%`, action: 'immediate switch to the bear scenario' },
    ],
    epistemic: {
      faits: statedFacts(run, market, inputs, analysis),
      estimations: [
        `Composite score of available layers: ${analysis.compositeScore.toFixed(3)}, coverage ${(analysis.signalCoverage * 100).toFixed(0)}% → P50 target ${p50} ${currency} (${projection.expected_return_pct}%).`,
        ...modelExplanation(projection, market.marketFeatures),
      ],
      hypotheses: statedHypotheses(run, analysis, outlook),
      // Diagnostics descriptifs (ADR-010) : exposés pour relecture humaine,
      // jamais lus par un calculateur de score.
      diagnostics: analysis.diagnostics,
    },
    sources: listSources(run, market, inputs),
    source: inputs.demoInputs ? 'seed:derived-forecast / aegis-engine'
      : inputs.untrustedInputs ? 'unverified:legacy-derived / aegis-engine' : 'aegis-engine',
    regime: run.regime,
    degraded: analysis.degraded,
    missing_layers: analysis.missingLayers,
    status: 'open',
    correlation_id: run.correlationId,
    model: { ...projection.model, market_regime: marketRegime, calibration_scope: calibration.scope },
    market_regime: marketRegime,
    calibration_scope: calibration.scope,
  };
}
