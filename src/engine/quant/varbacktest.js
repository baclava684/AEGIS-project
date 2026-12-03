/**
 * Backtesting VaR : le modèle produit les chiffres, ce module les valide.
 * Trois tests gardés séparés plutôt que fondus en un verdict :
 *
 * - `kupiecPof` — couverture inconditionnelle : le NOMBRE de dépassements
 *   est-il correct ? Aveugle au moment : un modèle violé 10 jours de suite
 *   puis jamais passe.
 * - `christoffersenIndependence` — indépendance : un dépassement aujourd'hui
 *   prédit-il demain ? Aveugle au niveau.
 * - `christoffersenConditionalCoverage` — les deux : LR_cc = LR_uc + LR_ind
 *   (somme exacte, restrictions emboîtées), toujours rapportée avec ses
 *   composantes, jamais à leur place.
 * - `baselTrafficLight` — l'overlay supervisé : la zone suit la probabilité
 *   binomiale cumulée (forme générale de la règle). La table de scaling 1996
 *   est tabulée pour une fenêtre de 250 jours à 99 % et n'est renvoyée que si
 *   l'échantillon correspond exactement — appliquer ces multiplicateurs à un
 *   échantillon de 60 jours serait une erreur de catégorie déguisée en
 *   chiffre réglementaire.
 *
 * Convention de signe héritée de risk.js : **une perte est un nombre
 * positif** — un VaR 99 % de 0.028 signifie « une perte de 2.8 % » ; une
 * journée à −0.031 le viole, −0.019 non. Un VaR arrivant négatif n'est pas
 * retourné silencieusement (`violationIndicator`).
 *
 * L'alignement n'est jamais supposé : deux entrées indexées doivent couvrir
 * exactement les mêmes libellés (sinon erreur nommée), et une paire non finie
 * est exclue des comptes ET casse les transitions d'indépendance
 * (`positions` survivantes) — de part et d'autre d'un trou, les observations
 * ne sont pas adjacentes.
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/var_backtest.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés : `scipy.stats.chi2.sf` → formules exactes df=1 (2·Q(√x)) et
 * df=2 (e^{−x/2}) ; `scipy.stats.binom.cdf` → somme de termes itératifs ;
 * `xlogy` maison (0·ln 0 = 0) ; dataclasses → objets littéraux.
 *
 * SPDX-License-Identifier: MIT
 * Portions derived from Vibe-Trading (https://github.com/HKUDS/Vibe-Trading, MIT)
 * Copyright (c) 2026 Vibe-Trading Contributors
 */

import { normalCdf } from './linalg.js';

export const BASEL_GREEN_MAX_CDF = 0.95;
export const BASEL_RED_MIN_CDF = 0.9999;
export const BASEL_WINDOW = 250;
export const BASEL_CONFIDENCE = 0.99;
/** Facteurs de scaling Basel (1996) — table 250 j à 99 %, zones jaune et bords. */
export const BASEL_SCALING_FACTORS = Object.freeze({
  0: 3.0, 1: 3.0, 2: 3.0, 3: 3.0, 4: 3.0,
  5: 3.4, 6: 3.5, 7: 3.65, 8: 3.75, 9: 3.85,
});
export const BASEL_RED_SCALING_FACTOR = 4.0;

// ─── Helpers statistiques ───

/** x·ln(y) avec la convention scipy : 0·ln(0) = 0. */
function xlogy(x, y) {
  if (x === 0) return 0;
  return x * Math.log(y);
}

/** Fonction de survie du chi2 : df=1 → 2·Q(√x) ; df=2 → e^{−x/2}. */
function chi2Sf(statistic, df) {
  if (df === 1) return 2 * (1 - normalCdf(Math.sqrt(Math.max(statistic, 0))));
  if (df === 2) return Math.exp(-statistic / 2);
  throw new RangeError(`chi2Sf: degrés de liberté non supportés, obtenu ${df}`);
}

/** P(X ≤ k) pour X ~ Binom(n, p) — termes itératifs (pas de factorielles). */
function binomCdf(k, n, p) {
  if (k < 0) return 0;
  if (k >= n) return 1;
  let term = (1 - p) ** n; // P(X = 0)
  let total = term;
  for (let i = 0; i < k; i += 1) {
    term *= ((n - i) / (i + 1)) * (p / (1 - p));
    total += term;
  }
  return Math.min(Math.max(total, 0), 1);
}

