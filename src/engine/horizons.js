/** Horizons de prévision acceptés par l'API, le pipeline et les outils MCP. */
export const FORECAST_HORIZON_DAYS = Object.freeze({
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1A': 365,
});

export function resolveForecastHorizon(value, { defaultValue = '3M' } = {}) {
  const horizon = value === undefined || value === null || value === '' ? defaultValue : value;
  if (typeof horizon !== 'string' || !Object.hasOwn(FORECAST_HORIZON_DAYS, horizon)) {
    const err = new Error(`Horizon invalide : ${String(horizon)}. Valeurs admises : ${Object.keys(FORECAST_HORIZON_DAYS).join(', ')}.`);
    err.statusCode = 400;
    err.code = 'INVALID_HORIZON';
    throw err;
  }
  return { horizon, days: FORECAST_HORIZON_DAYS[horizon] };
}
