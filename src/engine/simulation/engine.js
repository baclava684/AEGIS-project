/**
 * Moteur de simulation événementielle — recherche et paper trading uniquement.
 *
 * Séquence causale de chaque séance `t` :
 *   1. exécution à l'ouverture des ordres décidés après la clôture de `t−1` ;
 *   2. valorisation au close de `t` ;
 *   3. contrôle du drawdown et appel de la stratégie avec l'historique ≤ `t` ;
 *   4. mise en file des intentions pour `t+1`.
 *
 * Une stratégie ne reçoit jamais les barres futures. Les poids cibles sont
 * convertis en ordres au prix d'ouverture de la séance suivante. Les ordres
 * explicites market/limit/stop, les frais, le slippage, les volumes et les
 * exécutions partielles sont simulés. Aucun adaptateur de courtage n'existe.
 *
 * @module engine/simulation/engine
 */

import { affordableBuyQuantity, simulateFill, triggeredPrice, ORDER_SIDES, ORDER_TYPES } from './execution.js';
import { barsAt, createHistoryView, normalizeMarketBars } from './market.js';
import { summarizeSimulation } from './metrics.js';

const DEFAULT_CONFIG = Object.freeze({
  initialCash: 1_000_000,
  feeBps: 0,
  /** Tax paid by the buyer, in basis points: `(ticker, date) => number`. It is counted apart from the fees. */
  purchaseTaxBps: null,
  fixedFee: 0,
  slippageBps: 0,
  priceImpact: 0,
  maxVolumeShare: null,
  fractional: false,
  maxPositionWeight: 1,
  maxGrossExposure: 1,
  maxDrawdownPct: null,
  maxOrderNotional: Infinity,
  riskFreeRatePct: null,
  startDate: null,
  endDate: null,
  historyLookback: 260,
});

function assertConfig(config) {
  if (!(config.initialCash > 0)) throw new RangeError('initialCash must be strictly positive.');
  for (const key of ['feeBps', 'fixedFee', 'slippageBps', 'priceImpact']) {
    if (!Number.isFinite(config[key]) || config[key] < 0) throw new RangeError(`Invalid ${key}.`);
  }
  if (config.purchaseTaxBps !== null && typeof config.purchaseTaxBps !== 'function') throw new RangeError('Invalid purchaseTaxBps.');
  if (config.maxVolumeShare !== null && (!(config.maxVolumeShare > 0) || config.maxVolumeShare > 1)) {
    throw new RangeError('maxVolumeShare must be in (0, 1] or null.');
  }
  if (!(config.maxPositionWeight > 0) || config.maxPositionWeight > 1) throw new RangeError('maxPositionWeight must be in (0, 1].');
  if (!(config.maxGrossExposure > 0) || config.maxGrossExposure > 1) throw new RangeError('maxGrossExposure must be in (0, 1].');
  if (config.maxDrawdownPct !== null && (!(config.maxDrawdownPct > 0) || config.maxDrawdownPct >= 100)) {
    throw new RangeError('maxDrawdownPct must be in (0, 100) or null.');
  }
}

