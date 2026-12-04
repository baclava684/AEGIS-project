import { seededRandom, normalFromRandom } from '../../src/engine/discovery/canonical.js';

/** Panel synthétique déterministe, sans prétention de réalisme de marché. */
export function makeBars({
  symbols = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'],
  days = 360,
  seed = 42,
  startDate = '2021-01-04',
  predictive = false,
  predictiveLag = 2,
} = {}) {
  if (!Number.isInteger(predictiveLag) || predictiveLag < 1) throw new RangeError('predictiveLag doit être un entier >= 1.');
  const random = seededRandom(seed);
  const bars = [];
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const state = Object.fromEntries(symbols.map((symbol) => [symbol, 40 + random() * 60]));
  const returnHistory = Object.fromEntries(symbols.map((symbol) => [symbol, []]));
  let calendarDay = 0;
  let session = 0;
  while (session < days) {
    const date = new Date(start + calendarDay * 86400000).toISOString().slice(0, 10);
    calendarDay += 1;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const market = normalFromRandom(random) * 0.007;
    for (let symbolIndex = 0; symbolIndex < symbols.length; symbolIndex += 1) {
      const symbol = symbols[symbolIndex];
      const previous = state[symbol];
      const history = returnHistory[symbol];
      const signal = predictive && history.length >= predictiveLag
        ? history[history.length - predictiveLag] * 0.25
        : 0;
      const idio = normalFromRandom(random) * 0.009;
      const logReturn = market + signal + idio;
      const close = previous * Math.exp(logReturn);
      const open = previous * Math.exp(normalFromRandom(random) * 0.0015);
      const high = Math.max(open, close) * (1 + Math.abs(normalFromRandom(random)) * 0.002);
      const low = Math.min(open, close) * (1 - Math.abs(normalFromRandom(random)) * 0.002);
      bars.push({
        symbol,
        date,
        open: Number(open.toFixed(6)),
        high: Number(high.toFixed(6)),
        low: Number(low.toFixed(6)),
        close: Number(close.toFixed(6)),
        volume: 500000 + Math.floor(random() * 1500000),
        source: 'synthetic-test',
      });
      history.push(logReturn);
      state[symbol] = close;
    }
    session += 1;
  }
  return bars;
}

export function linearRegressionData(n = 240, seed = 7) {
  const random = seededRandom(seed);
  const X = [];
  const y = [];
  for (let index = 0; index < n; index += 1) {
    const a = normalFromRandom(random);
    const b = normalFromRandom(random);
    X.push([a, b]);
    y.push(2 * a - 3 * b + normalFromRandom(random) * 0.05);
  }
  return { X, y };
}
