/**
 * Méthodes issues des projets étudiés, portées pour l'étude de validation (aucune dépendance ajoutée).
 *
 *  - modèle linéaire sur Alpha158 + TopkDropout : Qlib (MIT, 8a16503), `contrib/model/linear.py`,
 *    `contrib/strategy/signal_strategy.py`, configuration `workflow_config_linear_Alpha158.yaml` ;
 *  - indice de turbulence et seuil au 90e centile : FinRL (MIT, f99a934), `calculate_turbulence`, `models.py` ;
 *  - variance minimale (PyPortfolioOpt) et CDaR minimale (Riskfolio-Lib) : `../quant/allocation.js`.
 *
 * Les paramètres sont fixés d'avance. Toute lecture à la date t n'utilise que des lignes ≤ t du panneau.
 */
import { computeAlpha158 } from './alpha158.js';
import { hierarchicalRiskParity } from '../portfolio.js';
import { ledoitWolfConstantCorrelation, minimumCdar, minimumVariance, sampleCovariance, solveSpd } from '../quant/allocation.js';

export const OSS_PARAMETERS = Object.freeze({
  linear: { horizon: 20, sample_every: 5, ridge: 0.1, top_k: 10, n_drop: 2, clip: 3 },
  turbulence: { lookback: 252, quantile: 0.9 },
  volatility_target: { lookback: 20, target: 0.15, band: 0.1 },
  allocation: { lookback: 252, max_weight: 0.1 },
});

const sum = (v) => { let s = 0; for (const x of v) s += x; return s; };
const avg = (v) => sum(v) / v.length;
const quantile = (values, q) => { const s = [...values].sort((a, b) => a - b); const k = (s.length - 1) * q; const f = Math.floor(k); return s[f] + (s[Math.min(s.length - 1, f + 1)] - s[f]) * (k - f); };

/** Panneau aligné sur le calendrier commun ; une clôture absente laisse un rendement `NaN`. */
export function buildPanel(bars) {
  const tickers = [...bars.keys()];
  const dates = [...new Set([...bars.values()].flatMap((rows) => rows.map((r) => r.date)))].sort();
  const at = new Map(dates.map((d, i) => [d, i]));
  const returns = tickers.map((t) => {
    const out = new Float64Array(dates.length).fill(NaN);
    const rows = bars.get(t);
    for (let i = 1; i < rows.length; i += 1) out[at.get(rows[i].date)] = rows[i].close / rows[i - 1].close - 1;
    return out;
  });
  return { tickers, dates, at, returns };
}

/** Rendements des `lookback` séances finissant à `t` ; titres ayant au moins 90 % des séances, trous à 0. */
function windowReturns(panel, t, lookback) {
  const from = t - lookback + 1;
  if (from < 1) return null;
  const index = []; const series = [];
  panel.returns.forEach((r, i) => {
    const w = Array.from(r.subarray(from, t + 1));
    if (w.filter(Number.isFinite).length < lookback * 0.9) return;
    index.push(i); series.push(w.map((v) => (Number.isFinite(v) ? v : 0)));
  });
  return index.length >= 2 ? { index, series } : null;
}

/** Turbulence du jour t : distance de Mahalanobis à l'année précédente (séance t exclue de l'estimation). */
export function turbulenceAt(panel, t, { lookback = OSS_PARAMETERS.turbulence.lookback } = {}) {
  const w = windowReturns(panel, t - 1, lookback);
  if (!w) return null;
  const keep = w.index.map((i, k) => [i, k]).filter(([i]) => Number.isFinite(panel.returns[i][t]));
  if (keep.length < 5 || keep.length < w.index.length * 0.8) return null;
  const { S } = sampleCovariance(keep.map(([, k]) => w.series[k]));
  const d = keep.map(([i, k]) => panel.returns[i][t] - avg(w.series[k]));
  // Régularisation minime : remplace la pseudo-inverse amont quand deux titres sont colinéaires.
  const ridge = 1e-6 * avg(S.map((row, i) => row[i])); S.forEach((row, i) => { row[i] += ridge; });
  const x = solveSpd(S, d);
  // Divisé par le nombre de titres : comparable quand la composition change (écart assumé avec FinRL).
  return x ? sum(d.map((v, i) => v * x[i])) / d.length : null;
}

