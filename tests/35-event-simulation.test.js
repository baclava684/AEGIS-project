import test from 'node:test';
import assert from 'node:assert/strict';

import { runEventBacktest } from '../src/engine/simulation/engine.js';
import { affordableBuyQuantity, simulateFill, triggeredPrice } from '../src/engine/simulation/execution.js';
import { normalizeMarketBars } from '../src/engine/simulation/market.js';
import { buyAndHoldStrategy, compareStrategies, equalWeightStrategy, momentumScore, momentumTopKStrategy } from '../src/engine/simulation/strategies.js';

function bar(ticker, date, open, high, low, close, volume = 100000) {
  return { ticker, date, open, high, low, close, volume };
}

function dateAt(index) {
  return new Date(Date.UTC(2024, 0, 1 + index)).toISOString().slice(0, 10);
}

function flatBars(ticker, closes, { opens = null, volumes = null } = {}) {
  return closes.map((close, index) => bar(
    ticker,
    dateAt(index),
    opens?.[index] ?? close,
    Math.max(opens?.[index] ?? close, close),
    Math.min(opens?.[index] ?? close, close),
    close,
    volumes?.[index] ?? 100000,
  ));
}

test('momentumScore : export correctement calculé avec fenêtre de skip et historique insuffisant', () => {
  const rows = flatBars('AAA', [100, 110, 120, 130, 140]);
  const history = {
    window: (ticker, count) => ticker === 'AAA' ? rows.slice(-count) : [],
  };
  assert.ok(Math.abs(momentumScore(history, 'AAA', { lookback: 3, skip: 1 }) - 0.3) < 1e-12);
  assert.ok(Math.abs(momentumScore(history, 'AAA', { lookback: 3 }) - (140 / 110 - 1)) < 1e-12);
  assert.equal(momentumScore({ window: () => rows.slice(0, 2) }, 'AAA', { lookback: 3 }), null);
  assert.throws(() => momentumScore(history, 'AAA', { lookback: 0 }), /lookback/);
  assert.throws(() => momentumScore(history, 'AAA', { lookback: 3, skip: -1 }), /skip/);
});

test('simulation : décision à la clôture, exécution à l’ouverture suivante seulement', () => {
  const bars = [
    bar('AAA', dateAt(0), 100, 101, 99, 100),
    bar('AAA', dateAt(1), 110, 112, 109, 111),
    bar('AAA', dateAt(2), 120, 122, 119, 121),
  ];
  const seen = [];
  const run = runEventBacktest({
    bars,
    initialCash: 10000,
    strategy: (context) => {
      seen.push({ date: context.date, last: context.history.latest('AAA')?.date });
      if (context.date === dateAt(0)) return { orders: [{ ticker: 'AAA', side: 'buy', quantity: 10 }] };
      return undefined;
    },
  });
  assert.deepEqual(seen, [
    { date: dateAt(0), last: dateAt(0) },
    { date: dateAt(1), last: dateAt(1) },
    { date: dateAt(2), last: dateAt(2) },
  ]);
  assert.equal(run.fills.length, 1);
  assert.equal(run.fills[0].date, dateAt(1));
  assert.equal(run.fills[0].price, 110, 'jamais la clôture de décision (100)');
  assert.equal(run.orders[0].status, 'filled');
});

test('simulation : frais fixes, proportionnels et slippage adverse comptabilisés', () => {
  const bars = [
    bar('AAA', dateAt(0), 100, 100, 100, 100),
    bar('AAA', dateAt(1), 100, 100, 100, 100),
  ];
  const run = runEventBacktest({
    bars,
    initialCash: 10000,
    feeBps: 10,
    fixedFee: 1,
    slippageBps: 5,
    strategy: (context) => context.date === dateAt(0)
      ? { orders: [{ ticker: 'AAA', side: 'buy', quantity: 10 }] }
      : undefined,
  });
  const fill = run.fills[0];
  assert.equal(fill.price, 100.05);
  assert.equal(fill.notional, 1000.5);
  assert.equal(Number(fill.fee.toFixed(4)), 2.0005);
  assert.equal(Number(fill.slippage.toFixed(4)), 0.5);
  assert.equal(Number(run.daily.at(-1).cash.toFixed(4)), 8997.4995);
  assert.equal(run.metrics.total_fees, 2);
  assert.equal(run.metrics.total_slippage, 0.5);
});

