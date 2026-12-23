/**
 * Mesures de risque et poids de portefeuille en mathématiques pures : aucun modèle, aucun signal, aucune donnée lue.
 *
 *  - rétrécissement Ledoit-Wolf à corrélation constante et variance minimale : PyPortfolioOpt (MIT, a6638d2) ;
 *  - CDaR et portefeuille à CDaR minimale : Riskfolio-Lib (BSD-3-Clause, 344b899), `CDaR_Abs`.
 * Avis de licence : THIRD_PARTY_NOTICES.md.
 */
import { arithmeticMean } from '../statistics.js';

const sum = (v) => { let s = 0; for (const x of v) s += x; return s; };

export function sampleCovariance(series, ddof = 1) {
  const n = series.length; const T = series[0].length;
  const centered = series.map((s) => { const m = arithmeticMean(s); return Float64Array.from(s, (v) => v - m); });
  const S = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i += 1) for (let j = i; j < n; j += 1) {
    let c = 0; for (let t = 0; t < T; t += 1) c += centered[i][t] * centered[j][t];
    S[i][j] = c / (T - ddof); S[j][i] = S[i][j];
  }
  return { S, centered };
}

/** Résout A x = b pour A symétrique définie positive (Cholesky) ; `null` si A ne l'est pas. */
export function solveSpd(A, b) {
  const n = b.length; const L = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i += 1) for (let j = 0; j <= i; j += 1) {
    let s = A[i][j]; for (let k = 0; k < j; k += 1) s -= L[i][k] * L[j][k];
    if (i === j) { if (!(s > 0)) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i += 1) { let s = b[i]; for (let k = 0; k < i; k += 1) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; }
  for (let i = n - 1; i >= 0; i -= 1) { let s = y[i]; for (let k = i + 1; k < n; k += 1) s -= L[k][i] * y[k]; y[i] = s / L[i][i]; }
  return y;
}

/** Ledoit-Wolf (2003), cible à corrélation constante. */
export function ledoitWolfConstantCorrelation(series) {
  const n = series.length; const T = series[0].length;
  // Estimateur 1/T partout (PyPortfolioOpt mélange 1/(T−1) et 1/T ; écart négligeable).
  const { S, centered: X } = sampleCovariance(series, 0);
  const sd = S.map((r, i) => Math.sqrt(r[i]));
  if (sd.some((v) => !(v > 0))) return null;
  let r = 0; for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) if (i !== j) r += S[i][j] / (sd[i] * sd[j]);
  const rBar = r / (n * (n - 1));
  let pi = 0; let rho = 0; let gamma = 0;
  const F = S.map((row, i) => Float64Array.from(row, (v, j) => (i === j ? v : rBar * sd[i] * sd[j])));
  for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) {
    let p = 0; let theta = 0;
    for (let t = 0; t < T; t += 1) { const e = X[i][t] * X[j][t] - S[i][j]; p += e * e; theta += (X[i][t] ** 2 - S[i][i]) * e; }
    pi += p / T; gamma += (S[i][j] - F[i][j]) ** 2;
    rho += i === j ? p / T : rBar * (sd[j] / sd[i]) * (theta / T);
  }
  const delta = gamma > 0 ? Math.max(0, Math.min(1, (pi - rho) / gamma / T)) : 1;
  return { covariance: S.map((row, i) => Float64Array.from(row, (v, j) => delta * F[i][j] + (1 - delta) * v)), shrinkage: delta };
}

/** Projection euclidienne sur { somme = 1, 0 ≤ w ≤ cap }. */
export function projectCappedSimplex(v, cap) {
  const limit = Math.max(cap, 1 / v.length);
  let lo = Math.min(...v) - limit; let hi = Math.max(...v);
  for (let k = 0; k < 60; k += 1) {
    const mid = (lo + hi) / 2;
    if (sum(v.map((x) => Math.min(limit, Math.max(0, x - mid)))) > 1) lo = mid; else hi = mid;
  }
  const w = v.map((x) => Math.min(limit, Math.max(0, x - (lo + hi) / 2))); const total = sum(w);
  return w.map((x) => x / total);
}

export function minimumVariance(covariance, cap, { iterations = 500 } = {}) {
  const n = covariance.length;
  const lipschitz = Math.max(...covariance.map((row) => sum(Array.from(row, Math.abs))));
  let w = new Array(n).fill(1 / n);
  for (let k = 0; k < iterations; k += 1) w = projectCappedSimplex(w.map((x, i) => { let g = 0; for (let j = 0; j < n; j += 1) g += covariance[i][j] * w[j]; return x - g / lipschitz; }), cap);
  return w;
}

/** CDaR d'une série de rendements cumulés sans capitalisation (définition Riskfolio), en valeur positive. */
export function conditionalDrawdownAtRisk(returns, alpha = 0.05) {
  const T = returns.length;
  if (!T) return null;
  const dd = new Float64Array(T); let nav = 1; let peak = 1;
  for (let i = 0; i < T; i += 1) { nav += returns[i]; if (nav > peak) peak = nav; dd[i] = peak - nav; }
  if (!Number.isFinite(nav)) return null;
  dd.sort();
  const index = Math.ceil(alpha * T) - 1; const dar = dd[T - 1 - index];
  let tail = 0; for (let i = 0; i <= index; i += 1) tail += dd[T - 1 - i] - dar;
  return dar + tail / (alpha * T);
}

/** CDaR minimale par sous-gradient projeté (même problème convexe que le programme linéaire amont, sans solveur). */
export function minimumCdar(series, cap, { alpha = 0.05, iterations = 400 } = {}) {
  const n = series.length; const T = series[0].length;
  const cum = series.map((s) => { let c = 0; return Float64Array.from([0, ...s], (v) => { c += v; return c; }); });
  const tail = Math.max(1, Math.ceil(alpha * T));
  let w = new Array(n).fill(1 / n); let best = { value: Infinity, w };
  for (let k = 1; k <= iterations; k += 1) {
    let peak = -Infinity; let peakAt = 0; const dd = [];
    for (let t = 0; t <= T; t += 1) { let nav = 0; for (let i = 0; i < n; i += 1) nav += w[i] * cum[i][t]; if (nav > peak) { peak = nav; peakAt = t; } if (t) dd.push([peak - nav, peakAt, t]); }
    dd.sort((a, b) => b[0] - a[0]);
    const worst = dd.slice(0, tail); const value = arithmeticMean(worst.map((d) => d[0]));
    if (value < best.value) best = { value, w };
    const g = cum.map((c) => arithmeticMean(worst.map(([, p, t]) => c[p] - c[t])));
    const norm = Math.sqrt(sum(g.map((x) => x * x))) || 1;
    w = projectCappedSimplex(w.map((x, i) => x - 0.1 / Math.sqrt(k) * g[i] / norm), cap);
  }
  return best.w;
}
