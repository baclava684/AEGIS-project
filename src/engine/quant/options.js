/**
 * Prix Black-Scholes, Greeks et inversion en volatilité implicite — une
 * seule implémentation appelée par le backtest et les skills options.
 *
 * Conventions fixes : `T` en années, `r` et `q` composés continuellement ;
 * `theta` par jour civil, `vega` et `rho` par point de pourcentage ; `delta`
 * et `gamma` par 1.0 de spot ; rien n'est arrondi (l'arrondi détruit la
 * précision de vega dont le solveur IV a besoin).
 *
 * Entrées dégénérées : à l'échéance, ou spot/strike non positif → valeur
 * intrinsèque immédiate ; avec du temps restant mais `sigma <= 0` → intrinsèque
 * du forward actualisé. Elles retournent cette valeur au lieu de lever :
 * une jambe à l'échéance ou à vol nulle est un état normal d'un backtest.
 *
 * Aliases d'option : `C`/`calls`/`认购` sont non ambiguës → pliés ; un
 * inconnu (`cal`) lève — l'ancien comportement (défaut `put`) a fait
 * settle un call comme un put.
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/options.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés : `scipy.stats.norm` → `normalCdf` (linalg.js, exact via gammaQ) ;
 * `scipy.special.log_ndtr` → `log(normalCdf)` + asymptotique en queue
 * (log Φ(x) ~ −x²/2 − log(−x√(2π)) en x → −∞) ; `brentq` → bissection
 * (xtol = eps machine) ; `np.exp/np.sqrt` → `Math`.
 *
 * SPDX-License-Identifier: MIT
 * Portions derived from Vibe-Trading (https://github.com/HKUDS/Vibe-Trading, MIT)
 * Copyright (c) 2026 Vibe-Trading Contributors
 */

import { normalCdf } from './linalg.js';

/** Volatilité maximale du solveur IV (1000 % annuel). */
export const MAX_SIGMA = 10.0;
/** Borne basse de bissection. */
export const MIN_SIGMA = 1e-6;
/** Sous ce vega l'étape Newton est sans sens → bissection. */
export const MIN_VEGA = 1e-10;
/** Graine Brenner-Subrahmanyam bornée. */
export const MAX_SEED_SIGMA = 5.0;
export const MIN_SEED_SIGMA = 1e-3;
/** Un point de volatilité : la solution n'est rapportée que si bouger σ
 *  d'un point déplace le prix de plus que `tol` (sinon toute une bande
 *  convient et le « solution » est l'artefact de la recherche). */
export const SIGMA_RESOLUTION = 0.01;

const CALL = 'call';
const PUT = 'put';

const CALL_ALIASES = new Set(['call', 'calls', 'c', '看涨', '认购']);
const PUT_ALIASES = new Set(['put', 'puts', 'p', '看跌', '认沽']);

export const BARRIER_TYPES = Object.freeze([
  'down-and-out', 'down-and-in', 'up-and-out', 'up-and-in',
]);

const BARRIER_ALIASES = {
  'down-and-out': 'down-and-out', down_and_out: 'down-and-out',
  'down and out': 'down-and-out', do: 'down-and-out', doc: 'down-and-out',
  dop: 'down-and-out',
  'down-and-in': 'down-and-in', down_and_in: 'down-and-in',
  'down and in': 'down-and-in', di: 'down-and-in', dic: 'down-and-in',
  dip: 'down-and-in',
  'up-and-out': 'up-and-out', up_and_out: 'up-and-out',
  'up and out': 'up-and-out', uo: 'up-and-out', uoc: 'up-and-out',
  uop: 'up-and-out',
  'up-and-in': 'up-and-in', up_and_in: 'up-and-in',
  'up and in': 'up-and-in', ui: 'up-and-in', uic: 'up-and-in',
  uip: 'up-and-in',
};

/** Pliage d'un type de barrière vers `BARRIER_TYPES`. */
export function normaliseBarrierType(barrierType) {
  const cleaned = String(barrierType).trim().toLowerCase();
  if (cleaned in BARRIER_ALIASES) return BARRIER_ALIASES[cleaned];
  throw new RangeError(`unknown barrier type ${JSON.stringify(barrierType)}; valid types: ${BARRIER_TYPES.join(', ')}`);
}

