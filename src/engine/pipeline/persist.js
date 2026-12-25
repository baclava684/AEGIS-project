import { httpError } from '../../errors.js';
import { FORECAST_MODEL } from '../forecasting.js';
import { referenceLabel } from './forecast.js';
import { readable } from '../readable.js';
import { rollBack } from '../../db/transaction.js';

/**
 * Why a person should look at a forecast (`review_flagged`, until somebody has): prices that cannot be relied on, less than half of the information, a low confidence, or the share of Discord
 * that set the safeguard of §9.6 off. A missing layer alone is not a reason any more (ADR-053): with free sources one is always missing, and every forecast was marked.
 * @returns {Array<'data' | 'coverage' | 'confidence' | 'discord'>}
 */
export const reviewReasons = (known, { confidence }, { downgraded, discordShare }) => [
  ...known, ...(confidence < 0.45 ? ['confidence'] : []), ...(downgraded || discordShare > 0.35 ? ['discord'] : [])];

function storeForecast(db, forecast, { nowIso }, { projection, guardrail, analysis }) {
  const reasons = reviewReasons(analysis.reviewReasons, forecast, guardrail);
  const { changes } = db.prepare(`
    INSERT INTO forecasts
    (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, regime, degraded, missing_layers_json, status, review_flagged, correlation_id, source, schema_version, created, updated, model_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      issued_at=excluded.issued_at, horizon=excluded.horizon, target_date=excluded.target_date, reference_price=excluded.reference_price,
      p10=excluded.p10, p50=excluded.p50, p90=excluded.p90, expected_return_pct=excluded.expected_return_pct,
      confidence=excluded.confidence, scenarios_json=excluded.scenarios_json, drivers_json=excluded.drivers_json,
      invalidation_json=excluded.invalidation_json, epistemic_json=excluded.epistemic_json, sources_json=excluded.sources_json,
      degraded=excluded.degraded, missing_layers_json=excluded.missing_layers_json, review_flagged=excluded.review_flagged,
      correlation_id=excluded.correlation_id, source=excluded.source, updated=excluded.updated,
      model_json=excluded.model_json
    WHERE forecasts.status = 'open'
  `).run(
    forecast.id, forecast.ticker, forecast.issued_at, forecast.horizon, forecast.target_date,
    forecast.reference_price, forecast.p10, forecast.p50, forecast.p90, forecast.expected_return_pct,
    forecast.confidence, JSON.stringify(forecast.scenarios), JSON.stringify(forecast.drivers),
    JSON.stringify(forecast.invalidation), JSON.stringify(forecast.epistemic), JSON.stringify(forecast.sources),
    forecast.regime, forecast.degraded ? 1 : 0, JSON.stringify(forecast.missing_layers),
    reasons.length ? 1 : 0, forecast.correlation_id, forecast.source, nowIso, nowIso,
    JSON.stringify({ ...projection.model, mean_return_pct: projection.mean_return_pct, market_regime: forecast.market_regime, calibration_scope: forecast.calibration_scope, diagnostic_flags: analysis.diagnosticFlagList, review_reasons: reasons }),
  );
  if (changes === 0) throw httpError(409, 'The forecast was resolved during the analysis; rerun the pipeline.');
}

function storeRecommendation(db, recommendation, { nowIso }) {
  const { changes } = db.prepare(`
    INSERT INTO recommendations
    (id, ticker, forecast_id, action, conviction, thesis, arguments_json, risks_json, potential_json, expected_return, volatility, sector_comparison_json, invalidation_level, review_date, data_sources_json, status, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'en_cours', ?, 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      forecast_id=excluded.forecast_id, action=excluded.action, conviction=excluded.conviction, thesis=excluded.thesis,
      arguments_json=excluded.arguments_json, risks_json=excluded.risks_json, potential_json=excluded.potential_json,
      expected_return=excluded.expected_return, volatility=excluded.volatility, sector_comparison_json=excluded.sector_comparison_json,
      invalidation_level=excluded.invalidation_level, review_date=excluded.review_date, data_sources_json=excluded.data_sources_json,
      source=excluded.source, updated=excluded.updated
    WHERE recommendations.status = 'en_cours'
  `).run(
    recommendation.id, recommendation.ticker, recommendation.forecast_id, recommendation.action,
    recommendation.conviction, recommendation.thesis, JSON.stringify(recommendation.arguments),
    JSON.stringify(recommendation.risks), JSON.stringify(recommendation.potential),
    recommendation.expected_return, recommendation.volatility, JSON.stringify(recommendation.sector_comparison),
    recommendation.invalidation_level, recommendation.review_date, JSON.stringify(recommendation.data_sources),
    recommendation.source, nowIso, nowIso,
  );
  if (changes === 0) throw httpError(409, 'The recommendation was closed during the analysis; rerun the pipeline.');
}