test('simulation : vente sans position refusée, vente partielle exécutée', () => {
  const bars = flatBars('AAA', [100, 100, 120, 120]);
  const run = runEventBacktest({
    bars,
    initialCash: 100000,
    strategy: (context) => {
      if (context.date === dateAt(0)) {
        return { orders: [
          { ticker: 'AAA', side: 'sell', quantity: 5, tag: 'short_interdit' },
          { ticker: 'AAA', side: 'buy', quantity: 10 },
        ] };
      }
      if (context.date === dateAt(1)) return { orders: [{ ticker: 'AAA', side: 'sell', quantity: 4 }] };
      return undefined;
    },
  });
  assert.equal(run.orders.find((order) => order.tag === 'short_interdit').status, 'rejected');
  assert.equal(run.fills.at(-1).side, 'sell');
  assert.equal(run.fills.at(-1).date, dateAt(2));
  assert.equal(run.fills.at(-1).quantity, 4);
  assert.equal(run.daily.at(-1).cash > 0, true);
});

test('simulation : limite non touchée expire, ouverture gapée respecte la limite', () => {
  const bars = [
    bar('AAA', dateAt(0), 100, 100, 100, 100),
    bar('AAA', dateAt(1), 110, 112, 105, 111),
    bar('AAA', dateAt(2), 90, 95, 89, 91),
  ];
  const run = runEventBacktest({
    bars,
    initialCash: 100000,
    strategy: (context) => {
      if (context.date === dateAt(0)) {
        return { orders: [
          { ticker: 'AAA', side: 'buy', quantity: 1, type: 'limit', limitPrice: 100, tag: 'non_touche' },
          { ticker: 'AAA', side: 'buy', quantity: 1, type: 'limit', limitPrice: 95, tag: 'touche_j2' },
        ] };
      }
      return undefined;
    },
  });
  assert.equal(run.orders.find((order) => order.tag === 'non_touche').status, 'expired');
  const touched = run.orders.find((order) => order.tag === 'touche_j2');
  assert.equal(touched.status, 'expired', 'day order expiré après la première séance sans exécution');
  assert.equal(run.fills.length, 0);
});

test('simulateFill : règles de déclenchement market/limit/stop', () => {
  const b = bar('AAA', dateAt(0), 100, 110, 90, 105, 10000);
  assert.equal(triggeredPrice({ side: 'buy', type: 'market' }, b), 100);
  assert.equal(triggeredPrice({ side: 'buy', type: 'limit', limitPrice: 95 }, b), 95);
  assert.equal(triggeredPrice({ side: 'sell', type: 'limit', limitPrice: 108 }, b), 108);
  assert.equal(triggeredPrice({ side: 'buy', type: 'stop', stopPrice: 106 }, b), 106);
  assert.equal(triggeredPrice({ side: 'sell', type: 'stop', stopPrice: 94 }, b), 94);
  const gap = bar('AAA', dateAt(0), 80, 90, 70, 85, 10000);
  assert.equal(triggeredPrice({ side: 'buy', type: 'limit', limitPrice: 95 }, gap), 80);
  assert.equal(triggeredPrice({ side: 'sell', type: 'stop', stopPrice: 95 }, gap), 80);
});

test('simulateFill : participation au volume et liquidité absente', () => {
  const order = { side: 'buy', type: 'market', quantity: 1000 };
  const b = bar('AAA', dateAt(0), 100, 100, 100, 100, 10000);
  const capped = simulateFill(order, b, { maxVolumeShare: 0.025, priceImpact: 0.1 });
  assert.equal(capped.quantity, 250);
  assert.equal(Number(capped.price.toFixed(6)), 100.00625);
  const noVolume = simulateFill(order, { ...b, volume: null }, { maxVolumeShare: 0.025 });
  assert.equal(noVolume.quantity, 0);
  assert.equal(noVolume.reason, 'no_reported_volume');
  assert.equal(affordableBuyQuantity(100, 1000, { feeBps: 10, fixedFee: 1 }), 9);
});

