/**
 * Diagnostics descriptifs — anomalies, contradictions, divergences, tendances.
 *
 * Ces fonctions sont pures, tolérantes aux données manquantes (`null` jamais
 * confondu avec 0) et **strictement descriptives** (ADR-010) : leurs résultats
 * sont exposés dans les artefacts d'analyse, l'épistémique et les indicateurs
 * du modèle, mais n'alimentent aucun score, aucune couche de pondération et
 * aucune décision automatique. Seul un humain les interprète.
 *
 * Conventions :
 * - chaque diagnostic renvoie au minimum un booléen `applicable` ; `false`
 *   signifie « donnée insuffisante pour conclure », jamais « rien à signaler » ;
 * - les seuils sont explicites, documentés et modifiables par l'appelant ;
 * - aucun effet de bord, aucune lecture de base de données.
 */

import { median, medianAbsoluteDeviation } from './statistics.js';
import { provider } from './yearBefore.js';

/** Seuil par défaut de z robuste (MAD normalisé) pour déclarer une anomalie. */
const DEFAULT_ROBUST_Z = 3.5;
/** Minorité de poids opposé (part du total) à partir de laquelle on parle de contradiction. */
const CONTRADICTION_MINORITY = 0.25;
/** Mouvement de prix sur 63 séances au-delà duquel la comparaison fondamentale a du sens. */
const DIVERGENCE_PRICE_THRESHOLD = 0.05;
/** Direction de couche fondamentale au-delà de laquelle on parle d'une thèse tranchée. */
const DIVERGENCE_DIRECTION_THRESHOLD = 0.2;
/** Variation relative des résultats au-delà de laquelle la tendance change de classe. */
const FUNDAMENTAL_TREND_THRESHOLD = 0.05;
/** Seuil de valorisation : PER strictement inférieur (un PER nul ou négatif n'est pas « bas »). */
const VALUE_PER_THRESHOLD = 15;
/** Seuil de valorisation : rendement du dividende en pourcentage. */
const VALUE_YIELD_THRESHOLD = 4;
/** Direction fondamentale en dessous de laquelle un signal de valeur est neutralisé. */
const VALUE_DIRECTION_FLOOR = -0.2;

/**
 * Volume anormal : z robuste (médiane/MAD) du dernier volume face à la
 * fenêtre précédente. Les volumes manquants sont exclus, jamais imputés.
 *
 * @param {Array<{date: string, volume: number|null}>} quotes histoires de cours (ordre quelconque)
 * @param {{window?: number, minObservations?: number, threshold?: number}} [options]
 */
export function detectVolumeAnomalies(quotes, { window = 20, minObservations = 10, threshold = DEFAULT_ROBUST_Z } = {}) {
  const notApplicable = (n, reason) => ({
    applicable: false,
    reason,
    n,
    latest_date: null,
    latest_volume: null,
    baseline_median: null,
    robust_z: null,
    unusual: null,
    threshold,
  });
  const valid = (Array.isArray(quotes) ? quotes : [])
    .filter((row) => row && typeof row.date === 'string' && Number.isFinite(row.volume) && row.volume >= 0)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  if (valid.length < minObservations + 1) return notApplicable(valid.length, 'historique_volume_insuffisant');
  const latest = valid.at(-1);
  const baseline = valid.slice(Math.max(0, valid.length - 1 - window), -1).map((row) => row.volume);
  const center = median(baseline);
  const mad = medianAbsoluteDeviation(baseline);
  let robustZ = null;
  let unusual = false;
  if (mad !== null && mad > 0) {
    robustZ = (latest.volume - center) / mad;
    unusual = Math.abs(robustZ) >= threshold;
  } else if (center !== null) {
    // Base strictement constante : toute variation est une anomalie, mais
    // l'écart-type robuste n'est pas mesurable (z = null, pas 0).
    unusual = latest.volume !== center;
  } else {
    return notApplicable(valid.length, 'mediane_baseline_indisponible');
  }
  return {
    applicable: true,
    n: valid.length,
    latest_date: latest.date,
    latest_volume: latest.volume,
    baseline_median: center,
    robust_z: robustZ === null ? null : Number(robustZ.toFixed(4)),
    unusual,
    threshold,
  };
}

