import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { historicalBacktest } from '../src/engine/backtest.js';
import { annualizedSharpe as sweepSharpe } from '../src/engine/backtestSweep.js';
import { performanceMetrics } from '../src/engine/discovery/backtest.js';
import { evaluateGate } from '../src/engine/modelRegistry.js';
import { ratioStats } from '../src/engine/quant/portfolioStats.js';
import { summarizeSimulation } from '../src/engine/simulation/metrics.js';
import { blockBootstrapStrategy, regimePerformance } from '../src/engine/simulation/validation.js';
import { RATIO_DEFINITION, annualizedSharpe, annualizedSortino, periodicRate } from '../src/engine/statistics.js';
import { addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const RATE = 2.4; const REF = JSON.parse(fs.readFileSync(new URL('./fixtures/quantstats-reference.json', import.meta.url), 'utf8'));
const close = (a, b, tolerance, label) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tolerance, `${label}: ${a} / ${b}`);
/** One security held alone: the curve is its price, so every engine receives the same returns. */
function fixture(count = 800) {
  const db = freshDb(); const days = sessions(count, '2026-12-18'); addCompany(db, 'ONE.PA'); addSeries(db, 'ONE.PA', days, { price: 50, drift: 0.0006, vol: 0.012, seed: 3 });
  db.prepare("UPDATE quotes_daily SET source = 'provider:test', close_verified_at = date || 'T20:00:00Z', close_verification = 'test'").run();
  const rows = db.prepare('SELECT date, close FROM quotes_daily ORDER BY date').all(); const closes = rows.map((r) => r.close); const dates = rows.map((r) => r.date);
  return { db, dates, closes, returns: closes.slice(1).map((c, i) => c / closes[i] - 1) };
}
const simulate = (f, riskFreeRatePct) => { const zero = f.closes.map(() => 0); return summarizeSimulation({ dates: f.dates, equity: f.closes, cash: zero, positionsValue: f.closes, turnover: zero, fees: zero, taxes: zero, slippage: zero, orders: [], fills: [], initialCash: f.closes[0], riskFreeRatePct }); };

test('Ratios: the definition, by hand', () => {
  const r = Array.from({ length: 24 }, (_, i) => (i % 2 ? 0.03 : -0.01)); // mean 0.01, sample deviation 0.02·√(24/23), downside 0.01·√(1/2)
  close(annualizedSharpe(r), 0.01 / (0.02 * Math.sqrt(24 / 23)) * Math.sqrt(252), 1e-12, 'Sharpe'); close(annualizedSortino(r), 0.01 / Math.sqrt(0.5 * 0.01 ** 2) * Math.sqrt(252), 1e-12, 'Sortino');
  close(annualizedSharpe(r, { rfPerPeriod: 0.01 }), 0, 1e-12, 'a return equal to the rate is worth nothing'); close(annualizedSortino(r, { rfPerPeriod: 0.01 }), 0, 1e-12, 'same for Sortino');
  close((1 + periodicRate(RATE)) ** 252, 1.024, 1e-12, 'compounded rate');
});

test('Ratios: no value rather than a misleading one', () => {
  const r = Array.from({ length: 19 }, (_, i) => (i % 2 ? 0.03 : -0.01)); assert.equal(annualizedSharpe(r), null, 'fewer than 20 returns'); assert.equal(annualizedSortino(r), null);
  const flat = Array(50).fill(0.001); assert.equal(annualizedSharpe(flat), null, 'no dispersion'); assert.equal(annualizedSortino(flat), null, 'no loss'); assert.equal(annualizedSharpe([]), null); assert.equal(annualizedSharpe(null), null);
});

test('Ratios: same values as quantstats, an independent implementation', () => {
  for (const c of REF.cases) {
    const r = c.equity.slice(1).map((v, i) => v / c.equity[i] - 1);
    close(annualizedSharpe(r), c.reference.sharpe_rf0, 1e-9, `${c.name} Sharpe, no rate`); close(annualizedSharpe(r, { rfPerPeriod: periodicRate(2) }), c.reference.sharpe_rf2pct, 1e-9, `${c.name} Sharpe, 2%`); close(annualizedSortino(r), c.reference.sortino_rf0, 1e-9, `${c.name} Sortino`);
  }
});

