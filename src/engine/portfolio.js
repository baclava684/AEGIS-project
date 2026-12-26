/**
 * Construction de portefeuille long-only, sans dépendance externe.
 *
 * Le modèle combine Hierarchical Risk Parity (HRP), une inclinaison par score
 * fondamental, des contraintes de concentration et une covariance rétrécie.
 * Les poids restent entièrement investis : une cible de volatilité impossible
 * est signalée, jamais maquillée par un rendement ou une position fictive.
 */

import { clamp, mean, standardDeviation } from './statistics.js';

function normalized(values) {
  const clean = values.map((value) => Number.isFinite(value) && value > 0 ? value : 0);
  const total = clean.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return clean.map(() => 1 / Math.max(1, clean.length));
  return clean.map((value) => value / total);
}

/** Arrondi par plus forts restes : somme exactement 1 au pas demandé. */
export function roundWeights(weights, decimals = 3) {
  const scale = 10 ** decimals;
  const base = normalized(weights);
  const rawUnits = base.map((weight) => weight * scale);
  const units = rawUnits.map(Math.floor);
  let remainder = scale - units.reduce((sum, value) => sum + value, 0);
  const order = rawUnits.map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; remainder > 0 && index < order.length; index += 1) {
    units[order[index].index] += 1;
    remainder -= 1;
  }
  // Cas pathologique d'arrondi : répartir les unités restantes cycliquement.
  for (let index = 0; remainder > 0; index = (index + 1) % units.length) {
    units[index] += 1;
    remainder -= 1;
  }
  return units.map((value) => Number((value / scale).toFixed(decimals)));
}

export function herfindahl(weights) {
  const clean = normalized(weights);
  return clean.reduce((sum, weight) => sum + weight * weight, 0);
}

export function effectiveNumberOfBets(weights) {
  const hhi = herfindahl(weights);
  return hhi > 0 ? 1 / hhi : null;
}

/** Intersection stricte des dates : aucune séance n'est fabriquée. */
export function alignClosesByDate(closesByTicker, tickers) {
  const maps = new Map();
  for (const ticker of tickers) {
    const rows = closesByTicker.get(ticker) || [];
    maps.set(ticker, new Map(rows.filter((row) => row.date && Number.isFinite(row.close) && row.close > 0)
      .map((row) => [row.date, row.close])));
  }
  const commonDates = tickers.length
    ? [...maps.get(tickers[0]).keys()].filter((date) => tickers.every((ticker) => maps.get(ticker).has(date))).sort()
    : [];
  return { dates: commonDates, maps };
}

export function returnsFromCommonCloses(closesByTicker, tickers) {
  const { dates, maps } = alignClosesByDate(closesByTicker, tickers);
  const returns = new Map(tickers.map((ticker) => [ticker, []]));
  for (let index = 1; index < dates.length; index += 1) {
    for (const ticker of tickers) {
      const previous = maps.get(ticker).get(dates[index - 1]);
      const current = maps.get(ticker).get(dates[index]);
      returns.get(ticker).push(current / previous - 1);
    }
  }
  return { dates: dates.slice(1), returns };
}

/**
 * Covariance journalière rétrécie vers sa diagonale.
 * L'intensité par défaut dépend de la taille de l'échantillon : un historique
 * court est fortement rétréci, un historique long l'est peu. Une valeur
 * explicite reste prioritaire et est consignée dans les diagnostics.
 */