// ─── Alignement ───

function toSide(input, name) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new RangeError(`${name} scalaire doit être fini`);
    return { scalar: input, values: null, index: null };
  }
  if (Array.isArray(input)) {
    return { scalar: null, values: input, index: null };
  }
  if (input && Array.isArray(input.index) && Array.isArray(input.values)) {
    if (input.index.length !== input.values.length) {
      throw new RangeError(`${name}: index et values de longueurs différentes`);
    }
    return { scalar: null, values: input.values, index: input.index.map(String) };
  }
  throw new RangeError(`${name} doit être un tableau, un scalaire ou {index, values}`);
}

/**
 * Apparie chaque rendement avec le VaR qui a été prévu pour lui.
 * Retour : {returns, var, index, dropped, positions} — tableaux finis de
 * même longueur, libellés survivants, nb de paires non finies abandonnées,
 * et positions d'origine pour que les transitions ne bridgent pas un trou.
 */
function align(returnsInput, varInput) {
  const retSide = toSide(returnsInput, 'returns');
  const varSide = toSide(varInput, 'var');
  if (retSide.scalar !== null) throw new RangeError('returns doit être 1-D, pas un scalaire');
  if (retSide.index !== null && varSide.index !== null) {
    const onlyRet = retSide.index.filter((label) => !varSide.index.includes(label));
    const onlyVar = varSide.index.filter((label) => !retSide.index.includes(label));
    // Égalité stricte aussi sur l'ordre (équivalent de Index.equals pandas).
    const sameOrder = retSide.index.length === varSide.index.length
      && retSide.index.every((label, i) => label === varSide.index[i]);
    if (!sameOrder) {
      throw new RangeError(
        'returns et var doivent couvrir exactement les mêmes libellés ; '
        + `${onlyRet.length} libellé(s) uniquement dans returns et ${onlyVar.length} uniquement dans var. `
        + 'Alignez explicitement — une jointure partielle compare chaque jour à la prévision '
        + "d'un autre jour.",
      );
    }
  }
  const retValues = retSide.values;
  const varValues = varSide.scalar !== null
    ? new Array(retValues.length).fill(varSide.scalar)
    : varSide.values;
  if (retValues.length !== varValues.length) {
    throwsLength(retValues.length, varValues.length);
  }
  if (retValues.length === 0) throw new RangeError('returns est vide');
  const keep = retValues.map((value, i) => Number.isFinite(value) && Number.isFinite(varValues[i]));
  const dropped = keep.filter((flag) => !flag).length;
  if (!keep.some(Boolean)) {
    throw new RangeError("aucune observation n'a à la fois un rendement et un VaR finis");
  }
  const positions = [];
  const keptReturns = [];
  const keptVar = [];
  keep.forEach((flag, i) => {
    if (flag) {
      positions.push(i);
      keptReturns.push(retValues[i]);
      keptVar.push(varValues[i]);
    }
  });
  const index = retSide.index ?? varSide.index;
  const keptIndex = index ? positions.map((i) => index[i]) : null;
  return {
    returns: keptReturns, var: keptVar, index: keptIndex, dropped, positions,
  };
}

function throwsLength(nRet, nVar) {
  throw new RangeError(
    `returns et var doivent être de même longueur, obtenu ${nRet} et ${nVar}`,
  );
}

// ─── Tests ───

/** Jours où la perte réalisée a dépassé le VaR prévu : `return < -var`. */
export function violationIndicator(returns, varInput) {
  const { returns: retValues, var: varValues } = align(returns, varInput);
  return retValues.map((value, i) => value < -varValues[i]);
}

/**
 * Kupiec proportion-of-failures : le taux de dépassement réalisé correspond-il
 * au niveau revendiqué ? LR_uc ~ chi2(1). Convention 0·ln(0) = 0.
 */
