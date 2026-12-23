import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_POLICY, POLICY_FIELDS, currentPolicy, updatePolicy, validatePolicy } from '../src/risk/policy.js';
import { assessExposure, evaluateOrder, protectionFor } from '../src/risk/engine.js';
import { beta, correlationMatrix, stressPortfolio } from '../src/risk/stress.js';
import { marketFacts } from '../src/risk/marketFacts.js';
import { addBar, addCompany, addSeries, freshDb, rng, sessions } from './helpers/market-fixture.js';

const market = (o = {}) => ({ ticker: 'A.PA', price: 50, sector: 'Industrie', history_sessions: 500, data_age_sessions: 0, median_turnover: 50_000_000, annual_volatility_pct: 20, max_correlation: null, last_move_pct: 1, source_ok: true, ...o });
const portfolio = (o = {}) => ({ protection: 'active', buys_today: 0, equity: 100_000, cash: 100_000, positions: [], pending: [], ...o });
const buy = (quantity = 50) => ({ ticker: 'A.PA', side: 'buy', quantity });
const run = (o = {}) => evaluateOrder({ policy: DEFAULT_POLICY, portfolio: portfolio(o.portfolio), order: o.order || buy(), market: market(o.market) });
const rules = (r) => r.breaches.map((b) => b.rule);

test('Indépendance : le risque n’importe aucun module d’analyse et n’accepte ni score ni confiance', () => {
  for (const file of fs.readdirSync(new URL('../src/risk/', import.meta.url))) {
    const source = fs.readFileSync(new URL(`../src/risk/${file}`, import.meta.url), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const path of imports) assert.doesNotMatch(path, /intelligence|pipeline|forecasting|modelRegistry|validationStudy|llm|strategies/, `${file} importe ${path}`);
  }
  const base = run();
  const pushed = evaluateOrder({ policy: DEFAULT_POLICY, portfolio: portfolio({ protection: 'suspended' }), order: { ...buy(), confidence: 1, score: 1, override: true }, market: market({ confidence: 1 }) });
  assert.equal(base.allowed, true);
  assert.deepEqual(rules(pushed), ['simulation_suspended'], 'une confiance maximale ne lève pas une suspension');
});

test('Chaque limite bloque seule un achat', () => {
  assert.deepEqual(rules(run({ order: buy(101) })), ['order_size']);
  assert.deepEqual(rules(run({ portfolio: { cash: 91_000, positions: [{ ticker: 'A.PA', value: 9_000, quantity: 180, sector: 'Industrie' }] } })), ['position_size']);
  assert.deepEqual(rules(run({ portfolio: { cash: 71_000, positions: ['B', 'C', 'D'].map((t) => ({ ticker: t, value: 9_667, quantity: 1, sector: 'Industrie' })) } })), ['sector_exposure']);
  assert.deepEqual(rules(run({ portfolio: { cash: 21_000, positions: Array.from({ length: 8 }, (_, i) => ({ ticker: `T${i}`, value: 9_875, quantity: 1, sector: `S${i}` })) } })), ['gross_exposure']);
  assert.deepEqual(rules(run({ portfolio: { cash: 1_000 } })), ['cash']);
  assert.deepEqual(rules(run({ market: { median_turnover: 100_000 } })), ['liquidity']);
  assert.deepEqual(rules(run({ market: { annual_volatility_pct: 90 } })), ['volatility']);
  assert.deepEqual(rules(run({ market: { last_move_pct: -35 } })), ['market_anomaly']);
  assert.deepEqual(rules(run({ market: { max_correlation: { ticker: 'B', value: 0.95 } } })), ['correlation']);
  assert.deepEqual(rules(run({ market: { data_age_sessions: 9 } })), ['data_freshness']);
  assert.deepEqual(rules(run({ market: { source_ok: false } })), ['data_source']);
});

test('Cadence : achats limités par jour, compteur absent = refus, ventes jamais freinées', () => {
  assert.deepEqual(rules(run({ portfolio: { buys_today: DEFAULT_POLICY.max_orders_per_day } })), ['order_rate']);
  assert.equal(run({ portfolio: { buys_today: DEFAULT_POLICY.max_orders_per_day - 1 } }).allowed, true);
  const unknown = run({ portfolio: { buys_today: undefined } });
  assert.deepEqual(unknown.breaches.map((b) => [b.rule, b.missing]), [['order_rate', true]]);
  assert.equal(run({ order: { ticker: 'A.PA', side: 'sell', quantity: 1 }, portfolio: { buys_today: 9999, positions: [{ ticker: 'A.PA', value: 50, quantity: 1, sector: null }] } }).allowed, true);
});

