/**
 * Moteur de validation — chargement de données de marché réelles.
 *
 * Le projet n'embarque aucune donnée de marché (ni dans Git, ni dans la base).
 * Ce module fournit uniquement le **parseur** d'un fichier CSV public ; le
 * téléchargement et le stockage restent à la charge de l'opérateur
 * (`scripts/benchmark-real-data.js` documente la source et vérifie l'empreinte).
 *
 * Format attendu (une ligne par séance et par titre) :
 * `date,open,high,low,close,volume,Name`
 *
 * @module engine/validation/realData
 */

/** Date civile ISO stricte : rejette aussi les dates normalisées par Date.parse (30 février). */
function isCivilDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Source de référence utilisée par le banc de données réelles. */
export const REAL_DATA_SOURCE = Object.freeze({
  name: 'plotly/datasets — all_stocks_5yr.csv',
  url: 'https://github.com/plotly/datasets/blob/master/all_stocks_5yr.csv',
  raw_url: 'https://raw.githubusercontent.com/plotly/datasets/master/all_stocks_5yr.csv',
  repository_license: 'MIT',
  content: 'Clôtures journalières des constituents du S&P 500 (2013-02-08 → 2018-02-07).',
  caveats: [
    'Biais de survivance : seuls les titres présents dans l\'indice à la fin de la période figurent.',
    'Aucune attestation de clôture : les variables sont en mode « all_available_degraded ».',
    'Dividendes, divisions et frais ne sont pas modélisés (prix bruts Yahoo Finance).',
    'Fenêtre unique de cinq ans : les conclusions ne valent pas pour d\'autres régimes de marché.',
  ],
});

/**
 * Parse un CSV de cotations journalières en séries par titre.
 *
 * Règles : une ligne invalide est ignorée (jamais corrigée) ; les doublons de
 * date sont dédupliqués en conservant la dernière occurrence ; chaque série
 * est triée chronologiquement.
 *
 * @param {string} text  Contenu CSV.
 * @param {Object} [options]
 * @param {string} [options.source='dataset:real']  Étiquette de provenance.
 * @param {number} [options.minObservations=300]    Séances minimales pour retenir un titre.
 * @returns {{rowsByTicker: Map<string, Object[]>, tickers: string[], stats: Object}}
 */
export function parseStockCsv(text, { source = 'dataset:real', minObservations = 300 } = {}) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) throw new RangeError('CSV vide.');
  const header = lines[0].split(',').map((column) => column.trim().toLowerCase());
  const dateIndex = header.indexOf('date');
  const closeIndex = header.indexOf('close');
  const volumeIndex = header.indexOf('volume');
  const nameIndex = header.findIndex((column) => column === 'name' || column === 'ticker' || column === 'symbol');
  if (dateIndex < 0 || closeIndex < 0 || nameIndex < 0) {
    throw new RangeError(`Colonnes manquantes : date=${dateIndex}, close=${closeIndex}, name=${nameIndex}`);
  }
  const byTicker = new Map();
  const stats = { lines: lines.length - 1, accepted: 0, rejected: 0, tickers_total: 0, tickers_kept: 0, first_date: null, last_date: null };
  for (let index = 1; index < lines.length; index += 1) {
    const fields = lines[index].split(',');
    const date = (fields[dateIndex] || '').trim();
    const close = Number(fields[closeIndex]);
    const ticker = (fields[nameIndex] || '').trim();
    const volume = volumeIndex >= 0 ? Number(fields[volumeIndex]) : null;
    const validDate = isCivilDate(date);
    if (!validDate || !ticker || !Number.isFinite(close) || close <= 0) {
      stats.rejected += 1;
      continue;
    }
    if (!byTicker.has(ticker)) byTicker.set(ticker, new Map());
    byTicker.get(ticker).set(date, {
      ticker,
      date,
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : null,
      source,
    });
    stats.accepted += 1;
    if (!stats.first_date || date < stats.first_date) stats.first_date = date;
    if (!stats.last_date || date > stats.last_date) stats.last_date = date;
  }
  const rowsByTicker = new Map();
  for (const [ticker, byDate] of byTicker) {
    const rows = [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
    if (rows.length >= minObservations) rowsByTicker.set(ticker, rows);
  }
  stats.tickers_total = byTicker.size;
  stats.tickers_kept = rowsByTicker.size;
  return { rowsByTicker, tickers: [...rowsByTicker.keys()].sort(), stats };
}

