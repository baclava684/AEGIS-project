/**
 * Modèles de facteurs transversaux : expositions style, rendements de
 * facteurs par régression transversale, attribution, décomposition de risque
 * d'Euler, analyse d'IC.
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/factormodel.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés :
 * - `pandas` → structures maison : **Series** = objet `{clé: nombre}` ;
 *   **DataFrame** = `{index: string[], columns: string[], data: number[][]}`
 *   (lignes = index) ;
 * - `numpy.linalg.lstsq`/`matrix_rank`/`inv` → équations normales avec
 *   pivotage (linalg.js) ; la singularité lève la même erreur « collinear » ;
 * - `scipy.stats.rankdata/skew/kurtosis/t` → rangs moyens maison, moments
 *   corrigés (G1 de Fisher, kurtosis non-excédent `bias=False`) et
 *   `studentTCdf` (précision en queue via symétrie) ;
 * - `np.linalg.eigvalsh` (contrôle PSD de Σ_F) → algorithme de Jacobi pour
 *   matrices symétriques.
 *
 * Définitions de facteurs style : constructions académiques publiées
 * (Fama-French, Jegadeesh-Titman, Amihud inversé…) — simples et vérifiables
 * plutôt que propriétaires. Avertissements amont conservés : expositions à
 * la *date précédente* dans la régression transversale (look-ahead sinon) ;
 * `unmatched_weight` toujours rapporté, jamais droppé silencieusement.
 */

import { solveLinearSystem, matMul, transpose, studentTCdf, inverse } from './linalg.js';
import { mean, standardDeviation } from '../statistics.js';

const DEFAULT_WINSORISE = 0.025;
const MARKET_FACTOR = 'market';
const MIN_CROSS_SECTION = 10;

const STYLE_FACTOR_DEFINITIONS = {
  size: { log_market_cap: -1 },
  value: { book_to_price: 1, earnings_to_price: 1 },
  growth: { sales_growth: 1, earnings_growth: 1 },
  momentum: { return_12m_ex_1m: 1 },
  quality: { return_on_equity: 1, gross_profitability: 1 },
  low_volatility: { realised_volatility: -1 },
  leverage: { debt_to_equity: 1 },
  liquidity: { turnover: 1 },
};

// ─── Helpers DataFrame maison ───

function makeFrame(index, columns, data) {
  return { index: index.map(String), columns: columns.map(String), data };
}

function frameRow(frame, key) {
  const i = frame.index.indexOf(String(key));
  return i < 0 ? null : frame.data[i];
}

function frameColumn(frame, name) {
  const j = frame.columns.indexOf(String(name));
  if (j < 0) throw new RangeError(`colonne ${JSON.stringify(name)} absente du cadre`);
  return frame.data.map((row) => row[j]);
}

