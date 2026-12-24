import { marketDate } from './marketQuotes.js';
import { mean } from './statistics.js';

/**
 * Mean error of the median forecast (P50), next to the error of the simplest forecast there is: "the price will not move". An error of 8% says
 * nothing alone: it is good if prices moved by 12%, and useless if they moved by 7%. In % of the price on the day of the forecast, so that
 * stocks of very different prices can be compared.
 */
/** Below this number of forecasts, a month is shown but not counted as better or worse. */
export const MIN_FORECASTS_PER_MONTH = 10;
const MONTHS_SHOWN = 12;

const rounded = (value) => (value === null ? null : Number(value.toFixed(2)));

function errors(rows) {
  const model = mean(rows.map((r) => Math.abs(r.outcome_price - r.p50) / r.reference_price * 100));
  const noChange = mean(rows.map((r) => Math.abs(r.outcome_price - r.reference_price) / r.reference_price * 100));
  return { n: rows.length, mean_error_pct: rounded(model), no_change_error_pct: rounded(noChange), better: model === null ? null : model < noChange };
}

/**
 * @param {Array<{ p50: number, reference_price: number, outcome_price: number, resolved_at: string }>} rows verified forecasts, with valid prices
 * @param {{ timezone?: string }} [options]
 */
export function forecastError(rows, { timezone = 'Europe/Paris' } = {}) {
  const months = new Map();
  for (const row of rows) {
    const instant = new Date(row.resolved_at);
    if (Number.isNaN(instant.getTime())) continue;
    const month = marketDate(instant, timezone).slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(row);
  }
  const byMonth = [...months].sort(([a], [b]) => a.localeCompare(b)).slice(-MONTHS_SHOWN)
    .map(([month, group]) => ({ month, ...errors(group), enough: group.length >= MIN_FORECASTS_PER_MONTH }));
  const compared = byMonth.filter((m) => m.enough);
  return { ...errors(rows), by_month: byMonth, months_compared: compared.length, months_better: compared.filter((m) => m.better).length };
}
