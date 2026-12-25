import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { corwinSchultzSpread, createDefaultRegistry } from '../src/engine/intelligence/modules.js';
import { runModule } from '../src/engine/intelligence/contract.js';
import { basketIndex, classifyRegime, detectRegime, loadBasket } from '../src/engine/intelligence/regime.js';
import { computeIntelligence } from '../src/engine/intelligence/engine.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/**
 * Worked out apart in Python with pandas and statsmodels, from the definitions: the twelve modules, the state of the market and the mix of the votes gave the same figures on 96 stocks. A small
 * market is kept here; its prices are drawn again, the same ones.
 */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/decision-reference.json', import.meta.url), 'utf8'));
const NOW = new Date('2026-12-04T20:00:00Z');

function drawMarket(db) {
  const next = mulberry32(271); const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const days = sessions(330, '2026-12-04'); const market = days.map((_, i) => (i > 200 && i < 260 ? 0.018 : 0.007) * normal() + 0.0004);
  db.exec('BEGIN');
  for (let s = 0; s < 24; s += 1) {
    const ticker = `S${String(s).padStart(2, '0')}.PA`; addCompany(db, ticker);
    let close = 8 + next() * 120; const beta = 0.4 + next(); const noise = 0.004 + next() * 0.015; const drift = (next() - 0.5) * 0.002; const size = 1000 + next() * 90_000;
    days.forEach((date, i) => {
      close *= 1 + drift + beta * market[i] + noise * normal();
      const quiet = s === 5 && next() < 0.2; const [up, down] = [next() * 0.01, next() * 0.01];
      if (s === 22 && i < 100) return; // too short a history for most of the modules
      addBar(db, ticker, date, { close: Number(close.toFixed(3)), high: Number((close * (1 + up)).toFixed(3)), low: Number((close * (1 - down)).toFixed(3)), volume: quiet ? 0 : Math.round(size * (0.5 + next())), source: s === 23 ? 'seed:demo' : 'fixture:cours' });
    });
  }
  const news = db.prepare("INSERT INTO news (id, date, title, source, summary, sentiment, tickers_json, sectors_json, impact, regulation, created, updated) VALUES (?, ?, 'x', ?, '', ?, ?, '[]', ?, 0, 'x', 'x')");
  for (let i = 0; i < 60; i += 1) news.run(`n${i}`, new Date(Date.parse('2026-12-04T09:00:00Z') - i * 0.8 * 86_400_000).toISOString(), i % 9 === 4 ? 'seed:demo' : `wire-${i % 4}`, i % 5 === 0 ? 0 : Number((next() * 1.6 - 0.6).toFixed(2)), JSON.stringify(i % 3 === 0 ? ['S00.PA', 'S03.PA'] : i % 13 === 1 ? ['S05.PA'] : ['S03.PA']), ['fort', 'moyen', 'faible'][i % 3]);
  const macro = db.prepare("INSERT INTO macro_observations (id, series_id, provider, label, unit, frequency, period, period_date, value, source_url, licence, retrieved_at, created, updated) VALUES (?, ?, ?, 'x', '%', 'M', ?, ?, ?, 'x', 'x', 'x', 'x', 'x')");
  for (const id of ['ecb_yc_10y', 'ecb_yc_2y', 'ecb_dfr', 'eurostat_hicp_ea', 'oecd_cli_g7']) for (let m = 1; m <= 12; m += 1) macro.run(`${id}_${m}`, id, id.split('_')[0], `2026-${String(m).padStart(2, '0')}`, `2026-${String(m).padStart(2, '0')}-28`, Number((next() * 4).toFixed(2)));
  db.exec('COMMIT');
}

