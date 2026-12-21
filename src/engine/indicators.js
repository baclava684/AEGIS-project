/**
 * Indicateurs techniques — réimplémentation maison (clean-room), zéro dépendance.
 *
 * Formules standard publiées (SMA, EMA, RSI de Wilder, MACD, Bandes de Bollinger) ;
 * aucune ligne n'est reprise d'un dépôt tiers. Toutes les fonctions sont pures :
 * elles prennent un tableau de clôtures aligné chronologiquement (index 0 = plus
 * ancienne) et retournent un tableau de même longueur. Le « warm-up » (période
 * d'amorçage) est représenté par `null` — jamais par 0, jamais par une valeur
 * extrapolée (invariant « donnée manquante = null »).
 *
 * Usage : visualisation et signaux descriptifs uniquement. Ces indicateurs ne
 * constituent ni une prévision ni un conseil en investissement.
 */

/** Validation interne : période entière strictement positive. */
function assertPeriod(period, name) {
  if (!Number.isInteger(period) || period < 1) {
    throw new TypeError(`${name} doit être un entier ≥ 1 (reçu : ${String(period)}).`);
  }
}

/** Validation interne : vecteur de nombres finis. */
function assertValues(values, name = 'values') {
  if (!Array.isArray(values)) throw new TypeError(`${name} doit être un tableau.`);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new TypeError(`${name}[${i}] doit être un nombre fini (reçu : ${String(v)}).`);
    }
  }
}

/**
 * Moyenne mobile simple (SMA) : moyenne arithmétique des `period` dernières clôtures.
 * Sortie alignée ; `null` tant que la fenêtre n'est pas complète.
 */
export function sma(values, period) {
  assertValues(values);
  assertPeriod(period, 'period');
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/**
 * Moyenne mobile exponentielle (EMA) : amorcée par la SMA des `period` premières
 * clôtures (convention standard), coefficient de lissage 2/(period+1).
 */
export function ema(values, period) {
  assertValues(values);
  assertPeriod(period, 'period');
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let acc = 0;
  for (let i = 0; i < period; i++) acc += values[i];
  let prev = acc / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = (values[i] - prev) * k + prev;
    out[i] = prev;
  }
  return out;
}

/**
 * RSI (Relative Strength Index) — lissage de Wilder sur `period` variations.
 * 100 si aucune baisse sur la fenêtre (RS infini), jamais NaN.
 */
export function rsi(values, period = 14) {
  assertValues(values);
  assertPeriod(period, 'period');
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss -= change;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/**
 * MACD : ligne rapide − lente (EMA `fast`/`slow`), ligne de signal = EMA de la
 * ligne MACD sur `signal` points, histogramme = MACD − signal. Aligné sur
 * l'entrée ; `null` avant que la EMA lente (puis le signal) soit amorcée.
 */
export function macd(values, { fast = 12, slow = 26, signal = 9 } = {}) {
  assertValues(values);
  assertPeriod(fast, 'fast');
  assertPeriod(slow, 'slow');
  assertPeriod(signal, 'signal');
  if (fast >= slow) throw new RangeError('fast doit être strictement inférieur à slow.');
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const line = values.map((_, i) => (fastEma[i] === null || slowEma[i] === null ? null : fastEma[i] - slowEma[i]));

  // La ligne MACD est renseignée dès l'amorçage de la EMA lente (index slow−1) ;
  // le signal et l'histogramme attendent leur propre amorçage (signal points).
  const out = values.map(() => ({ macd: null, signal: null, histogram: null }));
  const first = slow - 1;
  if (values.length > first) {
    for (let i = first; i < values.length; i++) out[i].macd = line[i];
    if (values.length - first >= signal) {
      let acc = 0;
      for (let i = 0; i < signal; i++) acc += line[first + i];
      const k = 2 / (signal + 1);
      let prev = acc / signal;
      out[first + signal - 1].signal = prev;
      out[first + signal - 1].histogram = line[first + signal - 1] - prev;
      for (let i = first + signal; i < values.length; i++) {
        prev = (line[i] - prev) * k + prev;
        out[i].signal = prev;
        out[i].histogram = line[i] - prev;
      }
    }
  }
  return out;
}

/**
 * Bandes de Bollinger : SMA `period` ± `mult` écarts-types (écart-type population
 * de la fenêtre). Aligné sur l'entrée ; `null` pendant l'amorçage.
 */
export function bollinger(values, { period = 20, mult = 2 } = {}) {
  assertValues(values);
  assertPeriod(period, 'period');
  if (!(mult > 0)) throw new RangeError('mult doit être strictement positif.');
  const out = values.map(() => ({ upper: null, middle: null, lower: null }));
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) sum += values[i - j];
    const mean = sum / period;
    let variance = 0;
    for (let j = 0; j < period; j++) variance += (values[i - j] - mean) ** 2;
    const std = Math.sqrt(variance / period);
    out[i] = { upper: mean + mult * std, middle: mean, lower: mean - mult * std };
  }
  return out;
}
