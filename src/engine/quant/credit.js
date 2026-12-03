/**
 * Analyse de crédit : Altman Z-Score, modèle structurel de Merton, KMV,
 * CDS à hazard constant, ASRF/Vasicek, CS01.
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/credit.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés :
 * - `scipy.stats.norm` → `normalCdf`/`normalPpf` maison (linalg.js) ;
 * - `scipy.optimize.fsolve` (système 2×2 Merton) → Newton avec Jacobien
 *   numérique + backtrack, résolu en log-espace (domaine strictement
 *   positif), redémarrages sur la réponse précédente (`MERTON_SOLVER_RESTARTS`) ;
 * - `pandas` → tableaux JS : `credit_spread_analysis` prend deux tableaux
 *   parallèles (égalité des longueurs = « même index »), le rang `pct` garde
 *   la moyenne des ex æquo (méthode `average` de pandas) ;
 * - les libellés de zones Altman restent ceux de l'amont (`label_zh`).
 *
 * Avertissements repris tels quels : `historical_percentile` est un rang
 * **sur tout l'échantillon** (look-ahead — jamais dans un backtest) ; la
 * hazard du CDS vient du triangle credit (`λ ≈ s/(1−R)`), pas d'un
 * bootstrapping ISDA.
 */

import { normalCdf } from './linalg.js';

const ZONE_LABELS_ZH = {
  safe: '安全区（低违约风险）',
  grey: '灰色区（需深入分析）',
  distress: '危险区（高违约风险）',
};

const ALTMAN_MODELS = {
  // Altman (1968), manufactures cotées.
  original: { coefficients: [1.2, 1.4, 3.3, 0.6, 1.0], safeThreshold: 2.99, distressThreshold: 1.81, usesX5: true, equityBasis: 'market' },
  // Z' — entreprises à capital fermé ; X4 en capitaux propres comptables.
  prime: { coefficients: [0.717, 0.847, 3.107, 0.420, 0.998], safeThreshold: 2.90, distressThreshold: 1.23, usesX5: true, equityBasis: 'book' },
  // Z'' — non-manufacturières / marchés émergents ; X5 supprimé.
  double_prime: { coefficients: [6.56, 3.26, 6.72, 1.05, 0.0], safeThreshold: 2.60, distressThreshold: 1.10, usesX5: false, equityBasis: 'book' },
};

const EDF_REFERENCE_BANDS = [
  [4.0, 0.0, 0.001],
  [2.0, 0.001, 0.01],
  [1.0, 0.01, 0.05],
  [-Infinity, 0.05, Infinity],
];

const SPREAD_INPUT_UNITS = { decimal: 10000.0, percent: 100.0, bp: 1.0 };

const MERTON_SOLVER_STEP_TOL = 1e-13;
const MERTON_SOLVER_RESTARTS = 2;

function requireFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} doit être un nombre fini, obtenu ${String(value)}`);
  }
  return value;
}

function bpMultiplier(inputUnit) {
  const multiplier = SPREAD_INPUT_UNITS[inputUnit];
  if (multiplier === undefined) {
    throw new RangeError(`input_unit inconnu ${JSON.stringify(inputUnit)} ; attendu l'un de ${Object.keys(SPREAD_INPUT_UNITS).join(', ')}`);
  }
  return multiplier;
}

/**
 * Z-Score d'Altman (3 variantes). Tous les arguments sont nommés
 * délibérément : six flottants interchangeables, un appel positionnel
 * silencieusement faux est exactement le piège que cette signature évite.
 */