/** PERSIST, base de données : la prévision et sa recommandation sont enregistrées ensemble, ou pas du tout. */
export function storeDecision(db, run, { forecast, recommendation, projection, analysis }) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    storeForecast(db, forecast, run, { projection, guardrail: recommendation.guardrail, analysis });
    storeRecommendation(db, recommendation, run);
    db.exec('COMMIT;');
  } catch (err) {
    rollBack(db);
    throw err;
  }
}

/** PERSIST, mémoire durable : note de la prévision. */
export function forecastNote(filename, run, { forecast, recommendation, vaultContext, market, analysis, outlook }) {
  const { ticker, horizon, nowIso, company } = run;
  const { p10, p50, p90 } = forecast;
  const { reference, refPrice, marketFeatures, quoteRes } = market;
  const { projection, calibration } = outlook;
  return {
    id: forecast.id,
    type: 'forecast',
    ticker,
    filename,
    status: 'open',
    confidence: forecast.confidence,
    links: [ticker, recommendation.id],
    tags: ['prevision', ticker.toLowerCase(), horizon.toLowerCase()],
    source: { name: forecast.source, url: null, retrieved_at: nowIso },
    autoBody: `# Forecast ${ticker} (${horizon})

## Context (vault consulted at ${vaultContext.read_at})
- Linked notes read before analysis: **${vaultContext.total_related_notes}** (including ${vaultContext.lessons.length} lesson(s)).
- ${referenceLabel(market, 'Unattested')} ref. price on ${reference.date} (source ${reference.source || 'unknown'}): **${readable(refPrice)} ${company.currency}** → P10 **${p10}** · P50 **${p50}** (${forecast.expected_return_pct}%) · P90 **${p90}**.
- Confidence: **${forecast.confidence}** · Degraded mode: ${forecast.degraded ? `YES (${[...forecast.missing_layers, ...quoteRes.sourcesDown].join(', ')})` : 'no'}.
- Model: **${FORECAST_MODEL.name} v${FORECAST_MODEL.version}** · Student-t ${projection.model.degrees_of_freedom} df · data quality ${(marketFeatures.quality.score * 100).toFixed(0)}% · layer coverage ${(analysis.signalCoverage * 100).toFixed(0)}%.
- Calibration: ${calibration.scope} (${calibration.n} attested outcome(s), weight ${(projection.model.calibration_weight * 100).toFixed(0)}%) · interval scale ${projection.model.interval_scale_applied}.
- Invalidation: ${forecast.invalidation[0].condition}.

## Layers & weights
${forecast.drivers.map((d) => `- **${d.layer}** (weight ${d.weight}, dir ${d.direction}): ${d.label}`).join('\n')}`,
  };
}

/** PERSIST, mémoire durable : note de la recommandation. */
export function recommendationNote(filename, { ticker, nowIso }, { forecast, recommendation }) {
  return {
    id: recommendation.id,
    type: 'recommendation',
    ticker,
    filename,
    status: 'en_cours',
    confidence: recommendation.conviction,
    links: [ticker, forecast.id],
    tags: ['recommandation', recommendation.action, ticker.toLowerCase()],
    source: { name: recommendation.source, url: null, retrieved_at: nowIso },
    autoBody: `# Recommendation ${ticker}: ${recommendation.action.toUpperCase()}

## Thesis
${recommendation.thesis}

## Tagged arguments
${recommendation.arguments.map((a) => `- **[${a.tag}]** ${a.text} _(${a.source}, ${a.date})_`).join('\n')}

## Safeguards
- Invalidation: ${recommendation.invalidation_level}
- Mandatory review date: ${recommendation.review_date}
- Linked forecast: [[${forecast.id}]]`,
  };
}