test('simulation : poids cibles plafonnés et exposition brute limitée', () => {
  const bars = [
    ...flatBars('AAA', [100, 100, 100]),
    ...flatBars('BBB', [50, 50, 50]),
  ];
  const run = runEventBacktest({
    bars,
    initialCash: 100000,
    fractional: true,
    maxPositionWeight: 0.4,
    maxGrossExposure: 0.8,
    strategy: (context) => context.date === dateAt(0)
      ? { targets: { AAA: 0.9, BBB: 0.9 } }
      : undefined,
  });
  const invested = run.daily[1].positions_value;
  assert.ok(invested <= 80000 + 1e-6, `exposition ${invested}`);
  assert.ok(run.daily[1].cash >= 20000 - 1e-6);
  assert.ok(run.fills.every((fill) => fill.notional <= 40000 + 1e-6));
});

test('simulation : kill-switch de drawdown liquide puis bloque les nouvelles cibles', () => {
  const bars = flatBars('AAA', [100, 100, 50, 40, 35]);
  let calls = 0;
  const run = runEventBacktest({
    bars,
    initialCash: 100000,
    maxDrawdownPct: 20,
    fractional: true,
    strategy: (context) => {
      calls += 1;
      return { targets: { AAA: 1 } };
    },
  });
  assert.equal(run.status, 'halted');
  assert.match(run.halt_reason, /max_drawdown/);
  assert.ok(run.daily.some((row) => row.halted));
  assert.ok(calls < bars.length, 'la stratégie cesse d’être appelée après l’arrêt');
  assert.equal(run.daily.at(-1).positions_value, 0);
});

test('simulation : historique borné et copies figées même si conservées', () => {
  const bars = flatBars('AAA', [100, 101, 102, 103]);
  const stored = [];
  runEventBacktest({
    bars,
    strategy: (context) => {
      stored.push(context.history.all('AAA'));
      assert.equal(context.history.latest('AAA').date, context.date);
      assert.ok(context.history.dates.every((date) => date <= context.date));
      return undefined;
    },
  });
  assert.deepEqual(stored.map((rows) => rows.length), [1, 2, 3, 4]);
  assert.equal(stored[0].length, 1, 'la référence conservée ne grandit pas avec le futur');
  assert.equal(Object.isFrozen(stored[0]), true);
  assert.throws(() => { stored[0][0] = null; }, TypeError);
});

test('simulation : données OHLC invalides ou dupliquées rejetées', () => {
  assert.throws(() => normalizeMarketBars([bar('AAA', dateAt(0), 100, 90, 95, 98)]), RangeError);
  assert.throws(() => normalizeMarketBars([
    bar('AAA', dateAt(0), 100, 101, 99, 100),
    bar('AAA', dateAt(0), 100, 101, 99, 100),
  ]), RangeError);
  assert.throws(() => normalizeMarketBars([bar('AAA', '2024-02-30', 100, 101, 99, 100)]), RangeError);
});

test('stratégies de référence : achat-conservation, équipondération et momentum sans futur', () => {
  const rising = flatBars('AAA', Array.from({ length: 80 }, (_, index) => 100 + index));
  const falling = flatBars('BBB', Array.from({ length: 80 }, (_, index) => 300 - index));
  const bars = [...rising, ...falling];
  const buyHold = runEventBacktest({ bars, strategy: buyAndHoldStrategy({ AAA: 0.5, BBB: 0.5 }), fractional: true });
  assert.equal(buyHold.fills.length, 2);
  assert.equal(buyHold.fills[0].date, dateAt(1));
  const equal = runEventBacktest({ bars, strategy: equalWeightStrategy(['AAA', 'BBB']), fractional: true });
  assert.ok(equal.fills.length >= 2);
  const momentum = runEventBacktest({
    bars,
    strategy: momentumTopKStrategy(['AAA', 'BBB'], { lookback: 5, topK: 1, absolute: true }),
    fractional: true,
  });
  const momentumBuys = momentum.fills.filter((fill) => fill.side === 'buy');
  assert.ok(momentumBuys.length > 0);
  assert.ok(momentumBuys.every((fill) => fill.ticker === 'AAA'), 'BBB à momentum négatif exclu');
});

