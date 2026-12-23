/**
 * Series that a source still serves, but no longer updates. Eurostat froze `prc_hicp_midx` at December 2025 and went on answering "200 OK":
 * a year later the same price index was still collected as the latest one, and nothing said so.
 */
const DAY_MS = 86_400_000;
/** Days since the end of the last period. Official figures come out one to three months later: beyond these limits, the series has stopped. */
const LIMIT = Object.freeze({ day: 200, month: 200, quarter: 300, year: 900 });

/** Kind of period and its last day; `null` for a period that is not a date. */
function periodEnd(period) {
  const text = String(period ?? '');
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return { kind: 'day', end: Date.UTC(+m[1], +m[2] - 1, +m[3]) };
  m = /^(\d{4})-(\d{2})$/.exec(text);
  if (m) return { kind: 'month', end: Date.UTC(+m[1], +m[2], 0) };
  m = /^(\d{4})-Q([1-4])$/.exec(text);
  if (m) return { kind: 'quarter', end: Date.UTC(+m[1], +m[2] * 3, 0) };
  m = /^(\d{4})$/.exec(text);
  return m ? { kind: 'year', end: Date.UTC(+m[1], 12, 0) } : null;
}

/**
 * @param {Array<{ id: string, period: string }>} items observations of a collection; the identifier ends with the period
 * @param {{ now?: Date }} [options]
 * @returns {Array<{ series: string, period: string }>} series whose latest observation is too old
 */
export function staleSeries(items, { now = new Date() } = {}) {
  const latest = new Map();
  for (const { id, period } of items) {
    const at = periodEnd(period);
    if (!at) continue;
    const series = id.endsWith(`_${period}`) ? id.slice(0, -period.length - 1) : id;
    if (!latest.has(series) || at.end > latest.get(series).end) latest.set(series, { ...at, period });
  }
  return [...latest].filter(([, { kind, end }]) => now.getTime() - end > LIMIT[kind] * DAY_MS).map(([series, { period }]) => ({ series, period }));
}
