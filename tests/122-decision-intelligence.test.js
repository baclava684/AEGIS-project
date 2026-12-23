import test from 'node:test';
import assert from 'node:assert/strict';
import { ModuleRegistry, runModule, unavailable } from '../src/engine/intelligence/contract.js';
import { UNVALIDATED_CONFIDENCE, createDefaultRegistry } from '../src/engine/intelligence/modules.js';
import { classifyRegime } from '../src/engine/intelligence/regime.js';
import { DECISION_STATES, aggregate, decide, roundTripCostPct } from '../src/engine/intelligence/decision.js';
import { computeIntelligence } from '../src/engine/intelligence/engine.js';
import { IntelligenceService, decisionDetail, latestDecisions, latestRegime } from '../src/engine/intelligence/service.js';
import { createPortfolio, setProtection } from '../src/paper/engine.js';
import { addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

const mod = (analyse, role = 'directional') => ({ id: 'essai', version: '1', role, weight: 0.5, analyse });

test('Contrat : toute sortie aberrante est neutralisée, jamais agrégée', () => {
  const bad = [() => null, () => ({ status: 'ok', score: NaN, confidence: 0.5 }), () => ({ status: 'ok', score: 3, confidence: 0.5 }), () => ({ status: 'ok', score: 0.5, confidence: 2 }), () => ({ status: 'ok', score: 0.5 }), () => ({ status: 'super' }), () => { throw new Error('secret=abc'); }];
  for (const fn of bad) {
    const r = runModule(mod(fn), {});
    assert.deepEqual([r.status, r.score, r.confidence], ['invalid', null, null]);
    assert.doesNotMatch(JSON.stringify(r), /secret/);
  }
  assert.equal(runModule(mod(() => ({ status: 'ok', score: 0.4 }), 'context'), {}).status, 'invalid', 'un module de contexte ne vote pas');
  assert.equal(runModule(mod(() => ({ status: 'ok', score: 0.1, confidence: 0.1, metrics: { a: Infinity } })), {}).metrics.a, null);
  assert.equal(runModule(mod(() => unavailable('vide')), {}).score, null);
});

test('Registre : douze modules, extension sans réécriture, doublon refusé', () => {
  const r = createDefaultRegistry();
  assert.equal(r.list().length, 12);
  assert.ok(Math.abs(r.list().filter((m) => m.role === 'directional').reduce((s, m) => s + m.weight, 0) - 1) < 1e-9);
  r.register(mod(() => unavailable('x')));
  assert.equal(r.list().length, 13);
  assert.throws(() => r.register(mod(() => null)), /already registered/);
  assert.throws(() => new ModuleRegistry().register({ id: 'X' }), TypeError);
});

function indexOf(fn, n = 600) { let level = 100; return Array.from({ length: n }, (_, i) => { const ret = fn(i); level *= 1 + ret; return { date: `d${String(i).padStart(4, '0')}`, ret, level }; }); }

test('Régime : hausse, baisse, stress et indétermination reconnus ; incertitude bornée', () => {
  const r = rng(4); const noise = (s) => (r() - 0.5) * s;
  const c = (index, breadth, extra = {}) => classifyRegime({ index, breadth, liquidityRatio: 1, ...extra });
  assert.equal(c(indexOf(() => 0.001 + noise(0.01)), 0.8).regime, 'bullish');
  assert.equal(c(indexOf(() => -0.001 + noise(0.01)), 0.1).regime, 'bearish');
  const crash = c(indexOf((i) => (i < 570 ? 0.0005 + noise(0.008) : -0.015 + noise(0.06))), 0.05);
  assert.deepEqual([crash.regime, crash.volatility_state], ['stress', 'high']);
  assert.equal(c(indexOf(() => noise(0.002)), 0.5).regime, 'sideways');
  const short = c(indexOf(() => 0, 100), 0.5);
  assert.deepEqual([short.regime, short.uncertainty, short.volatility_state], ['undetermined', null, 'unknown']);
  assert.ok(crash.uncertainty >= 0 && crash.uncertainty <= 1);
  assert.equal(c(indexOf(() => noise(0.01)), 0.5, { liquidityRatio: 0.3 }).liquidity_state, 'unusual');
  assert.equal(c(indexOf(() => noise(0.01)), 0.5, { liquidityRatio: null }).liquidity_state, 'unknown');
});

// ---- Décision : états et barrières ----
const facts = (o = {}) => ({ source_ok: true, history_sessions: 800, data_age_sessions: 0, price: 100, ...o });
const weights = { technical: 0.25, quantitative: 0.3, fundamental: 0.25, sentiment: 0.2 };
const vote = (id, score, confidence = 1) => ({ id, role: 'directional', status: 'ok', score, confidence, metrics: {} });
const context = (skill = true) => [{ id: 'model_uncertainty', role: 'context', status: 'ok', score: null, metrics: { skill_demonstrated: skill, brier_skill_score: skill ? 0.05 : 0.002 } }, { id: 'liquidity', role: 'context', status: 'ok', score: null, metrics: { estimated_spread_bps: 4 } }];
const forecast = { id: 'f', p10: 90, p50: 106, p90: 120 };
const decideWith = (o = {}) => decide({ ticker: 'A', asOf: '2024-01-02', modules: [...(o.votes || Object.keys(weights).map((k) => vote(k, 0.6))), ...context(o.skill ?? true)], weights, forecast: 'forecast' in o ? o.forecast : forecast, facts: facts(o.facts), costs: { feeBps: 10, slippageBps: 8 }, risk: o.risk || { protection: 'active', breaches: [] }, regimeUncertainty: o.regime ?? 0.2 });
const codes = (d) => d.reasons.map((r) => r.code);

test('Décision : chaque état atteint par sa cause propre', () => {
  const seen = new Set();
  const expect = (o, state, code) => { const d = decideWith(o); seen.add(d.state); assert.equal(d.state, state, codes(d).join()); if (code) assert.ok(codes(d).includes(code), `${code} ∉ ${codes(d)}`); return d; };
  const ok = expect({}, 'simulation_candidate', 'all_conditions_met');
  assert.equal(ok.net_edge_pct, 5.6);
  expect({ votes: Object.keys(weights).map((k) => vote(k, 0.05)) }, 'no_actionable_conclusion', 'evidence_neutral');
  expect({ votes: Object.keys(weights).map((k) => vote(k, -0.6)) }, 'opportunity_rejected', 'evidence_negative');
  expect({ votes: [vote('technical', 1)] }, 'insufficient_information', 'coverage_too_low');
  expect({ facts: { data_age_sessions: 9 } }, 'insufficient_information', 'data_stale');
  expect({ facts: { data_age_sessions: null } }, 'insufficient_information', 'data_stale');
  expect({ facts: { source_ok: false } }, 'insufficient_information', 'data_source_untrusted');
  expect({ skill: false }, 'elevated_uncertainty', 'forecast_skill_not_demonstrated');
  expect({ votes: [vote('technical', 1), vote('quantitative', 1), vote('fundamental', -1), vote('sentiment', -0.45)] }, 'elevated_uncertainty', 'signals_contradict');
  expect({ forecast: { ...forecast, p50: 100.4 } }, 'opportunity_rejected', 'edge_below_costs');
  expect({ forecast: null }, 'insufficient_information', 'no_open_forecast');
  expect({ risk: { protection: 'active', breaches: [{ rule: 'sector_exposure', observed: 40, limit: 30 }] } }, 'risk_restriction', 'risk_sector_exposure');
  expect({ risk: { protection: 'shutdown', breaches: [] } }, 'risk_restriction', 'emergency_shutdown');
  assert.deepEqual([...seen].sort(), [...DECISION_STATES].sort());
});

test('Une confiance maximale ne suffit jamais : ni contre le risque, ni contre une compétence non démontrée', () => {
  const votes = Object.keys(weights).map((k) => vote(k, 1, 1));
  assert.notEqual(decideWith({ votes, skill: false }).state, 'simulation_candidate');
  assert.equal(decideWith({ votes, risk: { protection: 'suspended', breaches: [] } }).state, 'risk_restriction');
  assert.ok(UNVALIDATED_CONFIDENCE < 0.5);
});

test('Agrégation : contradiction mesurée, traçabilité et coût aller-retour', () => {
  const a = aggregate([vote('technical', 0.8), vote('quantitative', -0.8)], { technical: 0.5, quantitative: 0.5 });
  assert.deepEqual([a.score, a.contradiction, a.coverage], [0, 0.5, 1]);
  assert.equal(aggregate([], weights).score, null);
  assert.deepEqual(roundTripCostPct({ feeBps: 10, slippageBps: 8, spreadBps: null }), { pct: 0.36, spread_included: false, purchase_tax_pct: 0 });
  const one = decideWith(); const two = decideWith();
  assert.equal(one.input_hash, two.input_hash, 'mêmes entrées → même empreinte');
  assert.notEqual(one.input_hash, decideWith({ regime: 0.3 }).input_hash);
});

test('De bout en bout : causal (le futur ne change rien), enregistré une fois, protection respectée', async () => {
  const db = freshDb();
  const days = sessions(820, '2024-06-28'); const cut = days[799];
  const rand = rng(12); const mkt = days.map(() => (rand() - 0.5) * 0.015);
  for (let i = 0; i < 24; i += 1) { addCompany(db, `T${i}.PA`, { watchlist: i < 3 ? 1 : 0 }); addSeries(db, `T${i}.PA`, days, { seed: i + 2, vol: 0.006, market: mkt, beta: 1 }); }
  const now = new Date(`${cut}T20:00:00Z`);
  const withFuture = computeIntelligence(db, { now });
  db.prepare('DELETE FROM quotes_daily WHERE date > ?').run(cut);
  const without = computeIntelligence(db, { now });
  assert.deepEqual(withFuture.decisions, without.decisions, 'aucune anticipation');
  assert.equal(withFuture.regime.regime, without.regime.regime);
  assert.equal(without.decisions.length, 3);
  for (const d of without.decisions) { assert.equal(d.modules.length, 12); assert.ok(d.modules.every((m) => m.status !== 'invalid'), JSON.stringify(d.modules.filter((m) => m.status === 'invalid'))); assert.ok(d.reasons.length); }

  const service = new IntelligenceService({ db, dbPath: ':memory:' });
  const [a, b] = await Promise.all([service.refresh({ now }), service.refresh({ now })]);
  assert.equal(a, b, 'demandes concurrentes : un seul calcul');
  assert.equal(a.new_records, 3);
  assert.equal((await service.refresh({ now })).new_records, 0, 'mêmes données : aucun doublon');
  assert.equal(latestDecisions(db).length, 3);
  assert.equal(latestRegime(db).as_of, cut);
  createPortfolio(db, { initialCash: 50_000, now });
  setProtection(db, 'shutdown', { actor: 't', reason: 'arrêt de test', now });
  await service.refresh({ now });
  assert.ok(latestDecisions(db).every((d) => d.state === 'risk_restriction'));
  assert.equal(decisionDetail(db, 'T0.PA').history.length, 2);
  assert.equal(decisionDetail(db, 'ABSENT'), null);
  db.close();
});
