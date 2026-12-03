/**
 * Primitives de taux fixes : conventions de day count, obligation bullet,
 * durées/convexité/KRD/DV01, courbes Nelson-Siegel et Svensson.
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/fixedincome.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés :
 * - `datetime.date` → `Date` UTC ou chaîne ISO `YYYY-MM-DD` (composantes
 *   calendarires lues en UTC) ;
 * - `scipy.optimize.brentq` → bissection (même précision, bornes identiques) ;
 * - `scipy.optimize.minimize` (Nelder-Mead) → simplex de Nelder-Mead maison
 *   en espace log avec clamp sur `decay_bounds` ;
 * - `np.linalg.lstsq` (profilé OLS) → équations normales (linalg.js) ;
 * - dataclass `CurveFit` → objet `{model, params, rmse, evaluate}`.
 *
 * Taux en décimaux, maturités en années, durées en années (ou années²).
 * Toutes les entrées numériques sont contrôlées finies avant les comparaisons
 * (un NaN traverserait `face <= 0` et sortirait un prix NaN).
 *
 * SPDX-License-Identifier: MIT
 * Portions derived from Vibe-Trading (https://github.com/HKUDS/Vibe-Trading, MIT)
 * Copyright (c) 2026 Vibe-Trading Contributors
 */

import { solveLinearSystem, matMul, transpose } from './linalg.js';

export const DAY_COUNT_CONVENTIONS = Object.freeze([
  'ACT/365F', 'ACT/360', 'ACT/ACT', '30/360', '30E/360',
]);
export const DEFAULT_DAY_COUNT = 'ACT/365F';
export const COMPOUNDING_CONVENTIONS = Object.freeze(['discrete', 'continuous']);
export const DEFAULT_COMPOUNDING = 'discrete';
export const DEFAULT_KEY_RATE_TENORS = Object.freeze(
  [0.5, 1.0, 2.0, 3.0, 5.0, 7.0, 10.0, 20.0, 30.0]);
/** Bornes de recherche (années) des décays Nelson-Siegel/Svensson. */
export const CURVE_DECAY_BOUNDS = Object.freeze([0.05, 30.0]);
/** Points de grille par paramètre de decay pour l'amorçage du fit. */
export const CURVE_DECAY_GRID = 48;

const DAY_MS = 86400000;

// ─── Dates ───

function toDate(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new RangeError('date invalide');
    return value;
  }
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) throw new RangeError(`date attendue au format YYYY-MM-DD, obtenu ${JSON.stringify(value)}`);
    const [, y, m, d] = match;
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(m) - 1
      || date.getUTCDate() !== Number(d)) {
      throw new RangeError(`date calendriaire invalide : ${value}`);
    }
    return date;
  }
  throw new RangeError('date attendue en Date UTC ou chaîne YYYY-MM-DD');
}