/** Une règle mensuelle dont les poids viennent d'une fenêtre de rendements passée. */
function monthlyAllocation(panel, weigh, { lookback, max_weight: cap } = OSS_PARAMETERS.allocation) {
  return () => (context) => {
    const month = context.date.slice(0, 7);
    if (context.state.month === month) return undefined;
    context.state.month = month;
    const w = windowReturns(panel, panel.at.get(context.date), lookback);
    const weights = w && weigh(w.series, cap, w.index.map((i) => panel.tickers[i]));
    return weights ? { targets: Object.fromEntries(w.index.map((i, k) => [panel.tickers[i], weights[k]])) } : { targets: {} };
  };
}

/** Réduit l'exposition d'un panier équipondéré ; les poids ne sont refaits qu'au changement de mois ou d'exposition. */
function overlay(panel, exposureOf) {
  const weight = 1 / panel.tickers.length;
  return (split) => {
    const exposure = exposureOf(split);
    return (context) => {
      const month = context.date.slice(0, 7);
      const e = exposure(panel.at.get(context.date), context);
      if (context.state.month === month && e === context.state.exposure) return undefined;
      context.state.month = month; context.state.exposure = e;
      return { targets: e > 0 ? Object.fromEntries(panel.tickers.map((t) => [t, weight * e])) : {} };
    };
  };
}

/** Facteurs Alpha158 et cible de chaque titre, à leurs indices de calendrier. */
function linearDataset(bars, panel, horizon) {
  return panel.tickers.map((ticker) => {
    const rows = bars.get(ticker); const f = computeAlpha158(rows);
    return { names: f.names, columns: f.names.map((n) => f.columns[n]), row: new Map(rows.map((r, i) => [panel.at.get(r.date), i])), label: rows.map((r, i) => (rows[i + 1 + horizon] ? { value: rows[i + 1 + horizon].close / rows[i + 1].close - 1, end: panel.at.get(rows[i + 1 + horizon].date) } : null)) };
  });
}

/** Normalisation robuste (médiane, MAD) apprise sur la période d'apprentissage, bornée ; trou = 0, comme Qlib. */
function fitLinear(data, panel, trainEnd, P) {
  const samples = [];
  for (let t = 0; t <= trainEnd; t += P.sample_every) {
    const day = [];
    data.forEach((d, i) => { const k = d.row.get(t); const y = k === undefined ? null : d.label[k]; if (y && y.end <= trainEnd && k >= 60) day.push({ i, k, y: y.value }); });
    if (day.length < 5) continue;
    day.sort((a, b) => a.y - b.y).forEach((s, r) => samples.push({ i: s.i, k: s.k, y: ((r + 1) / day.length - 0.5) * 3.46 }));
  }
  const p = data[0].names.length;
  if (samples.length < p * 5) return null;
  const scale = Array.from({ length: p }, (_, j) => {
    const v = samples.map((s) => data[s.i].columns[j][s.k]).filter(Number.isFinite);
    if (!v.length) return null;
    const m = quantile(v, 0.5); const mad = quantile(v.map((x) => Math.abs(x - m)), 0.5) * 1.4826;
    return mad > 1e-12 ? [m, mad] : null;
  });
  const encode = (i, k) => Float64Array.from(scale, (s, j) => { const x = data[i].columns[j][k]; return s && Number.isFinite(x) ? Math.max(-P.clip, Math.min(P.clip, (x - s[0]) / s[1])) : 0; });
  const A = Array.from({ length: p }, () => new Float64Array(p)); const b = new Float64Array(p);
  for (const s of samples) { const x = encode(s.i, s.k); for (let a = 0; a < p; a += 1) { b[a] += x[a] * s.y; const xa = x[a]; const row = A[a]; for (let c = 0; c <= a; c += 1) row[c] += xa * x[c]; } }
  for (let a = 0; a < p; a += 1) { A[a][a] += P.ridge * samples.length; for (let c = 0; c < a; c += 1) A[c][a] = A[a][c]; }
  const beta = solveSpd(A, b);
  return beta && { samples: samples.length, score: (i, k) => { const x = encode(i, k); let s = 0; for (let j = 0; j < p; j += 1) s += beta[j] * x[j]; return s; } };
}