export function altmanZScore({
  workingCapital,
  retainedEarnings,
  ebit,
  equityValue,
  totalLiabilities,
  totalAssets,
  revenue = null,
  model = 'original',
}) {
  const spec = ALTMAN_MODELS[model];
  if (!spec) throw new RangeError(`modèle inconnu ${JSON.stringify(model)} ; attendu l'un de ${Object.keys(ALTMAN_MODELS).join(', ')}`);
  requireFinite(workingCapital, 'workingCapital');
  requireFinite(retainedEarnings, 'retainedEarnings');
  requireFinite(ebit, 'ebit');
  requireFinite(equityValue, 'equityValue');
  requireFinite(totalLiabilities, 'totalLiabilities');
  requireFinite(totalAssets, 'totalAssets');
  if (revenue !== null) requireFinite(revenue, 'revenue');
  if (totalAssets === 0) throw new RangeError('totalAssets doit être non nul');
  if (totalLiabilities === 0) throw new RangeError('totalLiabilities doit être non nul');
  if (spec.usesX5 && revenue === null) throw new RangeError(`le modèle ${JSON.stringify(model)} a besoin de revenue pour le terme X5`);

  const x1 = workingCapital / totalAssets;
  const x2 = retainedEarnings / totalAssets;
  const x3 = ebit / totalAssets;
  const x4 = equityValue / totalLiabilities;
  const x5 = spec.usesX5 ? revenue / totalAssets : null;
  const w = spec.coefficients;
  let z = w[0] * x1 + w[1] * x2 + w[2] * x3 + w[3] * x4;
  if (x5 !== null) z += w[4] * x5;
  const zone = z > spec.safeThreshold ? 'safe' : z < spec.distressThreshold ? 'distress' : 'grey';
  return {
    zScore: z,
    model,
    zone,
    labelZh: ZONE_LABELS_ZH[zone],
    components: { x1, x2, x3, x4, x5 },
    safeThreshold: spec.safeThreshold,
    distressThreshold: spec.distressThreshold,
  };
}

function mertonD1D2(assetValue, assetVol, debtFace, riskFree, horizon) {
  const volT = assetVol * Math.sqrt(horizon);
  const d1 = (Math.log(assetValue / debtFace) + (riskFree + 0.5 * assetVol ** 2) * horizon) / volT;
  return [d1, d1 - volT];
}

/**
 * Résout le système Merton (valeur d'actif + volatilité d'actif) à partir de
 * l'équité observable : `E = V·N(d1) − D·e^{−rT}·N(d2)` et
 * `σE = N(d1)·σV·V/E`, en log-espace, par Newton + Jacobien numérique.
 */
