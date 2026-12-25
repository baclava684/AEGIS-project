/**
 * Moteur de décision : confronte les preuves, chiffre les coûts et conclut — y compris « rien à conclure ».
 *
 * Règles non négociables :
 *  - la confiance d'un modèle ne suffit jamais : couverture, contradiction, avantage net de frais et protection
 *    du risque sont des conditions séparées, toutes journalisées ;
 *  - une conclusion ne crée aucun ordre. `simulation_candidate` signifie « mérite un essai simulé », jamais « acheter ».
 */
import crypto from 'node:crypto';

export const DECISION_VERSION = 'aegis-decision-1.2.0';
export const DECISION_STATES = Object.freeze(['no_actionable_conclusion', 'insufficient_information', 'elevated_uncertainty', 'simulation_candidate', 'opportunity_rejected', 'risk_restriction']);
export const DECISION_POLICY = Object.freeze({
  min_score: 0.2, min_coverage: 0.5, min_directional_modules: 2, max_contradiction: 0.35, max_uncertainty: 0.6,
  min_forecast_skill: 0.01, min_net_edge_pct: 0.5, max_data_age_sessions: 3, min_history_sessions: 252,
});
/** Contrôles du moteur de risque qui signalent un défaut de données plutôt qu'une limite atteinte. */
const DATA_RULES = new Set(['data_source', 'history', 'data_freshness', 'price']);

const round = (v, d = 4) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

/** Agrégation pondérée par poids × confiance ; mesure couverture et contradiction sans les compenser entre elles. */
export function aggregate(modules, weights) {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const votes = modules.filter((m) => m.role === 'directional' && m.status === 'ok').map((m) => ({ id: m.id, score: m.score, confidence: m.confidence, weight: weights[m.id] || 0 })).filter((v) => v.weight > 0);
  const mass = votes.reduce((s, v) => s + v.weight * v.confidence, 0);
  const score = mass > 0 ? votes.reduce((s, v) => s + v.weight * v.confidence * v.score, 0) / mass : null;
  const pull = (sign) => votes.filter((v) => Math.sign(v.score) === sign && Math.abs(v.score) >= 0.1).reduce((s, v) => s + v.weight * v.confidence * Math.abs(v.score), 0);
  const up = pull(1); const down = pull(-1);
  return {
    score: round(score), coverage: round(total > 0 ? votes.reduce((s, v) => s + v.weight, 0) / total : 0),
    contradiction: up + down > 0 ? round(Math.min(up, down) / (up + down)) : 0,
    confidence: votes.length ? round(votes.reduce((s, v) => s + v.weight * v.confidence, 0) / votes.reduce((s, v) => s + v.weight, 0)) : null,
    supporting: votes.filter((v) => score !== null && v.score * score > 0 && Math.abs(v.score) >= 0.1).map((v) => v.id),
    contradicting: votes.filter((v) => score !== null && v.score * score < 0 && Math.abs(v.score) >= 0.1).map((v) => v.id),
    votes,
  };
}

/** Coût aller-retour estimé (%) : frais + glissement de la politique, écart achat-vente estimé, taxe due à l'achat seulement. */
export function roundTripCostPct({ feeBps, slippageBps, spreadBps, taxBps = 0 }) {
  return { pct: round((2 * (feeBps + slippageBps) + (Number.isFinite(spreadBps) ? spreadBps : 0) + taxBps) / 100), spread_included: Number.isFinite(spreadBps), purchase_tax_pct: round(taxBps / 100) };
}

/** The forecast behind the scenarios; `split_ratio` only when its prices had to be converted into the shares of today. */
function forecastUsed(forecast) {
  if (!forecast) return null;
  const { id, issued_at, target_date, horizon, split_ratio } = forecast;
  return { id, issued_at, target_date, horizon, ...(split_ratio ? { split_ratio } : {}) };
}