test('Donnée manquante : achat refusé, jamais supposé sûr', () => {
  for (const [field, rule] of [['annual_volatility_pct', 'volatility'], ['median_turnover', 'liquidity'], ['data_age_sessions', 'data_freshness'], ['last_move_pct', 'market_anomaly'], ['price', 'price'], ['history_sessions', 'history']]) {
    for (const value of [null, NaN]) {
      const r = run({ market: { [field]: value } });
      assert.equal(r.allowed, false, field);
      assert.ok(r.breaches.some((b) => b.rule === rule && b.missing), `${field} → ${rule}`);
    }
  }
});

test('Ordres en attente comptés : deux achats ne passent pas là où un seul tient', () => {
  const pending = [{ ticker: 'A.PA', side: 'buy', value: 8_000, quantity: 160, sector: 'Industrie' }];
  assert.deepEqual(rules(run({ portfolio: { pending } })), ['position_size']);
});

test('Vente : possible en suspension, refusée à découvert et pendant l’arrêt d’urgence', () => {
  const positions = [{ ticker: 'A.PA', value: 5_000, quantity: 100, sector: 'Industrie' }];
  const sell = (quantity, protection, pending = []) => rules(run({ order: { ticker: 'A.PA', side: 'sell', quantity }, portfolio: { positions, protection, pending }, market: { price: null, source_ok: false } }));
  assert.deepEqual(sell(100, 'suspended'), []);
  assert.deepEqual(sell(101, 'active'), ['no_short_selling']);
  assert.deepEqual(sell(60, 'active', [{ ticker: 'A.PA', side: 'sell', quantity: 50, value: 0 }]), ['no_short_selling']);
  assert.deepEqual(sell(10, 'shutdown'), ['emergency_shutdown']);
});

test('Drawdown : suspension au seuil, sans reprise automatique ; valeur illisible = suspension', () => {
  const p = (equity, current = 'active') => protectionFor({ policy: DEFAULT_POLICY, equity, peakEquity: 100, current });
  assert.equal(p(89).state, 'active');
  assert.deepEqual([p(88).state, p(88).changed], ['suspended', true]);
  assert.equal(p(120, 'suspended').state, 'suspended');
  assert.equal(p(120, 'shutdown').state, 'shutdown');
  assert.equal(p(NaN).state, 'suspended');
});

test('Politique : plafonds durs, versions conservées, version corrompue → défauts', () => {
  const db = freshDb();
  assert.equal(currentPolicy(db).version, 0);
  for (const bad of [{ max_position_pct: 90 }, { inconnu: 1 }, { max_positions: 2.5 }, { max_order_pct: 12, max_position_pct: 10 }, { max_drawdown_pct: '12' }, { __proto__x: 1 }, null, []]) assert.throws(() => validatePolicy(bad), { statusCode: 400 });
  assert.throws(() => updatePolicy(db, { max_drawdown_pct: 10 }, { actor: 't', reason: '' }), { statusCode: 400 });
  updatePolicy(db, { max_drawdown_pct: 10 }, { actor: 't', reason: 'essai de politique' });
  const two = updatePolicy(db, { max_positions: 5 }, { actor: 't', reason: 'essai de politique' });
  assert.deepEqual([two.version, two.policy.max_drawdown_pct, two.policy.max_positions], [2, 10, 5]);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM risk_policies').get().c, 2);
  db.prepare("INSERT INTO risk_policies (policy_json, actor, reason, created) VALUES ('{\"max_position_pct\":100}', 'x', 'x', 'x')").run();
  assert.deepEqual([currentPolicy(db).fallback, currentPolicy(db).policy.max_position_pct], [true, POLICY_FIELDS.max_position_pct[0]]);
  db.close();
});

test('Exposition : poids, secteurs et concentration exacts', () => {
  const r = assessExposure({ policy: DEFAULT_POLICY, portfolio: { equity: 200, peak_equity: 250, positions: [{ ticker: 'A', value: 50, sector: 'X' }, { ticker: 'B', value: 50, sector: null }] } });
  assert.equal(r.gross_exposure_pct, 50);
  assert.equal(r.effective_positions, 2);
  assert.equal(r.limits.find((l) => l.rule === 'drawdown').observed, 20);
  assert.ok(r.limits.find((l) => l.rule === 'drawdown').breached);
});