export function mertonAssetSolve({ equityValue, equityVol, debtFace, riskFree, horizon, tolerance = 1e-8 }) {
  requireFinite(equityValue, 'equityValue');
  requireFinite(equityVol, 'equityVol');
  requireFinite(debtFace, 'debtFace');
  requireFinite(riskFree, 'riskFree');
  requireFinite(horizon, 'horizon');
  if (Math.min(equityValue, equityVol, debtFace, horizon) <= 0) {
    throw new RangeError('equityValue, equityVol, debtFace et horizon doivent tous être positifs');
  }
  const discounted = debtFace * Math.exp(-riskFree * horizon);
  const residuals = ([logV, logSigma]) => {
    const assetValue = Math.exp(logV);
    const assetVol = Math.exp(logSigma);
    const [d1, d2] = mertonD1D2(assetValue, assetVol, debtFace, riskFree, horizon);
    const equityEq = assetValue * normalCdf(d1) - discounted * normalCdf(d2) - equityValue;
    const volEq = normalCdf(d1) * assetVol * assetValue - equityVol * equityValue;
    return [equityEq / equityValue, volEq / equityValue];
  };
  const worst = (point) => Math.max(...residuals(point).map(Math.abs));
  // Démarrage : V ≈ E + D·e^{−rT}, σV ≈ σE·E/V (heuristique classique).
  let point = [
    Math.log(equityValue + discounted),
    Math.log(Math.max((equityVol * equityValue) / (equityValue + discounted), 1e-6)),
  ];
  let best = worst(point);
  const step = 1e-6;
  for (let restart = 0; restart <= MERTON_SOLVER_RESTARTS && best > tolerance; restart += 1) {
    for (let iteration = 0; iteration < 100 && best > tolerance; iteration += 1) {
      const f = residuals(point);
      // Jacobien numérique central.
      const jacobian = [[0, 0], [0, 0]];
      for (let column = 0; column < 2; column += 1) {
        const plus = point.slice(); plus[column] += step;
        const minus = point.slice(); minus[column] -= step;
        const fp = residuals(plus); const fm = residuals(minus);
        for (let row = 0; row < 2; row += 1) jacobian[row][column] = (fp[row] - fm[row]) / (2 * step);
      }
      const det = jacobian[0][0] * jacobian[1][1] - jacobian[0][1] * jacobian[1][0];
      if (!Number.isFinite(det) || Math.abs(det) < 1e-300) break;
      const delta = [
        (-f[0] * jacobian[1][1] + f[1] * jacobian[0][1]) / det,
        (-f[1] * jacobian[0][0] + f[0] * jacobian[1][0]) / det,
      ];
      // Backtracking : décroissance stricte de la pire résiduelle.
      let scale = 1;
      let moved = false;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const candidate = point.map((value, index) => value + scale * delta[index]);
        const candidateWorst = worst(candidate);
        if (Number.isFinite(candidateWorst) && candidateWorst < best) {
          point = candidate; best = candidateWorst; moved = true; break;
        }
        scale *= 0.5;
      }
      if (!moved) break;
    }
    if (best <= tolerance) break;
    // Redémarrage depuis la meilleure réponse trouvée (perturbation).
    point = point.map((value, index) => value + (index === 0 ? 1e-3 : -1e-3));
    best = worst(point);
    void MERTON_SOLVER_STEP_TOL;
  }
  if (!(best <= tolerance)) {
    throw new RangeError(`système Merton non convergé : pire résidu ${best.toExponential(3)} > tolérance ${tolerance}`);
  }
  return [Math.exp(point[0]), Math.exp(point[1])];
}

/** Modèle structurel de Merton complet (PD neutre au risque, spread de crédit). */
export function mertonModel({ equityValue, equityVol, debtFace, riskFree, horizon, assetDrift = null }) {
  const [assetValue, assetVol] = mertonAssetSolve({ equityValue, equityVol, debtFace, riskFree, horizon });
  const [d1, d2] = mertonD1D2(assetValue, assetVol, debtFace, riskFree, horizon);
  const drift = assetDrift === null ? riskFree : assetDrift;
  const discountedFace = debtFace * Math.exp(-riskFree * horizon);
  const debtValue = discountedFace * normalCdf(d2) + assetValue * normalCdf(-d1);
  const spread = -Math.log(debtValue / discountedFace) / horizon;
  const distance = distanceToDefault({ assetValue, assetVol, defaultPoint: debtFace, horizon, drift });
  return {
    assetValue,
    assetVol,
    d1,
    d2,
    distanceToDefault: distance,
    defaultProbability: normalCdf(-d2),
    debtValue,
    creditSpread: spread,
    creditSpreadBp: spread * 1e4,
  };
}

/**
 * Distance to default de Merton, en écarts-types du log de la valeur
 * d'actif. Plus grand = plus sûr ; sous lognormalité la PD correspondante
 * est `N(−dd)`.
 */
export function distanceToDefault({ assetValue, assetVol, defaultPoint, horizon, drift = 0.0 }) {
  requireFinite(assetValue, 'assetValue');
  requireFinite(assetVol, 'assetVol');
  requireFinite(defaultPoint, 'defaultPoint');
  requireFinite(horizon, 'horizon');
  requireFinite(drift, 'drift');
  if (Math.min(assetValue, assetVol, defaultPoint, horizon) <= 0) {
    throw new RangeError('assetValue, assetVol, defaultPoint et horizon doivent tous être positifs');
  }
  const numerator = Math.log(assetValue / defaultPoint) + (drift - 0.5 * assetVol ** 2) * horizon;
  return numerator / (assetVol * Math.sqrt(horizon));
}