export function covarianceFromReturns(returnsByTicker, tickers, { shrinkage = null } = {}) {
  const usable = tickers.filter((ticker) => (returnsByTicker.get(ticker) || []).length >= 2);
  if (!usable.length) return { tickers: [], matrix: [], observations: 0, shrinkage: null };
  const length = Math.min(...usable.map((ticker) => returnsByTicker.get(ticker).length));
  if (length < 2) return { tickers: [], matrix: [], observations: length, shrinkage: null };
  const series = usable.map((ticker) => returnsByTicker.get(ticker).slice(-length));
  const means = series.map((values) => mean(values));
  const matrix = usable.map((_, rowIndex) => usable.map((__, columnIndex) => {
    let covariance = 0;
    for (let index = 0; index < length; index += 1) {
      covariance += (series[rowIndex][index] - means[rowIndex]) * (series[columnIndex][index] - means[columnIndex]);
    }
    return covariance / Math.max(1, length - 1);
  }));
  const adaptiveShrinkage = clamp(1 - length / (length + 50), 0.10, 0.60);
  const delta = clamp(Number.isFinite(shrinkage) ? shrinkage : adaptiveShrinkage, 0, 1);
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = 0; column < matrix.length; column += 1) {
      const diagonal = row === column ? matrix[row][row] : 0;
      matrix[row][column] = (1 - delta) * matrix[row][column] + delta * diagonal;
    }
    matrix[row][row] = Math.max(matrix[row][row], 1e-10);
  }
  return { tickers: usable, matrix, observations: length, shrinkage: delta };
}

export function correlationFromCovariance(covariance) {
  const { matrix } = covariance;
  return matrix.map((row, rowIndex) => row.map((value, columnIndex) => {
    const denominator = Math.sqrt(Math.max(1e-20, matrix[rowIndex][rowIndex] * matrix[columnIndex][columnIndex]));
    return clamp(value / denominator, -1, 1);
  }));
}

/** Corrélation de Pearson sur la queue commune la plus courte des deux séries. */
export function correlationBetween(left, right) {
  const length = Math.min(left?.length || 0, right?.length || 0);
  if (length < 3) return null;
  const a = left.slice(-length);
  const b = right.slice(-length);
  const meanA = mean(a);
  const meanB = mean(b);
  if (meanA === null || meanB === null) return null;
  let covariance = 0;
  let varianceA = 0;
  let varianceB = 0;
  for (let index = 0; index < length; index += 1) {
    const da = a[index] - meanA;
    const db = b[index] - meanB;
    covariance += da * db;
    varianceA += da * da;
    varianceB += db * db;
  }
  const denominator = Math.sqrt(varianceA * varianceB);
  return denominator > 1e-20 ? clamp(covariance / denominator, -1, 1) : null;
}

function distanceFromCorrelation(correlation) {
  return correlation.map((row) => row.map((value) => Math.sqrt(Math.max(0, (1 - value) / 2))));
}

/** Clustering agglomératif single-linkage sur distance de corrélation. */
export function hierarchicalClusters(correlation) {
  const size = correlation.length;
  if (!size) return null;
  let clusters = correlation.map((_, index) => ({ members: [index], left: null, right: null }));
  const memberDistance = distanceFromCorrelation(correlation);
  let distances = memberDistance.map((row) => row.slice());
  while (clusters.length > 1) {
    let best = { i: 0, j: 1, distance: Infinity };
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        if (distances[i][j] < best.distance) best = { i, j, distance: distances[i][j] };
      }
    }
    const left = clusters[best.i];
    const right = clusters[best.j];
    const merged = { members: [...left.members, ...right.members], left, right };
    const nextClusters = clusters.filter((_, index) => index !== best.i && index !== best.j);
    const nextDistances = [];
    for (let i = 0; i < clusters.length; i += 1) {
      if (i === best.i || i === best.j) continue;
      const row = [];
      for (let j = 0; j < clusters.length; j += 1) {
        if (j === best.i || j === best.j) continue;
        row.push(distances[i][j]);
      }
      nextDistances.push(row);
    }
    // Single linkage : distance entre groupes = minimum des distances membres.
    for (let i = 0; i < nextClusters.length; i += 1) {
      const values = [];
      for (const member of nextClusters[i].members) {
        for (const leftMember of left.members) values.push(memberDistance[member][leftMember]);
        for (const rightMember of right.members) values.push(memberDistance[member][rightMember]);
      }
      nextDistances[i].push(Math.min(...values));
    }
    nextDistances.push(new Array(nextClusters.length + 1).fill(0));
    clusters = [...nextClusters, merged];
    distances = nextDistances;
  }
  return clusters[0];
}