/** Where the application gives each figure of the reference. */
const READ = {
  'technical score': (m) => m.technical.score, 'technical confidence': (m) => m.technical.confidence, rsi: (m) => m.technical.metrics.rsi14, macd: (m) => m.technical.metrics.macd_histogram,
  'quantitative score': (m) => m.quantitative.score, momentum: (m) => m.quantitative.metrics.momentum_12_1,
  vol20: (m) => m.volatility.metrics.annual_volatility_20, vol60: (m) => m.volatility.metrics.annual_volatility_60, ewma: (m) => m.volatility.metrics.ewma_volatility, 'vol percentile': (m) => m.volatility.metrics.percentile, VaR: (m) => m.volatility.metrics.var_95_1d, CVaR: (m) => m.volatility.metrics.cvar_95_1d,
  beta: (m) => m.correlation.metrics.market_beta, correlation: (m) => m.correlation.metrics.market_correlation, pairs: (m) => m.correlation.metrics.observations,
  turnover: (m) => m.liquidity.metrics.median_turnover, 'zero volume': (m) => m.liquidity.metrics.zero_volume_share, Amihud: (m) => m.liquidity.metrics.amihud_per_million, spread: (m) => m.liquidity.metrics.estimated_spread_bps,
  't of the mean': (m) => m.statistical.metrics.mean_return_t_stat, kurtosis: (m) => m.statistical.metrics.excess_kurtosis, autocorrelation: (m) => m.statistical.metrics.autocorrelation_1, extremes: (m) => m.statistical.metrics.extreme_sessions, 'unit root p': (m) => m.statistical.metrics.price_unit_root_p_value,
  slope: (m) => m.macro.metrics.slope_10y_2y, 'real rate': (m) => m.macro.metrics.real_deposit_rate, 'leading 6m': (m) => m.macro.metrics.leading_indicator_change_6m,
  'news items': (m) => m.news.metrics.items_30d ?? null, 'sentiment score': (m) => m.sentiment.score, 'sentiment confidence': (m) => m.sentiment.confidence,
  score: (_, d) => d.score, contradiction: (_, d) => d.contradiction, coverage: (_, d) => d.coverage, uncertainty: (_, d) => d.uncertainty,
};
const near = (seen, expected, label, limit = 2e-6) => (typeof expected === 'number' ? assert.ok(Math.abs(seen - expected) <= limit * Math.max(1, Math.abs(expected)), `${label}: ${seen}, expected ${expected}`) : assert.equal(seen, expected, label));

test('The twelve modules, the votes and the state of the market: the figures of the reference', (t) => {
  const db = freshDb(); t.after(() => db.close()); drawMarket(db);
  const { as_of, regime, decisions, cross_section } = computeIntelligence(db, { tickers: Object.keys(REFERENCE.stocks), now: NOW });
  assert.deepEqual([as_of, cross_section.size, regime.regime, regime.basket.size], ['2026-12-04', 22, REFERENCE.regime.regime, 23], 'the demonstration stock is in no basket, the short history in no ranking');
  for (const [name, expected] of Object.entries(REFERENCE.regime.metrics)) near(regime.metrics[name], expected, name, 1e-9);
  for (const d of decisions) {
    const m = Object.fromEntries(d.modules.map((x) => [x.id, x])); const expected = REFERENCE.stocks[d.ticker];
    for (const [name, value] of Object.entries(expected)) near(READ[name](m, d), value, `${d.ticker} ${name}`, name === 'uncertainty' ? 1.01e-4 : 2e-6);
  }
});

const modules = new Map(createDefaultRegistry().list().map((m) => [m.id, m]));
const run = (id, ctx) => runModule(modules.get(id), { asOf: '2026-12-04', currency: 'EUR', bars: [], returns: [], earnings: [], news: [], marketReturns: [], held: [], ...ctx });
const close = (seen, expected, label) => assert.ok(Math.abs(seen - expected) < 1e-7, `${label ?? ''} ${seen}, expected ${expected}`);
const accounts = (o = {}) => ({ period: 'FY2025', date_publication: '2026-03-01', revenue: 1090, ebit_margin_pct: 12, eps: 2.1, eps_est: 2, source: 'esef:x', ...o });
const before = (o = {}) => accounts({ period: 'FY2024', date_publication: '2025-03-01', revenue: 1000, ebit_margin_pct: 10, eps: 1, eps_est: null, ...o });

test('Accounts: growth, margin and surprise count for a third each, and each one only when it can be compared', () => {
  // +9 % of 15 % → 0.6; +2 points of 4 → 0.5; +5 % of 10 % → 0.5.
  const all = run('fundamental', { earnings: [accounts(), before()] });
  close(all.score, (0.6 + 0.5 + 0.5) / 3); close(all.confidence, 0.4); assert.deepEqual([all.metrics.components, all.metrics.age_days], [3, 278]);
  assert.deepEqual(all.evidence.map((e) => [e.id, e.value, e.unit]), [['revenue_growth', 9, '%'], ['ebit_margin_change', 2, 'pt'], ['eps_surprise', 5, '%']]);
  const alone = run('fundamental', { earnings: [accounts()] });
  close(alone.score, 0.5); close(alone.confidence, 0.4 / 3);
  const loss = run('fundamental', { earnings: [accounts({ eps: -3, eps_est: -2 })] });
  assert.equal(loss.score, -1, 'a loss larger than expected is a bad surprise');
  close(run('fundamental', { earnings: [accounts({ eps: null }), before({ revenue: 0 })] }).score, 0.5);
  close(run('fundamental', { earnings: [accounts({ eps_est: 0 }), before({ ebit_margin_pct: null })] }).score, 0.6);
  assert.deepEqual([run('fundamental', {}).warnings, run('fundamental', { earnings: [accounts({ eps: null })] }).warnings], [['no_fundamentals'], ['fundamentals_not_comparable']]);
  const aged = (date_publication) => run('fundamental', { earnings: [accounts({ date_publication })] });
  assert.deepEqual([aged('2025-10-30').status, aged('2025-10-30').metrics.age_days, aged('2025-10-29').status, aged('2025-10-29').score], ['ok', 400, 'stale', null]);
});

