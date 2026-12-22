/**
 * Données de marché du simulateur événementiel.
 *
 * Le moteur ne fournit jamais la série complète à une stratégie : la vue
 * `history` est bornée à la séance courante et chaque lecture renvoie une
 * copie figée. Les barres doivent être des OHLC valides et, pour un backtest
 * de performance totale, déjà ajustées des opérations sur titres.
 *
 * @module engine/simulation/market
 */

/** Une étude revalide les mêmes dates des centaines de fois : seules les dates valides sont mémorisées. */
const knownDates = new Set();

function isCivilDate(value) {
  if (knownDates.has(value)) return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  const valid = Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  if (valid && knownDates.size < 50_000) knownDates.add(value);
  return valid;
}

function finitePositive(value) {
  return Number.isFinite(value) && value > 0;
}

/**
 * Normalise et valide les barres. Accepte un tableau plat ou une Map
 * ticker → barres. Aucun tri implicite par date d'insertion n'est supposé.
 *
 * @param {Object[]|Map<string, Object[]>} input
 * @returns {{barsByTicker: Map<string, Object[]>, calendar: string[]}}
 */
export function normalizeMarketBars(input) {
  const grouped = new Map();
  const append = (ticker, bar) => {
    if (typeof ticker !== 'string' || !ticker.trim()) throw new RangeError('Ticker de barre invalide.');
    const symbol = ticker.trim();
    if (!grouped.has(symbol)) grouped.set(symbol, []);
    grouped.get(symbol).push({ ...bar, ticker: symbol });
  };
  if (input instanceof Map) {
    for (const [ticker, rows] of input) {
      if (!Array.isArray(rows)) throw new RangeError(`Barres absentes pour ${ticker}.`);
      for (const bar of rows) append(ticker, bar);
    }
  } else if (Array.isArray(input)) {
    for (const bar of input) append(bar?.ticker, bar);
  } else {
    throw new TypeError('bars doit être un tableau OHLC ou une Map ticker → barres.');
  }
  if (!grouped.size) throw new RangeError('Aucune barre de marché.');

  const barsByTicker = new Map();
  const calendar = new Set();
  for (const [ticker, rows] of grouped) {
    const byDate = new Map();
    for (const raw of rows) {
      if (!isCivilDate(raw.date)) throw new RangeError(`${ticker} : date civile invalide (${raw.date}).`);
      const bar = {
        ticker,
        date: raw.date,
        open: Number(raw.open),
        high: Number(raw.high),
        low: Number(raw.low),
        close: Number(raw.close),
        volume: raw.volume === null || raw.volume === undefined ? null : Number(raw.volume),
      };
      if (![bar.open, bar.high, bar.low, bar.close].every(finitePositive)) {
        throw new RangeError(`${ticker} ${bar.date} : OHLC strictement positif requis.`);
      }
      if (bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) {
        throw new RangeError(`${ticker} ${bar.date} : OHLC incohérent.`);
      }
      if (bar.volume !== null && (!Number.isFinite(bar.volume) || bar.volume < 0)) {
        throw new RangeError(`${ticker} ${bar.date} : volume invalide.`);
      }
      if (byDate.has(bar.date)) throw new RangeError(`${ticker} ${bar.date} : barre dupliquée.`);
      byDate.set(bar.date, Object.freeze(bar));
      calendar.add(bar.date);
    }
    barsByTicker.set(ticker, [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date)));
  }
  return {
    barsByTicker,
    calendar: [...calendar].sort(),
  };
}

function upperBound(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Dates par titre, calculées une fois par jeu de barres (les barres normalisées ne changent pas). */
const datesOf = new WeakMap();

/**
 * Vue historique strictement bornée. Les méthodes renvoient des copies
 * figées : stocker une référence ne donne pas accès aux séances futures.
 */
export function createHistoryView({ barsByTicker, calendar, currentDate, defaultLookback = 260 }) {
  const cache = datesOf.get(barsByTicker) ?? new Map([...barsByTicker].map(([ticker, rows]) => [ticker, rows.map((row) => row.date)]));
  datesOf.set(barsByTicker, cache);
  const datesByTicker = cache;
  const tickers = Object.freeze([...barsByTicker.keys()].sort());
  const dateIndex = upperBound(calendar, currentDate) - 1;
  const visibleDates = Object.freeze(calendar.slice(0, dateIndex + 1));
  const window = (ticker, count = defaultLookback) => {
    const rows = barsByTicker.get(ticker);
    if (!rows) throw new RangeError(`Ticker inconnu : ${ticker}.`);
    const limit = Math.max(0, Math.floor(count));
    const dates = datesByTicker.get(ticker);
    const end = upperBound(dates, currentDate);
    return Object.freeze(rows.slice(Math.max(0, end - limit), end));
  };
  const all = (ticker) => {
    const rows = barsByTicker.get(ticker);
    if (!rows) throw new RangeError(`Ticker inconnu : ${ticker}.`);
    const end = upperBound(datesByTicker.get(ticker), currentDate);
    return Object.freeze(rows.slice(0, end));
  };
  return Object.freeze({
    tickers,
    dates: visibleDates,
    currentDate,
    window,
    all,
    latest(ticker) {
      const rows = all(ticker);
      return rows.at(-1) || null;
    },
    has(ticker) {
      return barsByTicker.has(ticker);
    },
  });
}

/** Bars du jour, indexés par ticker (les titres sans séance sont absents). */
export function barsAt(barsByTicker, date) {
  const result = new Map();
  for (const [ticker, rows] of barsByTicker) {
    // Les calendriers sont petits (usage recherche) ; une recherche binaire
    // évite de supposer que tous les titres partagent les mêmes indices.
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle].date < date) low = middle + 1;
      else high = middle;
    }
    if (rows[low]?.date === date) result.set(ticker, rows[low]);
  }
  return result;
}

/** Rendement simple sur `lookback` séances strictement disponibles. */
export function trailingReturn(history, ticker, lookback) {
  const rows = history.window(ticker, lookback + 1);
  if (rows.length < lookback + 1) return null;
  const first = rows[0].close;
  const last = rows.at(-1).close;
  return first > 0 && last > 0 ? last / first - 1 : null;
}

/** Volatilité annualisée des rendements de clôture sur `lookback` séances. */
export function trailingVolatility(history, ticker, lookback = 63) {
  const rows = history.window(ticker, lookback + 1);
  if (rows.length < lookback + 1) return null;
  const returns = [];
  for (let index = 1; index < rows.length; index += 1) returns.push(rows[index].close / rows[index - 1].close - 1);
  const avg = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - avg) ** 2, 0) / Math.max(1, returns.length - 1);
  return Math.sqrt(variance * 252);
}