/** Point de défaut KMV : dette court terme + fraction de la dette long terme (Moody's KMV : 0.5). */
export function kmvDefaultPoint({ shortTermDebt, longTermDebt, longTermWeight = 0.5 }) {
  requireFinite(shortTermDebt, 'shortTermDebt');
  requireFinite(longTermDebt, 'longTermDebt');
  requireFinite(longTermWeight, 'longTermWeight');
  if (shortTermDebt < 0 || longTermDebt < 0) throw new RangeError('les dettes doivent être non négatives');
  if (!(longTermWeight >= 0 && longTermWeight <= 1)) throw new RangeError(`longTermWeight doit être dans [0,1], obtenu ${longTermWeight}`);
  return shortTermDebt + longTermWeight * longTermDebt;
}

/**
 * Distance to default **linéaire** KMV : `(V − DP)/(V·σV)` — PAS la même
 * quantité que `distanceToDefault` (écart en unités de l'écart-type de V,
 * sans horizon ni drift) ; KMV mappe ce nombre vers un EDF empirique, pas
 * par la loi normale.
 */
export function kmvDistanceToDefault({ assetValue, assetVol, defaultPoint }) {
  requireFinite(assetValue, 'assetValue');
  requireFinite(assetVol, 'assetVol');
  requireFinite(defaultPoint, 'defaultPoint');
  if (assetValue <= 0 || assetVol <= 0) throw new RangeError('assetValue et assetVol doivent être positifs');
  return (assetValue - defaultPoint) / (assetValue * assetVol);
}

/**
 * Fourchette indicative DD → EDF : règle empirique publiée, PAS un mapping
 * calibré (l'EDF réel KMV vient d'une base propriétaire). Bande de contrôle,
 * jamais une probabilité calibrée.
 */
export function edfReferenceBand(dd) {
  requireFinite(dd, 'dd');
  for (const [floor, low, high] of EDF_REFERENCE_BANDS) {
    if (dd > floor) return [low, high];
  }
  const last = EDF_REFERENCE_BANDS[EDF_REFERENCE_BANDS.length - 1];
  return [last[1], last[2]];
}

function rollingStats(values, window) {
  const mean = new Array(values.length).fill(NaN);
  const std = new Array(values.length).fill(NaN);
  for (let i = window - 1; i < values.length; i += 1) {
    let sum = 0;
    for (let k = i - window + 1; k <= i; k += 1) sum += values[k];
    const m = sum / window;
    let sq = 0;
    for (let k = i - window + 1; k <= i; k += 1) sq += (values[k] - m) ** 2;
    mean[i] = m;
    std[i] = Math.sqrt(sq / (window - 1)); // ddof=1 (pandas)
  }
  return { mean, std };
}

function rankPercent(values) {
  // Rang pct, méthode average pour les ex æquo (pandas rank default).
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].value === order[i].value) j += 1;
    const averageRank = (i + 1 + j + 1) / 2; // rangs 1-based moyennés
    for (let k = i; k <= j; k += 1) ranks[order[k].index] = averageRank;
    i = j + 1;
  }
  return ranks.map((rank) => rank / values.length);
}

/**
 * Vision temporelle du spread d'un émetteur : niveau, z-score et percentile.
 *
 * **Avertissement repris de l'amont** : `historicalPercentile` est un rang
 * **sur tout l'échantillon** — chaque ligne est classée aussi par rapport aux
 * lignes *suivantes* : colonne look-ahead, jamais dans un backtest ;
 * `zScore` et `signal` sont glissants donc causaux, utiliser ceux-là.
 * `inputUnit` : `percent` par défaut (hypothèse implicite du gabarit amont).
 */
