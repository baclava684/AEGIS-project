/**
 * Modèles d'exécution simulée — aucun connecteur réel.
 *
 * Les ordres décidés après la clôture de `t` sont présentés à la séance
 * suivante. Le prix de référence est l'ouverture (ou le seuil d'un ordre
 * limite/stop), jamais la clôture déjà utilisée pour décider. Le slippage est
 * adverse et déterministe ; la participation au volume peut plafonner la
 * quantité exécutée. Les frais fixes et proportionnels sont prélevés sur
 * chaque exécution.
 *
 * @module engine/simulation/execution
 */

export const ORDER_TYPES = Object.freeze(['market', 'limit', 'stop']);
export const ORDER_SIDES = Object.freeze(['buy', 'sell']);

export function roundMoney(value) {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : null;
}

/** Prix déclenché par le type d'ordre sur la barre d'exécution, sinon null. */
export function triggeredPrice(order, bar) {
  const type = order.type || 'market';
  if (type === 'market') return bar.open;
  if (type === 'limit') {
    if (!(order.limitPrice > 0)) throw new RangeError('Un ordre limite exige limitPrice > 0.');
    if (order.side === 'buy') {
      if (bar.open <= order.limitPrice) return bar.open;
      return bar.low <= order.limitPrice ? order.limitPrice : null;
    }
    if (bar.open >= order.limitPrice) return bar.open;
    return bar.high >= order.limitPrice ? order.limitPrice : null;
  }
  if (type === 'stop') {
    if (!(order.stopPrice > 0)) throw new RangeError('Un ordre stop exige stopPrice > 0.');
    if (order.side === 'buy') {
      if (bar.open >= order.stopPrice) return bar.open;
      return bar.high >= order.stopPrice ? order.stopPrice : null;
    }
    if (bar.open <= order.stopPrice) return bar.open;
    return bar.low <= order.stopPrice ? order.stopPrice : null;
  }
  throw new RangeError(`Type d'ordre inconnu : ${type}.`);
}

/** Quantité maximale achetable avec une trésorerie et des frais donnés. */
export function affordableBuyQuantity(price, cash, { feeBps = 0, fixedFee = 0, fractional = false } = {}) {
  if (!(price > 0) || !(cash > 0)) return 0;
  const budget = cash - fixedFee;
  if (budget <= 0) return 0;
  const raw = budget / (price * (1 + feeBps / 10000));
  return fractional ? Math.max(0, raw) : Math.max(0, Math.floor(raw + 1e-12));
}

/**
 * Exécute une quantité au plus sur une barre.
 *
 * @returns {{quantity:number, price:number, notional:number, fee:number,
 *            slippage:number, reason:string|null}}
 */
export function simulateFill(order, bar, {
  feeBps = 0,
  fixedFee = 0,
  slippageBps = 0,
  priceImpact = 0,
  maxVolumeShare = null,
  fractional = false,
  maxQuantity = Infinity,
} = {}) {
  if (!ORDER_SIDES.includes(order?.side)) throw new RangeError(`Sens d'ordre invalide : ${order?.side}.`);
  if (!Number.isFinite(order.quantity) || order.quantity <= 0) throw new RangeError('Quantité d’ordre invalide.');
  if (!bar) return { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'no_market_bar' };
  const basePrice = triggeredPrice(order, bar);
  if (basePrice === null) return { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'not_triggered' };
  let quantity = Math.min(Math.abs(order.quantity), maxQuantity);
  if (!fractional) quantity = Math.floor(quantity + 1e-12);
  if (!(quantity > 0)) return { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'zero_quantity' };

  if (maxVolumeShare !== null) {
    if (!(bar.volume > 0)) {
      return { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'no_reported_volume' };
    }
    const volumeCap = bar.volume * maxVolumeShare;
    quantity = Math.min(quantity, fractional ? volumeCap : Math.floor(volumeCap + 1e-12));
    if (!(quantity > 0)) return { quantity: 0, price: null, notional: 0, fee: 0, slippage: 0, reason: 'volume_cap' };
  }

  const participation = bar.volume > 0 ? quantity / bar.volume : 0;
  const fixedImpact = basePrice * slippageBps / 10000;
  const volumeImpact = basePrice * Math.max(0, priceImpact) * participation * participation;
  const adverse = fixedImpact + volumeImpact;
  let price = order.side === 'buy' ? basePrice + adverse : Math.max(0.0001, basePrice - adverse);
  // Un ordre limite ne peut pas être exécuté au-delà de sa limite, même avec
  // le modèle de slippage. Le prix d'ouverture peut en revanche l'améliorer.
  if (order.type === 'limit') {
    price = order.side === 'buy' ? Math.min(price, order.limitPrice) : Math.max(price, order.limitPrice);
  }
  const notional = quantity * price;
  const fee = fixedFee + notional * feeBps / 10000;
  return {
    quantity,
    price,
    notional,
    fee,
    slippage: Math.abs(price - basePrice) * quantity,
    reason: null,
  };
}