function quantile(sortedValues, q) {
  // Linear interpolation (pandas default).
  const n = sortedValues.length;
  if (n === 0) return NaN;
  if (n === 1) return sortedValues[0];
  const position = (n - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sortedValues[lower];
  return sortedValues[lower] + (position - lower) * (sortedValues[upper] - sortedValues[lower]);
}

function isFiniteRow(row) {
  return row.every((value) => Number.isFinite(value));
}

/**
 * Caractéristique brute → exposition transversale : winsorisation des deux
 * queues, centrage à la moyenne **pondérée par la capitalisation** et
 * division par l'écart-type **égal-weighted** (les deux pondérations
 * diffèrent volontairement : voir le docstring du module amont).
 * Les NaN survivent (le remplissage est à l'appelant).
 */
export function standardiseExposures(values, { marketCaps = null, winsorise = DEFAULT_WINSORISE } = {}) {
  if (!(winsorise >= 0 && winsorise < 0.5)) throw new RangeError(`winsorise doit être dans [0,0.5), obtenu ${winsorise}`);
  const entries = Object.entries(values);
  const finite = entries.filter(([, value]) => Number.isFinite(value)).map(([, value]) => value);
  if (finite.length < MIN_CROSS_SECTION) {
    throw new RangeError(`une section transversale a besoin d'au moins ${MIN_CROSS_SECTION} valeurs finies, obtenu ${finite.length}`);
  }
  let lower = -Infinity; let upper = Infinity;
  if (winsorise > 0) {
    const sorted = [...finite].sort((a, b) => a - b);
    lower = quantile(sorted, winsorise);
    upper = quantile(sorted, 1 - winsorise);
  }
  const clipped = {};
  for (const [asset, value] of entries) {
    clipped[asset] = Number.isFinite(value) ? Math.min(Math.max(value, lower), upper) : NaN;
  }
  let centre;
  if (marketCaps === null) {
    centre = mean(Object.values(clipped).filter(Number.isFinite));
  } else {
    const missing = Object.keys(clipped).filter((asset) => !(asset in marketCaps));
    if (missing.length) throw new RangeError(`marketCaps manque ${missing.length} actif(s) présent(s) dans values`);
    let weightedSum = 0; let weightSum = 0; let usable = 0;
    for (const [asset, value] of Object.entries(clipped)) {
      const cap = marketCaps[asset];
      if (Number.isFinite(value) && Number.isFinite(cap) && cap > 0) {
        weightedSum += value * cap; weightSum += cap; usable += 1;
      }
    }
    if (!usable) throw new RangeError("aucun actif n'a à la fois une valeur finie et une capitalisation positive");
    centre = weightedSum / weightSum;
  }
  const spread = standardDeviation(Object.values(clipped).filter(Number.isFinite), { sample: true });
  if (!Number.isFinite(spread) || spread <= 0) {
    throw new RangeError('la caractéristique ne varie pas transversalement : un z-score diviserait par zéro');
  }
  const result = {};
  for (const [asset, value] of Object.entries(clipped)) {
    result[asset] = Number.isFinite(value) ? (value - centre) / spread : NaN;
  }
  return result;
}

/**
 * Assemble la matrice d'expositions style : chaque caractéristique est
 * standardisée puis signée, moyenne par facteur ; les cellules manquantes
 * sont imputées à zéro **et comptées** (`filled`) — un facteur surtout
 * rempli n'est pas une mesure.
 */
export function buildStyleExposures(characteristics, { marketCaps = null, definitions = STYLE_FACTOR_DEFINITIONS, winsorise = DEFAULT_WINSORISE } = {}) {
  if (!characteristics || characteristics.index.length === 0) throw new RangeError('characteristics est vide');
  const columns = {};
  const filled = {};
  for (const [factor, recipe] of Object.entries(definitions)) {
    const available = Object.entries(recipe).filter(([characteristic]) => characteristics.columns.includes(characteristic));
    if (!available.length) continue;
    const parts = [];
    for (const [characteristic, sign] of available) {
      const raw = Object.fromEntries(characteristics.index.map((asset, i) => [asset, frameColumn(characteristics, characteristic)[i]]));
      let standardised;
      try {
        standardised = standardiseExposures(raw, { marketCaps, winsorise });
      } catch {
        // Une caractéristique inutilisable ne fait pas tomber tout le facteur.
        continue;
      }
      parts.push(Object.fromEntries(Object.entries(standardised).map(([asset, value]) => [asset, value * sign])));
    }
    if (!parts.length) continue;
    const combined = {};
    let nanCount = 0;
    for (const asset of characteristics.index) {
      const valid = parts.map((part) => part[asset]).filter(Number.isFinite);
      if (!valid.length) { combined[asset] = 0; nanCount += 1; continue; }
      const average = valid.reduce((sum, value) => sum + value, 0) / valid.length;
      if (Number.isNaN(average)) { combined[asset] = 0; nanCount += 1; }
      else combined[asset] = average;
    }
    filled[factor] = nanCount;
    columns[factor] = combined;
  }
  if (!Object.keys(columns).length) {
    throw new RangeError(`aucun facteur construisible ; colonnes présentes : ${JSON.stringify(characteristics.columns)}`);
  }
  const factorNames = Object.keys(columns);
  const data = characteristics.index.map((asset) => factorNames.map((factor) => columns[factor][asset]));
  return { exposures: makeFrame(characteristics.index, factorNames, data), filled };
}

/**
 * Régression transversale d'une date : les coefficients SONT les rendements
 * de facteurs. Pondération √capitalisation (les résidus small-cap sont plus
 * bruyants sans laisser les mégacapitudes dicter l'ajustement). Les
 * exposures doivent venir de la **date précédente** (look-ahead sinon).
 */
export function crossSectionalFactorReturns(returns, exposures, { marketCaps = null, date = null } = {}) {
  const returnKeys = Object.keys(returns).filter((asset) => Number.isFinite(returns[asset]));
  const fullRows = exposures.index.filter((_, i) => isFiniteRow(exposures.data[i]));
  const common = returnKeys.filter((asset) => fullRows.includes(asset));
  if (common.length < MIN_CROSS_SECTION) {
    throw new RangeError(`la régression transversale a besoin d'au moins ${MIN_CROSS_SECTION} actifs avec retour ET expositions complètes, obtenu ${common.length}`);
  }
  const factorNames = exposures.columns;
  const nRegressors = factorNames.length + 1;
  if (nRegressors > common.length) {
    throw new RangeError(`${nRegressors} régresseurs pour seulement ${common.length} actifs ; l'ajustement serait exactement déterminé et sans sens`);
  }
  const y = common.map((asset) => returns[asset]);
  const design = common.map((asset) => [1, ...frameRow(exposures, asset)]);
  let sqrtW = common.map(() => 1);
  if (marketCaps !== null) {
    const caps = common.map((asset) => marketCaps[asset]);
    if (caps.some((cap) => !Number.isFinite(cap) || cap <= 0)) {
      throw new RangeError('marketCaps doit être positif et défini pour chaque actif de la régression');
    }
    sqrtW = caps.map((cap) => Math.sqrt(Math.sqrt(cap))); // √(√cap) car weights = √cap
  }
  const designW = design.map((row, i) => row.map((value) => value * sqrtW[i]));
  const yW = y.map((value, i) => value * sqrtW[i]);
  // Équations normales : singularité = collinéarité (erreur amont).
  const xtwx = matMul(transpose(designW), designW);
  let coefficients;
  try {
    const xtwy = designW.reduce((vector, row, i) => vector.map((acc, j) => acc + row[j] * yW[i]), new Array(nRegressors).fill(0));
    coefficients = solveLinearSystem(xtwx, xtwy);
  } catch {
    throw new RangeError("la matrice d'expositions est collinéaire avec le facteur marché ou avec elle-même, donc les coefficients ne sont pas identifiés");
  }
  const fitted = design.map((row) => row.reduce((sum, value, j) => sum + value * coefficients[j], 0));
  const residuals = y.map((value, i) => value - fitted[i]);
  const dof = common.length - nRegressors;
  const weightedResiduals = yW.map((value, i) => value - designW[i].reduce((sum, v, j) => sum + v * coefficients[j], 0));
  const sigmaSquared = dof > 0 ? weightedResiduals.reduce((sum, value) => sum + value * value, 0) / dof : NaN;
  let standardErrors = new Array(nRegressors).fill(NaN);
  if (Number.isFinite(sigmaSquared)) {
    try {
      const xtxInv = inverse(xtwx);
      standardErrors = xtxInv.map((row, i) => Math.sqrt(Math.max(sigmaSquared * row[i], 0)));
    } catch {
      standardErrors = new Array(nRegressors).fill(NaN);
    }
  }
  const tStats = coefficients.map((value, i) => (standardErrors[i] > 0 ? value / standardErrors[i] : NaN));
  const yMean = mean(y);
  const totalVariance = y.reduce((sum, value) => sum + (value - yMean) ** 2, 0);
  const rSquared = totalVariance > 0 ? 1 - residuals.reduce((sum, value) => sum + value * value, 0) / totalVariance : NaN;
  const names = [MARKET_FACTOR, ...factorNames];
  const toObject = (array) => Object.fromEntries(names.map((name, i) => [name, array[i]]));
  return {
    date,
    factorReturns: toObject(coefficients),
    tStatistics: toObject(tStats),
    residuals: Object.fromEntries(common.map((asset, i) => [asset, residuals[i]])),
    rSquared,
    observations: common.length,
  };
}

/**
 * Agrège les expositions actives d'un portefeuille : les poids sont tels
 * quels (un livre investi à 60 % rapporte une exposition échelonnée à 60 %) ;
 * les actifs sans données rapportés via `unmatched_weight`, jamais droppés.
 * `benchmark` présent → exposition ACTIVE (portefeuille − benchmark).
 */
export function portfolioStyleExposure(holdings, exposures, { benchmark = null } = {}) {
  const weights = Object.fromEntries(Object.entries(holdings).filter(([, value]) => Number.isFinite(value)));
  if (!Object.keys(weights).length) throw new RangeError('holdings est vide');
  if (!exposures.columns.length) throw new RangeError("exposures n'a pas de colonnes de facteurs");
  const usable = exposures.index.filter((_, i) => isFiniteRow(exposures.data[i]));
  const matched = Object.keys(weights).filter((asset) => usable.includes(asset));
  let unmatchedWeight = Object.keys(weights).filter((asset) => !usable.includes(asset))
    .reduce((sum, asset) => sum + Math.abs(weights[asset]), 0);
  const result = {};
  for (const factor of exposures.columns) {
    const j = exposures.columns.indexOf(factor);
    result[factor] = matched.reduce((sum, asset) => sum + weights[asset] * frameRow(exposures, asset)[j], 0);
  }
  if (benchmark !== null) {
    const bench = Object.fromEntries(Object.entries(benchmark).filter(([, value]) => Number.isFinite(value)));
    const benchMatched = Object.keys(bench).filter((asset) => usable.includes(asset));
    unmatchedWeight += Object.keys(bench).filter((asset) => !usable.includes(asset))
      .reduce((sum, asset) => sum + Math.abs(bench[asset]), 0);
    for (const factor of exposures.columns) {
      const j = exposures.columns.indexOf(factor);
      result[factor] -= benchMatched.reduce((sum, asset) => sum + bench[asset] * frameRow(exposures, asset)[j], 0);
    }
  }
  result.unmatched_weight = unmatchedWeight;
  return result;
}

/** Comment les expositions d'un portefeuille ont bougé sur l'historique. */
export function styleDrift(exposureHistory) {
  if (exposureHistory.index.length < 2) {
    throw new RangeError(`style drift a besoin d'au moins 2 dates, obtenu ${exposureHistory.index.length}`);
  }
  const factors = exposureHistory.columns.filter((name) => name !== 'unmatched_weight');
  const columns = Object.fromEntries(factors.map((factor) => [factor, frameColumn(exposureHistory, factor)]));
  const summarize = (array) => Object.fromEntries(factors.map((factor) => [factor, array(factor)]));
  const first = exposureHistory.data[0];
  const last = exposureHistory.data[exposureHistory.data.length - 1];
  const indexOf = (factor) => exposureHistory.columns.indexOf(factor);
  const meanExposure = summarize((f) => mean(columns[f]));
  const stdExposure = summarize((f) => standardDeviation(columns[f], { sample: true }));
  const firstExposure = summarize((f) => first[indexOf(f)]);
  const lastExposure = summarize((f) => last[indexOf(f)]);
  const totalChange = summarize((f) => last[indexOf(f)] - first[indexOf(f)]);
  const maxAbsChange = summarize((f) => {
    let max = 0;
    for (let i = 1; i < columns[f].length; i += 1) max = Math.max(max, Math.abs(columns[f][i] - columns[f][i - 1]));
    return max;
  });
  return { meanExposure, stdExposure, firstExposure, lastExposure, totalChange, maxAbsChange };
}

/**
 * Découpe un rendement de portefeuille : contribution par facteur
 * (exposition × rendement de facteur) + `specific` (reste non expliqué) +
 * `total`. La somme des parties égale le total **par construction** : le
 * résidu est défini comme ce qui reste, jamais estimé séparément.
 */
export function factorReturnAttribution(portfolioExposures, factorReturns, portfolioReturn) {
  const exposures = Object.fromEntries(Object.entries(portfolioExposures).filter(([key]) => key !== 'unmatched_weight'));
  const shared = Object.keys(exposures).filter((factor) => factor in factorReturns);
  if (!shared.length) {
    throw new RangeError(`portfolioExposures et factorReturns n'ont aucun facteur commun ; expositions=${JSON.stringify(Object.keys(exposures).sort())} returns=${JSON.stringify(Object.keys(factorReturns).sort())}`);
  }
  const contributions = {};
  let explained = 0;
  for (const factor of shared) {
    contributions[factor] = exposures[factor] * factorReturns[factor];
    explained += contributions[factor];
  }
  contributions.specific = portfolioReturn - explained;
  contributions.total = portfolioReturn;
  return contributions;
}

function jacobiEigenvalues(matrix, { iterations = 100 } = {}) {
  // Recherche de valeurs propres d'une matrice symétrique (Jacobi).
  const n = matrix.length;
  const a = matrix.map((row) => row.slice());
  for (let sweep = 0; sweep < iterations; sweep += 1) {
    let off = 0;
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) off += a[i][j] ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k += 1) {
          const akp = a[k][p]; const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k += 1) {
          const apk = a[p][k]; const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
      }
    }
  }
  return a.map((row, i) => row[i]);
}