test('News: three titles whose tone was measured are needed, ten give full confidence, and old ones are said to be old', () => {
  const title = (sentiment, o = {}) => ({ date: '2026-12-03T09:00:00Z', title: 'x', source: 'a', sentiment, impact: 'fort', regulation: 0, ...o });
  const tones = (...list) => run('sentiment', { news: list.map((v) => title(v)) });
  assert.deepEqual([tones(0.5, 0.5, 0, null).status, tones(0.5, 0.5, 0, null).metrics.scored], ['unavailable', 2], 'a tone of zero can mean that it was not measured');
  const three = tones(0.5, -0.2, 0.3, 0); close(three.score, 0.2); close(three.confidence, 0.12); assert.deepEqual([three.metrics.scored, three.metrics.unscored], [3, 1]);
  close(tones(...Array(10).fill(0.4)).confidence, 0.4); close(tones(...Array(20).fill(0.4)).confidence, 0.4);
  assert.equal(tones(3, 2, 2).score, 1);
  const news = run('news', { news: [title(0), title(0, { source: 'b', impact: 'moyen', regulation: 1 }), title(0, { impact: 'faible' })] });
  assert.deepEqual([news.metrics, news.warnings], [{ items_30d: 3, high_impact: 1, sources: 2, regulatory: 1 }, []]);
  const last = (date) => run('news', { news: [title(0, { date })] }).warnings;
  assert.deepEqual([last('2026-11-27T09:00:00Z'), last('2026-11-26T09:00:00Z')], [[], ['news_not_recent']]);
  assert.equal(run('news', { news: Array(9).fill(title(0)) }).evidence.length, 5);
});

test('Warnings start exactly at their limit', () => {
  const regime = (o) => run('market_regime', { regime: { regime: 'bullish', volatility_state: 'normal', liquidity_state: 'normal', uncertainty: 0.2, engine_version: 'v', as_of: '2026-12-04', ...o } });
  assert.deepEqual([regime({}).warnings, regime({ liquidity_state: 'unusual' }).warnings, regime({ regime: 'stress', liquidity_state: 'unusual' }).warnings], [[], ['unusual_liquidity'], ['stress_regime']]);
  assert.deepEqual([regime({ regime: 'undetermined' }).status, run('market_regime', { regime: null }).status], ['unavailable', 'unavailable']);
  const skill = (brier_skill_score) => run('model_uncertainty', { validation: { id: 'v', created: '2026-12-01T00:00:00Z', n: 9, brier_skill_score, coverage_p10_p90: 0.8 }, policy: { min_forecast_skill: 0.01 }, forecast: null });
  assert.deepEqual([skill(0.01).metrics.skill_demonstrated, skill(0.01).warnings, skill(0.0099).metrics.skill_demonstrated, skill(0.0099).warnings, skill(null).metrics.skill_demonstrated], [true, [], false, ['skill_not_demonstrated'], false]);
  const bars = (volume, n = 60) => Array.from({ length: n }, (_, i) => ({ date: `d${i}`, open: 10, high: 10, low: 10, close: 10, volume: volume(i), source: 'x' }));
  const liquid = (volume, n) => run('liquidity', { bars: bars(volume, n) });
  assert.deepEqual([liquid(() => 25_000).warnings, liquid(() => 24_999).warnings, liquid((i) => (i < 6 ? 0 : 90_000)).warnings, liquid((i) => (i < 7 ? 0 : 90_000)).warnings, liquid(() => 1, 59).status], [[], ['illiquid'], [], ['illiquid'], 'unavailable']);
  assert.deepEqual([liquid(() => 25_000).metrics.estimated_spread_bps, liquid(() => 0).metrics.amihud_per_million], [0, null]);
  assert.equal(corwinSchultzSpread(bars(() => 1, 15)), null, 'fourteen pairs of days are not enough'); assert.equal(corwinSchultzSpread(bars(() => 1, 16)), 0);
  for (const [id, n] of [['technical', 210], ['volatility', 120], ['statistical', 252]]) assert.deepEqual([run(id, { bars: bars(() => 1, n - 1) }).warnings, run(id, { bars: bars(() => 1, n - 1) }).metrics.required], [['insufficient_history'], n]);
});