function leaves(cluster, output = []) {
  if (!cluster) return output;
  if (cluster.left) leaves(cluster.left, output);
  if (cluster.right) leaves(cluster.right, output);
  if (!cluster.left && !cluster.right) output.push(...cluster.members);
  return output;
}

function clusterVariance(indices, covarianceMatrix) {
  if (indices.length === 1) return Math.max(1e-12, covarianceMatrix[indices[0]][indices[0]]);
  const inverseVariances = indices.map((index) => 1 / Math.max(1e-12, covarianceMatrix[index][index]));
  const total = inverseVariances.reduce((sum, value) => sum + value, 0);
  const localWeights = inverseVariances.map((value) => value / total);
  let result = 0;
  for (let row = 0; row < indices.length; row += 1) {
    for (let column = 0; column < indices.length; column += 1) {
      result += localWeights[row] * localWeights[column] * covarianceMatrix[indices[row]][indices[column]];
    }
  }
  return Math.max(1e-12, result);
}

function recursiveBisection(cluster, covarianceMatrix, weights) {
  if (!cluster?.left || !cluster?.right) return;
  const leftIndices = leaves(cluster.left, []);
  const rightIndices = leaves(cluster.right, []);
  const leftVariance = clusterVariance(leftIndices, covarianceMatrix);
  const rightVariance = clusterVariance(rightIndices, covarianceMatrix);
  const leftShare = clamp(1 - leftVariance / Math.max(1e-20, leftVariance + rightVariance), 0.05, 0.95);
  for (const index of leftIndices) weights[index] *= leftShare;
  for (const index of rightIndices) weights[index] *= 1 - leftShare;
  recursiveBisection(cluster.left, covarianceMatrix, weights);
  recursiveBisection(cluster.right, covarianceMatrix, weights);
}

export function hierarchicalRiskParity(returnsByTicker, tickers) {
  if (!tickers.length) return { weights: [], method: 'empty', covariance: null, order: [] };
  if (tickers.length === 1) return { weights: [1], method: 'single_asset', covariance: null, order: tickers.slice() };
  const covariance = covarianceFromReturns(returnsByTicker, tickers);
  if (covariance.tickers.length !== tickers.length || covariance.observations < 5) {
    const inverseVol = tickers.map((ticker) => {
      const values = returnsByTicker.get(ticker) || [];
      const vol = standardDeviation(values);
      return vol && vol > 0 ? 1 / vol : 1;
    });
    return { weights: normalized(inverseVol), method: 'inverse_volatility_fallback', covariance, order: tickers.slice() };
  }
  const correlation = correlationFromCovariance(covariance);
  const tree = hierarchicalClusters(correlation);
  const orderIndices = leaves(tree, []);
  const weights = new Array(tickers.length).fill(1);
  recursiveBisection(tree, covariance.matrix, weights);
  return {
    weights: normalized(weights),
    method: 'hierarchical_risk_parity',
    covariance,
    order: orderIndices.map((index) => tickers[index]),
    correlation,
  };
}

/**
 * Poids à volatilité égale (inverse-vol) : chaque titre reçoit un poids
 * proportionnel à 1/σ_i, sans modèle de covariance complet. Repli
 * équipondéré si une volatilité est nulle ou indisponible.
 * Concept adapté de Vibe-Trading (MIT), backtest/optimizers/equal_volatility.py.
 */