function normalizeTargets(rawTargets, knownTickers, config) {
  if (rawTargets === null || rawTargets === undefined) return null;
  if (typeof rawTargets !== 'object' || Array.isArray(rawTargets)) throw new TypeError('targets must be an object ticker → weight.');
  const weights = new Map();
  for (const [ticker, rawWeight] of Object.entries(rawTargets)) {
    if (!knownTickers.has(ticker)) throw new RangeError(`Target on unknown ticker: ${ticker}.`);
    const weight = Number(rawWeight);
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid target weight for ${ticker}: ${rawWeight}.`);
    if (weight > 0) weights.set(ticker, Math.min(weight, config.maxPositionWeight));
  }
  let gross = [...weights.values()].reduce((sum, value) => sum + value, 0);
  if (gross > config.maxGrossExposure && gross > 0) {
    const scale = config.maxGrossExposure / gross;
    for (const [ticker, weight] of weights) weights.set(ticker, weight * scale);
    gross = config.maxGrossExposure;
  }
  return { weights, gross };
}

function parseStrategyOutput(output) {
  if (output === null || output === undefined) return { targets: null, orders: [] };
  if (Array.isArray(output)) return { targets: null, orders: output };
  if (typeof output !== 'object') throw new TypeError('The strategy must return targets, orders, or both.');
  if (Object.hasOwn(output, 'targets') || Object.hasOwn(output, 'orders')) {
    return { targets: output.targets ?? null, orders: output.orders ?? [] };
  }
  return { targets: output, orders: [] };
}

/**
 * Exécute une stratégie sur des barres historiques.
 *
 * @param {Object} options
 * @param {Object[]|Map<string,Object[]>} options.bars Barres OHLCV.
 * @param {(context:Object)=>(Object|Object[]|undefined)} options.strategy
 * @returns {Object} Run card, courbe, ordres, exécutions et métriques.
 */
export function runEventBacktest({ bars, strategy, ...rawConfig }) {
  if (typeof strategy !== 'function') throw new TypeError('strategy must be a function.');
  const config = { ...DEFAULT_CONFIG, ...rawConfig };
  assertConfig(config);
  const { barsByTicker, calendar } = normalizeMarketBars(bars);
  const knownTickers = new Set(barsByTicker.keys());
  const activeDates = calendar.filter((date) => (!config.startDate || date >= config.startDate) && (!config.endDate || date <= config.endDate));
  if (!activeDates.length) throw new RangeError('No trading session in the requested window.');

  let cash = config.initialCash;
  let peakEquity = config.initialCash;
  let halted = false;
  let haltReason = null;
  let pendingTargets = null;
  let pendingOrders = [];
  let orderSequence = 0;
  const positions = new Map();
  const lastPrices = new Map();
  const state = {};
  const daily = [];
  const orders = [];
  const fills = [];
  const warnings = [];

  const positionQuantity = (ticker) => positions.get(ticker) || 0;
  const equityAt = (priceFor) => {
    let value = cash;
    for (const [ticker, quantity] of positions) {
      const price = priceFor(ticker);
      if (price !== null) value += quantity * price;
    }
    return value;
  };
  const makeOrder = (raw, createdAt) => {
    if (!raw || typeof raw !== 'object') throw new TypeError('Invalid order.');
    if (!knownTickers.has(raw.ticker)) throw new RangeError(`Order on unknown ticker: ${raw.ticker}.`);
    if (!ORDER_SIDES.includes(raw.side)) throw new RangeError(`Invalid order side: ${raw.side}.`);
    const type = raw.type || 'market';
    if (!ORDER_TYPES.includes(type)) throw new RangeError(`Invalid order type: ${type}.`);
    const quantity = Number(raw.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new RangeError('Invalid order quantity.');
    if (!config.fractional && !Number.isInteger(quantity)) throw new RangeError('Integer quantity required (fractional=false).');
    const timeInForce = raw.timeInForce || 'day';
    if (!['day', 'gtc'].includes(timeInForce)) throw new RangeError(`Invalid timeInForce: ${timeInForce}.`);
    if (type === 'limit' && !(raw.limitPrice > 0)) throw new RangeError('Limit order without limitPrice.');
    if (type === 'stop' && !(raw.stopPrice > 0)) throw new RangeError('Stop order without stopPrice.');
    orderSequence += 1;
    return {
      id: `ord_${String(orderSequence).padStart(6, '0')}`,
      ticker: raw.ticker,
      side: raw.side,
      type,
      quantity,
      filledQuantity: 0,
      limitPrice: raw.limitPrice ?? null,
      stopPrice: raw.stopPrice ?? null,
      timeInForce,
      tag: raw.tag || null,
      createdAt,
      status: 'pending',
      reason: null,
      fees: 0,
      taxes: 0,
      slippage: 0,
      fills: [],
    };
  };

  const recordFill = (order, date, fill, taxBps) => {
    if (!(fill.quantity > 0)) return;
    const cashDelta = order.side === 'buy' ? -(fill.notional + fill.fee) : fill.notional - fill.fee;
    cash += cashDelta;
    const previous = positionQuantity(order.ticker);
    const next = order.side === 'buy' ? previous + fill.quantity : previous - fill.quantity;
    if (next < -1e-9) throw new Error(`Negative position forbidden on ${order.ticker}.`);
    if (Math.abs(next) < 1e-12) positions.delete(order.ticker);
    else positions.set(order.ticker, next);
    const tax = fill.notional * taxBps / 10000;
    const execution = {
      order_id: order.id,
      date,
      ticker: order.ticker,
      side: order.side,
      type: order.type,
      quantity: fill.quantity,
      price: fill.price,
      notional: fill.notional,
      fee: fill.fee - tax,
      tax,
      slippage: fill.slippage,
      cash_after: cash,
      tag: order.tag,
    };
    fills.push(execution);
    order.fills.push(execution);
    order.filledQuantity += fill.quantity;
    order.fees += execution.fee;
    order.taxes += tax;
    order.slippage += fill.slippage;
  };

  const executeOrder = (order, date, bar) => {
    const remaining = order.quantity - order.filledQuantity;
    if (!(remaining > 0)) return;
    let maxQuantity = remaining;
    if (order.side === 'sell') {
      maxQuantity = Math.min(maxQuantity, positionQuantity(order.ticker));
      if (!(maxQuantity > 0)) {
        order.status = 'rejected';
        order.reason = 'no_position_to_sell';
        return;
      }
    }
    if (config.maxOrderNotional < Infinity) {
      const reference = bar ? triggeredPrice({ ...order, type: 'market' }, bar) : null;
      if (reference > 0) maxQuantity = Math.min(maxQuantity, config.maxOrderNotional / reference);
    }
    const taxBps = order.side === 'buy' && config.purchaseTaxBps ? config.purchaseTaxBps(order.ticker, date) : 0;
    const costs = { feeBps: config.feeBps + taxBps, fixedFee: config.fixedFee, fractional: config.fractional };
    const execute = (quantity) => simulateFill({ ...order, quantity: remaining }, bar, {
      ...costs, slippageBps: config.slippageBps, priceImpact: config.priceImpact, maxVolumeShare: config.maxVolumeShare, maxQuantity: Math.min(maxQuantity, quantity),
    });
    let fill = execute(maxQuantity);
    // Le prix rempli dépend de la quantité (impact) ; on réduit donc la
    // quantité jusqu'à ce que le coût total, frais compris, soit finançable.
    if (order.side === 'buy' && fill.quantity > 0) {
      for (let iteration = 0; iteration < 8 && fill.notional + fill.fee > cash + 1e-9; iteration += 1) {
        const affordable = affordableBuyQuantity(fill.price, cash, costs);
        if (!(affordable > 0) || affordable >= fill.quantity) {
          fill = { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'insufficient_cash' };
          break;
        }
        fill = execute(affordable);
      }
      // Garde-fou final : aucune exécution ne doit rendre le cash négatif,
      // même avec un impact de prix fortement non linéaire.
      if (fill.quantity > 0 && fill.notional + fill.fee > cash + 1e-9) {
        const affordable = affordableBuyQuantity(fill.price, cash, costs);
        fill = affordable > 0 && affordable < fill.quantity
          ? execute(affordable)
          : { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'insufficient_cash' };
      }
      if (fill.quantity > 0 && fill.notional + fill.fee > cash + 1e-9) {
        fill = { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'insufficient_cash' };
      }
    }
    if (!(fill.quantity > 0)) {
      order.reason = fill.reason;
      if (order.timeInForce === 'day') order.status = order.filledQuantity > 0 ? 'partial' : 'expired';
      else order.status = 'open'; // `gtc`: tried again at the next session
      return;
    }
    recordFill(order, date, fill, taxBps);
    if (order.filledQuantity >= order.quantity - 1e-9) {
      order.status = 'filled';
      order.reason = fill.reason;
    } else if (order.timeInForce === 'day') {
      order.status = 'partial';
      order.reason = fill.reason || 'partial_fill';
    } else {
      order.status = 'open';
      order.reason = fill.reason;
    }
  };

  const targetOrdersFor = (targets, date, todayBars) => {
    if (!targets) return [];
    const openPrice = (ticker) => todayBars.get(ticker)?.open ?? null;
    const equity = equityAt((ticker) => openPrice(ticker) ?? lastPrices.get(ticker) ?? null);
    const tickers = new Set([...positions.keys(), ...targets.weights.keys()]);
    const result = [];
    for (const ticker of tickers) {
      const price = openPrice(ticker);
      if (!(price > 0)) {
        if (positionQuantity(ticker) > 0 || (targets.weights.get(ticker) || 0) > 0) {
          warnings.push(`${date}: target ${ticker} not executable (no open).`);
        }
        continue;
      }
      const current = positionQuantity(ticker);
      const targetValue = equity * (targets.weights.get(ticker) || 0);
      const rawTargetQuantity = targetValue / price;
      const targetQuantity = config.fractional ? rawTargetQuantity : Math.floor(rawTargetQuantity + 1e-12);
      const delta = targetQuantity - current;
      if (Math.abs(delta) < 1e-12) continue;
      result.push(makeOrder({
        ticker,
        side: delta > 0 ? 'buy' : 'sell',
        quantity: Math.abs(delta),
        type: 'market',
        timeInForce: 'day',
        tag: 'target_rebalance',
      }, date));
    }
    return result;
  };

  const presented = new Set();
  for (const date of activeDates) {
    const todayBars = barsAt(barsByTicker, date);
    const dayOrders = [];
    const dayStartOrderCount = fills.length;
    let dayFees = 0;
    let dayTaxes = 0;
    let daySlippage = 0;
    let dayNotional = 0;

    // 1. Intentions de la veille : les ventes libèrent du cash avant achats.
    const targetOrders = targetOrdersFor(pendingTargets, date, todayBars);
    pendingTargets = null;
    const explicit = pendingOrders;
    pendingOrders = [];
    const allOrders = [...targetOrders, ...explicit];
    for (const order of allOrders) if (!presented.has(order)) { presented.add(order); orders.push(order); } // an order carried over is still one order
    dayOrders.push(...allOrders);
    const sellOrders = allOrders.filter((order) => order.side === 'sell');
    const buyOrders = allOrders.filter((order) => order.side === 'buy');
    for (const order of [...sellOrders, ...buyOrders]) {
      executeOrder(order, date, todayBars.get(order.ticker) || null);
      if (order.status === 'open' && order.timeInForce === 'gtc') pendingOrders.push(order);
    }

    // 2. Valorisation au close, sans forward-fill présenté comme une cotation.
    const closePrice = (ticker) => todayBars.get(ticker)?.close ?? lastPrices.get(ticker) ?? null;
    const equity = equityAt(closePrice);
    const positionsValue = equity - cash;
    peakEquity = Math.max(peakEquity, equity);
    const drawdownPct = peakEquity > 0 ? (equity / peakEquity - 1) * 100 : -100;
    const stalePositions = [...positions.keys()].filter((ticker) => !todayBars.has(ticker));
    if (stalePositions.length) warnings.push(`${date}: ${stalePositions.length} position(s) valued at the last known price.`);

    for (const fill of fills.slice(dayStartOrderCount)) {
      dayFees += fill.fee;
      dayTaxes += fill.tax;
      daySlippage += fill.slippage;
      dayNotional += fill.notional;
    }
    daily.push({
      date,
      cash,
      positions_value: positionsValue,
      equity,
      daily_return: daily.length ? equity / daily.at(-1).equity - 1 : null,
      drawdown_pct: drawdownPct,
      net_exposure_pct: equity > 0 ? positionsValue / equity * 100 : null,
      gross_exposure_pct: equity > 0 ? positionsValue / equity * 100 : null,
      turnover_pct: equity > 0 ? dayNotional / equity * 100 : null,
      fees: dayFees,
      taxes: dayTaxes,
      slippage: daySlippage,
      orders: dayOrders.length,
      fills: fills.length - dayStartOrderCount,
      halted,
      stale_positions: stalePositions,
    });

    if (equity <= 0) {
      halted = true;
      haltReason = 'equity_depleted';
    }
    if (!halted && config.maxDrawdownPct !== null && drawdownPct <= -config.maxDrawdownPct) {
      halted = true;
      haltReason = `max_drawdown_${config.maxDrawdownPct}pct`;
      warnings.push(`${date}: risk halt (${haltReason}); liquidation at the next open.`);
    }

    // 3. Décision après clôture, exécutable seulement à la séance suivante.
    if (halted) {
      pendingTargets = { weights: new Map(), gross: 0 };
      pendingOrders = [];
    } else {
      const history = createHistoryView({ barsByTicker, calendar, currentDate: date, defaultLookback: config.historyLookback });
      const context = Object.freeze({
        date,
        history,
        state,
        portfolio: Object.freeze({
          cash,
          equity,
          peakEquity,
          drawdownPct,
          positions: Object.freeze(Object.fromEntries(positions)),
          weights: Object.freeze(Object.fromEntries([...positions].map(([ticker, quantity]) => {
            const price = closePrice(ticker);
            return [ticker, price !== null && equity > 0 ? quantity * price / equity : null];
          }))),
        }),
        config: Object.freeze({ ...config }),
      });
      const output = parseStrategyOutput(strategy(context));
      pendingTargets = normalizeTargets(output.targets, knownTickers, config);
      if (!Array.isArray(output.orders)) throw new TypeError('orders must be an array.');
      pendingOrders = pendingOrders.concat(output.orders.map((order) => makeOrder(order, date)));
    }

    // Les clôtures du jour deviennent le dernier prix connu pour les séances
    // sans cotation ; elles ne sont jamais présentées comme une nouvelle barre.
    for (const [ticker, bar] of todayBars) lastPrices.set(ticker, bar.close);
  }

  for (const order of pendingOrders) {
    if (!orders.includes(order)) orders.push(order);
    if (order.status === 'pending' || order.status === 'open') {
      order.status = 'cancelled';
      order.reason = 'backtest_ended';
    }
  }

  const { purchaseTaxBps, ...settings } = config;
  const metrics = summarizeSimulation({
    dates: daily.map((row) => row.date),
    equity: daily.map((row) => row.equity),
    cash: daily.map((row) => row.cash),
    positionsValue: daily.map((row) => row.positions_value),
    turnover: daily.map((row) => (row.turnover_pct ?? 0) / 100),
    fees: daily.map((row) => row.fees),
    taxes: daily.map((row) => row.taxes),
    slippage: daily.map((row) => row.slippage),
    orders,
    fills,
    initialCash: config.initialCash,
    riskFreeRatePct: config.riskFreeRatePct,
  });

  return {
    model: 'aegis-event-driven',
    version: '1.0.0',
    mode: 'research_backtest_only',
    real_orders_enabled: false,
    status: halted ? 'halted' : 'completed',
    halt_reason: haltReason,
    config: {
      ...settings,
      purchaseTaxes: Boolean(purchaseTaxBps),
      maxOrderNotional: Number.isFinite(config.maxOrderNotional) ? config.maxOrderNotional : null,
    },
    dates: daily.map((row) => row.date),
    daily,
    orders,
    fills,
    metrics,
    warnings,
    state,
  };
}