/** Pliage d'un type d'option vers "call" ou "put" — inconnu = erreur. */
export function normaliseOptionType(optionType) {
  const folded = String(optionType).trim().toLowerCase();
  if (CALL_ALIASES.has(folded)) return CALL;
  if (PUT_ALIASES.has(folded)) return PUT;
  throw new RangeError(
    `unrecognised option_type ${JSON.stringify(optionType)}. Accepted (any case): `
    + `["c","call","calls","认购","看涨"] for a call, ["p","put","puts","认沽","看跌"] for a put. `
    + 'An unrecognised type is not defaulted, because defaulting one is how a '
    + 'call leg gets settled as a put.',
  );
}

function intrinsic(S, K, optionType) {
  return optionType === CALL ? Math.max(S - K, 0) : Math.max(K - S, 0);
}

function usesImmediateIntrinsic(S, K, T) {
  return T <= 0 || S <= 0 || K <= 0;
}

function discountedForwardValues(S, K, T, r, q) {
  return [S * Math.exp(-q * T), K * Math.exp(-r * T)];
}

function d1d2(S, K, T, r, sigma, q) {
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (sigma ** 2) / 2) * T) / (sigma * sqrtT);
  return [d1, d1 - sigma * sqrtT];
}

function normalPdf(x) {
  return Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
}

/**
 * Prix d'une option européenne Black-Scholes-Merton.
 * Expirée → intrinsèque immédiate ; sigma ≤ 0 avec du temps → intrinsèque
 * du forward actualisé.
 */
export function bsPrice(S, K, T, r, sigma, optionType = 'call', q = 0.0) {
  const type = normaliseOptionType(optionType);
  if (usesImmediateIntrinsic(S, K, T)) return intrinsic(S, K, type);
  if (sigma <= 0) {
    const [spotPv, strikePv] = discountedForwardValues(S, K, T, r, q);
    return type === CALL
      ? Math.max(spotPv - strikePv, 0) : Math.max(strikePv - spotPv, 0);
  }
  const [d1, d2] = d1d2(S, K, T, r, sigma, q);
  const spotPv = S * Math.exp(-q * T);
  const strikePv = K * Math.exp(-r * T);
  if (type === CALL) return spotPv * normalCdf(d1) - strikePv * normalCdf(d2);
  return strikePv * normalCdf(-d2) - spotPv * normalCdf(-d1);
}

/**
 * Les cinq Greeks BSM. `theta` par jour civil ; `vega`/`rho` par point de
 * pourcentage. À l'échéance : delta unitaire (milieu 0.5 si S == K pour
 * préserver call_delta − put_delta == 1) et le reste à zéro.
 */