test('Ratios: every engine gives the same figure for the same returns', () => {
  const f = fixture(); const rf = periodicRate(RATE); const sharpe = annualizedSharpe(f.returns, { rfPerPeriod: rf }); const sortino = annualizedSortino(f.returns, { rfPerPeriod: rf });
  const run = historicalBacktest(f.db, [{ ticker: 'ONE.PA', weight: 1 }], { now: new Date('2026-12-19T20:00:00Z'), years: 3, riskFreeRatePct: RATE }); assert.equal(run.methodology.status, 'calculated');
  const own = run.curve.slice(1).map((v, i) => v / run.curve[i] - 1); const ownSharpe = annualizedSharpe(own, { rfPerPeriod: rf }); const ownSortino = annualizedSortino(own, { rfPerPeriod: rf });
  close(run.sharpe, ownSharpe, 2e-4, 'strategy'); close(run.methodology.risk_metrics.sortino, ownSortino, 2e-4, 'strategy Sortino'); close(run.methodology.ratio_statistics.sharpe, ownSharpe, 2e-4, 'strategy, detailed'); close(run.methodology.ratio_statistics.sortino, ownSortino, 2e-4, 'strategy, detailed Sortino');
  const sim = simulate(f, RATE); close(sim.sharpe, sharpe, 1e-4, 'simulation'); close(sim.sortino, sortino, 1e-4, 'simulation Sortino');
  const lab = performanceMetrics(f.dates, f.closes, { riskFreeRatePct: RATE }); close(lab.sharpe, sharpe, 1e-9, 'laboratory'); close(lab.sortino, sortino, 1e-9, 'laboratory Sortino');
  close(sweepSharpe(f.returns, { rfPerPeriod: rf }), sharpe, 1e-12, 'sweep'); const stats = ratioStats(f.returns, { rf, mar: rf }); close(stats.sharpe, sharpe, 1e-12, 'statistics'); close(stats.sortino, sortino, 1e-12, 'statistics Sortino');
  for (const m of [run.methodology.risk_metrics, sim, lab]) assert.equal(m.ratio_definition, RATIO_DEFINITION, 'the definition travels with the figure');
  f.db.close();
});

test('Ratios: without a known rate, neither is computed; under a year, neither is annualized', () => {
  const f = fixture(); const run = historicalBacktest(f.db, [{ ticker: 'ONE.PA', weight: 1 }], { now: new Date('2026-12-19T20:00:00Z'), years: 3 });
  assert.equal(run.sharpe, null); assert.equal(run.methodology.risk_metrics.sortino, null, 'an unknown rate is not a zero rate'); const sim = simulate(f, null); assert.equal(sim.sharpe, null); assert.equal(sim.sortino, null); f.db.close();
  const short = fixture(150); const s = simulate(short, RATE); assert.equal(s.sharpe, null); assert.equal(s.sortino, null); short.db.close();
});

test('Ratios: the interval of a strategy is built with the same rate as its Sharpe', () => {
  const f = fixture(); const daily = f.returns.map((r, i) => ({ date: f.dates[i + 1], daily_return: r })); const options = { blockLength: 10, iterations: 300, seed: 7 };
  const at = (rate) => blockBootstrapStrategy(daily, { ...options, riskFreeRatePct: rate }).intervals.sharpe; const sharpe = annualizedSharpe(f.returns, { rfPerPeriod: periodicRate(8) });
  assert.ok(at(8).median < at(0).median - 0.3, 'a higher rate lowers the whole interval'); close(at(8).median, sharpe, 0.25, 'centred on the published figure'); assert.deepEqual(at(0), blockBootstrapStrategy(daily, options).intervals.sharpe);
  const regimes = new Map(daily.map((d) => [d.date, 'all'])); close(regimePerformance(daily, regimes, { riskFreeRatePct: 8 }).all.sharpe, sharpe, 1e-4, 'by regime'); f.db.close();
});

test('Ratios: the published study keeps its verdicts whatever the definition', () => {
  const { models } = JSON.parse(fs.readFileSync(new URL('../src/db/demoStudy.json', import.meta.url), 'utf8')); const protections = models.filter((m) => m.validation.role === 'protection'); assert.equal(protections.length, 5);
  for (const m of protections) {
    // Even a perfect Sharpe gain would not be enough: another criterion fails.
    const { verdict, criteria } = evaluateGate('strategy', { ...m.validation, sharpe_gain: 9 }); assert.equal(verdict, 'failed', m.name); assert.equal(criteria.find((c) => c.id === 'sharpe_gain').limit, 0, 'threshold unchanged');
  }
});

test('Ratios: no formula based on the annual growth rate comes back', () => {
  for (const file of fs.readdirSync(new URL('../src/engine', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.js'))) {
    const text = fs.readFileSync(new URL(`../src/engine/${file.replaceAll('\\', '/')}`, import.meta.url), 'utf8');
    for (const [line] of text.matchAll(/^.*\b(?:sharpe|sortino)\b\s*[:=].*$/gim)) assert.doesNotMatch(line, /cagr\s*[-/]|\(cagr/i, `${file}: ${line.trim()}`);
  }
});