function daysBetween(start, end) {
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * Facteur d'actualisation (accrual) entre deux dates selon une convention.
 * `end < start` → opposé (identité amont). ACT/ACT = variante ISDA : chaque
 * année calendriaire est comptée sur sa propre base (365/366).
 */
export function yearFraction(start, end, dayCount = DEFAULT_DAY_COUNT) {
  if (!DAY_COUNT_CONVENTIONS.includes(dayCount)) {
    throw new RangeError(`day_count inconnu ${JSON.stringify(dayCount)} ; attendu l'un de ${DAY_COUNT_CONVENTIONS.join(', ')}`);
  }
  const s = toDate(start);
  const e = toDate(end);
  if (e.getTime() < s.getTime()) return -yearFraction(end, start, dayCount);
  const days = daysBetween(s, e);
  if (dayCount === 'ACT/365F') return days / 365;
  if (dayCount === 'ACT/360') return days / 360;
  if (dayCount === '30/360' || dayCount === '30E/360') {
    let d1 = s.getUTCDate();
    let d2 = e.getUTCDate();
    if (dayCount === '30/360') {
      // US bond basis : D1 rogné à 30, puis D2 si D1 ajusté vaut 30.
      if (d1 === 31) d1 = 30;
      if (d2 === 31 && d1 === 30) d2 = 30;
    } else {
      d1 = Math.min(d1, 30);
      d2 = Math.min(d2, 30);
    }
    const months = 12 * (e.getUTCFullYear() - s.getUTCFullYear())
      + (e.getUTCMonth() - s.getUTCMonth());
    return (30 * months + (d2 - d1)) / 360;
  }
  // ACT/ACT (ISDA) : chaque fragment d'année sur sa base propre.
  let total = 0;
  let cursor = s.getTime();
  const endMs = e.getTime();
  while (cursor < endMs) {
    const cursorDate = new Date(cursor);
    const yearEnd = Date.UTC(cursorDate.getUTCFullYear() + 1, 0, 1);
    const chunkEnd = Math.min(yearEnd, endMs);
    const basis = isLeapYear(cursorDate.getUTCFullYear()) ? 366 : 365;
    total += (chunkEnd - cursor) / DAY_MS / basis;
    cursor = chunkEnd;
  }
  return total;
}

// ─── Contrôles finis ───

function requireFinite(named) {
  for (const [name, value] of Object.entries(named)) {
    if (typeof value === 'number' && Number.isFinite(value)) continue;
    if (Array.isArray(value) && value.every((v) => Number.isFinite(v))) continue;
    throw new RangeError(`${name} doit être fini, obtenu ${JSON.stringify(value)}`);
  }
}

// ─── Cash-flows et prix ───

/**
 * Intérêts courus entre le dernier coupon et le règlement (prix sale =
 * prix nette + intérêts courus). `settlement == last` → 0 ;
 * `settlement == next` → un coupon entier.
 */
export function accruedInterest(face, couponRate, freq, lastCoupon, settlement,
  nextCoupon, dayCount = DEFAULT_DAY_COUNT) {
  requireFinite({ face, coupon_rate: couponRate, freq });
  if (!(freq > 0)) throw new RangeError(`freq doit être strictement positif, obtenu ${freq}`);
  const last = toDate(lastCoupon);
  const settle = toDate(settlement);
  const next = toDate(nextCoupon);
  if (!(last.getTime() < next.getTime())) throw new RangeError('last_coupon doit précéder next_coupon');
  if (settle.getTime() < last.getTime() || settle.getTime() > next.getTime()) {
    throw new RangeError('settlement doit tomber dans [last_coupon, next_coupon]');
  }
  if (!DAY_COUNT_CONVENTIONS.includes(dayCount)) {
    throw new RangeError(`day_count inconnu ${JSON.stringify(dayCount)}`);
  }
  if (settle.getTime() === last.getTime()) return 0;
  if (settle.getTime() === next.getTime()) return (face * couponRate) / freq;
  const period = yearFraction(last, next, dayCount);
  if (period === 0) return 0;
  const elapsed = yearFraction(last, settle, dayCount);
  return ((face * couponRate) / freq) * (elapsed / period);
}

/** Échéancier d'une obligation bullet : périodes 1..n et montants. */
export function bondCashflows(face, couponRate, nPeriods, freq = 1) {
  requireFinite({ face, coupon_rate: couponRate, freq, n_periods: nPeriods });
  if (!(face > 0)) throw new RangeError(`face doit être strictement positif, obtenu ${face}`);
  if (!Number.isInteger(nPeriods) || nPeriods <= 0) {
    throw new RangeError(`n_periods doit être un entier strictement positif, obtenu ${nPeriods}`);
  }
  if (!(freq > 0)) throw new RangeError(`freq doit être strictement positif, obtenu ${freq}`);
  const periods = Array.from({ length: nPeriods }, (_, i) => i + 1);
  const amounts = new Array(nPeriods).fill((face * couponRate) / freq);
  amounts[nPeriods - 1] += face;
  return { periods, amounts };
}

function discountFactors(ytm, periods, freq, compounding) {
  requireFinite({ ytm });
  if (compounding === 'discrete') {
    const periodic = 1 + ytm / freq;
    if (!(periodic > 0)) {
      throw new RangeError(`l'actualisation discrète exige 1 + ytm/freq > 0, obtenu ${periodic}`);
    }
    return periods.map((p) => periodic ** -p);
  }
  if (compounding === 'continuous') {
    return periods.map((p) => Math.exp((-ytm * p) / freq));
  }
  throw new RangeError(`compounding inconnu ${JSON.stringify(compounding)} ; attendu ${COMPOUNDING_CONVENTIONS.join(' | ')}`);
}

/** Valeur actualisée d'une obligation bullet réglée sur une date de coupon. */
export function bondPrice(face, couponRate, ytm, nPeriods, freq = 1,
  compounding = DEFAULT_COMPOUNDING) {
  const { periods, amounts } = bondCashflows(face, couponRate, nPeriods, freq);
  const dfs = discountFactors(ytm, periods, freq, compounding);
  return amounts.reduce((sum, amount, i) => sum + amount * dfs[i], 0);
}

/**
 * Inverse `bondPrice` : le rendement qui reproduit un prix observé.
 * Recherche par bissection sur `bracket` (adaptation de `brentq` scipy).
 */
export function ytmSolve(price, face, couponRate, nPeriods, freq = 1,
  compounding = DEFAULT_COMPOUNDING, bracket = [-0.5, 10.0]) {
  const [low, high] = bracket;
  requireFinite({ price, bracket_low: low, bracket_high: high });
  if (!(low < high)) throw new RangeError(`bracket doit être croissant, obtenu [${low}, ${high}]`);
  const pvDiff = (y) => bondPrice(face, couponRate, y, nPeriods, freq, compounding) - price;
  const fLow = pvDiff(low);
  const fHigh = pvDiff(high);
  if (!Number.isFinite(fLow) || !Number.isFinite(fHigh) || fLow * fHigh > 0) {
    throw new RangeError(`aucun rendement dans [${low}, ${high}] ne reprice cette obligation à ${price}`);
  }
  let a = low;
  let b = high;
  let fa = fLow;
  for (let i = 0; i < 200; i += 1) {
    const mid = 0.5 * (a + b);
    const fm = pvDiff(mid);
    if (fm === 0 || (b - a) < 1e-14) return mid;
    if (fa * fm <= 0) { b = mid; } else { a = mid; fa = fm; }
  }
  return 0.5 * (a + b);
}

// ─── Durées, convexité, KRD, DV01 ───

/** Durée de Macaulay : temps moyen pondéré par la valeur actualisée (années). */
export function macaulayDuration(face, couponRate, ytm, nPeriods, freq = 1,
  compounding = DEFAULT_COMPOUNDING) {
  const { periods, amounts } = bondCashflows(face, couponRate, nPeriods, freq);
  const dfs = discountFactors(ytm, periods, freq, compounding);
  const pv = amounts.map((amount, i) => amount * dfs[i]);
  const price = pv.reduce((a, b) => a + b, 0);
  return periods.reduce((sum, p, i) => sum + (p / freq) * pv[i], 0) / price;
}

/** Durée modifiée −(dP/dy)/P ; sous capitalisation continue = Macaulay. */
export function modifiedDuration(face, couponRate, ytm, nPeriods, freq = 1,
  compounding = DEFAULT_COMPOUNDING) {
  const dMac = macaulayDuration(face, couponRate, ytm, nPeriods, freq, compounding);
  if (compounding === 'continuous') return dMac;
  return dMac / (1 + ytm / freq);
}

/**
 * Décomposition de la sensibilité en Key Rate Durations (kernels
 * triangulaires entre tenors voisins). La somme des KRD = durée modifiée.
 * Retour : objet `{[tenor]: krd}` (clés décimales stringifiées).
 */
export function keyRateDuration(face, couponRate, ytm, nPeriods, freq = 1,
  keyRates = DEFAULT_KEY_RATE_TENORS, compounding = DEFAULT_COMPOUNDING) {
  if (!Array.isArray(keyRates) || keyRates.length === 0) {
    throw new RangeError('key_rates doit contenir au moins un tenor');
  }
  requireFinite({ key_rates: keyRates });
  for (let i = 1; i < keyRates.length; i += 1) {
    if (!(keyRates[i] > keyRates[i - 1])) {
      throw new RangeError(`key_rates doit être strictement croissants, obtenu ${JSON.stringify(keyRates)}`);
    }
  }
  const { periods, amounts } = bondCashflows(face, couponRate, nPeriods, freq);
  const dfs = discountFactors(ytm, periods, freq, compounding);
  const pv = amounts.map((amount, i) => amount * dfs[i]);
  const price = pv.reduce((a, b) => a + b, 0);
  if (!(price > 0)) throw new RangeError('bond price must be positive for key rate duration');
  const cfTimes = periods.map((p) => p / freq);
  const timeWeights = compounding === 'continuous'
    ? cfTimes
    : cfTimes.map((t) => t / (1 + ytm / freq));
  const cfDurations = timeWeights.map((w, i) => (w * pv[i]) / price);
  const result = {};
  for (const tenor of keyRates) result[String(tenor)] = 0;
  cfTimes.forEach((tCf, i) => {
    const dur = cfDurations[i];
    if (tCf <= keyRates[0]) {
      result[String(keyRates[0])] += dur;
    } else if (tCf >= keyRates[keyRates.length - 1]) {
      result[String(keyRates[keyRates.length - 1])] += dur;
    } else {
      let idx = 0;
      while (idx < keyRates.length && keyRates[idx] < tCf) idx += 1;
      const tLeft = keyRates[idx - 1];
      const tRight = keyRates[idx];
      const wRight = (tCf - tLeft) / (tRight - tLeft);
      result[String(tLeft)] += dur * (1 - wRight);
      result[String(tRight)] += dur * wRight;
    }
  });
  return result;
}

/** Convexité (d²P/dy²)/P, en années². */
export function convexity(face, couponRate, ytm, nPeriods, freq = 1,
  compounding = DEFAULT_COMPOUNDING) {
  const { periods, amounts } = bondCashflows(face, couponRate, nPeriods, freq);
  const dfs = discountFactors(ytm, periods, freq, compounding);
  const pv = amounts.map((amount, i) => amount * dfs[i]);
  const price = pv.reduce((a, b) => a + b, 0);
  if (compounding === 'continuous') {
    return periods.reduce((sum, p, i) => sum + (p / freq) ** 2 * pv[i], 0) / price;
  }
  const weights = periods.map((p) => (p * (p + 1)) / freq ** 2);
  const numerator = weights.reduce((sum, w, i) => sum + w * pv[i], 0);
  return numerator / price / (1 + ytm / freq) ** 2;
}

/** Valeur d'un point de base sur une position par nominale donnée (positif). */
export function dv01(face, couponRate, ytm, nPeriods, freq = 1,
  parAmount = 1_000_000, compounding = DEFAULT_COMPOUNDING) {
  if (face === 0) throw new RangeError('face must be non-zero');
  requireFinite({ par_amount: parAmount });
  const dMod = modifiedDuration(face, couponRate, ytm, nPeriods, freq, compounding);
  const price = bondPrice(face, couponRate, ytm, nPeriods, freq, compounding);
  return dMod * (price / face) * 1e-4 * parAmount;
}

/**
 * Durée par repricing symétrique — valide pour obligations à options
 * embarquées : `(P_down − P_up) / (2 · P0 · bump)`.
 */
export function effectiveDuration(reprice, yieldLevel, bump = 1e-4) {
  requireFinite({ yield_level: yieldLevel, bump });
  if (!(bump > 0)) throw new RangeError(`bump doit être strictement positif, obtenu ${bump}`);
  const base = reprice(yieldLevel);
  if (base === 0) throw new RangeError('base price is zero; effective duration is undefined');
  const down = reprice(yieldLevel - bump);
  const up = reprice(yieldLevel + bump);
  return (down - up) / (2 * base * bump);
}

// ─── Courbes Nelson-Siegel / Svensson ───

function decayFactors(tau, lambda) {
  requireFinite({ decay: lambda });
  if (!(lambda > 0)) throw new RangeError(`decay must be positive, got ${lambda}`);
  return tau.map((t) => {
    const x = t / lambda;
    const slope = x > 0 ? (1 - Math.exp(-x)) / x : 1;
    return [slope, slope - Math.exp(-x)];
  });
}

function asTau(tau) {
  const arr = Array.isArray(tau) ? tau : [tau];
  requireFinite({ maturities: arr });
  if (arr.some((t) => t < 0)) throw new RangeError('maturities must be non-negative');
  return { arr, wasScalar: !Array.isArray(tau) };
}

/** Zeros Nelson-Siegel : β0 + β1·slope + β2·curvature. */
export function nelsonSiegel(tau, beta0, beta1, beta2, lambda1) {
  requireFinite({ beta0, beta1, beta2 });
  const { arr, wasScalar } = asTau(tau);
  const out = arr.map((t) => {
    const [slope, curve] = decayFactors([t], lambda1)[0];
    return beta0 + beta1 * slope + beta2 * curve;
  });
  return wasScalar ? out[0] : out;
}

/** Zeros Svensson : deux humps de courbure (λ1, λ2). */
export function svensson(tau, beta0, beta1, beta2, beta3, lambda1, lambda2) {
  requireFinite({ beta0, beta1, beta2, beta3 });
  const { arr, wasScalar } = asTau(tau);
  const out = arr.map((t) => {
    const [slope, curve1] = decayFactors([t], lambda1)[0];
    const curve2 = decayFactors([t], lambda2)[0][1];
    return beta0 + beta1 * slope + beta2 * curve1 + beta3 * curve2;
  });
  return wasScalar ? out[0] : out;
}

function curveDesign(tau, lambdas) {
  const rows = tau.map((t) => {
    const [slope, curve1] = decayFactors([t], lambdas[0])[0];
    const row = [1, slope, curve1];
    for (const lambda of lambdas.slice(1)) row.push(decayFactors([t], lambda)[0][1]);
    return row;
  });
  return rows;
}

/** SSR profilé : betas OLS pour des décays fixés (hors bornes → +∞). */
function profiledSsr(lambdas, tau, yields) {
  if (lambdas.some((lambda) => !(lambda > 0))) {
    return { ssr: Infinity, betas: new Array(lambdas.length + 2).fill(0) };
  }
  const design = curveDesign(tau, lambdas);
  const k = design[0].length;
  let betas;
  try {
    const xtx = matMul(transpose(design), design);
    const xty = design.reduce((vector, row, i) => vector.map(
      (acc, j) => acc + row[j] * yields[i]), new Array(k).fill(0));
    betas = solveLinearSystem(xtx, xty);
  } catch {
    return { ssr: Infinity, betas: new Array(k).fill(0) };
  }
  let ssr = 0;
  design.forEach((row, i) => {
    const fitted = row.reduce((sum, value, j) => sum + value * betas[j], 0);
    ssr += (fitted - yields[i]) ** 2;
  });
  return { ssr, betas };
}

function geomspace(low, high, count) {
  const logLow = Math.log(low);
  const logHigh = Math.log(high);
  return Array.from({ length: count },
    (_, i) => Math.exp(logLow + (i * (logHigh - logLow)) / (count - 1)));
}

/**
 * Nelder-Mead (adaptation de `scipy.optimize.minimize`) en espace log des
 * décays, avec clamp sur `decay_bounds` après chaque proposition.
 */
function nelderMead(fn, x0, { lo, hi, xatol = 1e-10, fatol = 1e-18, maxiter = 4000 } = {}) {
  const n = x0.length;
  const clamp = (x) => x.map((v) => Math.min(Math.max(v, lo), hi));
  const simplex = [clamp(x0.slice())];
  for (let i = 0; i < n; i += 1) {
    const vertex = x0.slice();
    vertex[i] = vertex[i] !== 0 ? vertex[i] * 1.05 : 0.00025;
    simplex.push(clamp(vertex));
  }
  let values = simplex.map(fn);
  let best = 0;
  for (let iter = 0; iter < maxiter; iter += 1) {
    const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const idx = order.map(([, i]) => i);
    simplex.splice(0, simplex.length, ...idx.map((i) => simplex[i]));
    values = idx.map((i) => values[i]);
    best = 0;
    const spread = Math.abs(values[n] - values[0]);
    let size = 0;
    for (let i = 1; i <= n; i += 1) {
      for (let j = 0; j < n; j += 1) size = Math.max(size, Math.abs(simplex[i][j] - simplex[0][j]));
    }
    if (spread <= fatol && size <= xatol) break;
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) centroid[j] += simplex[i][j] / n;
    }
    const worst = simplex[n];
    const propose = (point) => clamp(point);
    const xr = propose(centroid.map((c, j) => c + 1 * (c - worst[j])));
    const fXr = fn(xr);
    if (fXr < values[0]) {
      const xe = propose(centroid.map((c, j) => c + 2 * (xr[j] - c)));
      const fXe = fn(xe);
      if (fXe < fXr) { simplex[n] = xe; values[n] = fXe; } else { simplex[n] = xr; values[n] = fXr; }
    } else if (fXr < values[n - 1]) {
      simplex[n] = xr; values[n] = fXr;
    } else {
      const contractionInside = fXr < values[n];
      const xc = propose(centroid.map((c, j) => (contractionInside
        ? c + 0.5 * (xr[j] - c) : c + 0.5 * (worst[j] - c))));
      const fXc = fn(xc);
      if (fXc < (contractionInside ? fXr : values[n])) {
        simplex[n] = xc; values[n] = fXc;
      } else {
        for (let i = 1; i <= n; i += 1) {
          simplex[i] = propose(simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j])));
          values[i] = fn(simplex[i]);
        }
      }
    }
  }
  return { x: simplex[best], f: values[best] };
}

