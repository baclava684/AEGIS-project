/**
 * Les douze modules d'analyse AEGIS. Chacun lit `ctx` (préparé par `engine.js`) et respecte `contract.js`.
 *
 * Aucun signal directionnel n'a démontré d'avantage hors échantillon sur ces données (ADR-013, ADR-019) :
 * la confiance d'un vote est donc plafonnée par UNVALIDATED_CONFIDENCE tant qu'une validation ne le relève pas.
 */
import { ModuleRegistry, evidence, unavailable } from './contract.js';
import { macd, rsi, sma } from '../indicators.js';
import { adfTest } from '../quant/timeseries.js';
import { historicalCvar, historicalVar } from '../quant/risk.js';
import { arithmeticMean, autocorrelation, ewmaVariance, median } from '../statistics.js';
import { sameYearBefore } from '../yearBefore.js';
import { annualVolatilityPct, correlation } from '../../risk/marketFacts.js';

export const UNVALIDATED_CONFIDENCE = 0.4;
const VERSION = '1.0.0';
const clamp = (v, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const barsReady = (ctx, n) => (ctx.bars.length < n ? unavailable('insufficient_history', { metrics: { sessions: ctx.bars.length, required: n } }) : null);
const price = (ctx, id, value, unit, kind = 'derived') => evidence(id, value, { unit, kind, source: ctx.bars.at(-1).source, observed_at: ctx.bars.at(-1).date });

const technical = {
  id: 'technical', version: VERSION, role: 'directional', weight: 0.25,
  analyse(ctx) {
    const missing = barsReady(ctx, 210); if (missing) return missing;
    const closes = ctx.bars.map((b) => b.close);
    const last = closes.at(-1);
    const ma50 = sma(closes, 50).at(-1);
    const ma200 = sma(closes, 200).at(-1);
    const m = macd(closes).at(-1);
    const r = rsi(closes).at(-1);
    const score = clamp(0.4 * clamp((last / ma200 - 1) / 0.1) + 0.35 * clamp((ma50 / ma200 - 1) / 0.05) + 0.25 * clamp(m.histogram / last / 0.005));
    return {
      status: 'ok', score, confidence: UNVALIDATED_CONFIDENCE * Math.abs(score) ** 0.5,
      metrics: { ma50, ma200, rsi14: r, macd_histogram: m.histogram },
      evidence: [price(ctx, 'price_vs_ma200', (last / ma200 - 1) * 100, '%'), price(ctx, 'ma50_vs_ma200', (ma50 / ma200 - 1) * 100, '%'), price(ctx, 'rsi14', r, null)],
      warnings: r >= 75 ? ['overbought'] : r <= 25 ? ['oversold'] : [],
    };
  },
};

const quantitative = {
  id: 'quantitative', version: VERSION, role: 'directional', weight: 0.3,
  analyse(ctx) {
    const row = ctx.crossSection?.ranks.get(ctx.ticker);
    if (!row) return unavailable(ctx.crossSection ? 'insufficient_history' : 'universe_too_small');
    const score = clamp(0.7 * (2 * row.momentum - 1) + 0.3 * (2 * row.low_volatility - 1));
    const src = { source: 'derived:cross_section', observed_at: ctx.asOf };
    return {
      status: 'ok', score, confidence: UNVALIDATED_CONFIDENCE,
      metrics: { momentum_12_1: row.momentum_value, momentum_percentile: row.momentum, low_volatility_percentile: row.low_volatility, universe: ctx.crossSection.size },
      evidence: [evidence('momentum_12_1', row.momentum_value * 100, { ...src, unit: '%' }), evidence('momentum_percentile', row.momentum * 100, { ...src, unit: 'percentile' }), evidence('low_volatility_percentile', row.low_volatility * 100, { ...src, unit: 'percentile' })],
      warnings: ['survivorship_bias'],
    };
  },
};

const fundamental = {
  id: 'fundamental', version: '1.1.0', role: 'directional', weight: 0.25,
  analyse(ctx) {
    const [latest] = ctx.earnings;
    if (!latest) return unavailable('no_fundamentals');
    const previous = sameYearBefore(latest, ctx.earnings, ctx.currency);
    const age = daysBetween(latest.date_publication, ctx.asOf);
    const parts = [];
    const ev = [];
    const src = { source: latest.source, observed_at: latest.date_publication };
    if (previous && latest.revenue > 0 && previous.revenue > 0) {
      const growth = latest.revenue / previous.revenue - 1;
      parts.push(clamp(growth / 0.15)); ev.push(evidence('revenue_growth', growth * 100, { ...src, unit: '%' }));
    }
    if (previous && Number.isFinite(latest.ebit_margin_pct) && Number.isFinite(previous.ebit_margin_pct)) {
      const delta = latest.ebit_margin_pct - previous.ebit_margin_pct;
      parts.push(clamp(delta / 4)); ev.push(evidence('ebit_margin_change', delta, { ...src, unit: 'pt' }));
    }
    if (Number.isFinite(latest.eps) && Number.isFinite(latest.eps_est) && latest.eps_est !== 0) {
      const surprise = (latest.eps - latest.eps_est) / Math.abs(latest.eps_est);
      parts.push(clamp(surprise / 0.1)); ev.push(evidence('eps_surprise', surprise * 100, { ...src, unit: '%' }));
    }
    if (!parts.length) return unavailable('fundamentals_not_comparable', { evidence: ev });
    if (age > 400) return { status: 'stale', metrics: { age_days: age }, evidence: ev, warnings: ['stale_fundamentals'] };
    return { status: 'ok', score: arithmeticMean(parts), confidence: UNVALIDATED_CONFIDENCE * Math.min(1, parts.length / 3), metrics: { age_days: age, components: parts.length }, evidence: ev, warnings: [] };
  },
};

const news = {
  id: 'news', version: '1.1.0', role: 'context',
  analyse(ctx) {
    // What the company itself published through the regulator counts as news of it. Its tone does not: a company speaks well of itself, so the sentiment module leaves it out.
    const all = [...ctx.news, ...(ctx.releases ?? [])].sort((a, b) => b.date.slice(0, 10).localeCompare(a.date.slice(0, 10)));
    if (!all.length) return unavailable('no_recent_news');
    const counts = { fort: 0, moyen: 0, faible: 0 };
    for (const n of ctx.news) counts[n.impact] += 1;
    const latest = all[0];
    return {
      status: 'ok',
      metrics: { items_30d: all.length, high_impact: counts.fort, sources: new Set(all.map((n) => n.source)).size, regulatory: ctx.news.filter((n) => n.regulation).length + (ctx.releases?.length ?? 0) },
      evidence: all.slice(0, 5).map((n) => evidence('headline', n.title, { source: n.source, observed_at: n.date.slice(0, 10), kind: 'observed' })),
      warnings: daysBetween(latest.date.slice(0, 10), ctx.asOf) > 7 ? ['news_not_recent'] : [],
    };
  },
};

const sentiment = {
  id: 'sentiment', version: VERSION, role: 'directional', weight: 0.2,
  analyse(ctx) {
    // Un ton nul peut signifier « neutre » ou « non mesuré » (GDELT) : seuls les titres au ton mesuré comptent.
    const scored = ctx.news.filter((n) => Number.isFinite(n.sentiment) && n.sentiment !== 0);
    if (scored.length < 3) return unavailable('sentiment_sample_too_small', { metrics: { scored: scored.length, required: 3 } });
    const score = clamp(arithmeticMean(scored.map((n) => n.sentiment)));
    return {
      status: 'ok', score, confidence: UNVALIDATED_CONFIDENCE * Math.min(1, scored.length / 10),
      metrics: { scored: scored.length, unscored: ctx.news.length - scored.length },
      evidence: [evidence('mean_headline_tone', score, { source: 'derived:news_lexicon', observed_at: ctx.asOf, kind: 'estimated' })],
      warnings: ['lexical_heuristic'],
    };
  },
};

const macro = {
  id: 'macro', version: VERSION, role: 'context',
  analyse(ctx) {
    const at = (id) => ctx.macro.get(id) || null;
    const ten = at('ecb_yc_10y'); const two = at('ecb_yc_2y'); const dfr = at('ecb_dfr'); const cpi = at('eurostat_hicp_ea'); const cli = at('oecd_cli_g7');
    const rows = [['yield_10y', ten], ['yield_2y', two], ['deposit_rate', dfr], ['inflation_ea', cpi], ['leading_indicator_g7', cli]].filter(([, r]) => r);
    if (!rows.length) return unavailable('no_macro_series');
    return {
      status: 'ok',
      metrics: { slope_10y_2y: ten && two ? ten.value - two.value : null, real_deposit_rate: dfr && cpi ? dfr.value - cpi.value : null, leading_indicator_change_6m: cli?.previous != null ? cli.value - cli.previous : null },
      evidence: rows.map(([id, r]) => evidence(id, r.value, { unit: r.unit, source: r.provider, observed_at: r.period_date, kind: 'observed' })),
      warnings: rows.length < 5 ? ['macro_incomplete'] : [],
    };
  },
};

const volatility = {
  id: 'volatility', version: VERSION, role: 'context',
  analyse(ctx) {
    const missing = barsReady(ctx, 120); if (missing) return missing;
    const values = ctx.returns.map((r) => r.value);
    const current = annualVolatilityPct(ctx.returns, 20) ?? annualVolatilityPct(ctx.returns, 40);
    const history = [];
    for (let i = 40; i <= ctx.returns.length; i += 5) history.push(annualVolatilityPct(ctx.returns.slice(0, i), 40));
    const vol60 = annualVolatilityPct(ctx.returns);
    const ewma = Math.sqrt(ewmaVariance(values.slice(-250)) * 252) * 100;
    return {
      status: 'ok',
      metrics: { annual_volatility_20: current, annual_volatility_60: vol60, ewma_volatility: ewma, percentile: history.filter((v) => v <= annualVolatilityPct(ctx.returns, 40)).length / history.length, var_95_1d: historicalVar(values.slice(-500)), cvar_95_1d: historicalCvar(values.slice(-500)) },
      evidence: [price(ctx, 'annual_volatility_60', vol60, '%'), price(ctx, 'ewma_volatility', ewma, '%', 'estimated')],
      warnings: vol60 > 60 ? ['high_volatility'] : [],
    };
  },
};

const correlationModule = {
  id: 'correlation', version: VERSION, role: 'context',
  analyse(ctx) {
    if (!ctx.marketReturns.length) return unavailable('no_market_proxy');
    const own = ctx.returns.slice(-252);
    const rho = correlation(own, ctx.marketReturns);
    if (rho === null) return unavailable('insufficient_overlap');
    const market = new Map(ctx.marketReturns.map((r) => [r.date, r.value]));
    const pairs = own.filter((r) => market.has(r.date)).map((r) => [r.value, market.get(r.date)]);
    const sd = (v) => { const m = arithmeticMean(v); return Math.sqrt(arithmeticMean(v.map((x) => (x - m) ** 2))); };
    const beta = rho * sd(pairs.map((p) => p[0])) / sd(pairs.map((p) => p[1]));
    const held = ctx.held.map((h) => ({ ticker: h.ticker, value: correlation(own, h.returns) })).filter((h) => h.value !== null).sort((a, b) => b.value - a.value);
    return {
      status: 'ok', metrics: { market_correlation: rho, market_beta: beta, observations: pairs.length, closest_holding: held[0]?.ticker ?? null, closest_holding_correlation: held[0]?.value ?? null },
      evidence: [price(ctx, 'market_beta', beta, null, 'estimated'), price(ctx, 'market_correlation', rho, null)], warnings: [],
    };
  },
};

/** Écart achat-vente estimé (Corwin-Schultz 2012) à partir des plus hauts et plus bas ; `null` si inestimable. */
export function corwinSchultzSpread(bars) {
  const k = 3 - 2 * Math.SQRT2;
  const values = [];
  for (let i = 1; i < bars.length; i += 1) {
    const a = bars[i - 1]; const b = bars[i];
    if (!(a.low > 0 && b.low > 0 && a.high >= a.low && b.high >= b.low)) continue;
    const beta = Math.log(a.high / a.low) ** 2 + Math.log(b.high / b.low) ** 2;
    const gamma = Math.log(Math.max(a.high, b.high) / Math.min(a.low, b.low)) ** 2;
    const alpha = (Math.sqrt(2 * beta) - Math.sqrt(beta)) / k - Math.sqrt(gamma / k);
    values.push(Math.max(0, 2 * (Math.exp(alpha) - 1) / (1 + Math.exp(alpha))));
  }
  return values.length >= 15 ? arithmeticMean(values) : null;
}

const liquidity = {
  id: 'liquidity', version: '1.1.0', role: 'context',
  analyse(ctx) {
    const missing = barsReady(ctx, 60); if (missing) return missing;
    const recent = ctx.bars.slice(-60);
    const turnover = median(recent.map((b) => (b.volume > 0 ? b.volume * b.close : 0)));
    const zero = recent.filter((b) => !(b.volume > 0)).length / recent.length;
    const spread = corwinSchultzSpread(recent);
    const amihud = [];
    for (let i = 1; i < recent.length; i += 1) if (recent[i].volume > 0) amihud.push(Math.abs(recent[i].close / recent[i - 1].close - 1) / (recent[i].volume * recent[i].close) * 1e6);
    return {
      status: 'ok',
      metrics: { median_turnover: turnover, zero_volume_share: zero, estimated_spread_bps: spread === null ? null : spread * 10_000, amihud_per_million: amihud.length ? arithmeticMean(amihud) : null },
      evidence: [price(ctx, 'median_turnover', turnover, ctx.currency), price(ctx, 'estimated_spread_bps', spread === null ? null : spread * 10_000, 'bps', 'estimated')],
      warnings: turnover < 250_000 || zero > 0.1 ? ['illiquid'] : [],
    };
  },
};

const regime = {
  id: 'market_regime', version: VERSION, role: 'context',
  analyse(ctx) {
    const r = ctx.regime;
    if (!r || r.regime === 'undetermined') return unavailable('regime_undetermined');
    return {
      status: 'ok', metrics: { regime: r.regime, volatility_state: r.volatility_state, liquidity_state: r.liquidity_state, uncertainty: r.uncertainty },
      evidence: [evidence('market_regime', r.regime, { source: `derived:${r.engine_version}`, observed_at: r.as_of, kind: 'estimated' })],
      warnings: r.regime === 'stress' ? ['stress_regime'] : r.liquidity_state === 'unusual' ? ['unusual_liquidity'] : [],
    };
  },
};

const statistical = {
  id: 'statistical', version: VERSION, role: 'context',
  analyse(ctx) {
    const missing = barsReady(ctx, 252); if (missing) return missing;
    const r = ctx.returns.slice(-252).map((x) => x.value);
    const m = arithmeticMean(r);
    const s = Math.sqrt(r.reduce((a, v) => a + (v - m) ** 2, 0) / (r.length - 1));
    if (!(s > 0)) return unavailable('no_price_variation');
    const kurt = arithmeticMean(r.map((v) => ((v - m) / s) ** 4)) - 3;
    let adf = null;
    try { adf = adfTest(ctx.bars.slice(-252).map((b) => Math.log(b.close)), 0.05, { maxlag: 5 }); } catch { adf = null; }
    const tMean = m / (s / Math.sqrt(r.length));
    return {
      status: 'ok', metrics: { mean_return_t_stat: tMean, autocorrelation_1: autocorrelation(r, 1), excess_kurtosis: kurt, price_unit_root_p_value: adf?.p_value ?? null, extreme_sessions: r.filter((v) => Math.abs(v - m) > 4 * s).length },
      evidence: [price(ctx, 'mean_return_t_stat', tMean, null), price(ctx, 'excess_kurtosis', kurt, null)],
      warnings: kurt > 10 ? ['fat_tails'] : [],
    };
  },
};

const uncertainty = {
  id: 'model_uncertainty', version: VERSION, role: 'context',
  analyse(ctx) {
    const v = ctx.validation;
    if (!v) return unavailable('no_model_validation');
    const skill = v.brier_skill_score;
    const src = { source: `model_validation_runs:${v.id}`, observed_at: v.created.slice(0, 10) };
    return {
      status: 'ok',
      metrics: { brier_skill_score: skill, coverage_p10_p90: v.coverage_p10_p90, replayed_forecasts: v.n, skill_demonstrated: Number.isFinite(skill) && skill >= ctx.policy.min_forecast_skill, forecast_available: Boolean(ctx.forecast) },
      evidence: [evidence('brier_skill_score', skill, src), evidence('coverage_p10_p90', v.coverage_p10_p90 * 100, { ...src, unit: '%' })],
      warnings: !(skill >= ctx.policy.min_forecast_skill) ? ['skill_not_demonstrated'] : [],
    };
  },
};

export function createDefaultRegistry() {
  const registry = new ModuleRegistry();
  for (const m of [technical, quantitative, fundamental, macro, news, sentiment, volatility, correlationModule, liquidity, regime, statistical, uncertainty]) registry.register(m);
  return registry;
}