/**
 * Décomposition de risque d'Euler (cadre Barra/Axioma) :
 * `Var totale = wᵀXΣ_F Xᵀw + wᵀDw` — MCR, RC et PCR par facteur ET par
 * actif, plus la part idiosyncratique et `unmatched_weight`.
 */
export function factorRiskDecomposition(portfolioWeights, exposures, factorCov, specificVariances = null) {
  const wAll = Object.fromEntries(Object.entries(portfolioWeights).filter(([, value]) => Number.isFinite(value)));
  if (!Object.keys(wAll).length) throw new RangeError('portfolioWeights ne peut pas être vide');
  if (Object.keys(wAll).length !== Object.keys(portfolioWeights).length) throw new RangeError('portfolioWeights contient des valeurs non finies');
  if (!exposures || !exposures.index.length) throw new RangeError('exposures doit être un cadre non vide');
  if (exposures.data.some((row) => !isFiniteRow(row))) throw new RangeError('exposures contient des valeurs non finies');
  if (!factorCov || !factorCov.index.length) throw new RangeError('factor_cov doit être un cadre non vide');
  if (factorCov.data.some((row) => !isFiniteRow(row))) throw new RangeError('factor_cov contient des valeurs non finies');

  const assets = Object.keys(wAll).filter((asset) => exposures.index.includes(asset));
  if (!assets.length) {
    throw new RangeError(`aucun actif commun entre poids (${JSON.stringify(Object.keys(wAll).sort())}) et expositions (${JSON.stringify([...exposures.index].sort())})`);
  }
  let unmatchedWeight = Object.keys(wAll).filter((asset) => !assets.includes(asset))
    .reduce((sum, asset) => sum + Math.abs(wAll[asset]), 0);
  const w = Object.fromEntries(assets.map((asset) => [asset, wAll[asset]]));

  const factors = exposures.columns.filter((factor) => factorCov.index.includes(factor) && factorCov.columns.includes(factor));
  if (!factors.length) {
    throw new RangeError(`aucun facteur commun entre expositions (${JSON.stringify(exposures.columns)}) et factor_cov (${JSON.stringify(factorCov.index)})`);
  }
  const covMatrix = factors.map((rowFactor) => factors.map((colFactor) => {
    const i = factorCov.index.indexOf(rowFactor);
    const j = factorCov.columns.indexOf(colFactor);
    return factorCov.data[i][j];
  }));
  for (let i = 0; i < covMatrix.length; i += 1) {
    for (let j = 0; j < covMatrix.length; j += 1) {
      if (Math.abs(covMatrix[i][j] - covMatrix[j][i]) > 1e-8) throw new RangeError('factor_cov doit être symétrique');
    }
  }
  const eigenvalues = jacobiEigenvalues(covMatrix);
  if (Math.min(...eigenvalues) < -1e-8) throw new RangeError('factor_cov doit être semi-définie positive');

  // Variances spécifiques : réindexation fill 0, négativité < −1e-8 refusée.
  const d = {};
  for (const asset of assets) d[asset] = 0;
  if (specificVariances !== null) {
    for (const [asset, value] of Object.entries(specificVariances)) {
      if (!Number.isFinite(value)) throw new RangeError('specific_variances contient des valeurs non finies');
      if (value < -1e-8) throw new RangeError(`specific_variances doit être non négatif, obtenu ${value} pour ${asset}`);
      if (asset in d) d[asset] = Math.max(value, 0);
    }
  }
  const xRow = (asset) => {
    const row = frameRow(exposures, asset);
    return factors.map((factor) => row[exposures.columns.indexOf(factor)]);
  };
  // x_p = Xᵀ w
  const xp = factors.map((_, k) => assets.reduce((sum, asset) => sum + xRow(asset)[k] * w[asset], 0));
  // F x_p
  const fxp = covMatrix.map((row) => row.reduce((sum, value, k) => sum + value * xp[k], 0));
  let factorVar = Math.max(0, xp.reduce((sum, value, k) => sum + value * fxp[k], 0));
  let specVar = Math.max(0, assets.reduce((sum, asset) => sum + w[asset] ** 2 * d[asset], 0));
  let totalVar = Math.max(0, factorVar + specVar);
  const totalVol = Math.sqrt(totalVar);
  const factorVarFrac = totalVar > 0 ? factorVar / totalVar : 0;
  const specVarFrac = totalVar > 0 ? specVar / totalVar : 0;

  const zeros = (keys) => Object.fromEntries(keys.map((key) => [key, 0]));
  let factorMcr; let factorRc; let factorPcr;
  let specRc; let specPcr; let assetMcr; let assetRc; let assetPcr;
  if (totalVol > 0) {
    factorMcr = Object.fromEntries(factors.map((factor, k) => [factor, fxp[k] / totalVol]));
    factorRc = Object.fromEntries(factors.map((factor, k) => [factor, xp[k] * factorMcr[factor]]));
    factorPcr = Object.fromEntries(factors.map((factor) => [factor, factorRc[factor] / totalVol]));
    specRc = Object.fromEntries(assets.map((asset) => [asset, (w[asset] ** 2 * d[asset]) / totalVol]));
    specPcr = Object.fromEntries(assets.map((asset) => [asset, specRc[asset] / totalVol]));
    assetMcr = Object.fromEntries(assets.map((asset) => {
      const row = xRow(asset);
      const factorPart = row.reduce((sum, value, k) => sum + value * fxp[k], 0);
      return [asset, (factorPart + d[asset] * w[asset]) / totalVol];
    }));
    assetRc = Object.fromEntries(assets.map((asset) => [asset, w[asset] * assetMcr[asset]]));
    assetPcr = Object.fromEntries(assets.map((asset) => [asset, assetRc[asset] / totalVol]));
  } else {
    factorMcr = zeros(factors); factorRc = zeros(factors); factorPcr = zeros(factors);
    specRc = zeros(assets); specPcr = zeros(assets);
    assetMcr = zeros(assets); assetRc = zeros(assets); assetPcr = zeros(assets);
  }
  return {
    totalVariance: totalVar,
    totalVolatility: totalVol,
    factorVariance: factorVar,
    factorVolatility: Math.sqrt(factorVar),
    specificVariance: specVar,
    specificVolatility: Math.sqrt(specVar),
    factorVarianceFraction: factorVarFrac,
    specificVarianceFraction: specVarFrac,
    portfolioExposures: Object.fromEntries(factors.map((factor, k) => [factor, xp[k]])),
    factorMarginalContributions: factorMcr,
    factorRiskContributions: factorRc,
    factorPcr,
    assetMarginalContributions: assetMcr,
    assetRiskContributions: assetRc,
    assetPcr,
    specificRiskContributions: specRc,
    specificPcr: specPcr,
    unmatchedWeight,
  };
}

