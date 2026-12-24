import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustedForTrials, runBacktestSweep } from '../src/engine/backtestSweep.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { addCompany, freshDb, sessions } from './helpers/market-fixture.js';

const gauss = (random) => () => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());
/** Gap of `size` spreads, drawn 2,000 times around itself. */
const gap = (size, next) => ({ observed: size, draws: Array.from({ length: 2000 }, () => size + next()) });

test('Trials: alone, a gap keeps its own probability; among many, a larger one is needed', () => {
  const next = gauss(mulberry32(3));
  const [alone] = adjustedForTrials([gap(2.3, next)]);
  assert.ok(alone < 0.02, `${alone}`);
  const among = adjustedForTrials([gap(2.3, next), ...Array.from({ length: 11 }, () => gap(0, next))]);
  assert.ok(among[0] > 0.05 && among[0] < 0.2, `${among[0]}`);
  assert.ok(among[1] > 0.5, 'no gap at all');
  assert.ok(adjustedForTrials([gap(4.5, next), ...Array.from({ length: 11 }, () => gap(0, next))])[0] < 0.01, 'a real one is still seen');
});

test('Trials: the same configuration tried twelve times counts once', () => {
  const one = gap(2.3, gauss(mulberry32(3)));
  assert.equal(adjustedForTrials(Array.from({ length: 12 }, () => one))[0], adjustedForTrials([one])[0]);
});

test('Trials: a gap below the rule is never good, one that cannot be measured has no probability', () => {
  const next = gauss(mulberry32(3));
  assert.ok(adjustedForTrials([gap(-3, next)])[0] > 0.99);
  assert.deepEqual(adjustedForTrials([{ observed: 0, draws: [0, 0, 0] }, { observed: null, draws: [] }]), [null, null]);
  assert.deepEqual(adjustedForTrials([]), []);
});

test('Sweep: in a market that rises, being above zero is not being better than buy-and-hold', () => {
  const db = freshDb();
  const days = sessions(765, '2026-11-30');
  const write = db.prepare(`INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, close_verified_at, close_verification, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1000000, 'fixture:cours', ?, 'fixture', 'x', 'x')`);
  const next = gauss(mulberry32(21));
  const market = days.map(next);
  const tickers = ['AAA.PA', 'BBB.PA', 'CCC.PA'];
  for (const ticker of tickers) {
    addCompany(db, ticker);
    let close = 100;
    days.forEach((date, i) => { close *= 1.0012 + 0.005 * market[i] + 0.004 * next(); write.run(`q_${ticker}_${date}`, ticker, date, close, close, close, close, `${date}T19:00:00Z`); });
  }
  const { verdict, configs } = runBacktestSweep(db, tickers.map((ticker) => ({ ticker, weight: 1 / 3 })), { now: new Date('2026-12-02T20:00:00Z'), years: 3, bootstrapSamples: 400 });
  assert.ok(verdict.deflated_sharpe_probability > 0.95, 'every configuration is far above zero');
  assert.equal(verdict.beats_buy_and_hold, false);
  assert.ok(verdict.p_buy_and_hold > 0.025);
  assert.equal(verdict.p_buy_and_hold, Math.min(...configs.map((config) => config.vs_buy_and_hold?.p_adjusted ?? 1)));
  assert.ok(configs.every((config) => !('draws' in config.vs_equal_weight)), 'the draws stay inside');
});
