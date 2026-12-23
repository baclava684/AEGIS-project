import { displayValue } from '../../valueLabels.js';
import { applyDirectionalGate, applyDiscordGuardrail } from '../validator.js';
import { addDaysIso, clamp } from './shared.js';

/** Action proposée, puis garde-fou Discord (§9.6) et verrou directionnel (ADR-019) : ils ne peuvent que la rendre plus prudente. */
export function chooseAction({ degraded, drivers }, { expected_return: expectedReturn, confidence }, directionalSignalValidated) {
  let rawAction = 'conserver';
  if (degraded) rawAction = 'surveiller';
  else if (expectedReturn >= 0.04 && confidence >= 0.55) rawAction = 'acheter';
  else if (expectedReturn <= -0.04 && confidence >= 0.55) rawAction = 'vendre';

  const guardrail = applyDiscordGuardrail(rawAction, drivers);
  const directionalGate = applyDirectionalGate(guardrail.action, { validated: directionalSignalValidated });
  return { action: directionalGate.action, guardrail, directionalGate };
}

function potentialOf(expectedReturn, { horizon, horizonDays }, yieldPct) {
  // Annualisation composée, bornée à −95 % pour ne pas afficher une perte
  // théorique supérieure à la mise initiale.
  const annualizedExpectedReturn = clamp(
    Math.sign(expectedReturn) * Math.expm1(Math.abs(Math.log1p(expectedReturn)) * 365 / horizonDays),
    -0.95,
    3,
  );
  const threeYearPriceReturn = Math.expm1(Math.log1p(expectedReturn) * 3 * 365 / horizonDays);
  return {
    court: `${(expectedReturn * 100).toFixed(1)} % (${horizon})`,
    moyen: `${(annualizedExpectedReturn * 100).toFixed(1)}% (12M annualized)`,
    long: Number.isFinite(yieldPct)
      ? `${(threeYearPriceReturn * 100 + yieldPct * 3).toFixed(1)}% (3Y, constant dividend, excluding reinvestment)`
      : `${(threeYearPriceReturn * 100).toFixed(1)}% (3Y, dividend not provided)`,
  };
}

/** ÉTAGE 5 — DECISION (Recommandation validée + garde-fou Discord) */
export function composeRecommendation(id, run, { market, inputs, forecast, projection, decision }) {
  const { ticker, company, horizon, horizonDays, today } = run;
  const { p10, p50, confidence } = forecast;
  const { currency, sector } = company;
  const expectedReturn = projection.expected_return;
  const yieldPct = inputs.latestDiv?.yield_pct;
  return {
    id,
    ticker,
    forecast_id: forecast.id,
    action: decision.action,
    conviction: confidence,
    thesis: `${String(displayValue(decision.action)).toUpperCase()} on ${company.name} (${ticker}) targeting ${p50} ${currency} at ${horizon} (${(expectedReturn * 100).toFixed(1)}%), invalidated below ${p10} ${currency}.`.slice(0, 280),
    arguments: [
      { tag: 'FAIT', text: forecast.epistemic.faits[0], source: market.reference.source || 'SQLite', date: market.reference.date },
      { tag: 'FAIT', text: forecast.epistemic.faits[1], source: inputs.latestEarn?.source || 'database', date: inputs.latestEarn?.date_publication || today },
      { tag: 'ESTIMATION', text: forecast.epistemic.estimations[0], source: 'aegis-engine', date: today },
      { tag: 'HYPOTHÈSE', text: forecast.epistemic.hypotheses[0], source: 'aegis-engine', date: today },
    ],
    risks: [
      // P10 is by definition the level the model expects to be crossed at the horizon in 10% of cases.
      { description: `Close below P10 (${p10} ${currency}) at the ${horizon} horizon`, probability: 0.1, impact: 'fort', mitigation: 'Immediate review after 2 closes below the threshold' },
      { description: `Macro deterioration in the ${displayValue(sector)} sector`, probability: null, // no macroeconomic model estimates it
        impact: 'moyen', mitigation: 'Weekly monitoring of layer 3 indicators' },
    ],
    potential: potentialOf(expectedReturn, run, yieldPct),
    expected_return: Number((expectedReturn * 100 + (Number.isFinite(yieldPct) ? yieldPct * horizonDays / 365 : 0)).toFixed(2)),
    volatility: Number((projection.annualized_volatility * 100).toFixed(2)),
    sector_comparison: { sector, peers_count: inputs.sectorPeers.length, rank: null },
    invalidation_level: `Close < ${p10} ${currency} (2 consecutive sessions)`,
    review_date: addDaysIso(21, run.now, run.timezone),
    data_sources: forecast.sources.map((s) => s.name),
    guardrail: decision.guardrail,
    directional_gate: decision.directionalGate,
    status: 'en_cours',
    source: forecast.source,
  };
}