/**
 * Ajuste Nelson-Siegel ou Svensson sur des zeros observés : betas par OLS,
 * décays sur grille géométrique puis raffinement Nelder-Mead (log-space).
 * Retourne un objet appelable via `evaluate(tau)`.
 */
export function fitYieldCurve(maturities, yields, model = 'svensson',
  decayBounds = CURVE_DECAY_BOUNDS, gridPoints = CURVE_DECAY_GRID) {
  if (model !== 'nelson_siegel' && model !== 'svensson') {
    throw new RangeError(`modèle de courbe inconnu ${JSON.stringify(model)} ; attendu 'nelson_siegel' ou 'svensson'`);
  }
  if (!Array.isArray(maturities) || !Array.isArray(yields)
    || maturities.length !== yields.length) {
    throw new RangeError('maturities et yields doivent être 1-D de même longueur');
  }
  requireFinite({ maturities, yields });
  if (maturities.some((t) => !(t > 0))) throw new RangeError('maturities must be strictly positive');
  const nDecay = model === 'nelson_siegel' ? 1 : 2;
  const nParams = 2 * nDecay + 2;
  if (maturities.length < nParams) {
    throw new RangeError(`${model} a ${nParams} paramètres mais seulement ${maturities.length} observations`);
  }
  const [low, high] = decayBounds;
  requireFinite({ decay_bounds: [low, high] });
  if (!(0 < low && low < high)) {
    throw new RangeError(`decay_bounds doit satisfaire 0 < low < high, obtenu [${low}, ${high}]`);
  }
  const grid = geomspace(low, high, gridPoints);
  let bestSsr = Infinity;
  let bestLambdas = new Array(nDecay).fill(grid[0]);
  const candidates = [];
  if (nDecay === 1) {
    for (const lambda of grid) candidates.push([lambda]);
  } else {
    // λ1 = λ2 → colonnes de courbure identiques : paires séparées.
    for (const short of grid) {
      for (const long of grid) {
        if (long > short * 1.05) candidates.push([short, long]);
      }
    }
  }
  for (const lambdas of candidates) {
    const { ssr } = profiledSsr(lambdas, maturities, yields);
    if (ssr < bestSsr) { bestSsr = ssr; bestLambdas = lambdas; }
  }
  const logLow = Math.log(low);
  const logHigh = Math.log(high);
  const refined = nelderMead(
    (p) => profiledSsr(p.map(Math.exp), maturities, yields).ssr,
    bestLambdas.map(Math.log),
    { lo: logLow, hi: logHigh },
  );
  const refinedLambdas = refined.x.map(Math.exp);
  const refinedFit = profiledSsr(refinedLambdas, maturities, yields);
  let lambdas = bestLambdas;
  let betas;
  if (refinedFit.ssr < bestSsr) {
    bestSsr = refinedFit.ssr;
    lambdas = refinedLambdas;
    betas = refinedFit.betas;
  } else {
    betas = profiledSsr(bestLambdas, maturities, yields).betas;
  }
  const params = [...betas, ...lambdas];
  const evaluate = (tau) => (model === 'nelson_siegel'
    ? nelsonSiegel(tau, ...params)
    : svensson(tau, ...params));
  return {
    model,
    params,
    rmse: Math.sqrt(Math.max(bestSsr, 0) / maturities.length),
    evaluate,
  };
}
