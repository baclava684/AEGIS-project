/** The study "does volatility say how often a stock rises?": it finds nothing where there is nothing, finds what is there, and never uses what is not known yet. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL, areaUnderCurve, evaluateVolatilityDirection, learnProbabilities, observe } from '../src/engine/validation/volatilityDirection.js';
import { mulberry32 } from '../src/engine/statistics.js';

const sessions = Array.from({ length: 120 + 63 * 21 }, (_, i) => new Date(Date.UTC(2017, 0, 1 + i)).toISOString().slice(0, 10));
/** Prices of made-up stocks: `drift(sigma)` is the mean of the logarithm of the price over one session. */
function market(count, drift, seed) {
  const random = mulberry32(seed); const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const common = sessions.map(() => 0.006 * gauss());
  return Array.from({ length: count }, (_, s) => { const sigma = 0.008 + 0.03 * (s / count); let close = 50; return { ticker: `S${s}`, bars: new Map(sessions.map((day, i) => { close *= Math.exp(drift(sigma) + common[i] + sigma * gauss()); return [day, { close, volume: 100_000 }]; })) }; });
}

test('The area under the curve, by hand, with ties', () => {
  assert.equal(areaUnderCurve([1, 2, 3, 4], [false, false, true, true]), 1); assert.equal(areaUnderCurve([4, 3, 2, 1], [false, false, true, true]), 0); assert.equal(areaUnderCurve([1, 1, 1, 1], [true, false, true, false]), 0.5);
  assert.equal(areaUnderCurve([1, 2, 2, 3], [false, true, false, true]), 0.875); assert.equal(areaUnderCurve([1, 2], [true, true]), null);
});

test('Nothing is found when calm and lively stocks rise as often, and an effect is found when it is there', () => {
  // The same median for all: half rise, whatever the volatility.
  const none = evaluateVolatilityDirection(market(250, () => 0, 1), sessions, { endBefore: '9999' }); assert.equal(none.dates.length, 20); assert.equal(none.holds, false, JSON.stringify(none.auc)); assert.equal(none.useful, false); assert.ok(Math.abs(none.auc.value - 0.5) < 0.03);
  // The livelier ones lose ground, twice their variance: more than the median alone explains, which twenty dates cannot show.
  const found = evaluateVolatilityDirection(market(250, (sigma) => -2 * sigma ** 2, 2), sessions, { endBefore: '9999' }); assert.equal(found.holds, true, JSON.stringify(found.auc)); assert.ok(found.auc.value > 0.52); assert.ok(found.learnt.shares[0] > found.learnt.shares[4]);
  // The other way round is not taken for the hypothesis.
  assert.equal(evaluateVolatilityDirection(market(250, (sigma) => sigma ** 2, 3), sessions, { endBefore: '9999' }).holds, false);
});

test('A window counts with its history, its trades and no break; the last one ends before the limit', () => {
  const [stock] = market(1, () => 0, 4); const seen = observe(stock, sessions, 120); assert.ok(seen && seen.volatility > 0 && typeof seen.rise === 'boolean');
  const copy = (change) => { const bars = new Map([...stock.bars].map(([day, bar]) => [day, { ...bar }])); change(bars); return { ticker: 'X', bars }; };
  assert.equal(observe(stock, sessions, 119), null); assert.equal(observe(copy((bars) => bars.delete(sessions[120])), sessions, 120), null); assert.equal(observe(copy((bars) => bars.delete(sessions[183])), sessions, 120), null);
  assert.equal(observe(copy((bars) => { for (let i = 1; i < 25; i += 1) bars.delete(sessions[i]); }), sessions, 120), null, 'under 100 returns'); assert.equal(observe(copy((bars) => { for (const bar of bars.values()) bar.volume = 10; }), sessions, 120), null, 'hardly traded');
  assert.equal(observe(copy((bars) => { for (let i = 150; i < sessions.length; i += 1) bars.get(sessions[i]).close *= 3; }), sessions, 120), null, 'a split inside the window');
  const limit = sessions[120 + 63 * 10]; const { dates } = evaluateVolatilityDirection(market(30, () => 0, 5), sessions, { endBefore: limit }); assert.equal(dates.length, 9); assert.ok(dates.every((d) => d.end < limit)); assert.equal(dates[1].date, dates[0].end, 'one after the other');
});

test('A probability is learnt from what is over: the future changes nothing to it', () => {
  const stocks = market(120, (sigma) => -(sigma ** 2) / 2, 6); const [early, whole] = [sessions[120 + 63 * 8] , '9999'].map((endBefore) => evaluateVolatilityDirection(stocks, sessions, { endBefore })); assert.ok(early.dates.length < whole.dates.length); early.dates.forEach((d, i) => assert.deepEqual(d, whole.dates[i]));
  const past = [...Array.from({ length: 300 }, (_, i) => ({ volatility: 1, rise: i % 3 !== 0 })), ...Array.from({ length: 50 }, () => ({ volatility: 5, rise: false }))]; const learnt = learnProbabilities(past, { ...PROTOCOL, groups: 2 });
  assert.equal(learnt.general, 200 / 350); assert.equal(learnt.probabilityOf(0.5), learnt.general, 'nobody there: the general share'); const few = learnProbabilities([{ volatility: 1, rise: true }, { volatility: 2, rise: false }], { ...PROTOCOL, groups: 2 }); assert.deepEqual(few.shares, [0.75, 0.25], 'few observations: halfway to the general share');
});
