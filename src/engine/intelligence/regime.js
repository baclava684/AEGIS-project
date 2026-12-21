/**
 * Détection du régime de marché — causale, à partir des seules barres ≤ `asOf`.
 *
 * Le marché est représenté par un panier équipondéré des titres les plus échangés de l'univers local (aucun indice
 * officiel n'est stocké). Trois votes indépendants (tendance, rendement à 63 séances, participation) et un filtre de
 * Markov à deux états de volatilité sont combinés ; l'incertitude mesure leur désaccord, pas une probabilité de gain.
 * Limite : l'univers contient les titres cotés aujourd'hui (biais du survivant, documenté).
 */
import { fitMarkovRegime } from '../quant/timeseries.js';
import { isUntrustedSource } from '../marketQuotes.js';

export const REGIME_VERSION = 'aegis-regime-1.0.0';
export const REGIME_PARAMS = Object.freeze({
  basket_size: 60, min_constituents: 5, min_sessions: 252, lookback: 756,
  trend_band: 0.02, return_band: 0.03, breadth_high: 0.6, breadth_low: 0.4,
  stress_drawdown: 0.15, stress_vol_percentile: 0.9, vol_high: 0.75, vol_low: 0.25,
  liquidity_low: 0.6, liquidity_high: 1.8,
});

const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const avg = (v) => v.reduce((a, b) => a + b, 0) / v.length;

/** Panier choisi sur la liquidité des 20 dernières séances connues à `asOf` (choix causal). */
export function loadBasket(db, asOf, { size = REGIME_PARAMS.basket_size, lookback = REGIME_PARAMS.lookback } = {}) {
  const recent = db.prepare('SELECT date, close, volume, source FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 20');
  const minDate = new Date(Date.parse(`${asOf}T00:00:00Z`) - 14 * 86_400_000).toISOString().slice(0, 10);
  const ranked = db.prepare('SELECT ticker FROM companies').all().map(({ ticker }) => {
    const rows = recent.all(ticker, asOf);
    if (rows.length < 20 || rows[0].date < minDate || isUntrustedSource(rows[0].source)) return null;
    return { ticker, turnover: median(rows.map((r) => (r.volume > 0 ? r.volume * r.close : 0))) };
  }).filter((r) => r && r.turnover > 0).sort((a, b) => b.turnover - a.turnover || a.ticker.localeCompare(b.ticker)).slice(0, size);
  const load = db.prepare('SELECT date, close, volume FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT ?');
  return new Map(ranked.map(({ ticker }) => [ticker, load.all(ticker, asOf, lookback + 1).reverse()]));
}

/** Indice équipondéré à partir des rendements présents (au moins la moitié du panier) ; rendements bornés à ±25 %. */
export function basketIndex(basket) {
  const byDate = new Map();
  for (const bars of basket.values()) {
    for (let i = 1; i < bars.length; i += 1) {
      const value = Math.max(-0.25, Math.min(0.25, bars[i].close / bars[i - 1].close - 1));
      if (!byDate.has(bars[i].date)) byDate.set(bars[i].date, []);
      byDate.get(bars[i].date).push(value);
    }
  }
  const need = Math.max(REGIME_PARAMS.min_constituents, basket.size / 2);
  let level = 100;
  return [...byDate].filter(([, values]) => values.length >= need).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, values]) => { const ret = avg(values); level *= 1 + ret; return { date, ret, level }; });
}

export function rollingVol(returns, window = 20) {
  const out = [];
  for (let i = window; i <= returns.length; i += 1) {
    const w = returns.slice(i - window, i);
    const m = avg(w);
    out.push(Math.sqrt(w.reduce((s, v) => s + (v - m) ** 2, 0) / (window - 1) * 252));
  }
  return out;
}

const percentile = (values, x) => values.filter((v) => v <= x).length / values.length;
const entropy = (p) => (p <= 0 || p >= 1 ? 0 : -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p)));