test('Tests de résistance : bêta retrouvé, crise rejouée, position sans historique signalée', () => {
  const db = freshDb();
  const days = sessions(1800, '2024-06-28');
  const rand = rng(9); const mkt = days.map(() => (rand() - 0.5) * 0.02);
  ['A.PA', 'B.PA', 'C.PA', 'D.PA'].forEach((t, i) => { addCompany(db, t); addSeries(db, t, days, { seed: i + 2, vol: 0.002, market: mkt, beta: [1.5, 1, 1, 0.5][i] }); });
  addCompany(db, 'NEW.PA', { watchlist: 0 });
  for (const d of days.slice(-5)) addBar(db, 'NEW.PA', d, { close: 10 });
  const asOf = days.at(-1);
  const pf = { equity: 100_000, positions: [{ ticker: 'A.PA', value: 20_000, quantity: 400 }, { ticker: 'D.PA', value: 20_000, quantity: 400 }, { ticker: 'NEW.PA', value: 10_000, quantity: 1000 }] };
  const s = stressPortfolio(db, pf, { asOf, policy: DEFAULT_POLICY });
  const b = Object.fromEntries(s.positions.map((p) => [p.ticker, p.beta]));
  assert.ok(Math.abs(b['A.PA'] - 1.5) < 0.1 && Math.abs(b['D.PA'] - 0.5) < 0.1, JSON.stringify(b));
  assert.equal(b['NEW.PA'], null);
  assert.deepEqual(s.uncovered, ['NEW.PA']);
  const shock = s.scenarios.find((x) => x.id === 'market_20');
  assert.equal(shock.coverage_pct, 80);
  assert.ok(Math.abs(shock.impact_pct - -8) < 0.6, `20 % × 1,5 × 20 % + 20 % × 0,5 × 20 % = 8 % : ${shock.impact_pct}`);
  const covid = s.scenarios.find((x) => x.id === 'covid_2020');
  const px = (t, d) => db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(t, d).close;
  const expected = ['A.PA', 'D.PA'].reduce((x, t) => x + 20 * (px(t, covid.end) / px(t, covid.start) - 1), 0);
  assert.ok(Math.abs(covid.impact_pct - expected) < 0.01);
  assert.ok(s.cvar_95_1d_pct >= s.var_95_1d_pct && s.var_95_1d_pct > 0);
  assert.ok(s.cdar_95_pct > s.cvar_95_1d_pct, 'les pertes cumulées dépassent la perte d’un jour');
  const share = s.risk_shares;
  assert.equal(share.partial, true, 'NEW.PA sans historique est signalé');
  assert.ok(Math.abs(share.positions.reduce((x, p) => x + p.risk_share_pct, 0) - 100) < 0.2);
  const [a, d] = ['A.PA', 'D.PA'].map((t) => share.positions.find((p) => p.ticker === t));
  assert.ok(a.risk_share_pct > d.risk_share_pct * 2, 'à poids égal, le titre à fort bêta porte le risque');
  assert.ok(share.calmer_volatility_pct <= share.volatility_pct);
  assert.ok(Math.abs(a.calmer_weight_pct + d.calmer_weight_pct - 40) < 0.05, 'même exposition');
  assert.equal(stressPortfolio(db, { equity: 1000, positions: [] }, { asOf, policy: DEFAULT_POLICY }), null);
  assert.equal(beta([], []), null);
  const m = correlationMatrix(db, ['A.PA', 'B.PA', 'NEW.PA'], { asOf }).matrix;
  assert.ok(m[0][1] > 0.8 && m[0][1] === m[1][0]);
  assert.equal(m[0][2], null, 'trop peu de dates communes : inconnu, pas zéro');
  db.close();
});

test('Stress: a cumulative loss that cannot be measured is missing, never 0 %', () => {
  const db = freshDb(); const days = sessions(200, '2026-12-15'); addCompany(db, 'A.PA'); addSeries(db, 'A.PA', days, { price: 50, vol: 0.01, seed: 5 });
  const run = () => stressPortfolio(db, { equity: 1000, positions: [{ ticker: 'A.PA', value: 500, quantity: 10 }] }, { asOf: days.at(-1), policy: DEFAULT_POLICY });
  assert.ok(run().cdar_95_pct > 0);
  // Two absurd prices: their ratio is beyond the largest number a computer can store.
  for (const [i, close] of [[100, 1e-300], [101, 1e300]]) db.prepare('UPDATE quotes_daily SET close = ? WHERE date = ?').run(close, days[i]);
  assert.equal(run().cdar_95_pct, null); db.close();
});

test('Faits de marché : titre inconnu ou figé reconnu comme tel', () => {
  const db = freshDb();
  addCompany(db, 'A.PA', { sector: 'Non classé' });
  const days = sessions(300, '2024-06-14');
  addSeries(db, 'A.PA', days, {});
  const now = new Date('2024-06-28T20:00:00Z');
  const f = marketFacts(db, 'A.PA', { now });
  assert.equal(f.sector, null);
  assert.ok(f.data_age_sessions >= 8);
  const none = marketFacts(db, 'ZZZ.PA', { now });
  assert.deepEqual([none.known, none.price, none.annual_volatility_pct, none.median_turnover, none.source_ok], [false, null, null, null, false]);
  db.close();
});