export function creditSpreadAnalysis(bondYields, riskFreeYields, { window = 252, lookbackPeriods = 21, signalZ = 1.5, inputUnit = 'percent' } = {}) {
  requireFinite(window, 'window');
  requireFinite(lookbackPeriods, 'lookbackPeriods');
  requireFinite(signalZ, 'signalZ');
  if (window <= 0 || lookbackPeriods <= 0) throw new RangeError('window et lookbackPeriods doivent être positifs');
  if (bondYields.length !== riskFreeYields.length) {
    throw new RangeError(`bondYields et riskFreeYields doivent partager un index (longueurs ${bondYields.length} vs ${riskFreeYields.length})`);
  }
  const multiplier = bpMultiplier(inputUnit);
  const n = bondYields.length;
  const spreadBp = bondYields.map((value, index) => (value - riskFreeYields[index]) * multiplier);
  const { mean: rollingMean, std: rollingStd } = rollingStats(spreadBp, window);
  const percentile = rankPercent(spreadBp);
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const zScore = rollingStd[i] > 0 ? (spreadBp[i] - rollingMean[i]) / rollingStd[i] : NaN;
    rows.push({
      spreadBp: spreadBp[i],
      rollingMeanBp: rollingMean[i],
      rollingStdBp: rollingStd[i],
      zScore,
      historicalPercentile: percentile[i],
      change1pBp: i >= 1 ? spreadBp[i] - spreadBp[i - 1] : NaN,
      changeLookbackBp: i >= lookbackPeriods ? spreadBp[i] - spreadBp[i - lookbackPeriods] : NaN,
      signal: Number.isNaN(zScore) ? 'neutral' : zScore < -signalZ ? 'rich' : zScore > signalZ ? 'cheap' : 'neutral',
    });
  }
  return rows;
}

function formatTenor(tenor) {
  const value = Number(tenor);
  return Number.isInteger(value) ? String(value) : String(value);
}

/**
 * Grille transversale de spreads : une ligne par émetteur, une colonne par
 * dixième de courbe. Un tenor absent de la courbe → NaN (jamais une erreur) :
 * un émetteur partiellement coté produit quand même une ligne.
 */
export function spreadTermStructure(issuers, riskFreeCurve, { inputUnit = 'decimal', decimals = 1 } = {}) {
  if (!issuers || Object.keys(issuers).length === 0) throw new RangeError('issuers doit contenir au moins une entrée');
  const multiplier = bpMultiplier(inputUnit);
  const rows = [];
  for (const [issuer, tenorCurve] of Object.entries(issuers)) {
    const row = { issuer };
    for (const [tenor, yld] of Object.entries(tenorCurve)) {
      const reference = Object.prototype.hasOwnProperty.call(riskFreeCurve, tenor) ? riskFreeCurve[tenor] : NaN;
      const spread = (yld - reference) * multiplier;
      const column = `${formatTenor(tenor)}Y_spread_bp`;
      row[column] = decimals === null ? spread : Number(spread.toFixed(decimals));
    }
    rows.push(row);
  }
  return rows;
}

/** Hazard constant λ → probabilité de survie `Q(T) = exp(−λ·T)`. */
export function hazardRateToSurvivalProbability(hazardRate, tenorYears) {
  requireFinite(hazardRate, 'hazardRate');
  requireFinite(tenorYears, 'tenorYears');
  if (hazardRate < 0 || tenorYears < 0) throw new RangeError(`hazardRate et tenorYears doivent être non négatifs, obtenu ${hazardRate}, ${tenorYears}`);
  return Math.exp(-hazardRate * tenorYears);
}

/** Survie `Q(T)` → hazard constant implicite `λ = −ln(Q)/T`. */
export function survivalProbabilityToHazardRate(survivalProb, tenorYears) {
  requireFinite(survivalProb, 'survivalProb');
  requireFinite(tenorYears, 'tenorYears');
  if (!(survivalProb > 0 && survivalProb <= 1)) throw new RangeError(`survivalProb doit être dans (0,1], obtenu ${survivalProb}`);
  if (tenorYears <= 0) throw new RangeError(`tenorYears doit être strictement positif, obtenu ${tenorYears}`);
  return (-Math.log(survivalProb) / tenorYears) || 0; // normalise -0
}