export function equalVolatilityWeights(returnsByTicker, tickers) {
  if (!tickers.length) return { weights: [], method: 'empty' };
  const vols = tickers.map((ticker) => standardDeviation(returnsByTicker.get(ticker) || []));
  if (vols.some((vol) => vol === null || !(vol > 0))) {
    return { weights: tickers.map(() => 1 / tickers.length), method: 'equal_weight_fallback' };
  }
  const inverse = vols.map((vol) => 1 / vol);
  return { weights: normalized(inverse), method: 'equal_volatility' };
}

/**
 * Weights whose shares of the risk are equal: RC_i = w_i·(Σw)_i = V/n for every stock. One coordinate after the other, each has an exact solution, the positive root of
 * σ_i²·x_i² + x_i·Σ_{j≠i} σ_ij·x_j = 1/n (Griveau-Billion, Richard and Roncalli, 2013); it converges for every covariance. The iteration used until 25 December 2026,
 * w_i ← w_i·(V/n)/RC_i, swung between two values with stocks little correlated: 153 random portfolios out of 500 silently received the inverse volatilities.
 * Inverse volatilities when a stock does not move.
 */
export function equalRiskContributionWeights(covariance, { iterations = 500, tolerance = 1e-9 } = {}) {
  const n = covariance?.matrix?.length ?? 0;
  if (!n || covariance.tickers.length !== n) return { weights: [], method: 'empty', converged: false, iterations: 0 };
  const vols = covariance.matrix.map((row, index) => Math.sqrt(Math.max(0, row[index])));
  if (vols.some((vol) => !(vol > 1e-12))) {
    return { weights: normalized(vols.map((vol) => (vol > 1e-12 ? 1 / vol : 1))), method: 'inverse_volatility_fallback', converged: false, iterations: 0 };
  }
  const x = vols.map((vol) => 1 / (vol * Math.sqrt(n)));
  let converged = false;
  let used = 0;
  for (used = 1; used <= iterations; used += 1) {
    for (let index = 0; index < n; index += 1) {
      const others = covariance.matrix[index].reduce((sum, value, column) => (column === index ? sum : sum + value * x[column]), 0);
      const own = covariance.matrix[index][index];
      x[index] = (Math.sqrt(others * others + (4 * own) / n) - others) / (2 * own);
    }
    const shares = covariance.matrix.map((row, index) => x[index] * row.reduce((sum, value, column) => sum + value * x[column], 0));
    if (shares.some((share) => !Number.isFinite(share))) break;
    if (Math.max(...shares.map((share) => Math.abs(share * n - 1))) < tolerance) { converged = true; break; }
  }
  if (!converged) {
    return {
      weights: normalized(vols.map((vol) => 1 / vol)),
      method: 'inverse_volatility_fallback',
      converged: false,
      iterations: used,
    };
  }
  return { weights: normalized(x), method: 'equal_risk_contribution', converged: true, iterations: used };
}

/**
 * Ratio de diversification (w'σ) / √(w'Σw) : combien de fois la somme des
 * volatilités pondérées dépasse la volatilité réelle du portefeuille.
 * ≥ 1 ;1 = actifs parfaitement corrélés. Concept adapté de Vibe-Trading
 * (MIT), backtest/risk_xray.py `_diversification`.
 */
export function diversificationRatio(weights, covariance) {
  if (!covariance?.matrix?.length || covariance.tickers.length !== weights.length || !weights.length) return null;
  let weightedVolatility = 0;
  for (let index = 0; index < weights.length; index += 1) {
    const vol = Math.sqrt(Math.max(0, covariance.matrix[index][index]));
    weightedVolatility += Math.abs(weights[index]) * vol;
  }
  const portfolioVarianceValue = portfolioVariance(weights, covariance);
  if (!(portfolioVarianceValue > 0)) return null;
  return Number((weightedVolatility / Math.sqrt(portfolioVarianceValue)).toFixed(4));
}