/** TopkDropout : garde le portefeuille, remplace au plus `drop` titres par période. */
export function topkDropout(scores, held, topK, drop) {
  const rank = (a, b) => scores.get(b) - scores.get(a) || a.localeCompare(b);
  const last = held.filter((t) => scores.has(t)).sort(rank);
  const today = [...scores.keys()].filter((t) => !last.includes(t)).sort(rank).slice(0, drop + topK - last.length);
  const worst = new Set([...last, ...today].sort(rank).slice(-drop));
  const kept = last.filter((t) => !worst.has(t));
  return [...kept, ...today.slice(0, topK - kept.length)];
}

function linearStrategy(bars, panel) {
  const P = OSS_PARAMETERS.linear; let data = null;
  return (split) => {
    data ??= linearDataset(bars, panel, P.horizon);
    const model = fitLinear(data, panel, panel.at.get(split.trainEnd), P);
    return (context) => {
      const month = context.date.slice(0, 7);
      if (!model || context.state.month === month) return undefined;
      context.state.month = month;
      const t = panel.at.get(context.date); const scores = new Map();
      data.forEach((d, i) => { const k = d.row.get(t); if (k >= 60) scores.set(panel.tickers[i], model.score(i, k)); });
      if (scores.size < P.top_k) return undefined;
      context.state.held = topkDropout(scores, context.state.held || [], P.top_k, P.n_drop);
      return { targets: Object.fromEntries(context.state.held.map((x) => [x, 1 / P.top_k])) };
    };
  };
}

/** Définitions candidates de l'étude. `role: 'protection'` : jugées sur le risque, pas sur le rendement. */
export function ossDefinitions(bars) {
  const panel = buildPanel(bars); const P = OSS_PARAMETERS;
  const cache = new Map();
  const turbulence = (t) => { if (!cache.has(t)) cache.set(t, turbulenceAt(panel, t)); return cache.get(t); };
  const allocation = { ...P.allocation, rebalance: 'monthly' };
  return {
    qlib_linear_top10: { parameters: { ...P.linear, features: 'alpha158', rebalance: 'monthly', origin: 'Qlib' }, build: linearStrategy(bars, panel) },
    turbulence_guard: { role: 'protection', parameters: { ...P.turbulence, origin: 'FinRL' },
      build: overlay(panel, (split) => {
        const past = []; for (let t = P.turbulence.lookback + 1; t <= panel.at.get(split.trainEnd); t += 1) { const v = turbulence(t); if (v !== null) past.push(v); }
        const threshold = past.length >= 100 ? quantile(past, P.turbulence.quantile) : null;
        // Mesure impossible : on reste dans l'état précédent plutôt que de supposer le calme.
        return (t, { state }) => { const v = turbulence(t); return threshold === null || v === null ? state.exposure ?? 0 : v > threshold ? 0 : 1; };
      }) },
    volatility_target: { role: 'protection', parameters: { ...P.volatility_target, origin: 'signal de volatilité validé par AEGIS' },
      build: overlay(panel, () => (t, { state }) => {
        const w = windowReturns(panel, t, P.volatility_target.lookback);
        if (!w) return state.exposure ?? 0;
        const basket = w.series[0].map((_, k) => avg(w.series.map((s) => s[k]))); const m = avg(basket);
        const vol = Math.sqrt(sum(basket.map((v) => (v - m) ** 2)) / (basket.length - 1) * 252);
        const wanted = vol > 0 ? Math.min(1, P.volatility_target.target / vol) : 0;
        return state.exposure !== undefined && Math.abs(wanted - state.exposure) < P.volatility_target.band ? state.exposure : wanted;
      }) },
    min_volatility: { role: 'protection', parameters: { ...allocation, covariance: 'ledoit_wolf_constant_correlation', origin: 'PyPortfolioOpt' },
      build: monthlyAllocation(panel, (s, cap) => { const c = ledoitWolfConstantCorrelation(s); return c && minimumVariance(c.covariance, cap); }) },
    hierarchical_risk_parity: { role: 'protection', parameters: { lookback: P.allocation.lookback, rebalance: 'monthly', origin: 'PyPortfolioOpt, Riskfolio-Lib' },
      build: monthlyAllocation(panel, (s, _, names) => hierarchicalRiskParity(new Map(names.map((t, i) => [t, s[i]])), names).weights) },
    min_cdar: { role: 'protection', parameters: { ...allocation, alpha: 0.05, origin: 'Riskfolio-Lib' }, build: monthlyAllocation(panel, (s, cap) => minimumCdar(s, cap)) },
  };
}