/**
 * Indice de marché équipondéré à partir des séries journalières.
 *
 * Sert uniquement à **décrire** le régime de volatilité d'une date (terciles
 * de volatilité réalisée à 21 séances) — jamais à prédire.
 *
 * @param {Map<string, Object[]>} rowsByTicker
 * @returns {{dates: string[], returns: number[], volatility: (number|null)[]}}
 */
export function equalWeightedMarketIndex(rowsByTicker) {
  const dailySums = new Map();
  const dailyCounts = new Map();
  for (const rows of rowsByTicker.values()) {
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1];
      const current = rows[index];
      // On n'utilise que les séances consécutives dans la série du titre.
      if (Date.parse(`${current.date}T00:00:00Z`) - Date.parse(`${previous.date}T00:00:00Z`) > 5 * 86400000) continue;
      const logReturn = Math.log(current.close / previous.close);
      if (!Number.isFinite(logReturn)) continue;
      dailySums.set(current.date, (dailySums.get(current.date) || 0) + logReturn);
      dailyCounts.set(current.date, (dailyCounts.get(current.date) || 0) + 1);
    }
  }
  const dates = [...dailySums.keys()].sort();
  const returns = dates.map((date) => dailySums.get(date) / dailyCounts.get(date));
  const window = 21;
  const volatility = dates.map((_, index) => {
    if (index < window) return null;
    const slice = returns.slice(index - window, index);
    const avg = slice.reduce((sum, value) => sum + value, 0) / slice.length;
    const variance = slice.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (slice.length - 1);
    return Math.sqrt(variance * 252);
  });
  return { dates, returns, volatility };
}

/**
 * Classe chaque date dans un tercile de volatilité de marché réalisée.
 *
 * **Descriptif ex post uniquement** : les seuils utilisent toute la période,
 * y compris le futur. Ne jamais utiliser cette fonction pour générer un signal
 * ou une décision en temps réel. Pour un usage causal, voir
 * `causalVolatilityRegimes`.
 *
 * @param {{dates: string[], volatility: (number|null)[]}} index
 * @returns {Map<string, 'calme'|'modere'|'stress'>}
 */
export function volatilityRegimes(index) {
  const values = index.volatility.filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
  if (values.length < 3) return new Map();
  const low = values[Math.floor(values.length / 3)];
  const high = values[Math.floor((2 * values.length) / 3)];
  const regimes = new Map();
  index.dates.forEach((date, position) => {
    const value = index.volatility[position];
    if (!Number.isFinite(value)) return;
    regimes.set(date, value <= low ? 'calme' : value <= high ? 'modere' : 'stress');
  });
  return regimes;
}


/**
 * Régimes de volatilité **causaux** : à chaque date, les terciles sont estimés
 * sur les volatilités strictement antérieures (fenêtre expansive). Les
 * `minObservations` premières mesures servent d'historique et ne reçoivent
 * aucun régime. Aucun seuil ne dépend du futur.
 *
 * @param {{dates: string[], volatility: (number|null)[]}} index
 * @param {Object} [options]
 * @param {number} [options.minObservations=63] Nombre minimal de mesures passées.
 * @returns {Map<string, 'calme'|'modere'|'stress'>}
 */
export function causalVolatilityRegimes(index, { minObservations = 63 } = {}) {
  const regimes = new Map();
  if (!index?.dates?.length || !Array.isArray(index.volatility)) return regimes;
  const minimum = Math.max(3, Math.floor(minObservations));
  for (let position = 0; position < index.dates.length; position += 1) {
    const current = index.volatility[position];
    if (!Number.isFinite(current)) continue;
    const past = index.volatility.slice(0, position).filter(Number.isFinite).sort((left, right) => left - right);
    if (past.length < minimum) continue;
    const low = past[Math.floor(past.length / 3)];
    const high = past[Math.floor((2 * past.length) / 3)];
    regimes.set(index.dates[position], current <= low ? 'calme' : current <= high ? 'modere' : 'stress');
  }
  return regimes;
}