export function decide({ ticker, asOf, modules, weights, forecast, facts, costs, risk, regimeUncertainty, policy = DECISION_POLICY }) {
  const agg = aggregate(modules, weights);
  const byId = new Map(modules.map((m) => [m.id, m]));
  const cost = roundTripCostPct({ ...costs, spreadBps: byId.get('liquidity')?.metrics.estimated_spread_bps ?? null });
  const skill = byId.get('model_uncertainty')?.metrics ?? {};
  const change = (v) => (forecast && facts.price > 0 ? round((v / facts.price - 1) * 100) : null);
  const scenarios = forecast ? ['p10', 'p50', 'p90'].map((k) => ({ id: { p10: 'adverse', p50: 'central', p90: 'favourable' }[k], price: forecast[k], gross_pct: change(forecast[k]), net_pct: round(change(forecast[k]) - cost.pct) })) : [];
  const netEdge = scenarios.find((s) => s.id === 'central')?.net_pct ?? null;

  // Incertitude composite : chaque terme est conservé, pour savoir ce qui la cause.
  const degraded = modules.filter((m) => m.status !== 'ok').length / modules.length;
  const parts = { model: skill.skill_demonstrated === true ? 0 : 1, regime: Number.isFinite(regimeUncertainty) ? regimeUncertainty : 1, contradiction: Math.min(1, agg.contradiction * 2), data: degraded };
  const uncertainty = round(0.35 * parts.model + 0.25 * parts.regime + 0.2 * parts.contradiction + 0.2 * parts.data);

  const reasons = [];
  const add = (code, detail = {}) => reasons.push({ code, ...detail });
  const history = facts.history_sessions ?? 0;
  if (!facts.source_ok) add('data_source_untrusted');
  if (history < policy.min_history_sessions) add('history_too_short', { value: history, limit: policy.min_history_sessions });
  if (!Number.isFinite(facts.data_age_sessions) || facts.data_age_sessions > policy.max_data_age_sessions) add('data_stale', { value: facts.data_age_sessions, limit: policy.max_data_age_sessions });
  if (agg.coverage < policy.min_coverage || agg.votes.length < policy.min_directional_modules) add('coverage_too_low', { value: agg.coverage, limit: policy.min_coverage });
  const dataProblem = reasons.length > 0;
  const positive = agg.score !== null && agg.score >= policy.min_score;
  const globalHalt = risk?.protection && risk.protection !== 'active';

  let state;
  if (globalHalt) { state = 'risk_restriction'; add(risk.protection === 'shutdown' ? 'emergency_shutdown' : 'simulation_suspended'); } else if (dataProblem) state = 'insufficient_information';
  else if (agg.score !== null && agg.score <= -policy.min_score) { state = 'opportunity_rejected'; add('evidence_negative', { value: agg.score }); } else if (!positive) { state = 'no_actionable_conclusion'; add('evidence_neutral', { value: agg.score, limit: policy.min_score }); } else {
    // Le signal est positif : toutes les conditions suivantes doivent tenir, indépendamment de sa force.
    if (agg.contradiction > policy.max_contradiction) add('signals_contradict', { value: agg.contradiction, limit: policy.max_contradiction });
    if (skill.skill_demonstrated !== true) add('forecast_skill_not_demonstrated', { value: skill.brier_skill_score ?? null, limit: policy.min_forecast_skill });
    if (uncertainty > policy.max_uncertainty) add('uncertainty_too_high', { value: uncertainty, limit: policy.max_uncertainty });
    const breaches = (risk?.breaches || []).filter((b) => !DATA_RULES.has(b.rule));
    if (reasons.length) state = 'elevated_uncertainty';
    else if (!forecast) { state = 'insufficient_information'; add('no_open_forecast'); } else if (!(netEdge >= policy.min_net_edge_pct)) { state = 'opportunity_rejected'; add('edge_below_costs', { value: netEdge, limit: policy.min_net_edge_pct }); } else if (breaches.length) { state = 'risk_restriction'; for (const b of breaches) add(`risk_${b.rule}`, { value: b.observed, limit: b.limit }); } else { state = 'simulation_candidate'; add('all_conditions_met'); }
  }

  const record = {
    ticker, as_of: asOf, engine_version: DECISION_VERSION, state,
    score: agg.score, confidence: round((agg.confidence ?? 0) * agg.coverage * (1 - agg.contradiction)), uncertainty, uncertainty_parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round(v)])),
    coverage: agg.coverage, contradiction: agg.contradiction, supporting: agg.supporting, contradicting: agg.contradicting,
    reasons, scenarios, costs: cost, net_edge_pct: netEdge,
    forecast: forecastUsed(forecast),
    facts, risk: risk ? { protection: risk.protection, policy_version: risk.policy_version, breaches: risk.breaches } : null, modules,
  };
  return { ...record, input_hash: crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex') };
}