/**
 * Rendement extrême : z robuste du dernier rendement logarithmique face à la
 * fenêtre précédente. L'entrée doit être chronologique (le plus récent en
 * dernier), comme `buildMarketFeatures().returns`.
 *
 * @param {number[]} returns rendements logarithmiques chronologiques
 * @param {{window?: number, minObservations?: number, threshold?: number}} [options]
 */
export function detectReturnOutliers(returns, { window = 60, minObservations = 20, threshold = DEFAULT_ROBUST_Z } = {}) {
  const notApplicable = (n, reason) => ({
    applicable: false,
    reason,
    n,
    latest_return: null,
    baseline_median: null,
    robust_z: null,
    unusual: null,
    threshold,
  });
  const valid = (Array.isArray(returns) ? returns : []).filter((value) => Number.isFinite(value));
  if (valid.length < minObservations + 1) return notApplicable(valid.length, 'historique_rendements_insuffisant');
  const latest = valid.at(-1);
  const baseline = valid.slice(Math.max(0, valid.length - 1 - window), -1);
  const center = median(baseline);
  const mad = medianAbsoluteDeviation(baseline);
  let robustZ = null;
  let unusual = false;
  if (mad !== null && mad > 0) {
    robustZ = (latest - center) / mad;
    unusual = Math.abs(robustZ) >= threshold;
  } else if (center !== null) {
    unusual = latest !== center;
  } else {
    return notApplicable(valid.length, 'mediane_baseline_indisponible');
  }
  return {
    applicable: true,
    n: valid.length,
    latest_return: Number(latest.toFixed(6)),
    baseline_median: center === null ? null : Number(center.toFixed(6)),
    robust_z: robustZ === null ? null : Number(robustZ.toFixed(4)),
    unusual,
    threshold,
  };
}

/**
 * Signes contradictoires entre couches : part du poids total portant le signe
 * minoritaire. Un désaccord n'est pas une anomalie — c'est une information
 * d'incertitude à exposer, pas à corriger.
 *
 * @param {Array<{layer: string, contribution: number}>} drivers contributions pondérées signées
 * @param {{minorityThreshold?: number}} [options]
 */
export function signalContradiction(drivers, { minorityThreshold = CONTRADICTION_MINORITY } = {}) {
  const base = (reason, n) => ({
    applicable: false,
    reason,
    n,
    bullish_weight: null,
    bearish_weight: null,
    minority_share: null,
    contradictory: false,
    dominant: null,
    bull_layers: [],
    bear_layers: [],
  });
  const active = (Array.isArray(drivers) ? drivers : [])
    .filter((driver) => driver && Number.isFinite(driver.contribution) && driver.contribution !== 0);
  if (active.length < 2) return base('moins_de_deux_couches_actives', active.length);
  const bullish = active.filter((driver) => driver.contribution > 0);
  const bearish = active.filter((driver) => driver.contribution < 0);
  const bullishSum = bullish.reduce((sum, driver) => sum + driver.contribution, 0);
  const bearishSum = bearish.reduce((sum, driver) => sum - driver.contribution, 0);
  // Inatteignable : les contributions actives sont non nulles et de signe
  // strict, donc la somme totale est strictement positive.
  const total = bullishSum + bearishSum;
  const minorityShare = Math.min(bullishSum, bearishSum) / total;
  return {
    applicable: true,
    n: active.length,
    bullish_weight: Number((bullishSum / total).toFixed(4)),
    bearish_weight: Number((bearishSum / total).toFixed(4)),
    minority_share: Number(minorityShare.toFixed(4)),
    contradictory: minorityShare >= minorityThreshold,
    dominant: bullishSum > bearishSum ? 'haussier' : bearishSum > bullishSum ? 'baissier' : 'partage',
    bull_layers: bullish.map((driver) => driver.layer),
    bear_layers: bearish.map((driver) => driver.layer),
  };
}

/**
 * Divergence prix/fondamentals : le prix progresse sur 3 mois alors que la
 * couche fondamentaux est tranchée à l'inverse (ou l'inverse).
 *
 * @param {{momentum63?: number|null, fundamentalDirection?: number|null}} inputs
 * @param {{priceThreshold?: number, directionThreshold?: number}} [options]
 */
