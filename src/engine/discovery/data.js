/**
 * Contrat de données, contrôle qualité et étiquettes point-in-time.
 *
 * Le moteur de recherche ne consomme jamais un tableau de prix anonyme : une
 * version de jeu de données possède un identifiant, une empreinte, une
 * provenance et un rapport qualité. Les étiquettes forward sont alignées sur
 * l'indice de la barre d'émission ; les dernières `horizon` barres d'une série
 * restent non étiquetées (jamais de rendement futur inventé).
 *
 * Les contrôles ne « réparent » pas silencieusement les prix. Les doublons
 * peuvent être résolus de façon déterministe (`last`) mais restent comptés.
 *
 * @module engine/discovery/data
 */

import crypto from 'node:crypto';
import { mean } from '../statistics.js';
import { canonicalize, stableId } from './canonical.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date civile ISO réelle (2024-02-30 refusée). */
export function isCivilDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function finiteOrNull(value) {
  return value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) ? Number(value) : null);
}

/**
 * Normalise des barres OHLCV. Les champs invalides sont comptés puis la ligne
 * est rejetée si la clé ou le close est invalide. Pour un doublon, la dernière
 * occurrence gagne par défaut (politique explicite et rapportée).
 *
 * @param {Object[]} input
 * @param {Object} options
 * @returns {{bars: Object[], quality: Object, datasetHash: string, datasetId: string}}
 */
export function normalizeBars(input, {
  symbol = null,
  source = 'unknown',
  currency = null,
  timeframe = '1d',
  duplicatePolicy = 'last',
  datasetName = 'market-panel',
} = {}) {
  if (!Array.isArray(input)) throw new TypeError('normalizeBars expects an array of bars.');
  if (!['last', 'first', 'error'].includes(duplicatePolicy)) throw new RangeError('Invalid duplicatePolicy.');
  const byKey = new Map();
  const quality = {
    input_rows: input.length,
    accepted_rows: 0,
    rejected_rows: 0,
    duplicate_rows: 0,
    invalid_rows: [],
    invalid_ohlc_rows: 0,
    missing_volume_rows: 0,
    missing_open_rows: 0,
    suspected_corporate_actions: [],
    source,
    currency,
    timeframe,
    checks: ['civil_dates', 'positive_close', 'ohlc_consistency', 'duplicates', 'missing_values', 'stale_prices', 'split_like_jumps'],
  };

  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index] || {};
    const rowSymbol = String(raw.symbol ?? raw.ticker ?? symbol ?? '').trim();
    const date = typeof raw.date === 'string' ? raw.date.slice(0, 10) : '';
    const close = finiteOrNull(raw.close);
    const reasons = [];
    if (!rowSymbol) reasons.push('symbol');
    if (!isCivilDate(date)) reasons.push('date');
    if (!(close > 0)) reasons.push('close');
    const open = finiteOrNull(raw.open);
    const high = finiteOrNull(raw.high);
    const low = finiteOrNull(raw.low);
    const volume = finiteOrNull(raw.volume);
    if (open !== null && !(open > 0)) reasons.push('open');
    if (high !== null && !(high > 0)) reasons.push('high');
    if (low !== null && !(low > 0)) reasons.push('low');
    if (volume !== null && volume < 0) reasons.push('volume');
    if (high !== null && low !== null && high < low) reasons.push('high_low');
    if (reasons.length) {
      quality.rejected_rows += 1;
      if (quality.invalid_rows.length < 20) quality.invalid_rows.push({ index, symbol: rowSymbol || null, date: date || null, reasons });
      continue;
    }
    if (open === null) quality.missing_open_rows += 1;
    if (volume === null) quality.missing_volume_rows += 1;
    const bar = {
      symbol: rowSymbol,
      date,
      open,
      high,
      low,
      close,
      volume,
      source: String(raw.source ?? source),
      currency: raw.currency ?? currency,
      timeframe: raw.timeframe ?? timeframe,
      available_at: raw.available_at ?? raw.availableAt ?? null,
      // Les champs supplémentaires restent disponibles mais ne font pas
      // partie de l'empreinte de marché tant qu'ils ne sont pas déclarés.
      extra: raw.extra && typeof raw.extra === 'object' ? raw.extra : undefined,
    };
    const key = `${rowSymbol}\u0000${date}`;
    if (byKey.has(key)) {
      quality.duplicate_rows += 1;
      if (duplicatePolicy === 'error') throw new RangeError(`Duplicate bar: ${rowSymbol} ${date}.`);
      if (duplicatePolicy === 'first') continue;
    }
    byKey.set(key, bar);
  }

  const bars = [...byKey.values()].sort((left, right) => left.symbol.localeCompare(right.symbol) || left.date.localeCompare(right.date));
  quality.accepted_rows = bars.length;
  const bySymbol = groupBarsBySymbol(bars);
  quality.symbols = [...bySymbol.keys()].sort();
  quality.rows_per_symbol = Object.fromEntries([...bySymbol].map(([key, rows]) => [key, rows.length]));
  quality.start_date = bars.length ? bars[0].date : null;
  quality.end_date = bars.length ? bars.at(-1).date : null;
  quality.duplicate_policy = duplicatePolicy;
  quality.stale_symbols = [];
  quality.split_like_jumps = [];

  for (const [ticker, rows] of bySymbol) {
    let staleRun = 0;
    let maxStaleRun = 0;
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1].close;
      const current = rows[index].close;
      if (current === previous) staleRun += 1;
      else staleRun = 0;
      maxStaleRun = Math.max(maxStaleRun, staleRun);
      const logReturn = Math.log(current / previous);
      // Signalement seulement : un split 2:1 ou 1:10 n'est pas « corrigé »
      // sans source corporate action vérifiable.
      if (Math.abs(logReturn) >= Math.log(1.6)) {
        const item = { symbol: ticker, date: rows[index].date, log_return: Number(logReturn.toFixed(6)) };
        quality.split_like_jumps.push(item);
        if (quality.suspected_corporate_actions.length < 20) quality.suspected_corporate_actions.push(item);
      }
    }
    if (maxStaleRun >= 10) quality.stale_symbols.push({ symbol: ticker, longest_unchanged_run: maxStaleRun });
  }
  quality.suspected_corporate_action_count = quality.split_like_jumps.length;
  quality.stale_symbol_count = quality.stale_symbols.length;
  quality.status = quality.rejected_rows === 0 && quality.duplicate_rows === 0 ? 'ok' : 'warnings';

  const { datasetHash, datasetId } = fingerprintBars(bars, { datasetName, source, currency, timeframe });
  return { bars, quality, datasetHash, datasetId };
}