export function bsGreeks(S, K, T, r, sigma, optionType = 'call', q = 0.0) {
  const type = normaliseOptionType(optionType);
  if (usesImmediateIntrinsic(S, K, T)) {
    let delta;
    if (S === K) delta = type === CALL ? 0.5 : -0.5;
    else if (type === CALL) delta = S > K ? 1.0 : 0.0;
    else delta = S < K ? -1.0 : 0.0;
    return {
      delta, gamma: 0, theta: 0, vega: 0, rho: 0,
    };
  }
  if (sigma <= 0) {
    const [spotPv, strikePv] = discountedForwardValues(S, K, T, r, q);
    const forwardMoneyness = spotPv - strikePv;
    let exerciseWeight;
    if (forwardMoneyness === 0) exerciseWeight = 0.5;
    else if (type === CALL) exerciseWeight = forwardMoneyness > 0 ? 1 : 0;
    else exerciseWeight = forwardMoneyness < 0 ? 1 : 0;
    const discQ = Math.exp(-q * T);
    const rhoScale = (K * T * Math.exp(-r * T)) / 100;
    const carry = (q * spotPv - r * strikePv) / 365;
    if (type === CALL) {
      return {
        delta: exerciseWeight * discQ,
        gamma: 0,
        theta: exerciseWeight * carry,
        vega: 0,
        rho: exerciseWeight * rhoScale,
      };
    }
    return {
      delta: -exerciseWeight * discQ,
      gamma: 0,
      theta: -exerciseWeight * carry,
      vega: 0,
      rho: -exerciseWeight * rhoScale,
    };
  }
  const sqrtT = Math.sqrt(T);
  const [d1, d2] = d1d2(S, K, T, r, sigma, q);
  const pdfD1 = normalPdf(d1);
  const discQ = Math.exp(-q * T);
  const discR = Math.exp(-r * T);
  const carryTheta = -(S * discQ * pdfD1 * sigma) / (2 * sqrtT);
  let delta;
  let theta;
  let rho;
  if (type === CALL) {
    delta = discQ * normalCdf(d1);
    theta = carryTheta - r * K * discR * normalCdf(d2) + q * S * discQ * normalCdf(d1);
    rho = (K * T * discR * normalCdf(d2)) / 100;
  } else {
    delta = discQ * (normalCdf(d1) - 1);
    theta = carryTheta + r * K * discR * normalCdf(-d2) - q * S * discQ * normalCdf(-d1);
    rho = (-K * T * discR * normalCdf(-d2)) / 100;
  }
  return {
    delta,
    gamma: (discQ * pdfD1) / (S * sigma * sqrtT),
    theta: theta / 365,
    vega: (S * discQ * pdfD1 * sqrtT) / 100,
    rho,
  };
}

/**
 * Intervalle de prix réellement atteignable par Black-Scholes : σ → 0
 * converge vers l'intrinsèque du forward actualisé, σ → ∞ vers
 * S·e^{−qT} (call) ou K·e^{−rT} (put). Un prix hors de cet intervalle ouvert
 * n'a aucune volatilité implicite.
 */
export function noArbitrageBounds(S, K, T, r, optionType, q = 0.0) {
  const type = normaliseOptionType(optionType);
  const spotPv = S * Math.exp(-q * T);
  const strikePv = K * Math.exp(-r * T);
  if (type === CALL) return [Math.max(spotPv - strikePv, 0), spotPv];
  return [Math.max(strikePv - spotPv, 0), strikePv];
}

/**
 * Inverse Black-Scholes : Newton d'abord (graine Brenner-Subrahmanyam),
 * bissection bornée ensuite là où le vega s'effondre. Retourne `NaN` quand
 * la citation n'identifie aucune volatilité (prix plat en σ : toute une
 * bande convient — un chiffre confiant mais arbitraire est pire qu'une
 * absence avouée).
 */
export function impliedVolatility(marketPrice, S, K, T, r,
  optionType = 'call', q = 0.0, tol = 1e-6, maxIter = 200) {
  const type = normaliseOptionType(optionType);
  if (!(T > 0)) throw new RangeError(`T must be > 0 to imply a volatility, got ${T}`);
  if (S <= 0 || K <= 0) throw new RangeError(`S and K must be > 0, got S=${S}, K=${K}`);
  const [lower, upper] = noArbitrageBounds(S, K, T, r, type, q);
  if (marketPrice < lower - tol) {
    throw new RangeError(`market price ${marketPrice} is below intrinsic value ${lower}`);
  }
  if (marketPrice >= upper) {
    throw new RangeError(`market price ${marketPrice} is at or above the no-arbitrage ceiling ${upper}; no implied volatility exists`);
  }
  const identified = (candidate) => {
    // Un point de vol doit bouger le prix de plus que `tol`.
    const vega = bsGreeks(S, K, T, r, candidate, type, q).vega * 100;
    return Math.abs(vega) * SIGMA_RESOLUTION >= tol ? candidate : NaN;
  };
  let sigma = Math.min(Math.max(Math.sqrt((2 * Math.PI) / T) * (marketPrice / S),
    MIN_SEED_SIGMA), MAX_SEED_SIGMA);
  for (let i = 0; i < maxIter; i += 1) {
    const diff = bsPrice(S, K, T, r, sigma, type, q) - marketPrice;
    if (Math.abs(diff) < tol) return identified(sigma);
    const vega = bsGreeks(S, K, T, r, sigma, type, q).vega * 100;
    if (Math.abs(vega) < MIN_VEGA) break;
    sigma = Math.min(Math.max(sigma - diff / vega, MIN_SIGMA), MAX_SIGMA);
  }
  // Bissection : le bracket doit encadrer une racine, sinon NaN contractuel.
  const pvDiff = (v) => bsPrice(S, K, T, r, v, type, q) - marketPrice;
  let low = MIN_SIGMA;
  let high = MAX_SIGMA;
  let fLow = pvDiff(low);
  let fHigh = pvDiff(high);
  if (!Number.isFinite(fLow) || !Number.isFinite(fHigh) || fLow * fHigh > 0) return NaN;
  let candidate = NaN;
  for (let i = 0; i < 200 && (high - low) > Number.EPSILON; i += 1) {
    const mid = 0.5 * (low + high);
    const fm = pvDiff(mid);
    if (fm === 0) { candidate = mid; break; }
    if (fLow * fm <= 0) high = mid;
    else { low = mid; fLow = fm; }
    candidate = 0.5 * (low + high);
  }
  if (!Number.isFinite(candidate)) return NaN;
  if (Math.abs(bsPrice(S, K, T, r, candidate, type, q) - marketPrice) >= tol) return NaN;
  return identified(candidate);
}

