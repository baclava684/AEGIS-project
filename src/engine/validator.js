const VALID_ACTIONS = new Set(['acheter', 'conserver', 'vendre', 'surveiller']);
const VALID_EPISTEMIC_TAGS = new Set(['FAIT', 'ESTIMATION', 'HYPOTHÈSE', 'HYPOTHESE']);

export function validateForecast(fc) {
  const errors = [];
  if (!fc || typeof fc !== 'object') return { valid: false, errors: ['empty forecast'] };
  if (!fc.id || !fc.ticker) errors.push('id and ticker are required');
  if (!(fc.p10 < fc.p50 && fc.p50 < fc.p90)) errors.push('invalid range: p10 < p50 < p90 required');
  if (typeof fc.confidence !== 'number' || fc.confidence <= 0 || fc.confidence >= 1) errors.push('confidence must be in ]0, 1[');
  if (!Array.isArray(fc.invalidation) || fc.invalidation.length === 0) errors.push('at least one invalidation condition is required');
  if (!fc.epistemic || !Array.isArray(fc.epistemic.faits) || fc.epistemic.faits.length === 0) errors.push('at least one epistemic [FACT] is required');
  if (!fc.epistemic || !Array.isArray(fc.epistemic.estimations) || fc.epistemic.estimations.length === 0) errors.push('at least one epistemic [ESTIMATE] is required');
  if (!fc.epistemic || !Array.isArray(fc.epistemic.hypotheses) || fc.epistemic.hypotheses.length === 0) errors.push('at least one epistemic [HYPOTHESIS] is required');
  if (!Array.isArray(fc.sources) || fc.sources.length === 0) errors.push('dated sources are required');
  return { valid: errors.length === 0, errors };
}

export function validateRecommendation(reco) {
  const errors = [];
  if (!reco || typeof reco !== 'object') return { valid: false, errors: ['empty recommendation'] };
  if (!VALID_ACTIONS.has(reco.action)) errors.push(`invalid action: ${reco.action}`);
  if (!reco.forecast_id) errors.push('forecast_id required');
  if (!reco.invalidation_level || String(reco.invalidation_level).trim().length < 4) errors.push('invalidation_level required');
  if (!reco.review_date) {
    errors.push('review_date required');
  } else {
    const diffDays = (Date.parse(reco.review_date) - Date.now()) / 86400000;
    if (Number.isNaN(diffDays) || diffDays > 31) {
      errors.push('review_date must be a valid date within <= 30 days');
    }
  }
  if (!reco.thesis || reco.thesis.length > 280) errors.push('thesis is required (<= 280 characters)');
  if (!Array.isArray(reco.arguments) || reco.arguments.length < 3) {
    errors.push('at least 3 tagged arguments are required');
  } else {
    for (const arg of reco.arguments) {
      if (!arg.tag || !VALID_EPISTEMIC_TAGS.has(String(arg.tag).toUpperCase())) {
        errors.push(`invalid epistemic tag on argument: ${arg.tag}`);
      }
      if (!arg.text || arg.text.trim().length < 10) {
        errors.push('argument text too short');
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Garde-fou §9.5 : si la contribution Discord dépasse 35 % du score composite,
 * une couche dure (fondamentaux, dividendes ou, si elle est disponible et validée, secteur)
 * doit corroborer dans le même sens, sinon la recommandation est dégradée en `surveiller`.
 */
export function applyDiscordGuardrail(action, drivers) {
  const totalAbs = drivers.reduce((acc, d) => acc + Math.abs(d.contribution || 0), 0);
  if (totalAbs === 0) return { action, downgraded: false, discordShare: 0 };

  const discordDriver = drivers.find((d) => d.layer === 'discord');
  const discordContrib = discordDriver ? (discordDriver.contribution || 0) : 0;
  const discordShare = Math.abs(discordContrib) / totalAbs;

  if (discordShare <= 0.35) {
    return { action, downgraded: false, discordShare: Number(discordShare.toFixed(4)) };
  }

  const hardLayers = drivers.filter((d) => ['fondamentaux', 'dividendes', 'secteur'].includes(d.layer));
  const corroborated = hardLayers.some((h) => Math.sign(h.contribution || 0) === Math.sign(discordContrib) && Math.abs(h.contribution || 0) >= 0.02);

  if (!corroborated && (action === 'acheter' || action === 'vendre')) {
    return {
      action: 'surveiller',
      downgraded: true,
      discordShare: Number(discordShare.toFixed(4)),
      reason: 'Discord safeguard: contribution > 35% without corroboration from an available hard layer (validated fundamentals/dividends/sector).',
    };
  }

  return { action, downgraded: false, discordShare: Number(discordShare.toFixed(4)) };
}

/**
 * Garde-fou directionnel (TD-001, ADR-019). Tant qu'aucun signal directionnel n'a été validé hors échantillon
 * (exactitude équilibrée dont l'IC par blocs exclut 50 %, sur données horodatées sans fuite), une prévision ne
 * produit pas d'appel d'achat ou de vente : `acheter`/`vendre` deviennent `surveiller`. La distribution P10–P90,
 * elle, reste publiée (sa couverture est mesurée et calibrée).
 *
 * @param {string} action action après garde-fou Discord
 * @param {{validated?: boolean}} [options] `validated` : DIRECTIONAL_SIGNAL_VALIDATED (défaut false)
 * @returns {{action: string, gated: boolean, reason?: string}}
 */
export function applyDirectionalGate(action, { validated = false } = {}) {
  if (validated || (action !== 'acheter' && action !== 'vendre')) return { action, gated: false };
  return {
    action: 'surveiller',
    gated: true,
    original_action: action,
    reason: 'Unvalidated directional signal (TD-001): over 10 years of Paris prices, the direction of the median beats neither chance nor a constant rule. Only the P10–P90 range is published.',
  };
}