/** Classification pure sur un indice et une participation déjà calculés (testable sans base). */
export function classifyRegime({ index, breadth, liquidityRatio, markov = null }) {
  const P = REGIME_PARAMS;
  if (index.length < P.min_sessions) return { regime: 'undetermined', volatility_state: 'unknown', liquidity_state: 'unknown', uncertainty: null, metrics: { sessions: index.length }, votes: null };
  const levels = index.map((p) => p.level);
  const last = levels.at(-1);
  const trend = last / avg(levels.slice(-200)) - 1;
  const ret63 = last / levels.at(-64) - 1;
  const drawdown = 1 - last / Math.max(...levels.slice(-252));
  const vols = rollingVol(index.map((p) => p.ret));
  const vol = vols.at(-1);
  const volPct = percentile(vols, vol);
  const vote = (v, band) => (v > band ? 1 : v < -band ? -1 : 0);
  const votes = { trend: vote(trend, P.trend_band), return_63: vote(ret63, P.return_band), breadth: breadth === null ? 0 : breadth > P.breadth_high ? 1 : breadth < P.breadth_low ? -1 : 0 };
  const list = Object.values(votes);
  const sum = list.reduce((a, b) => a + b, 0);
  const stressed = drawdown >= P.stress_drawdown && volPct >= P.stress_vol_percentile;
  const regime = stressed ? 'stress' : sum >= 2 ? 'bullish' : sum <= -2 ? 'bearish' : 'sideways';
  const target = regime === 'bullish' ? 1 : regime === 'sideways' ? 0 : -1;
  const agreement = list.filter((v) => v === target).length / list.length;
  const pHigh = markov?.p_high ?? null;
  const uncertainty = 0.6 * (1 - agreement) + 0.4 * (pHigh === null ? 1 : entropy(pHigh));
  return {
    regime,
    volatility_state: volPct >= P.vol_high ? 'high' : volPct <= P.vol_low ? 'low' : 'normal',
    liquidity_state: liquidityRatio === null ? 'unknown' : liquidityRatio < P.liquidity_low || liquidityRatio > P.liquidity_high ? 'unusual' : 'normal',
    uncertainty: Number(uncertainty.toFixed(4)),
    votes,
    metrics: { sessions: index.length, trend_vs_ma200: trend, return_63: ret63, drawdown, volatility_20: vol, volatility_percentile: volPct, breadth_above_ma200: breadth, liquidity_ratio: liquidityRatio, markov_p_high_volatility: pHigh, markov_high_volatility_annual: markov?.high_vol ?? null, markov_converged: markov?.converged ?? null },
  };
}

function breadthOf(basket) {
  let above = 0; let n = 0;
  for (const bars of basket.values()) {
    if (bars.length < 200) continue;
    n += 1;
    if (bars.at(-1).close > avg(bars.slice(-200).map((b) => b.close))) above += 1;
  }
  return n >= REGIME_PARAMS.min_constituents ? above / n : null;
}

function liquidityOf(basket) {
  const ratios = [];
  for (const bars of basket.values()) {
    const t = bars.slice(-65).map((b) => (b.volume > 0 ? b.volume * b.close : 0));
    const base = t.length >= 65 ? median(t.slice(0, 60)) : null;
    if (base > 0) ratios.push(median(t.slice(-5)) / base);
  }
  return ratios.length >= REGIME_PARAMS.min_constituents ? median(ratios) : null;
}

export function detectRegime(db, asOf, { basket = loadBasket(db, asOf), withMarkov = true } = {}) {
  const index = basketIndex(basket);
  let markov = null;
  if (withMarkov && index.length >= REGIME_PARAMS.min_sessions) {
    try {
      const fit = fitMarkovRegime(index.map((p) => p.ret), 2, true);
      const p = fit.current_regime === 1 ? fit.current_regime_probability : 1 - fit.current_regime_probability;
      // Deux états de volatilité quasi identiques n'informent pas : le filtre est alors ignoré (incertitude maximale).
      if (Number.isFinite(p) && fit.regime_vols[1] > fit.regime_vols[0] * 1.15) markov = { p_high: p, high_vol: fit.regime_vols[1] * Math.sqrt(252), converged: fit.converged };
    } catch { markov = null; }
  }
  const out = classifyRegime({ index, breadth: breadthOf(basket), liquidityRatio: liquidityOf(basket), markov });
  return {
    as_of: index.at(-1)?.date ?? asOf, engine_version: REGIME_VERSION, ...out,
    basket: { size: basket.size, tickers: [...basket.keys()] },
    index,
  };
}
