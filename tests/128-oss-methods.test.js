import test from 'node:test';
import assert from 'node:assert/strict';
import { conditionalDrawdownAtRisk, ledoitWolfConstantCorrelation, minimumCdar, minimumVariance, projectCappedSimplex, solveSpd } from '../src/engine/quant/allocation.js';
import { buildPanel, ossDefinitions, topkDropout, turbulenceAt } from '../src/engine/research/ossStrategies.js';
import { compareProtection, compareVolatility, loadStudyBars, runConfirmation } from '../src/engine/validationStudy.js';
import { evaluateGate, listModels, recordStudy } from '../src/engine/modelRegistry.js';
import { addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

const total = (v) => v.reduce((a, b) => a + b, 0);
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≠ ${b}`);
function panel(sessionsCount = 700, tickers = 12) {
  const db = freshDb(); const days = sessions(sessionsCount, '2024-06-28');
  const rand = rng(21); const mkt = days.map(() => (rand() - 0.49) * 0.02);
  for (let i = 0; i < tickers; i += 1) { addCompany(db, `T${i}.PA`); addSeries(db, `T${i}.PA`, days, { seed: i + 5, vol: 0.004 + i * 0.002, market: mkt, beta: 1, volume: 1_000_000 + i }); }
  return { db, days };
}

test('CDaR : valeur calculée à la main, perte nulle et donnée absente distinguées', () => {
  // Valeur cumulée 1 ; 1,10 ; 0,90 ; 1,00 ; 0,70 : replis 0 ; 0,2 ; 0,1 ; 0,4.
  const r = [0.1, -0.2, 0.1, -0.3];
  close(conditionalDrawdownAtRisk(r, 0.25), 0.4);
  close(conditionalDrawdownAtRisk(r, 0.5), 0.3);
  close(conditionalDrawdownAtRisk(r, 0.375), (0.4 + 0.5 * 0.2) / 1.5);
  assert.equal(conditionalDrawdownAtRisk([0.01, 0.02]), 0);
  assert.equal(conditionalDrawdownAtRisk([]), null);
  assert.equal(conditionalDrawdownAtRisk([0.1, NaN]), null);
});

test('Allocation : contraintes tenues, solution analytique retrouvée, CDaR réduit', () => {
  const w = projectCappedSimplex([3, 1, -2, 0.5], 0.4);
  close(total(w), 1); assert.ok(w.every((x) => x >= 0 && x <= 0.4 + 1e-9));
  // Actifs indépendants : poids proportionnels à l'inverse de la variance.
  const mv = minimumVariance([[0.04, 0], [0, 0.01]].map((x) => Float64Array.from(x)), 1);
  close(mv[0], 0.2, 1e-4); close(mv[1], 0.8, 1e-4);
  close(solveSpd([[4, 2], [2, 3]], [2, 1])[0], 0.5); assert.equal(solveSpd([[0, 0], [0, 1]], [1, 1]), null);
  const rand = rng(4); const series = [0.03, 0.01, 0.01, 0.005].map((s) => Array.from({ length: 300 }, () => (rand() - 0.5) * s));
  const lw = ledoitWolfConstantCorrelation(series);
  assert.ok(lw.shrinkage > 0 && lw.shrinkage <= 1);
  close(lw.covariance[0][1], lw.covariance[1][0], 1e-15);
  assert.equal(ledoitWolfConstantCorrelation([new Array(50).fill(0), series[0].slice(0, 50)]), null, 'titre figé : pas d’estimation');
  const cd = (x) => conditionalDrawdownAtRisk(series[0].map((_, t) => total(x.map((a, i) => a * series[i][t]))));
  const best = minimumCdar(series, 0.7); close(total(best), 1); assert.ok(cd(best) < cd([0.25, 0.25, 0.25, 0.25]));
});

test('TopkDropout : rotation limitée, jamais de titre moins bon acheté à la place d’un meilleur', () => {
  const scores = new Map([['A', 6], ['B', 5], ['C', 4], ['D', 3], ['E', 2], ['F', 1]]);
  assert.deepEqual(topkDropout(scores, [], 3, 1), ['A', 'B', 'C']);
  assert.deepEqual(topkDropout(scores, ['A', 'E', 'F'], 3, 1).sort(), ['A', 'B', 'E'], 'une seule sortie');
  assert.deepEqual(topkDropout(scores, ['A', 'B', 'C'], 3, 1).sort(), ['A', 'B', 'C'], 'rien à gagner : aucun échange');
});

test('Turbulence : un choc ressort, un historique trop court reste inconnu', () => {
  const { db } = panel(); const data = loadStudyBars(db, { universe: 12, warmup: 300 }); const p = buildPanel(data.bars);
  const calm = turbulenceAt(p, 500);
  p.returns.forEach((r, i) => { r[501] = i % 2 ? 0.15 : -0.15; });
  assert.ok(turbulenceAt(p, 501) > calm * 10);
  assert.equal(turbulenceAt(p, 100), null);
  db.close();
});

test('Causalité : tronquer le futur ne change aucune cible des six méthodes', () => {
  const { db, days } = panel(); const data = loadStudyBars(db, { universe: 12, warmup: 300 });
  const cut = days[560]; const short = new Map([...data.bars].map(([t, rows]) => [t, rows.filter((r) => r.date <= cut)]));
  const run = (bars) => Object.fromEntries(Object.entries(ossDefinitions(bars)).map(([name, d]) => {
    const strategy = d.build({ trainEnd: days[450] }); const state = {}; const out = [];
    for (let i = 456; i <= 560; i += 1) out.push(strategy({ date: days[i], state })?.targets ?? null);
    return [name, out];
  }));
  const full = run(data.bars); const partial = run(short);
  assert.deepEqual(partial, full);
  for (const [name, targets] of Object.entries(full)) {
    const some = targets.filter(Boolean); assert.ok(some.length, name);
    for (const t of some) assert.ok(total(Object.values(t)) <= 1 + 1e-9 && Object.values(t).every((x) => x >= 0), name);
  }
  db.close();
});

test('Barrière de protection : garder du cash ne compte pas, la mesure absente n’est pas une réussite', () => {
  const rand = rng(8); const bench = Array.from({ length: 900 }, () => (rand() - 0.5) * 0.03);
  const half = compareProtection(bench.map((x) => x / 2), bench, 0.5, { iterations: 200 });
  assert.equal(half.difference_pct, 0, 'deux fois moins investi n’est pas mieux protégé');
  const calm = compareVolatility(bench.map((x) => x * 0.5), bench, 1, { iterations: 300 });
  assert.ok(calm.ci_high_pct < 0); assert.ok(compareVolatility(bench, bench, 1, { iterations: 300 }).ci_high_pct === 0);
  assert.equal(compareProtection(bench, bench, NaN), null);
  const v = (o = {}) => ({ role: 'protection', protection: { ci_high_pct: -1 }, sharpe_gain: 0.1, folds: [{ drawdown_saved_pct: 2 }, { drawdown_saved_pct: 1 }], ...o });
  assert.equal(evaluateGate('strategy', v()).verdict, 'passed');
  assert.equal(evaluateGate('strategy', v({ protection: { ci_high_pct: 0.1 } })).verdict, 'failed');
  assert.equal(evaluateGate('strategy', v({ sharpe_gain: -0.01 })).verdict, 'failed');
  assert.equal(evaluateGate('strategy', v({ protection: null })).verdict, 'not_evaluated');
});

test('Confirmation : univers disjoint obligatoire ; ancienne étude retirée du registre', () => {
  const { db } = panel();
  assert.equal(runConfirmation(db, { config: { universe: 8, warmup_sessions: 300 } }), null, 'pas assez de titres neufs : non mesuré');
  const first = loadStudyBars(db, { universe: 5, warmup: 300 }).tickers; const second = loadStudyBars(db, { universe: 5, warmup: 300, skip: 5 }).tickers;
  assert.equal(second.filter((t) => first.includes(t)).length, 0);
  const study = (version) => ({ status: 'completed', study_version: version, config: {}, limitations: ['x'], data: { universe: [], excluded: [] }, regime: {},
    strategies: [{ name: 'ref', benchmark: null, metrics: {} }, { name: 'm', role: 'return', benchmark: 'ref', metrics: {}, folds: [] }] });
  recordStudy(db, study('v1')); recordStudy(db, study('v2'));
  const status = Object.fromEntries(listModels(db).filter((m) => m.kind === 'strategy').map((m) => [m.version, m.status]));
  assert.equal(status.v1, 'retired'); assert.notEqual(status.v2, 'retired');
  db.close();
});