export function priceFundamentalDivergence({
  momentum63 = null,
  fundamentalDirection = null,
} = {}, { priceThreshold = DIVERGENCE_PRICE_THRESHOLD, directionThreshold = DIVERGENCE_DIRECTION_THRESHOLD } = {}) {
  const applicable = Number.isFinite(momentum63) && Number.isFinite(fundamentalDirection);
  if (!applicable) {
    return {
      applicable: false,
      reason: 'momentum_ou_direction_fondamentale_indisponible',
      momentum63: Number.isFinite(momentum63) ? momentum63 : null,
      fundamental_direction: Number.isFinite(fundamentalDirection) ? fundamentalDirection : null,
      divergent: null,
      kind: null,
    };
  }
  const priceUp = momentum63 >= priceThreshold;
  const priceDown = momentum63 <= -priceThreshold;
  const fundUp = fundamentalDirection >= directionThreshold;
  const fundDown = fundamentalDirection <= -directionThreshold;
  const divergent = (priceUp && fundDown) || (priceDown && fundUp);
  return {
    applicable: true,
    momentum63,
    fundamental_direction: fundamentalDirection,
    divergent,
    kind: divergent
      ? (priceUp ? 'prix_haussier_fondamentaux_baissiers' : 'prix_baissier_fondamentaux_haussiers')
      : null,
  };
}

/** `FY2025` or `2025-FY`, against a quarter. */
const isYear = (period) => /^(?:FY\d{4}|\d{4}-FY)$/.test(String(period));

/**
 * Tendance des résultats : direction déduite de la dernière publication face à
 * la médiane des précédentes (eps de préférence, revenus en repli). Besoin
 * d'au moins trois publications exploitables ; sinon `applicable: false` —
 * une seule période ne dit rien d'une tendance.
 *
 * @param {Array<{date_publication: string, period?: string, eps?: number|null, revenue?: number|null}>} earningsHistory
 * @param {{trendThreshold?: number}} [options]
 */
export function fundamentalTrend(earningsHistory, { trendThreshold = FUNDAMENTAL_TREND_THRESHOLD } = {}) {
  const notApplicable = (reason, n) => ({
    applicable: false,
    reason,
    metric: null,
    n,
    latest_period: null,
    latest_value: null,
    previous_median: null,
    change_pct: null,
    direction: null,
  });
  const rows = (Array.isArray(earningsHistory) ? earningsHistory : [])
    .filter((row) => row && typeof row.date_publication === 'string')
    .slice()
    .sort((a, b) => a.date_publication.localeCompare(b.date_publication));
  // Of the same kind and from the same provider as the latest one: a year after three quarters looked like a growth of 294 %.
  const finitePoints = (field) => { const all = rows.filter((row) => Number.isFinite(row[field])); const last = all.at(-1); return all.filter((row) => isYear(row.period) === isYear(last.period) && provider(row) === provider(last)); };
  const epsPoints = finitePoints('eps');
  let metric = null;
  let points = [];
  if (epsPoints.length >= 3) {
    metric = 'eps';
    points = epsPoints;
  } else {
    const revenuePoints = finitePoints('revenue');
    if (revenuePoints.length >= 3) {
      metric = 'revenue';
      points = revenuePoints;
    }
  }
  if (!metric) return notApplicable('moins_de_trois_publications_exploitables', rows.length);
  const latest = points.at(-1);
  const previousMedian = median(points.slice(0, -1).map((row) => row[metric]));
  const delta = latest[metric] - previousMedian;
  const changePct = previousMedian !== 0 ? (delta / Math.abs(previousMedian)) * 100 : null;
  const direction = changePct !== null
    ? (changePct >= trendThreshold * 100
      ? 'en_amélioration'
      : changePct <= -trendThreshold * 100 ? 'en_fragilisation' : 'stable')
    : (delta > 0 ? 'en_amélioration' : delta < 0 ? 'en_fragilisation' : 'stable');
  return {
    applicable: true,
    metric,
    n: points.length,
    latest_period: latest.period ?? latest.date_publication,
    latest_value: latest[metric],
    previous_median: previousMedian,
    change_pct: changePct === null ? null : Number(changePct.toFixed(2)),
    direction,
  };
}

/**
 * Sous-valorisation possible : heuristique descriptive de value (PER < 15 ou
 * rendement ≥ 4 %) conditionnée à des fondamentaux qui ne se dégradent pas.
 * Ce n'est ni une recommandation ni un signal de trading (ADR-010).
 *
 * @param {{per?: number|null, yieldPct?: number|null, fundamentalDirection?: number|null}} inputs
 * @param {{perThreshold?: number, yieldThreshold?: number, directionFloor?: number}} [options]
 */