/**
 * Moteur de valorisation CDS à hazard plat : λ vient du triangle credit
 * (`λ ≈ s/(1−R)`), PAS d'un bootstrapping ISDA — `parSpreadBps` recalculé
 * sur les jambes discrétisées atterrit *près* de `spreadBps` (~0.4 % d'écart
 * pour un IG 5 ans). Valoriser contre `parSpreadBps` ; lire `hazardRate`
 * comme l'approximation du triangle qu'il est.
 */
export function cdsPrice({
  spreadBps,
  recoveryRate = 0.40,
  tenorYears = 5.0,
  riskFreeRate = 0.03,
  couponBps = 100.0,
  notional = 10000000.0,
  paymentFrequency = 4,
} = {}) {
  requireFinite(spreadBps, 'spreadBps');
  requireFinite(recoveryRate, 'recoveryRate');
  requireFinite(tenorYears, 'tenorYears');
  requireFinite(riskFreeRate, 'riskFreeRate');
  requireFinite(couponBps, 'couponBps');
  requireFinite(notional, 'notional');
  requireFinite(paymentFrequency, 'paymentFrequency');
  if (spreadBps < 0) throw new RangeError(`spreadBps doit être non négatif, obtenu ${spreadBps}`);
  if (!(recoveryRate >= 0 && recoveryRate < 1)) throw new RangeError(`recoveryRate doit être dans [0,1), obtenu ${recoveryRate}`);
  if (tenorYears <= 0) throw new RangeError(`tenorYears doit être strictement positif, obtenu ${tenorYears}`);
  if (notional <= 0) throw new RangeError(`notional doit être strictement positif, obtenu ${notional}`);
  if (paymentFrequency <= 0) throw new RangeError(`paymentFrequency doit être positif, obtenu ${paymentFrequency}`);

  const sDec = spreadBps / 10000.0;
  const cDec = couponBps / 10000.0;
  const lgd = 1.0 - recoveryRate;
  const hazard = lgd > 0 ? sDec / lgd : 0.0;

  const nPeriods = Math.max(1, Math.ceil(tenorYears * paymentFrequency));
  const tGrid = [];
  for (let k = 1; k < nPeriods; k += 1) tGrid.push(k / paymentFrequency);
  tGrid.push(tenorYears);
  const tPrev = [0, ...tGrid.slice(0, -1)];
  const dts = tGrid.map((value, index) => value - tPrev[index]);
  const tMid = tGrid.map((value, index) => 0.5 * (tPrev[index] + value));
  const qGrid = tGrid.map((t) => Math.exp(-hazard * t));
  const qPrev = [1.0, ...qGrid.slice(0, -1)];
  const dfGrid = tGrid.map((t) => Math.exp(-riskFreeRate * t));
  const dfMid = tMid.map((t) => Math.exp(-riskFreeRate * t));

  let premiumCashflow = 0;
  let accrualCashflow = 0;
  let protectionSum = 0;
  for (let i = 0; i < tGrid.length; i += 1) {
    premiumCashflow += dts[i] * dfGrid[i] * qGrid[i];
    accrualCashflow += 0.5 * dts[i] * dfMid[i] * (qPrev[i] - qGrid[i]);
    protectionSum += dfMid[i] * (qPrev[i] - qGrid[i]);
  }
  const rpv01 = premiumCashflow + accrualCashflow;
  const protectionLegPv = lgd * protectionSum;
  const parSpread = rpv01 > 0 ? (protectionLegPv / rpv01) * 10000.0 : spreadBps;
  const premiumLegPv = cDec * rpv01;
  const upfrontPct = protectionLegPv - premiumLegPv;
  const upfrontAmount = upfrontPct * notional;
  const survivalT = Math.exp(-hazard * tenorYears);
  return {
    hazardRate: hazard,
    survivalProbability: survivalT,
    defaultProbability: 1.0 - survivalT,
    rpv01,
    protectionLegPv,
    premiumLegPv,
    parSpreadBps: parSpread,
    upfrontPct,
    upfrontAmount,
    buyerMtm: upfrontAmount,
  };
}

