/**
 * Which part of a forecast misled it most? The median is a sum: the layers of information, the trend of the past prices, a correction, an allowance for volatility. The
 * layers are often its smallest part (0.5 point out of 6 in eight simulated months): blaming one of them for every error taught nothing.
 */

function parse(json, fallback) {
  try { return JSON.parse(json || '') ?? fallback; } catch { return fallback; }
}

/** The layer that pointed the wrong way with the most weight, or null when none did. */
function worstLayer(drivers, up) {
  const wrong = drivers.filter((d) => Math.sign(d.direction || 0) === -up);
  return wrong.sort((a, b) => Math.abs(b.direction * (b.weight || 0.1)) - Math.abs(a.direction * (a.weight || 0.1)))[0] ?? null;
}

/**
 * @param {{ drivers_json?: string, model_json?: string, reference_price: number }} forecast
 * @param {number} price what the stock was worth on the target date
 * @returns {{ key: string, direction: number | null }} key of a layer, or `price_trend`, `median_correction`, `volatility_allowance`, `no_part`
 */
export function partAtFault(forecast, price) {
  const up = price >= forecast.reference_price ? 1 : -1;
  const layer = worstLayer(parse(forecast.drivers_json, []), up);
  const model = parse(forecast.model_json, {});
  const information = model.information_shrinkage ?? 1;
  const parts = [
    ['price_trend', ((model.trend_alpha ?? 0) + (model.mean_reversion ?? 0)) * information],
    ['median_correction', Math.log1p(model.location_bias_applied ?? 0)],
    ['volatility_allowance', -(model.volatility_drag ?? 0)],
  ].filter(([, move]) => Math.sign(move) === -up);
  const [worst] = parts.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  // Without the details of the model (forecasts of the first versions), only the layers are known.
  const layers = Number.isFinite(model.signal_alpha) ? -up * model.signal_alpha * information : Infinity;
  if (layer && layers > 0 && layers >= Math.abs(worst?.[1] ?? 0)) return { key: layer.layer, direction: layer.direction };
  return worst ? { key: worst[0], direction: null } : { key: 'no_part', direction: null };
}
