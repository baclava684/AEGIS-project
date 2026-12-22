import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGate, driftReport, getModel, ksTest, listModels, recordStudy, setModelStatus, syncRegistry } from '../src/engine/modelRegistry.js';
import { STUDY_CONFIG, loadStudyBars, monthlyRegimes, pairedBlockBootstrap, runValidationStudy } from '../src/engine/validationStudy.js';
import { addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

const CONFIG = { ...STUDY_CONFIG, universe: 8, warmup_sessions: 300, folds: 3, bootstrap: 200 };
function panel() {
  const db = freshDb(); const days = sessions(1000, '2024-06-28');
  const rand = rng(21); const mkt = days.map(() => (rand() - 0.49) * 0.02);
  for (let i = 0; i < 10; i += 1) { addCompany(db, `T${i}.PA`); addSeries(db, `T${i}.PA`, days, { seed: i + 5, vol: 0.008, market: mkt, beta: 1, volume: 1_000_000 + i }); }
  return { db, days };
}
const strategy = (o = {}) => ({ excess: { ci_low_pct: 1 }, folds: [{ excess_pct: 1 }, { excess_pct: 1 }, { excess_pct: -1 }], metrics: { max_drawdown_pct: -20 }, benchmark_max_drawdown_pct: -20, ...o });

test('Barrières : échec, absence de mesure et réussite distingués', () => {
  assert.equal(evaluateGate('strategy', strategy()).verdict, 'passed');
  assert.equal(evaluateGate('strategy', strategy({ excess: { ci_low_pct: -0.1 } })).verdict, 'failed');
  assert.equal(evaluateGate('strategy', strategy({ excess: null })).verdict, 'not_evaluated');
  assert.equal(evaluateGate('strategy', strategy({ metrics: { max_drawdown_pct: -40 } })).verdict, 'failed');
  assert.equal(evaluateGate('forecast', { n: 48_809, brier_skill_score: 0.0022, coverage_p10_p90: 0.8746 }).verdict, 'failed');
  assert.equal(evaluateGate('forecast', { n: 600, brier_skill_score: 0.03, coverage_p10_p90: 0.8 }).verdict, 'passed');
  assert.equal(evaluateGate('regime', { months: 80, edge: { ci_low: 0 } }).verdict, 'failed');
  assert.equal(evaluateGate('decision', { resolved: null }).verdict, 'not_evaluated');
});

test('Un modèle en échec ne s’active pas ; un modèle actif qui échoue ensuite est rétrogradé', () => {
  const db = freshDb();
  const run = (id, skill, created) => db.prepare("INSERT INTO model_validation_runs (id, model_version, horizon, created, tickers, n, coverage_p10_p90, brier, brier_skill_score) VALUES (?, 'v1', '3m', ?, 10, 5000, 0.8, 0.24, ?)").run(id, created, skill);
  run('r1', 0.03, '2024-01-01'); syncRegistry(db);
  const id = listModels(db).find((m) => m.kind === 'forecast').id;
  assert.equal(getModel(db, id).status, 'validated', 'validé n’est pas actif');
  assert.equal(setModelStatus(db, id, 'simulation_active').status, 'simulation_active');
  syncRegistry(db);
  assert.equal(getModel(db, id).status, 'simulation_active');
  run('r2', 0.001, '2024-02-01'); syncRegistry(db);
  assert.equal(getModel(db, id).status, 'rejected');
  assert.throws(() => setModelStatus(db, id, 'simulation_active'), { statusCode: 409 });
  assert.throws(() => setModelStatus(db, id, 'validated'), { statusCode: 400 });
  assert.throws(() => setModelStatus(db, 'x@1', 'retired'), { statusCode: 404 });
  db.prepare("UPDATE model_registry SET gate_json = '{\"verdict\":\"passed\"}' WHERE id = ?").run(id);
  assert.throws(() => setModelStatus(db, id, 'simulation_active'), { statusCode: 409 }, 'une barrière falsifiée en base est recalculée');
  assert.equal(getModel(db, listModels(db).find((m) => m.kind === 'decision').id).status, 'candidate');
  db.close();
});

test('Étude : chronologique, univers causal, rupture de cours écartée et nommée, rien d’activé', () => {
  const { db, days } = panel();
  db.prepare("UPDATE quotes_daily SET open = open * 50, high = high * 50, low = low * 50, close = close * 50 WHERE ticker = 'T9.PA' AND date > ?").run(days[600]);
  const s = runValidationStudy(db, { config: CONFIG });
  assert.equal(s.status, 'completed');
  assert.deepEqual(s.data.excluded.map((e) => e.ticker), ['T9.PA']);
  assert.ok(s.data.test_start > days[299], 'test strictement après la chauffe');
  for (const st of s.strategies) for (let i = 1; i < st.folds.length; i += 1) assert.ok(st.folds[i].start > st.folds[i - 1].end);
  assert.equal(s.strategies.find((x) => x.name === 'momentum_12_1_top10').excess.confidence, 0.995, 'corrigé des dix comparaisons');
  const again = runValidationStudy(db, { config: CONFIG });
  assert.deepEqual(again, s, 'reproductible');
  recordStudy(db, s);
  const models = listModels(db);
  assert.equal(models.length, 12);
  assert.equal(models.find((m) => m.kind === 'strategy').validation.curve, undefined, 'liste légère par défaut');
  assert.ok(listModels(db, { full: true }).filter((m) => m.kind === 'strategy').every((m) => m.validation.curve.length && m.validation.folds.length));
  assert.ok(models.every((m) => m.status !== 'simulation_active'));
  assert.ok(models.every((m) => m.validation.data_hash && m.limitations.length));
  assert.equal(recordStudy(db, { status: 'insufficient_history' }).recorded, 0);
  db.close();
});

test('Régimes mensuels causaux : tronquer le futur ne change aucune étiquette passée', () => {
  const { db, days } = panel();
  const data = loadStudyBars(db, { universe: 8, warmup: 300 });
  const full = monthlyRegimes(data.bars, data.start).months;
  const cut = days[800];
  const short = monthlyRegimes(new Map([...data.bars].map(([t, rows]) => [t, rows.filter((r) => r.date <= cut)])), data.start).months;
  assert.ok(short.length > 10);
  assert.deepEqual(short.map((m) => [m.date, m.regime, m.volatility_state]), full.slice(0, short.length).map((m) => [m.date, m.regime, m.volatility_state]));
  db.close();
});

test('Historique trop court : étude refusée au lieu d’un résultat fragile', () => {
  const db = freshDb(); addCompany(db, 'A.PA'); addSeries(db, 'A.PA', sessions(200, '2024-06-28'));
  assert.equal(runValidationStudy(db).status, 'insufficient_history');
  assert.equal(driftReport(db).status, 'unavailable');
  db.close();
});

test('Statistiques : KS et bootstrap apparié', () => {
  const r = rng(3); const a = Array.from({ length: 300 }, () => r()); const b = Array.from({ length: 300 }, () => r());
  assert.ok(ksTest(a, b).p_value > 0.01);
  assert.ok(ksTest(a, b.map((x) => x + 0.5)).p_value < 0.001);
  assert.equal(ksTest(a.slice(0, 5), b), null);
  const diffs = Array.from({ length: 600 }, () => (r() - 0.5) * 0.01);
  const ci = pairedBlockBootstrap(diffs, { iterations: 300 });
  assert.ok(ci.ci_low_pct < 0 && ci.ci_high_pct > 0);
  assert.ok(pairedBlockBootstrap(diffs.map((x) => x + 0.003), { iterations: 300 }).ci_low_pct > 0);
});