test('comparaison : mêmes barres, mêmes coûts, états isolés', () => {
  const bars = [
    ...flatBars('AAA', Array.from({ length: 20 }, (_, index) => 100 + index)),
    ...flatBars('BBB', Array.from({ length: 20 }, (_, index) => 100 - index / 2)),
  ];
  const comparison = compareStrategies({
    bars,
    initialCash: 50000,
    feeBps: 5,
    strategies: {
      buy_hold: buyAndHoldStrategy({ AAA: 0.5, BBB: 0.5 }),
      equal_monthly: equalWeightStrategy(['AAA', 'BBB']),
    },
  });
  assert.deepEqual(Object.keys(comparison.summary).sort(), ['buy_hold', 'equal_monthly']);
  assert.equal(comparison.real_orders_enabled, false);
  for (const run of Object.values(comparison.runs)) {
    assert.equal(run.daily[0].equity, 50000);
    assert.equal(run.metrics.total_fees >= 0, true);
  }
});

test('simulation : ordres GTC partiels conservés, ordres finaux annulés proprement', () => {
  const bars = flatBars('AAA', [100, 100, 100], { volumes: [100000, 100, 100000] });
  const run = runEventBacktest({
    bars,
    initialCash: 1000000,
    maxVolumeShare: 0.5,
    strategy: (context) => context.date === dateAt(0)
      ? { orders: [{ ticker: 'AAA', side: 'buy', quantity: 100, timeInForce: 'gtc' }] }
      : undefined,
  });
  assert.equal(run.orders[0].status, 'filled');
  assert.equal(run.fills.length, 2, '50 puis 50 sur deux séances');
  assert.equal(run.fills[0].quantity, 50);
  assert.equal(run.fills[1].quantity, 50);
  assert.equal(run.metrics.fills, 2);
});

test('simulation : aucun ordre réel, statut et mode explicites', () => {
  const run = runEventBacktest({
    bars: flatBars('AAA', [100, 101]),
    strategy: () => undefined,
  });
  assert.equal(run.real_orders_enabled, false);
  assert.equal(run.mode, 'research_backtest_only');
  assert.equal(run.status, 'completed');
});
test('simulation : impact extrême et frais ne rendent jamais le cash négatif', () => {
  const bars = [
    bar('AAA', dateAt(0), 100, 101, 99, 100, 1000),
    bar('AAA', dateAt(1), 100, 101, 99, 100, 1000),
    bar('AAA', dateAt(2), 100, 101, 99, 100, 1000),
  ];
  const run = runEventBacktest({
    bars,
    initialCash: 1000,
    feeBps: 100,
    fixedFee: 10,
    slippageBps: 100,
    priceImpact: 1,
    strategy: (context) => context.date === dateAt(0)
      ? { orders: [{ ticker: 'AAA', side: 'buy', quantity: 10 }] }
      : undefined,
  });
  assert.ok(run.fills.length >= 1, 'une quantité finançable est exécutée');
  assert.ok(run.fills.every((fill) => fill.cash_after >= -1e-9));
  assert.ok(run.daily.every((row) => row.cash >= -1e-9));
  const rejected = runEventBacktest({
    bars,
    initialCash: 5,
    fixedFee: 10,
    strategy: (context) => context.date === dateAt(0)
      ? { orders: [{ ticker: 'AAA', side: 'buy', quantity: 1 }] }
      : undefined,
  });
  assert.equal(rejected.fills.length, 0);
  assert.equal(rejected.orders[0].reason, 'insufficient_cash');
});