/** Projection simplexe avec bornes hautes, par remplissage itératif. */
export function projectWithCaps(rawWeights, caps, { total = 1, iterations = 100 } = {}) {
  const size = rawWeights.length;
  if (!size) return [];
  const safeCaps = rawWeights.map((_, index) => {
    const requested = Number.isFinite(caps?.[index]) ? caps[index] : 1;
    return clamp(Math.max(requested, total / size), total / size, total);
  });
  // Si la somme des bornes ne permet pas d'investir, on relâche uniformément.
  const capSum = safeCaps.reduce((sum, value) => sum + value, 0);
  if (capSum < total) {
    for (let index = 0; index < size; index += 1) safeCaps[index] = total / size;
  }
  let result = new Array(size).fill(0);
  let active = rawWeights.map((_, index) => index);
  let remaining = total;
  const base = rawWeights.map((value) => Number.isFinite(value) && value > 0 ? value : 0);
  for (let iteration = 0; iteration < iterations && active.length; iteration += 1) {
    const baseTotal = active.reduce((sum, index) => sum + base[index], 0);
    const proposal = new Map();
    for (const index of active) proposal.set(index, baseTotal > 0 ? remaining * base[index] / baseTotal : remaining / active.length);
    const over = active.filter((index) => proposal.get(index) > safeCaps[index] + 1e-12);
    if (!over.length) {
      for (const index of active) result[index] = proposal.get(index);
      remaining = 0;
      break;
    }
    for (const index of over) {
      result[index] = safeCaps[index];
      remaining -= safeCaps[index];
    }
    active = active.filter((index) => !over.includes(index));
    if (remaining <= 1e-12) break;
  }
  if (remaining > 1e-10) {
    const spare = result.map((weight, index) => Math.max(0, safeCaps[index] - weight));
    const spareTotal = spare.reduce((sum, value) => sum + value, 0);
    if (spareTotal > 0) result = result.map((weight, index) => weight + remaining * spare[index] / spareTotal);
    else result = safeCaps.map((cap) => cap / capSum);
  }
  return normalized(result);
}

/**
 * Smallest cap per sector, not below the one asked for, that leaves room for the whole portfolio once every position respects its own cap. One stock alone in its sector and
 * three in another, at most 25 % each and 45 % per sector, hold 70 %: the rest went to the lone stock, 50 % of a "low risk" portfolio, under a report that announced 25 %.
 * The cap per position comes first, since a single company is the greater risk; the one per sector is raised, and the report says so.
 */
export function feasibleSectorCap(tickers, sectors, positionCap, sectorCap) {
  if (!Number.isFinite(sectorCap) || sectorCap <= 0 || sectorCap >= 1) return 1;
  const rooms = new Map();
  for (const ticker of tickers) { const sector = sectors[ticker] || 'No sector'; rooms.set(sector, (rooms.get(sector) || 0) + positionCap); }
  const sizes = [...rooms.values()].sort((a, b) => a - b);
  // The sectors that are full whatever the cap, smallest first; the others share what is left.
  let left = 1;
  for (let full = 0; full < sizes.length; full += 1) {
    const share = left / (sizes.length - full);
    if (share <= sizes[full] + 1e-12) return Math.max(sectorCap, share);
    left -= sizes[full];
  }
  return 1;
}

function applySectorCaps(weights, tickers, sectors, sectorCap) {
  if (!Number.isFinite(sectorCap) || sectorCap <= 0 || sectorCap >= 1) return weights.slice();
  const groups = new Map();
  tickers.forEach((ticker, index) => {
    const sector = sectors[ticker] || 'No sector';
    if (!groups.has(sector)) groups.set(sector, []);
    groups.get(sector).push(index);
  });
  if (groups.size <= 1) return weights.slice();
  let result = normalized(weights);
  for (let iteration = 0; iteration < 50; iteration += 1) {
    let changed = false;
    for (const indices of groups.values()) {
      const groupWeight = indices.reduce((sum, index) => sum + result[index], 0);
      if (groupWeight <= sectorCap + 1e-10) continue;
      changed = true;
      const excess = groupWeight - sectorCap;
      for (const index of indices) result[index] *= sectorCap / groupWeight;
      const receivers = result.map((_, index) => index).filter((index) => !indices.includes(index));
      const receiverWeight = receivers.reduce((sum, index) => sum + result[index], 0);
      if (receiverWeight > 0) {
        for (const index of receivers) result[index] += excess * result[index] / receiverWeight;
      } else {
        for (const index of indices) result[index] += excess / indices.length;
      }
    }
    if (!changed) break;
    result = normalized(result);
  }
  return normalized(result);
}