// ─── Barrières (Reiner-Rubinstein 1991) ───

/** log Φ(x) : normalCdf exact + asymptotique de queue (log_ndtr scipy). */
export function logNdtr(x) {
  const p = normalCdf(x);
  if (p > 0) return Math.log(p);
  // x très négatif : log Φ(x) = −x²/2 − log(−x√(2π)) + log(1 − 1/x² + 3/x⁴ − …)
  const inv2 = 1 / (x * x);
  const series = 1 - inv2 + 3 * inv2 ** 2 - 15 * inv2 ** 3 + 105 * inv2 ** 4;
  return (-x * x) / 2 - Math.log(-x * Math.sqrt(2 * Math.PI)) + Math.log(series);
}

/**
 * Prix analytique des options à barrière simple (Reiner-Rubinstein) —
 * 8 combinaisons, monitoring continu, rebate à l'échéance. Parité exacte :
 * KI + KO = vanilla + rebate·e^{−rT}.
 */
export function barrierOptionPrice(S, K, H, T, r, sigma, barrierType,
  optionType = 'call', q = 0.0, rebate = 0.0) {
  if (S <= 0 || K <= 0 || H <= 0) {
    throw new RangeError(`Spot, strike, and barrier must be strictly positive, got S=${S}, K=${K}, H=${H}`);
  }
  const bType = normaliseBarrierType(barrierType);
  const optType = normaliseOptionType(optionType);
  const isDown = bType.startsWith('down');
  const isOut = bType.includes('out');

  // Dégénérescences.
  if (T <= 0 || sigma <= 0) {
    const vanilla = bsPrice(S, K, T, r, sigma, optType, q);
    const rebatePv = rebate * Math.exp(-r * T);
    let breached;
    if (T > 0 && sigma <= 0) {
      const F = S * Math.exp((r - q) * T);
      breached = isDown ? Math.min(S, F) <= H : Math.max(S, F) >= H;
    } else {
      breached = isDown ? S <= H : S >= H;
    }
    if (isOut) return breached ? rebatePv : vanilla;
    return breached ? vanilla : rebatePv;
  }
  // Conditions frontières initiales.
  if (isDown && S <= H) {
    return isOut ? rebate * Math.exp(-r * T) : bsPrice(S, K, T, r, sigma, optType, q);
  }
  if (!isDown && S >= H) {
    return isOut ? rebate * Math.exp(-r * T) : bsPrice(S, K, T, r, sigma, optType, q);
  }

  const phi = optType === CALL ? 1 : -1;
  const eta = isDown ? 1 : -1;
  const b = r - q;
  const sigmaSqrtT = sigma * Math.sqrt(T);
  const mu = (b - 0.5 * sigma ** 2) / sigma ** 2;
  const x1 = Math.log(S / K) / sigmaSqrtT + (1 + mu) * sigmaSqrtT;
  const x2 = Math.log(S / H) / sigmaSqrtT + (1 + mu) * sigmaSqrtT;
  const y1 = Math.log((H ** 2) / (S * K)) / sigmaSqrtT + (1 + mu) * sigmaSqrtT;
  const y2 = Math.log(H / S) / sigmaSqrtT + (1 + mu) * sigmaSqrtT;
  const dfQ = Math.exp(-q * T);
  const dfR = Math.exp(-r * T);
  const logHs = Math.log(H / S);

  const A = phi * S * dfQ * normalCdf(phi * x1)
    - phi * K * dfR * normalCdf(phi * (x1 - sigmaSqrtT));
  const B = phi * S * dfQ * normalCdf(phi * x2)
    - phi * K * dfR * normalCdf(phi * (x2 - sigmaSqrtT));
  const C = phi * S * dfQ * Math.exp(2 * (mu + 1) * logHs + logNdtr(eta * y1))
    - phi * K * dfR * Math.exp(2 * mu * logHs + logNdtr(eta * (y1 - sigmaSqrtT)));
  const D = phi * S * dfQ * Math.exp(2 * (mu + 1) * logHs + logNdtr(eta * y2))
    - phi * K * dfR * Math.exp(2 * mu * logHs + logNdtr(eta * (y2 - sigmaSqrtT)));
  const E = rebate > 0
    ? rebate * dfR * (normalCdf(eta * (x2 - sigmaSqrtT))
      - Math.exp(2 * mu * logHs + logNdtr(eta * (y2 - sigmaSqrtT))))
    : 0;
  const rebateDf = rebate * dfR;

  let price;
  if (optType === CALL) {
    if (bType === 'down-and-out') price = K >= H ? A - C + (rebateDf - E) : B - D + (rebateDf - E);
    else if (bType === 'down-and-in') price = K >= H ? C + E : A - B + D + E;
    else if (bType === 'up-and-out') price = K >= H ? rebateDf - E : A - B + C - D + (rebateDf - E);
    else price = K >= H ? A + E : B - C + D + E;
  } else if (bType === 'down-and-out') {
    price = K >= H ? A - B + C - D + (rebateDf - E) : rebateDf - E;
  } else if (bType === 'down-and-in') {
    price = K >= H ? B - C + D + E : A + E;
  } else if (bType === 'up-and-out') {
    price = K >= H ? B - D + (rebateDf - E) : A - C + (rebateDf - E);
  } else {
    price = K >= H ? A - B + D + E : C + E;
  }
  return Math.max(0, price);
}