function averageRanks(values) {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].value === order[i].value) j += 1;
    const average = (i + 1 + j + 1) / 2;
    for (let k = i; k <= j; k += 1) ranks[order[k].index] = average;
    i = j + 1;
  }
  return ranks;
}

function pearson(a, b) {
  const ma = mean(a); const mb = mean(b);
  let num = 0; let da = 0; let db = 0;
  for (let i = 0; i < a.length; i += 1) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  if (da <= 0 || db <= 0) return NaN;
  return num / Math.sqrt(da * db);
}

function skewnessBiasedCorrected(values) {
  // G1 de Fisher (scipy bias=False).
  const n = values.length;
  if (n < 3) return 0.0;
  const m = mean(values);
  let m2 = 0; let m3 = 0;
  for (const value of values) {
    const d = value - m;
    m2 += d * d; m3 += d ** 3;
  }
  m2 /= n; m3 /= n;
  if (m2 <= 0) return 0;
  const g1 = m3 / (m2 ** 1.5);
  return g1 * (Math.sqrt(n * (n - 1)) / (n - 2));
}

function kurtosisNonExcessBiasedCorrected(values) {
  // scipy kurtosis(fisher=False, bias=False) : normale = 3.0.
  const n = values.length;
  if (n < 4) return 3.0;
  const m = mean(values);
  let m2 = 0; let m4 = 0;
  for (const value of values) {
    const d = value - m;
    m2 += d * d; m4 += d ** 4;
  }
  m2 /= n; m4 /= n;
  if (m2 <= 0) return 3.0;
  const g2 = m4 / (m2 * m2) - 3; // excès biaisé
  const adjustedExcess = ((n + 1) * g2 + 6) * (n - 1) / ((n - 2) * (n - 3));
  return 3 + adjustedExcess;
}