/** Regroupe des barres normalisées par symbole (Map ordonnée). */
export function groupBarsBySymbol(bars) {
  const map = new Map();
  for (const bar of bars) {
    if (!map.has(bar.symbol)) map.set(bar.symbol, []);
    map.get(bar.symbol).push(bar);
  }
  for (const rows of map.values()) rows.sort((left, right) => left.date.localeCompare(right.date));
  return map;
}

/**
 * Empreinte streaming : ne matérialise pas une seconde copie JSON du panel.
 * Les champs `extra` et `available_at` sont exclus (métadonnées d'ingestion)
 * pour conserver une empreinte de marché stable.
 */
export function fingerprintBars(bars, metadata = {}) {
  const hash = crypto.createHash('sha256');
  hash.update(canonicalize({ kind: 'aegis-market-panel-v1', ...metadata }));
  hash.update('\n');
  // Empreinte indépendante de l'ordre d'ingestion : deux livraisons du même
  // panel (fichiers concaténés, reprise de flux) doivent produire le même id.
  const ordered = bars.slice().sort((left, right) => (
    left.symbol === right.symbol
      ? String(left.date).localeCompare(String(right.date))
      : String(left.symbol).localeCompare(String(right.symbol))
  ));
  for (const bar of ordered) {
    hash.update(canonicalize([
      bar.symbol, bar.date, bar.open, bar.high, bar.low, bar.close, bar.volume,
      bar.currency ?? null, bar.timeframe ?? null,
    ]));
    hash.update('\n');
  }
  const datasetHash = hash.digest('hex');
  return { datasetHash, datasetId: stableId('ds', { datasetHash, metadata }) };
}

/** Calendrier union des dates observées (aucune hypothèse de jours fériés). */
export function unionCalendar(bars) {
  return [...new Set(bars.map((bar) => bar.date))].sort();
}

/**
 * Rapport de trous calendaires par symbole. Une date n'est « manquante » que
 * si elle est dans le calendrier de référence ET comprise entre la première
 * et la dernière observation du symbole : pas de backfill implicite.
 */
export function coverageReport(bars, { calendar = null } = {}) {
  const reference = calendar || unionCalendar(bars);
  const bySymbol = groupBarsBySymbol(bars);
  const report = {};
  for (const [symbol, rows] of bySymbol) {
    const observed = new Set(rows.map((row) => row.date));
    const first = rows[0]?.date;
    const last = rows.at(-1)?.date;
    const expected = reference.filter((date) => date >= first && date <= last);
    const missing = expected.filter((date) => !observed.has(date));
    report[symbol] = {
      observations: rows.length,
      expected_observations: expected.length,
      missing_dates: missing.length,
      missing_examples: missing.slice(0, 10),
      coverage: expected.length ? Number((rows.length / expected.length).toFixed(6)) : null,
    };
  }
  return { calendar: reference, symbols: report };
}