/** An index that ends exactly where it is asked: 251 quiet days at 100, then the last level. */
const flat = (last, n = 252) => Array.from({ length: n }, (_, i) => ({ date: `d${i}`, ret: i === n - 1 ? last / 100 - 1 : 0, level: i === n - 1 ? last : 100 }));

test('State of the market: three votes, two of which decide, and limits that are not included', () => {
  const state = (last, breadth, o = {}) => classifyRegime({ index: flat(last), breadth, liquidityRatio: 1, ...o });
  assert.deepEqual(state(104, 0.61).votes, { trend: 1, return_63: 1, breadth: 1 }); assert.deepEqual(state(96, 0.39).votes, { trend: -1, return_63: -1, breadth: -1 });
  assert.deepEqual([0.6, 0.4, null].map((b) => state(100, b).votes.breadth), [0, 0, 0]);
  assert.deepEqual([state(102.5, 0.5).votes, state(97.5, 0.5).votes].map((v) => [v.trend, v.return_63]), [[1, 0], [-1, 0]], '2 % for the trend, 3 % for the three months');
  assert.deepEqual([state(104, 0.5).regime, state(102.5, 0.7).regime, state(102.5, 0.5).regime, state(96, 0.5).regime, state(96, 0.7).regime], ['bullish', 'bullish', 'sideways', 'bearish', 'sideways']);
  assert.deepEqual([state(86, 0.5).regime, state(85, 0.5).regime], ['bearish', 'stress'], 'a fall of 15 % with the highest volatility');
  assert.deepEqual([251, 252].map((n) => classifyRegime({ index: flat(100, n), breadth: 0.5, liquidityRatio: 1 }).regime), ['undetermined', 'sideways']);
  assert.deepEqual([0.59, 0.6, 1.8, 1.81, null].map((liquidityRatio) => state(100, 0.5, { liquidityRatio }).liquidity_state), ['unusual', 'normal', 'normal', 'unusual', 'unknown']);
  // Two votes of three agree: 0.6 × 1/3; the filter hesitates completely, or not at all, or is absent.
  assert.deepEqual([0.5, 1, 0, null].map((p) => state(104, 0.5, { markov: p === null ? null : { p_high: p } }).uncertainty), [0.6, 0.2, 0.2, 0.6]);
  close(state(104, 0.7, { markov: { p_high: 0.25 } }).uncertainty, 0.3245, 'entropy of 0.25: 0.8113');
});

test('Basket: the most traded stocks, quoted for less than two weeks, and an index that needs half of them', (t) => {
  const bars = (...closes) => closes.map((value, i) => ({ date: `d${i}`, close: value }));
  const six = new Map(Array.from({ length: 6 }, (_, i) => [`T${i}`, bars(10, i ? 11 : 20, 11)]));
  assert.deepEqual(basketIndex(six).map((p) => [p.date, Number(p.ret.toFixed(6))]), [['d1', 0.125], ['d2', Number((-0.25 / 6).toFixed(6))]], 'a move of more than 25 % counts for 25 %');
  close(basketIndex(six).at(-1).level, 100 * 1.125 * (1 - 0.25 / 6));
  const some = (n, size) => basketIndex(new Map(Array.from({ length: size }, (_, i) => [`T${i}`, i < n ? bars(10, 11) : bars(10)]))).length;
  assert.deepEqual([some(4, 4), some(5, 5), some(5, 12), some(6, 12)], [0, 1, 0, 1]);

  const db = freshDb(); t.after(() => db.close()); const days = sessions(40, '2026-12-04');
  const stock = (ticker, volume, dates = days, source = 'fixture:cours') => { addCompany(db, ticker); dates.forEach((date) => addBar(db, ticker, date, { close: 10, volume, source })); };
  stock('A.PA', 100); stock('B.PA', 300); stock('C.PA', 300); stock('D.PA', 900, days.slice(0, -11)); stock('E.PA', 900, days.slice(-19)); stock('F.PA', 900, days, 'seed:demo'); stock('G.PA', 0); stock('H.PA', 200, days.slice(0, -10));
  assert.deepEqual(days.at(-11), '2026-11-20');
  const basket = loadBasket(db, '2026-12-04'); assert.deepEqual([...basket.keys()], ['B.PA', 'C.PA', 'H.PA', 'A.PA'], 'the last price of H is exactly fourteen days old');
  assert.deepEqual([[...loadBasket(db, '2026-12-04', { size: 2 }).keys()], loadBasket(db, '2026-12-04', { lookback: 30 }).get('A.PA').length], [['B.PA', 'C.PA'], 31]);
  assert.deepEqual([detectRegime(db, '2026-12-04').regime, detectRegime(db, '2026-12-04').as_of], ['undetermined', '2026-12-04'], 'four stocks do not make a market');
});