export function kupiecPof(violations, observations, confidence = 0.99,
  significance = 0.05) {
  if (!(observations > 0)) throw new RangeError(`observations must be > 0, got ${observations}`);
  if (!(violations >= 0 && violations <= observations)) {
    throw new RangeError(`violations must be in [0, ${observations}], got ${violations}`);
  }
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError(`confidence must be in (0, 1), got ${confidence}`);
  }
  if (!(significance > 0 && significance < 1)) {
    throw new RangeError(`significance must be in (0, 1), got ${significance}`);
  }
  const expectedRate = 1 - confidence;
  const observedRate = violations / observations;
  const calm = observations - violations;
  const restricted = xlogy(calm, 1 - expectedRate) + xlogy(violations, expectedRate);
  const unrestricted = xlogy(calm, 1 - observedRate) + xlogy(violations, observedRate);
  const statistic = Math.max(-2 * (restricted - unrestricted), 0);
  const pValue = chi2Sf(statistic, 1);
  return {
    observations,
    violations,
    expectedViolations: observations * expectedRate,
    violationRate: observedRate,
    expectedRate,
    statistic,
    pValue,
    rejected: pValue < significance,
    significance,
  };
}

function independenceFromPairs(prev, curr, significance) {
  let n00 = 0;
  let n01 = 0;
  let n10 = 0;
  let n11 = 0;
  prev.forEach((wasBreach, i) => {
    const isBreach = curr[i];
    if (!wasBreach && !isBreach) n00 += 1;
    else if (!wasBreach && isBreach) n01 += 1;
    else if (wasBreach && !isBreach) n10 += 1;
    else n11 += 1;
  });
  const fromCalm = n00 + n01;
  const fromBreach = n10 + n11;
  const total = fromCalm + fromBreach;
  const pi01 = fromCalm ? n01 / fromCalm : 0;
  const pi11 = fromBreach ? n11 / fromBreach : 0;
  const pi = total ? (n01 + n11) / total : 0;
  // Non identifié : aucun jour ne suit un dépassement → pi11 sans échantillon.
  const identified = fromBreach > 0 && fromCalm > 0;
  let statistic;
  if (!identified) {
    statistic = 0;
  } else {
    const restricted = xlogy(n00 + n10, 1 - pi) + xlogy(n01 + n11, pi);
    const unrestricted = xlogy(n00, 1 - pi01) + xlogy(n01, pi01)
      + xlogy(n10, 1 - pi11) + xlogy(n11, pi11);
    statistic = Math.max(-2 * (restricted - unrestricted), 0);
  }
  const pValue = chi2Sf(statistic, 1);
  return {
    transitions: [n00, n01, n10, n11],
    probBreachAfterCalm: pi01,
    probBreachAfterBreach: pi11,
    statistic,
    pValue,
    rejected: identified && pValue < significance,
    significance,
    identified,
  };
}

/**
 * Christoffersen indépendance : les dépassements s'agrègent-ils dans le temps ?
 * Chaîne de Markov ordre 1, restriction π01 = π11, LR_ind ~ chi2(1).
 * Sans dépassement, ou dépassement seulement en toute fin d'échantillon :
 * statistic 0 et `identified = false` (le test n'a aucune preuve à porter).
 */
export function christoffersenIndependence(breaches, significance = 0.05) {
  if (!(significance > 0 && significance < 1)) {
    throw new RangeError(`significance must be in (0, 1), got ${significance}`);
  }
  if (!Array.isArray(breaches)) throw new RangeError('breaches doit être 1-D');
  if (breaches.some((value) => Array.isArray(value))) {
    throw new RangeError('breaches doit être 1-D');
  }
  if (breaches.length < 2) {
    throw new RangeError(`breaches needs at least 2 observations to hold a transition, got ${breaches.length}`);
  }
  const flags = breaches.map(Boolean);
  return independenceFromPairs(flags.slice(0, -1), flags.slice(1), significance);
}

/**
 * Christoffersen couverture conditionnelle : LR_cc = LR_uc + LR_ind ~ chi2(2).
 * Les composantes reviennent toujours avec le résultat — un rejet conjoint
 * ne dit pas laquelle des deux moitiés a échoué.
 */
export function christoffersenConditionalCoverage(breaches, confidence = 0.99,
  significance = 0.05) {
  if (!Array.isArray(breaches) || breaches.some((value) => Array.isArray(value))) {
    throw new RangeError('breaches doit être 1-D');
  }
  const flags = breaches.map(Boolean);
  const kupiec = kupiecPof(flags.filter(Boolean).length, flags.length,
    confidence, significance);
  const independence = christoffersenIndependence(flags, significance);
  return combineConditionalCoverage(kupiec, independence, significance);
}