/**
 * Dynamique de l'IC transversal (cadre Grinold-Kahn) : corrélation
 * periodique entre scores de facteur et rendements *ultérieurs* (décalés
 * par l'appelant). `spearman` = IC de rang.
 */
export function factorIcAnalysis(factorPanel, forwardReturns, { method = 'spearman', minCrossSection = MIN_CROSS_SECTION } = {}) {
  if (!['spearman', 'pearson'].includes(method)) throw new RangeError(`method doit être 'spearman' ou 'pearson', obtenu ${JSON.stringify(method)}`);
  if (!factorPanel || !factorPanel.index.length || !forwardReturns || !forwardReturns.index.length) {
    throw new RangeError('factor_panel et forward_returns ne peuvent pas être vides');
  }
  const commonDates = factorPanel.index.filter((date) => forwardReturns.index.includes(date));
  const commonAssets = factorPanel.columns.filter((asset) => forwardReturns.columns.includes(asset));
  if (!commonDates.length || !commonAssets.length) {
    throw new RangeError('aucune date ni actif commun entre factor_panel et forward_returns');
  }
  const icByDate = new Map();
  for (const date of commonDates) {
    const fRow = frameRow(factorPanel, date);
    const rRow = frameRow(forwardReturns, date);
    if (!fRow || !rRow) continue;
    const sharedAssets = commonAssets.filter((asset) => {
      const fi = factorPanel.columns.indexOf(asset);
      const ri = forwardReturns.columns.indexOf(asset);
      return Number.isFinite(fRow[fi]) && Number.isFinite(rRow[ri]);
    });
    if (sharedAssets.length < minCrossSection) continue;
    let fVals = sharedAssets.map((asset) => fRow[factorPanel.columns.indexOf(asset)]);
    let rVals = sharedAssets.map((asset) => rRow[forwardReturns.columns.indexOf(asset)]);
    if (method === 'spearman') {
      fVals = averageRanks(fVals);
      rVals = averageRanks(rVals);
    }
    const fStd = standardDeviation(fVals, { sample: true });
    const rStd = standardDeviation(rVals, { sample: true });
    if (fStd > 0 && rStd > 0) {
      const corr = pearson(fVals, rVals);
      if (Number.isFinite(corr)) icByDate.set(date, corr);
    }
  }
  if (!icByDate.size) {
    throw new RangeError(`aucune section transversale n'avait au moins ${minCrossSection} paires valides pour calculer l'IC`);
  }
  const icSeries = Object.fromEntries([...icByDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const icValues = Object.values(icSeries);
  const n = icValues.length;
  const icMean = mean(icValues);
  let icStd = NaN; let icIr = NaN; let tStat = NaN; let pVal = NaN;
  let sk = 0; let kurt = 3;
  if (n > 1) {
    icStd = standardDeviation(icValues, { sample: true });
    icIr = icStd > 0 ? icMean / icStd : NaN;
    tStat = icStd > 0 ? icIr * Math.sqrt(n) : NaN;
    pVal = Number.isFinite(tStat) ? 2 * studentTCdf(-Math.abs(tStat), n - 1) : NaN;
    sk = skewnessBiasedCorrected(icValues);
    kurt = kurtosisNonExcessBiasedCorrected(icValues);
  } else {
    sk = 0; kurt = 3;
  }
  const positiveFraction = icValues.filter((value) => value > 0).length / n;
  return {
    icMean,
    icStd,
    icIr,
    icTStat: tStat,
    icPValue: pVal,
    icSkewness: sk,
    icKurtosis: kurt,
    positiveIcFraction: positiveFraction,
    nPeriods: n,
    icSeries,
  };
}

export { DEFAULT_WINSORISE, MARKET_FACTOR, MIN_CROSS_SECTION, STYLE_FACTOR_DEFINITIONS, makeFrame };
