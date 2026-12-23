/**
 * Fictitious market of the demo: three years of daily bars for the eight demo companies, on real trading days.
 * One common factor with calm and stressed phases, one sector factor and one factor per company. Seeded: every run
 * gives the same prices. The names are real, the prices are not.
 */
import { isTradingDay } from '../engine/exchangeCalendar.js';

export const DEMO_START = '2023-11-30';
export const DEMO_END = '2026-11-30';

/** [last day, annual drift, annual volatility] of the common factor. */
const PHASES = [
  ['2024-07-12', 0.10, 0.11], ['2024-08-09', -0.75, 0.27], ['2025-02-21', 0.12, 0.12], ['2025-04-11', -1.05, 0.32],
  ['2025-10-31', 0.18, 0.14], ['2026-03-20', 0.05, 0.12], ['2026-05-15', -0.30, 0.19], ['2026-09-30', 0.14, 0.12], [DEMO_END, 0.03, 0.16],
];
/** [beta, annual specific volatility, sector, median shares a day] */
const PROFILES = {
  'AIR.PA': [1.05, 0.17, 'aerospace', 1_300_000], 'SAF.PA': [1.05, 0.15, 'aerospace', 800_000], 'MC.PA': [1.15, 0.18, 'consumer', 420_000],
  'OR.PA': [0.80, 0.14, 'consumer', 380_000], 'TTE.PA': [0.75, 0.17, 'energy', 4_600_000], 'SU.PA': [1.20, 0.17, 'industry', 900_000],
  'SAN.PA': [0.50, 0.16, 'health', 1_900_000], 'ASML.AS': [1.35, 0.24, 'industry', 560_000],
};
const SECTOR_VOLATILITY = 0.09;
const DAY = Math.sqrt(1 / 252);

/** Mulberry32: small, seeded and identical on every platform. */
function generator(seed) {
  let a = seed >>> 0;
  const uniform = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}

export function demoSessions() {
  const out = [];
  for (let t = Date.parse(`${DEMO_START}T00:00:00Z`); t <= Date.parse(`${DEMO_END}T00:00:00Z`); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    if (isTradingDay('PA', date)) out.push(date);
  }
  return out;
}

/** @returns {Map<string, Array<{date:string,open:number,high:number,low:number,close:number,volume:number}>>} */
export function demoMarket(companies) {
  const sessions = demoSessions();
  const { normal, uniform } = generator(20261130);
  const sectors = [...new Set(Object.values(PROFILES).map((p) => p[2]))];
  const returns = new Map(companies.map((c) => [c.ticker, []]));
  for (const date of sessions) {
    const [, drift, volatility] = PHASES.find(([last]) => date <= last);
    const market = drift / 252 + volatility * DAY * normal();
    const bySector = Object.fromEntries(sectors.map((s) => [s, SECTOR_VOLATILITY * DAY * normal()]));
    for (const { ticker } of companies) {
      const [beta, specific, sector] = PROFILES[ticker];
      returns.get(ticker).push(beta * market + bySector[sector] + specific * DAY * normal());
    }
  }
  return new Map(companies.map(({ ticker, basePrice }) => {
    // Walked backwards from the last close, so that the demo keeps the reference price of its forecasts.
    const r = returns.get(ticker);
    const closes = [basePrice];
    for (let i = sessions.length - 1; i > 0; i -= 1) closes.unshift(closes[0] / Math.exp(r[i]));
    const bars = sessions.map((date, i) => {
      const close = Number(closes[i].toFixed(2));
      const previous = i ? Number(closes[i - 1].toFixed(2)) : close;
      const open = Number((previous + (close - previous) * (0.15 + 0.3 * uniform())).toFixed(2));
      const wick = () => 0.0015 + 0.006 * uniform();
      const surge = Math.min(2.5, 1 + 18 * Math.abs(r[i]));
      return {
        date, open, close, high: Number((Math.max(open, close) * (1 + wick())).toFixed(2)), low: Number((Math.min(open, close) * (1 - wick())).toFixed(2)),
        volume: Math.round(PROFILES[ticker][3] * surge * (0.7 + 0.5 * uniform())),
      };
    });
    return [ticker, bars];
  }));
}