function combineConditionalCoverage(kupiec, independence, significance) {
  const statistic = kupiec.statistic + independence.statistic;
  const pValue = chi2Sf(statistic, 2);
  return {
    statistic,
    pValue,
    rejected: pValue < significance,
    significance,
    kupiec,
    independence,
  };
}

/**
 * Zone supervisée Basel : coupée sur la probabilité binomiale cumulée du
 * nombre observé sous le taux de violation revendiqué (valable tout n).
 * Le facteur de scaling, lui, n'est renvoyé que pour la base tabulée
 * (250 j à 99 %) — sinon `scalingFactor = null` avec la raison.
 */
export function baselTrafficLight(violations, observations,
  confidence = BASEL_CONFIDENCE) {
  if (!(observations > 0)) throw new RangeError(`observations must be > 0, got ${observations}`);
  if (!(violations >= 0 && violations <= observations)) {
    throw new RangeError(`violations must be in [0, ${observations}], got ${violations}`);
  }
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError(`confidence must be in (0, 1), got ${confidence}`);
  }
  const breachProb = 1 - confidence;
  const cdf = binomCdf(violations, observations, breachProb);
  let zone;
  if (cdf < BASEL_GREEN_MAX_CDF) zone = 'green';
  else if (cdf < BASEL_RED_MIN_CDF) zone = 'yellow';
  else zone = 'red';
  const onBasis = observations === BASEL_WINDOW && confidence === BASEL_CONFIDENCE;
  let scalingFactor = null;
  let scalingFactorBasis;
  if (!onBasis) {
    scalingFactorBasis = `not reported: the Basel table is tabulated for ${BASEL_WINDOW} `
      + `observations at ${Math.round(BASEL_CONFIDENCE * 100)}% confidence, this sample is `
      + `${observations} at ${Math.round(confidence * 100)}%`;
  } else {
    scalingFactor = Object.prototype.hasOwnProperty.call(BASEL_SCALING_FACTORS, violations)
      ? BASEL_SCALING_FACTORS[violations]
      : BASEL_RED_SCALING_FACTOR;
    scalingFactorBasis = `Basel (1996) table for ${BASEL_WINDOW} observations at `
      + `${Math.round(BASEL_CONFIDENCE * 100)}% confidence`;
  }
  return {
    zone,
    violations,
    observations,
    cumulativeProbability: cdf,
    scalingFactor,
    scalingFactorBasis,
  };
}

/**
 * Lance tous les tests du module sur une paire rendement/VaR alignée.
 * Les paires non finies sortent des comptes de couverture et cassent les
 * transitions d'indépendance : de part et d'autre d'un trou, les
 * observations ne sont pas adjacentes.
 */
export function varBacktest(returns, varInput, { confidence = 0.99,
  significance = 0.05 } = {}) {
  const aligned = align(returns, varInput);
  if (aligned.returns.length < 2) {
    throw new RangeError(`var_backtest needs at least 2 aligned observations, got ${aligned.returns.length}`);
  }
  const breaches = aligned.returns.map((value, i) => value < -aligned.var[i]);
  const violations = breaches.filter(Boolean).length;
  const kupiec = kupiecPof(violations, breaches.length, confidence, significance);
  const adjacency = aligned.positions.map((position, i) => (i > 0
    ? position - aligned.positions[i - 1] === 1 : false));
  const prev = [];
  const curr = [];
  for (let i = 1; i < breaches.length; i += 1) {
    if (adjacency[i]) {
      prev.push(breaches[i - 1]);
      curr.push(breaches[i]);
    }
  }
  const independence = independenceFromPairs(prev, curr, significance);
  const conditionalCoverage = combineConditionalCoverage(kupiec, independence, significance);
  const trafficLight = baselTrafficLight(violations, breaches.length, confidence);
  return {
    confidence,
    observations: breaches.length,
    violations,
    droppedObservations: aligned.dropped,
    kupiec: conditionalCoverage.kupiec,
    independence: conditionalCoverage.independence,
    conditionalCoverage,
    trafficLight,
    breachDates: aligned.index
      ? breaches.map((flag, i) => (flag ? aligned.index[i] : null))
        .filter((label) => label !== null)
      : null,
  };
}
