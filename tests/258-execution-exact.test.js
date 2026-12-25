import test from 'node:test';
import assert from 'node:assert/strict';
import { affordableBuyQuantity, roundMoney, simulateFill, triggeredPrice } from '../src/engine/simulation/execution.js';

const BAR = { open: 50, high: 52, low: 48, close: 51, volume: 1_000 };
const near = (seen, expected) => assert.ok(Math.abs(seen - expected) < 1e-9, `${seen}, expected ${expected}`);

test('Price of an order: the opening when it is already good, the threshold when the day reaches it, nothing otherwise', () => {
  const price = (side, type, threshold) => triggeredPrice({ side, type, quantity: 1, [type === 'limit' ? 'limitPrice' : 'stopPrice']: threshold }, BAR);
  const at = (side, type) => [52.01, 52, 50.5, 50, 49.5, 48, 47.99].map((threshold) => price(side, type, threshold));
  assert.deepEqual(at('buy', 'limit'), [50, 50, 50, 50, 49.5, 48, null]);
  assert.deepEqual(at('sell', 'limit'), [null, 52, 50.5, 50, 50, 50, 50]);
  assert.deepEqual(at('buy', 'stop'), [null, 52, 50.5, 50, 50, 50, 50]);
  assert.deepEqual(at('sell', 'stop'), [50, 50, 50, 50, 49.5, 48, null]);
  assert.deepEqual([triggeredPrice({ side: 'buy', quantity: 1 }, BAR), triggeredPrice({ side: 'sell', type: 'market', quantity: 1 }, BAR)], [50, 50]);
  for (const threshold of [undefined, 0, -1]) for (const type of ['limit', 'stop']) assert.throws(() => price('buy', type, threshold), RangeError);
  assert.equal(price('buy', 'limit', 0.5), null, 'a threshold below one is a threshold');
  assert.throws(() => triggeredPrice({ side: 'buy', type: 'other', quantity: 1 }, BAR), RangeError);
});

test('What the cash can buy, the fees included, never one share too many', () => {
  assert.deepEqual([affordableBuyQuantity(10, 100), affordableBuyQuantity(10, 99.99), affordableBuyQuantity(10, 1), affordableBuyQuantity(0.5, 1)], [10, 9, 0, 2]);
  assert.deepEqual([affordableBuyQuantity(10, 100.1, { feeBps: 10 }), affordableBuyQuantity(10, 100.09, { feeBps: 10 }), affordableBuyQuantity(10, 105, { fixedFee: 5 }), affordableBuyQuantity(10, 104.99, { fixedFee: 5 })], [10, 9, 10, 9]);
  assert.deepEqual([[0, 100], [-1, 100], [10, 0], [10, -5]].map(([price, cash]) => affordableBuyQuantity(price, cash)), [0, 0, 0, 0]);
  assert.deepEqual([affordableBuyQuantity(10, 5, { fixedFee: 5 }), affordableBuyQuantity(1, 5, { fixedFee: 9 })], [0, 0]);
  near(affordableBuyQuantity(8, 100, { fractional: true }), 12.5);
});

test('An execution: adverse slippage, fees, share of the volume, impact of the size', () => {
  const costs = { feeBps: 10, slippageBps: 8, fixedFee: 1 };
  const buy = simulateFill({ side: 'buy', quantity: 20 }, BAR, costs);
  near(buy.price, 50.04); near(buy.notional, 1_000.8); near(buy.fee, 2.0008); near(buy.slippage, 0.8);
  assert.deepEqual([buy.quantity, buy.reason], [20, null]);
  near(simulateFill({ side: 'sell', quantity: 20 }, BAR, costs).price, 49.96);
  const share = (quantity, options) => { const fill = simulateFill({ side: 'buy', quantity }, BAR, options); return [fill.quantity, fill.reason]; };
  assert.deepEqual([share(100, { maxVolumeShare: 0.05 }), share(49, { maxVolumeShare: 0.05 }), share(100, { maxVolumeShare: 0.0009 }), share(2.9, {}), share(0.9, {}), share(100, { maxQuantity: 7 }), share(100, { maxQuantity: 0 })], [[50, null], [49, null], [0, 'volume_cap'], [2, null], [0, 'zero_quantity'], [7, null], [0, 'zero_quantity']]);
  assert.deepEqual([share(0.9, { fractional: true }), share(100, { fractional: true, maxVolumeShare: 0.0005 })], [[0.9, null], [0.5, null]]);
  // A tenth of the volume, with an impact of 0.1: 50 × 0.1 × 0.1² = 0.05.
  near(simulateFill({ side: 'buy', quantity: 100 }, BAR, { priceImpact: 0.1 }).price, 50.05);
  near(simulateFill({ side: 'buy', quantity: 100 }, BAR, { priceImpact: -5 }).price, 50);
  near(simulateFill({ side: 'sell', quantity: 1 }, { ...BAR, open: 0.00005, volume: 10 }, { slippageBps: 9_000 }).price, 0.0001);
});

test('A limit is never passed by the slippage, and the opening can be better', () => {
  const at = (side, limitPrice) => simulateFill({ side, type: 'limit', quantity: 1, limitPrice }, BAR, { slippageBps: 100 }).price;
  near(at('buy', 49), 49); near(at('buy', 50.2), 50.2); near(at('buy', 60), 50.5);
  near(at('sell', 51), 51); near(at('sell', 49.8), 49.8); near(at('sell', 40), 49.5);
  near(simulateFill({ side: 'sell', type: 'stop', quantity: 1, stopPrice: 49 }, BAR, { slippageBps: 100 }).price, 48.51);
});

test('Nothing is executed without a session, a volume or a threshold reached; an order that means nothing is refused', () => {
  const reason = (order, bar, options) => { const fill = simulateFill({ side: 'buy', quantity: 5, ...order }, bar, options); assert.deepEqual([fill.quantity, fill.price, fill.notional, fill.fee, fill.slippage], [0, null, 0, 0, 0]); return fill.reason; };
  assert.deepEqual([reason({}, null), reason({ type: 'limit', limitPrice: 40 }, BAR), reason({}, { ...BAR, volume: 0 }, { maxVolumeShare: 0.05 }), reason({}, { ...BAR, volume: null }, { maxVolumeShare: 0.05 })], ['no_market_bar', 'not_triggered', 'no_reported_volume', 'no_reported_volume']);
  assert.equal(simulateFill({ side: 'buy', quantity: 5 }, { ...BAR, volume: null }).quantity, 5, 'without a limit on the volume, none is needed');
  for (const order of [{ side: 'hold', quantity: 1 }, { side: 'buy', quantity: 0 }, { side: 'buy', quantity: -1 }, { side: 'buy', quantity: NaN }, null]) assert.throws(() => simulateFill(order, BAR), RangeError);
  assert.deepEqual([roundMoney(1.005), roundMoney(2.345678), roundMoney(NaN)], [1, 2.35, null]);
});
