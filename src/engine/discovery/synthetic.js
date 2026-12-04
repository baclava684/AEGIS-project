/**
 * Panels synthétiques reproductibles pour les bancs et les démonstrations.
 *
 * Ces séries ne sont pas des données de marché : elles servent à vérifier la
 * mécanique (causalité, splits, calibration) et à mesurer des coûts de calcul.
 * Le paramètre `predictive` injecte une autocorrélation connue. Le lag par
 * défaut est 2 : le rendement connu à `t` (r[t-1]) explique r[t+1], qui est
 * matérialisé entre les clôtures t+1 et t+2. Avec une exécution au close
 * suivant, ce signal reste exploitable ; un lag 1 ne le serait pas, car le
 * mouvement serait déjà réalisé avant l'entrée.
 *
 * @module engine/discovery/synthetic
 */

import { normalFromRandom, seededRandom } from './canonical.js';

export function syntheticPanel({
  symbols = 20,
  days = 500,
  seed = 1,
  predictive = false,
  startDate = '2019-01-02',
  startingPrice = 40,
  volatility = 0.011,
  signalStrength = 0.25,
  signalLag = 2,
} = {}) {
  if (!Number.isInteger(signalLag) || signalLag < 1) throw new RangeError('signalLag doit être un entier >= 1.');
  const random = seededRandom(seed);
  const names = typeof symbols === 'number'
    ? Array.from({ length: symbols }, (_, index) => `SYN${String(index + 1).padStart(3, '0')}`)
    : [...symbols];
  const bars = [];
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const price = Object.fromEntries(names.map((name) => [name, startingPrice + random() * 60]));
  const returnHistory = Object.fromEntries(names.map((name) => [name, []]));
  let calendarDay = 0;
  let session = 0;
  while (session < days) {
    const date = new Date(start + calendarDay * 86400000).toISOString().slice(0, 10);
    calendarDay += 1;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const market = normalFromRandom(random) * 0.006;
    for (const name of names) {
      const previous = price[name];
      const history = returnHistory[name];
      const signal = predictive && history.length >= signalLag
        ? history[history.length - signalLag] * signalStrength
        : 0;
      const logReturn = market + signal + normalFromRandom(random) * volatility;
      const close = previous * Math.exp(logReturn);
      const open = previous * Math.exp(normalFromRandom(random) * 0.001);
      bars.push({
        symbol: name,
        date,
        open: Number(open.toFixed(6)),
        high: Number((Math.max(open, close) * 1.002).toFixed(6)),
        low: Number((Math.min(open, close) * 0.998).toFixed(6)),
        close: Number(close.toFixed(6)),
        volume: 250000 + Math.floor(random() * 900000),
        source: 'synthetic',
      });
      history.push(logReturn);
      price[name] = close;
    }
    session += 1;
  }
  return bars;
}