export function undervaluationSignal({
  per = null,
  yieldPct = null,
  fundamentalDirection = null,
} = {}, {
  perThreshold = VALUE_PER_THRESHOLD,
  yieldThreshold = VALUE_YIELD_THRESHOLD,
  directionFloor = VALUE_DIRECTION_FLOOR,
} = {}) {
  const caveat = `Descriptive heuristic (P/E < ${perThreshold}, yield ≥ ${yieldThreshold}%): neither a recommendation nor a trading signal.`;
  const perAvailable = Number.isFinite(per);
  const yieldAvailable = Number.isFinite(yieldPct);
  if (!perAvailable && !yieldAvailable) {
    return {
      applicable: false,
      reason: 'per_ou_rendement_indisponible',
      per: null,
      yield_pct: null,
      fundamental_direction: Number.isFinite(fundamentalDirection) ? fundamentalDirection : null,
      value_signals: [],
      possible: null,
      caveat,
    };
  }
  const valueSignals = [];
  if (perAvailable && per > 0 && per < perThreshold) valueSignals.push('per_bas');
  if (yieldAvailable && yieldPct >= yieldThreshold) valueSignals.push('rendement_eleve');
  const fundNotDeteriorating = !Number.isFinite(fundamentalDirection) || fundamentalDirection >= directionFloor;
  const reasons = [];
  if (!fundNotDeteriorating) reasons.push('fondamentaux_en_deterioration');
  if (!valueSignals.length) reasons.push('aucun_signal_de_valorisation');
  return {
    applicable: true,
    per: perAvailable ? per : null,
    yield_pct: yieldAvailable ? yieldPct : null,
    fundamental_direction: Number.isFinite(fundamentalDirection) ? fundamentalDirection : null,
    value_signals: valueSignals,
    possible: valueSignals.length > 0 && fundNotDeteriorating,
    reasons,
    caveat,
  };
}

/**
 * Exécute les six diagnostics sur un jeu d'entrées unifié. Chaque entrée
 * manquante produit un diagnostic `applicable: false`, jamais une exception.
 *
 * @param {{quotes?: any, returns?: any, drivers?: any, momentum63?: any,
 *          fundamentalDirection?: any, earningsHistory?: any,
 *          per?: any, yieldPct?: any}} inputs
 */
export function runDiagnostics({
  quotes = null,
  returns = null,
  drivers = null,
  momentum63 = null,
  fundamentalDirection = null,
  earningsHistory = null,
  per = null,
  yieldPct = null,
} = {}) {
  return {
    volume: detectVolumeAnomalies(quotes),
    returns: detectReturnOutliers(returns),
    contradiction: signalContradiction(drivers),
    divergence: priceFundamentalDivergence({ momentum63, fundamentalDirection }),
    fundamentals: fundamentalTrend(earningsHistory),
    undervaluation: undervaluationSignal({ per, yieldPct, fundamentalDirection }),
  };
}

/**
 * Drapeaux compacts (valeurs ASCII stables) dérivés des diagnostics, destinés
 * à `model_json` pour interrogation machine. Un tableau vide signifie
 * « aucun drapeau » ; les diagnostics non applicables ne produisent rien.
 *
 * @param {Record<string, any>} diagnostics sortie de {@link runDiagnostics}
 * @returns {string[]}
 */
export function diagnosticFlags(diagnostics) {
  const flags = [];
  if (!diagnostics || typeof diagnostics !== 'object') return flags;
  if (diagnostics.volume?.unusual) flags.push('volume_anormal');
  if (diagnostics.returns?.unusual) flags.push('rendement_extreme');
  if (diagnostics.contradiction?.contradictory) flags.push('signes_contradictoires');
  if (diagnostics.divergence?.divergent) flags.push('divergence_prix_fondamentaux');
  if (diagnostics.fundamentals?.direction === 'en_amélioration') flags.push('fondamentaux_en_amelioration');
  if (diagnostics.fundamentals?.direction === 'en_fragilisation') flags.push('fondamentaux_en_fragilisation');
  if (diagnostics.undervaluation?.possible) flags.push('sous_valorisation_possible');
  return flags;
}