/**
 * Greeks d'une barrière par différences centrales, conventions identiques
 * à `bsGreeks` (delta/γ par spot, θ par jour, ν/ρ par point de pourcentage).
 */
export function barrierGreeks(S, K, H, T, r, sigma, barrierType,
  optionType = 'call', q = 0.0, rebate = 0.0) {
  const price = (s, k, t, vol, rate) => barrierOptionPrice(
    s, k, H, t, rate, vol, barrierType, optionType, q, rebate,
  );
  const p = price(S, K, T, sigma, r);
  const dS = Math.max(1e-4, 1e-4 * S);
  const pUp = price(S + dS, K, T, sigma, r);
  const pDown = price(S - dS, K, T, sigma, r);
  const delta = (pUp - pDown) / (2 * dS);
  const gamma = (pUp - 2 * p + pDown) / dS ** 2;
  const dt = 1 / 365;
  let theta = 0;
  if (T > dt) theta = price(S, K, T - dt, sigma, r) - p;
  const dVol = 1e-4;
  const vega = (price(S, K, T, sigma + dVol, r) - price(S, K, T, Math.max(1e-6, sigma - dVol), r))
    / (2 * dVol) * 0.01;
  const dr = 1e-4;
  const rho = (price(S, K, T, sigma, r + dr) - price(S, K, T, sigma, r - dr))
    / (2 * dr) * 0.01;
  return {
    delta, gamma, theta, vega, rho,
  };
}