/** Perte attendue réglementaire `EL = EAD × PD × LGD`. */
export function expectedLoss(ead, pd, lgd) {
  requireFinite(ead, 'ead');
  requireFinite(pd, 'pd');
  requireFinite(lgd, 'lgd');
  if (ead < 0) throw new RangeError(`ead doit être non négatif, obtenu ${ead}`);
  if (!(pd >= 0 && pd <= 1)) throw new RangeError(`pd doit être dans [0,1], obtenu ${pd}`);
  if (!(lgd >= 0 && lgd <= 1)) throw new RangeError(`lgd doit être dans [0,1], obtenu ${lgd}`);
  return ead * pd * lgd;
}

/**
 * Modèle asymptotique Vasicek à facteur unique (cadre de capital Basel II/III) :
 * `WCDR(α) = Φ( (Φ⁻¹(PD) + √ρ·Φ⁻¹(α)) / √(1−ρ) )`.
 */
export function vasicekCreditVar(ead, pd, lgd, assetCorrelation, confidence = 0.999) {
  requireFinite(ead, 'ead');
  requireFinite(pd, 'pd');
  requireFinite(lgd, 'lgd');
  requireFinite(assetCorrelation, 'assetCorrelation');
  requireFinite(confidence, 'confidence');
  if (ead <= 0) throw new RangeError(`ead doit être strictement positif, obtenu ${ead}`);
  if (!(pd > 0 && pd < 1)) throw new RangeError(`pd doit être dans (0,1), obtenu ${pd}`);
  if (!(lgd >= 0 && lgd <= 1)) throw new RangeError(`lgd doit être dans [0,1], obtenu ${lgd}`);
  if (!(assetCorrelation >= 0 && assetCorrelation < 1)) throw new RangeError(`assetCorrelation doit être dans [0,1), obtenu ${assetCorrelation}`);
  if (!(confidence > 0 && confidence < 1)) throw new RangeError(`confidence doit être dans (0,1), obtenu ${confidence}`);
  const rho = assetCorrelation;
  const numerator = normalPpf(pd) + Math.sqrt(rho) * normalPpf(confidence);
  const wcdr = normalCdf(numerator / Math.sqrt(1.0 - rho));
  const el = expectedLoss(ead, pd, lgd);
  const wcl = ead * lgd * wcdr;
  const ul = Math.max(0.0, wcl - el);
  return {
    expectedLoss: el,
    wcdr,
    worstCaseLoss: wcl,
    unexpectedLoss: ul,
    capitalRatio: ul / ead,
  };
}

/** CS01 : perte en dollars pour un élargissement de 1 bp du spread de crédit. */
export function creditSpreadDv01(spreadDuration, { price = 100.0, face = 100.0, parAmount = 1000000.0 } = {}) {
  requireFinite(spreadDuration, 'spreadDuration');
  requireFinite(price, 'price');
  requireFinite(face, 'face');
  requireFinite(parAmount, 'parAmount');
  if (face <= 0 || price <= 0 || parAmount <= 0 || spreadDuration < 0) {
    throw new RangeError('price, face, parAmount doivent être positifs et spreadDuration non négatif');
  }
  return spreadDuration * (price / face) * 1e-4 * parAmount;
}

// ─── Inverse de la loi normale (Acklam + une étape de Halley) ───

/** Quantile de la loi normale centrée réduite (précision machine après raffinage). */
export function normalPpf(p) {
  requireFinite(p, 'p');
  if (p <= 0 || p >= 1) {
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    throw new RangeError(`p doit être dans [0,1], obtenu ${p}`);
  }
  // Approximation rationnelle d'Acklam (erreur relative < 1.15e-9).
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let x;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  // Une étape de Halley sur f(x) = Φ(x) − p (ramène à la précision machine).
  const e = normalCdf(x) - p;
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp(x * x / 2);
  return x - u / (1 + x * u / 2);
}
