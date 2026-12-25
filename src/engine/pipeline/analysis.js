import { DECISION_POLICY } from '../intelligence/decision.js';
import { diagnosticFlags, runDiagnostics } from '../diagnostics.js';
import { detectMarketRegime } from '../forecasting.js';
import { buildMacroFeatures } from '../macroFeatures.js';
import { hasVerifiedOutcome } from '../marketQuotes.js';
import { UNRELIABLE_DATA } from './inputs.js';
import { clamp } from './shared.js';

/** Leçons apprises lues dans le vault, limitées à celles d'une prévision au résultat attesté. */
function attestedLessons(db, lessons, { now, timezone }) {
  const lessonById = db.prepare('SELECT trigger_forecast FROM lessons WHERE id = ?');
  const forecastById = db.prepare('SELECT * FROM forecasts WHERE id = ?');
  return lessons.filter((note) => {
    const trigger = lessonById.get(note.id)?.trigger_forecast;
    const forecast = trigger ? forecastById.get(trigger) : null;
    return forecast && hasVerifiedOutcome(forecast, { now, timezone });
  });
}

function latestConsensusOf(db, ticker) {
  const hasConsensusTable = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quote_consensus'").get());
  return hasConsensusTable
    ? db.prepare('SELECT quote_date, consensus_close, spread_bps, providers_count, valid_count, confidence, status FROM quote_consensus WHERE ticker = ? ORDER BY quote_date DESC LIMIT 1').get(ticker) || null
    : null;
}

/**
 * The price itself is in doubt: too old, or the sources disagree. That a first source did not answer (`degraded`) says nothing of a verified close given by the next one: Stooq rarely
 * answers, and every forecast asked for a review for that alone.
 */
const priceInDoubt = ({ sourcesDown = [], consensus = null }) => sourcesDown.includes('quote_stale') || consensus?.status === 'disputed';

/** ÉTAGE 3, synthèse : score composite, couverture, leçons, et diagnostics qui ne pèsent jamais dans le score. */
export function summarizeAnalysis(db, run, { market, inputs, drivers, missingLayers, lessons }) {
  const { marketFeatures, quoteRes, quotes } = market;
  // Normalisation sur la somme des poids actifs (§9.2). La couverture est
  // distincte : une couche absente ne rend pas les autres plus certaines.
  const activeWeightSum = drivers.reduce((acc, d) => acc + d.weight, 0) || 1;
  const configuredWeightSum = inputs.weightRows.reduce((acc, row) => acc + row.weight, 0) || 0.95;
  const signalCoverage = clamp(activeWeightSum / configuredWeightSum, 0, 1);
  const rawComposite = drivers.reduce((acc, d) => acc + d.contribution, 0);
  const compositeScore = clamp(rawComposite / activeWeightSum, -1, 1);

  // Ajustement par les leçons apprises lues dans le vault (réduction de confiance si erreurs passées)
  const verifiedLessons = attestedLessons(db, lessons, run);
  const lessonPenalty = Math.min(0.12, verifiedLessons.length * 0.03);
  // La couche `secteur` est indisponible PAR CONCEPTION (ADR-013) : elle reste listée dans missing_layers
  // pour la transparence, mais ne marque pas à elle seule la prévision comme dégradée.
  const STRUCTURALLY_UNAVAILABLE = new Set(['secteur']);
  const degraded = quoteRes.degraded || missingLayers.some((layer) => !STRUCTURALLY_UNAVAILABLE.has(layer)) || marketFeatures.quality.status === 'insufficient';
  const unreliable = priceInDoubt(quoteRes) || missingLayers.some((layer) => UNRELIABLE_DATA.has(layer));
  // A layer is always missing with free sources: this alone does not ask a person to look (ADR-053). Less than half of the information does, as for a decision.
  const reviewReasons = [unreliable && 'data', signalCoverage < DECISION_POLICY.min_coverage && 'coverage'].filter(Boolean);

  // Diagnostics descriptifs (ADR-010) : jamais pondérés, jamais décisionnels.
  const diagnostics = runDiagnostics({
    quotes,
    returns: marketFeatures.returns,
    drivers,
    momentum63: marketFeatures.momentum.m63,
    fundamentalDirection: drivers.find((driver) => driver.layer === 'fondamentaux')?.direction ?? null,
    earningsHistory: inputs.earningsHistory,
    per: inputs.latestEarn?.per ?? null,
    yieldPct: inputs.latestDiv?.yield_pct ?? null,
  });
  return {
    drivers, missingLayers, compositeScore, signalCoverage, verifiedLessons, lessonPenalty, degraded, reviewReasons, diagnostics,
    diagnosticFlagList: diagnosticFlags(diagnostics),
    macroFeatures: buildMacroFeatures(db, { asOf: run.nowIso }),
    latestConsensus: latestConsensusOf(db, run.ticker),
  };
}

/** Compte rendu de l'étage 3, tel que l'API le renvoie. */
export function analysisStage(analysis, marketFeatures) {
  return {
    at: new Date().toISOString(),
    composite_score: Number(analysis.compositeScore.toFixed(4)),
    active_layers: analysis.drivers.length,
    signal_coverage: Number(analysis.signalCoverage.toFixed(4)),
    missing_layers: analysis.missingLayers,
    verified_lessons_count: analysis.verifiedLessons.length,
    lesson_penalty: analysis.lessonPenalty,
    market_data_quality: marketFeatures.quality,
    market_regime: detectMarketRegime(marketFeatures),
    macro_features: analysis.macroFeatures,
    quote_consensus: analysis.latestConsensus,
    diagnostics: analysis.diagnostics,
    diagnostic_flags: analysis.diagnosticFlagList,
  };
}