export function constrainedScoreTiltedHrp({
  returnsByTicker,
  tickers,
  scores,
  sectors,
  positionCap = 0.35,
  sectorCap = 0.55,
  riskLevel = 'moderee',
}) {
  if (!tickers.length) return { weights: [], diagnostics: { method: 'empty' } };
  const hrp = hierarchicalRiskParity(returnsByTicker, tickers);
  const tiltStrength = riskLevel === 'faible' ? 0.65 : riskLevel === 'elevee' ? 1.35 : 1;
  const scoreValues = tickers.map((ticker) => Number.isFinite(scores?.[ticker]) ? scores[ticker] : 50);
  const scoreMean = mean(scoreValues) ?? 50;
  const scoreDispersion = standardDeviation(scoreValues) || 1;
  const tilted = hrp.weights.map((weight, index) => {
    const z = clamp((scoreValues[index] - scoreMean) / Math.max(1, scoreDispersion), -2.5, 2.5);
    return weight * Math.exp(tiltStrength * z * 0.55);
  });
  const inverseVol = tickers.map((ticker) => {
    const vol = standardDeviation(returnsByTicker.get(ticker) || []);
    return vol && vol > 0 ? 1 / vol : 1;
  });
  // Petit mélange inverse-vol : le HRP reste dominant, mais les titres sans
  // historique commun ne peuvent pas recevoir un poids arbitrairement élevé.
  const blended = normalized(tilted).map((weight, index) => 0.85 * weight + 0.15 * normalized(inverseVol)[index]);
  const effectivePositionCap = tickers.length === 1 ? 1 : Math.max(positionCap, 1 / tickers.length);
  const positionCaps = tickers.map(() => effectivePositionCap);
  const effectiveSectorCap = feasibleSectorCap(tickers, sectors, effectivePositionCap, sectorCap);
  // Projections alternées sur l'intersection (simplexe ∩ bornes individuelles
  // ∩ plafonds sectoriels). Une seule passe séquentielle peut violer le
  // plafond sectoriel en renormalisant ; l'itération converge vers un point
  // réellement faisable et mesure le résidu final.
  let constrained = blended;
  let iterationCount = 0;
  let positionResidual = Infinity;
  let sectorResidual = Infinity;
  for (; iterationCount < 80; iterationCount += 1) {
    constrained = projectWithCaps(constrained, positionCaps);
    constrained = applySectorCaps(constrained, tickers, sectors, effectiveSectorCap);
    positionResidual = Math.max(...constrained.map((weight, index) => weight - positionCaps[index]), 0);
    sectorResidual = (() => {
      const groups = new Map();
      tickers.forEach((ticker, index) => {
        const sector = sectors[ticker] || 'No sector';
        groups.set(sector, (groups.get(sector) || 0) + constrained[index]);
      });
      return Math.max(...[...groups.values()].map((weight) => weight - effectiveSectorCap), 0);
    })();
    if (positionResidual < 1e-9 && sectorResidual < 1e-9) break;
  }
  const rounded = roundWeights(constrained, 3);
  // Les résidus publiés portent sur les poids réellement exposés, arrondis
  // compris : ils peuvent donc différer d'un millième du point d'arrêt interne.
  const finalGroups = new Map();
  tickers.forEach((ticker, index) => {
    const sector = sectors[ticker] || 'No sector';
    finalGroups.set(sector, (finalGroups.get(sector) || 0) + rounded[index]);
  });
  const violations = {
    position_residual: Number(Math.max(...rounded.map((weight, index) => weight - positionCaps[index]), 0).toFixed(6)),
    sector_residual: Number(Math.max(...[...finalGroups.values()].map((weight) => weight - effectiveSectorCap), 0).toFixed(6)),
    iterations: iterationCount,
  };
  return {
    weights: rounded,
    diagnostics: {
      method: hrp.method,
      hrp_order: hrp.order,
      hrp_weights: hrp.weights.map((value) => Number(value.toFixed(4))),
      score_tilt_strength: tiltStrength,
      // Plafonds demandés puis réellement appliqués : quand le nombre de
      // positions rend le plafond infaisable (n × plafond < 1), le plafond est
      // relevé à 1/n ; quand les deux plafonds ne laissent pas la place d'investir,
      // c'est celui du secteur qui est relevé — le rapport doit le dire au lieu d'annoncer une borne
      // qui n'a pas été respectée.
      position_cap_requested: positionCap,
      position_cap: Number(effectivePositionCap.toFixed(4)),
      sector_cap_requested: sectorCap,
      sector_cap: Number(effectiveSectorCap.toFixed(4)),
      covariance_observations: hrp.covariance?.observations ?? 0,
      covariance_shrinkage: hrp.covariance?.shrinkage ?? null,
      effective_bets: Number((effectiveNumberOfBets(rounded) || 0).toFixed(3)),
      hhi: Number(herfindahl(rounded).toFixed(4)),
      // Ratios descriptifs Vibe-Trading (MIT) : taux de diversification de
      // l'allocation retenue + référence inverse-volatilité sur le même
      // échantillon — mesurés, jamais cotés (ADR-010).
      diversification_ratio: diversificationRatio(rounded, hrp.covariance),
      inverse_volatility_weights: equalVolatilityWeights(returnsByTicker, tickers).weights,
      constraint_residuals: violations,
    },
  };
}