/**
 * Filtre d'ancienneté d'information : une ligne n'est utilisable à `asOf`
 * que si `available_at` est absent (donnée de barre historique) ou <= asOf.
 * Les lignes avec `available_at` futur sont exclues.
 */
export function availableAt(bars, asOf) {
  const cutoff = asOf instanceof Date ? asOf.toISOString() : String(asOf);
  return bars.filter((bar) => !bar.available_at || String(bar.available_at) <= cutoff);
}

/**
 * Étiquettes forward alignées sur l'indice de la barre d'émission.
 *
 * `executionLag` décale l'entrée simulée. Avec un signal calculé à la clôture
 * de `t` et une exécution à la clôture de `t + executionLag`, la cible
 * exploitable est `close[t+lag+h] / close[t+lag] - 1`, et non
 * `close[t+h] / close[t] - 1` : cette dernière contient une variation que le
 * portefeuille ne peut pas capter. C'est le même principe que la cible Qlib
 * `Ref($close, -2) / Ref($close, -1) - 1` pour une exécution au jour suivant.
 *
 * @param {Object[]} bars barres d'un seul symbole, triées.
 * @param {number[]} horizons horizons en nombre de barres.
 * @param {Object} options
 * @param {number} options.executionLag barres entre émission et exécution.
 * @returns {Map<number, Object>} index d'émission → étiquettes.
 */
export function forwardLabels(bars, horizons = [1], { executionLag = 0 } = {}) {
  if (!Number.isInteger(executionLag) || executionLag < 0) throw new RangeError('executionLag must be an integer >= 0.');
  const cleanHorizons = [...new Set(horizons)].sort((a, b) => a - b);
  for (const horizon of cleanHorizons) {
    if (!Number.isInteger(horizon) || horizon < 1) throw new RangeError('Horizons must be integers >= 1.');
  }
  const result = new Map();
  for (let index = 0; index < bars.length; index += 1) {
    const labels = {};
    const entryIndex = index + executionLag;
    for (const horizon of cleanHorizons) {
      const endIndex = entryIndex + horizon;
      if (entryIndex >= bars.length || endIndex >= bars.length) {
        labels[`h${horizon}`] = null;
        continue;
      }
      const emission = bars[index];
      const start = bars[entryIndex];
      const end = bars[endIndex];
      if (!(start.close > 0) || !(end.close > 0)) {
        labels[`h${horizon}`] = null;
        continue;
      }
      const value = Math.log(end.close / start.close);
      labels[`h${horizon}`] = {
        value,
        simple_return: end.close / start.close - 1,
        start_date: start.date,
        end_date: end.date,
        entry_index: entryIndex,
        end_index: endIndex,
        emission_date: emission.date,
        emission_index: index,
        execution_lag: executionLag,
        direction: value > 0 ? 1 : value < 0 ? 0 : null,
      };
    }
    result.set(index, labels);
  }
  return result;
}

/** Rendement de référence cross-sectionnel par date (moyenne simple). */
export function marketReturnByDate(labelsBySymbol, horizon = 1) {
  const key = `h${horizon}`;
  const sums = new Map();
  for (const labels of labelsBySymbol.values()) {
    for (const label of labels.values()) {
      const item = label?.[key];
      if (!item || !Number.isFinite(item.value)) continue;
      if (!sums.has(item.start_date)) sums.set(item.start_date, { sum: 0, n: 0 });
      const bucket = sums.get(item.start_date);
      bucket.sum += item.value;
      bucket.n += 1;
    }
  }
  return new Map([...sums].map(([date, bucket]) => [date, bucket.n ? bucket.sum / bucket.n : null]));
}

/** Statistiques descriptives compactes d'un panel. */
export function panelSummary(bars) {
  const bySymbol = groupBarsBySymbol(bars);
  return {
    bars: bars.length,
    symbols: bySymbol.size,
    start_date: bars.length ? bars.map((bar) => bar.date).sort()[0] : null,
    end_date: bars.length ? bars.map((bar) => bar.date).sort().at(-1) : null,
    mean_bars_per_symbol: bySymbol.size ? mean([...bySymbol.values()].map((rows) => rows.length)) : null,
  };
}

/** Convertit le format `rowsByTicker` déjà utilisé par AEGIS en barres. */
export function barsFromRowsByTicker(rowsByTicker, { source = null, currency = null } = {}) {
  const bars = [];
  for (const [symbol, rows] of rowsByTicker) {
    for (const row of rows) {
      bars.push({
        symbol,
        date: row.date,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        source: row.source ?? source,
        currency: row.currency ?? currency,
        available_at: row.available_at ?? null,
      });
    }
  }
  return bars;
}
