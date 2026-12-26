import test from 'node:test';
import assert from 'node:assert/strict';
import { stressPortfolio } from '../src/risk/stress.js';
import { DEFAULT_POLICY } from '../src/risk/policy.js';
import { addBar, addCompany, freshDb, rng, sessions } from './helpers/market-fixture.js';

/**
 * The loss, the volatility and the shares of risk were measured on the days that all the positions share. A stock that had stopped ended those days for the whole portfolio: with 1 % of it, the
 * loss of one day fell from 2.95 % to 0.49 % after a market had become agitated.
 */
const DAYS = sessions(700, '2026-12-04'); const AS_OF = DAYS.at(-1);
function setup(t, stops) {
  const db = freshDb(); t.after(() => db.close()); const rand = rng(7); const market = DAYS.map((_, i) => (rand() - 0.5) * (i < 350 ? 0.01 : 0.06));
  for (const [ticker, until, from = 0] of [['A.PA', 700], ['B.PA', 700], ['C.PA', 700], ['D.PA', 700], ...stops]) { addCompany(db, ticker); let close = 100; DAYS.forEach((day, i) => { const open = close; close *= 1 + market[i] + (rand() - 0.5) * 0.01; if (i >= from && i < until) addBar(db, ticker, day, { open, close, volume: 10_000 }); }); }
  return (...more) => stressPortfolio(db, { equity: 100_000, positions: [['A.PA', 50_000], ['B.PA', 49_000], ...more].map(([ticker, value]) => ({ ticker, value, quantity: value / 100 })) }, { asOf: AS_OF, policy: DEFAULT_POLICY });
}
const measures = (s) => [s.observations, s.var_95_1d_pct, s.cvar_95_1d_pct, s.cdar_95_pct, s.volatility_pct];

test('A stopped stock is left out of the measures of risk, and named; the others keep theirs', (t) => {
  const look = setup(t, [['STOP.PA', 350], ['SHORT.PA', 700, 640]]); const alone = look(); assert.equal(alone.observations, 500); assert.deepEqual(alone.uncovered, []);
  const held = look(['STOP.PA', 1_000]); assert.deepEqual(measures(held), measures(alone)); assert.deepEqual(held.uncovered, ['STOP.PA']); assert.deepEqual(held.risk_shares.positions.map((p) => p.ticker), ['A.PA', 'B.PA']); assert.equal(held.risk_shares.partial, true); assert.equal(held.risk_shares.volatility_pct, alone.risk_shares.volatility_pct);
  const [, , stopped] = held.positions; assert.equal(stopped.days_to_liquidate, null, 'it cannot be sold'); assert.ok(held.positions[0].days_to_liquidate > 0); assert.ok(Number.isFinite(stopped.worst_gap_pct) && Number.isFinite(stopped.beta), 'what is known of it stays'); assert.ok(held.scenarios.find((s) => s.id === 'worst_gap').coverage_pct === 100);
  assert.deepEqual(look(['SHORT.PA', 1_000], ['STOP.PA', 1_000]).uncovered, ['SHORT.PA', 'STOP.PA'], 'too short, and stopped');
});

test('A suspension of a few days is not a stop: ten sessions behind the others', (t) => {
  const look = setup(t, [['TEN.PA', 690], ['ELEVEN.PA', 689]]); const ten = look(['TEN.PA', 1_000]); assert.deepEqual(ten.uncovered, []); assert.ok(ten.positions[2].days_to_liquidate > 0); assert.deepEqual(look(['ELEVEN.PA', 1_000]).uncovered, ['ELEVEN.PA']);
});

test('When every price is old, nothing has stopped: the provider is', (t) => {
  const db = freshDb(); t.after(() => db.close()); for (const ticker of ['A.PA', 'B.PA', 'C.PA', 'D.PA']) { addCompany(db, ticker); const rand = rng(ticker.charCodeAt(0)); let close = 50; for (const day of DAYS.slice(0, 600)) { const open = close; close *= 1 + (rand() - 0.5) * 0.02; addBar(db, ticker, day, { open, close }); } }
  const seen = stressPortfolio(db, { equity: 1_000, positions: [{ ticker: 'A.PA', value: 500, quantity: 5 }, { ticker: 'B.PA', value: 400, quantity: 5 }] }, { asOf: AS_OF, policy: DEFAULT_POLICY }); assert.deepEqual(seen.uncovered, []); assert.ok(seen.var_95_1d_pct > 0);
});