export function portfolioVariance(weights, covariance) {
  if (!covariance?.matrix?.length || covariance.tickers.length !== weights.length) return null;
  let result = 0;
  for (let row = 0; row < weights.length; row += 1) {
    for (let column = 0; column < weights.length; column += 1) {
      result += weights[row] * weights[column] * covariance.matrix[row][column];
    }
  }
  return Math.max(0, result);
}

export function portfolioVolatilityPct(weights, covariance, annualization = 252) {
  const dailyVariance = portfolioVariance(weights, covariance);
  return dailyVariance === null ? null : Number((Math.sqrt(dailyVariance * annualization) * 100).toFixed(2));
}

export function riskContributions(weights, covariance, tickers) {
  if (!covariance?.matrix?.length || covariance.matrix.length !== weights.length ||
    (covariance.tickers?.length ?? weights.length) !== weights.length) return [];
  const varianceValue = portfolioVariance(weights, covariance);
  if (!(varianceValue > 0)) return [];
  return weights.map((weight, row) => {
    let marginal = 0;
    for (let column = 0; column < weights.length; column += 1) marginal += covariance.matrix[row][column] * weights[column];
    const contribution = weight * marginal / varianceValue;
    return {
      ticker: tickers[row],
      weight: Number(weight.toFixed(4)),
      contribution_pct: Number((contribution * 100).toFixed(2)),
    };
  });
}

export function groupExposures(weights, tickers, groups) {
  const exposure = new Map();
  tickers.forEach((ticker, index) => {
    const group = groups[ticker] || 'Unclassified';
    exposure.set(group, (exposure.get(group) || 0) + weights[index]);
  });
  return [...exposure.entries()].map(([group, weight]) => ({ group, weight: Number(weight.toFixed(4)) }))
    .sort((a, b) => b.weight - a.weight || a.group.localeCompare(b.group));
}