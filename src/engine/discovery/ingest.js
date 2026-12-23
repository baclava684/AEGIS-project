/**
 * Ingestion de données historiques pour la recherche.
 *
 * Trois sources déterministes et sans réseau : CSV, JSON et base AEGIS.
 * Les lignes brutes sont conservées telles quelles ; `normalizeBars` applique
 * ensuite la politique qualité et l'empreinte. Le parseur CSV gère les champs
 * entre guillemets (les virgules dans un libellé ne cassent pas une ligne).
 *
 * @module engine/discovery/ingest
 */

import fs from 'node:fs';
import path from 'node:path';
import { barsFromRowsByTicker } from './data.js';
import { parseCsvLine } from '../csv.js';

// Analyseur partagé avec l'ingestion live (src/engine/csv.js) ; ré-exporté pour compatibilité.
export { parseCsvLine };

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Convertit un CSV en barres brutes.
 *
 * Les noms de colonnes sont insensibles à la casse. Alias acceptés : ticker,
 * symbol, name pour `symbol`. L'ordre des noms ci-dessous fixe la priorité, jamais
 * l'ordre des colonnes du fichier : adj_close n'est lu que si le fichier n'a pas
 * de colonne close (les ajustements doivent être une version de données explicite,
 * pas un mélange silencieux de close et adj_close).
 */
export function parseMarketCsv(text, {
  symbol = null,
  source = 'csv',
  currency = null,
  timeframe = '1d',
  delimiter = null,
} = {}) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) throw new RangeError('Empty CSV.');
  const separator = delimiter || (lines[0].includes('\t') ? '\t' : ',');
  const header = (separator === '\t' ? lines[0].split('\t') : parseCsvLine(lines[0])).map((column) => column.toLowerCase());
  const find = (...names) => header.indexOf(names.find((name) => header.includes(name)));
  const indices = {
    date: find('date', 'datetime', 'timestamp', 'time'),
    symbol: find('symbol', 'ticker', 'name', 'asset'),
    open: find('open', 'o'),
    high: find('high', 'h'),
    low: find('low', 'l'),
    close: find('close', 'adj_close', 'adjclose', 'c', 'price'),
    volume: find('volume', 'vol', 'v'),
    currency: find('currency', 'ccy'),
    availableAt: find('available_at', 'availableat', 'published_at'),
  };
  if (indices.date < 0 || indices.close < 0 || (indices.symbol < 0 && !symbol)) {
    throw new RangeError(`Not enough CSV columns: date=${indices.date}, close=${indices.close}, symbol=${indices.symbol}`);
  }
  const bars = [];
  const errors = [];
  let rejected = 0;
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const fields = separator === '\t' ? lines[lineIndex].split('\t').map((field) => field.trim()) : parseCsvLine(lines[lineIndex]);
    const value = (index) => index >= 0 ? fields[index] : null;
    const row = {
      symbol: (value(indices.symbol) || symbol || '').toUpperCase(),
      date: String(value(indices.date) || '').slice(0, 10),
      open: numberOrNull(value(indices.open)),
      high: numberOrNull(value(indices.high)),
      low: numberOrNull(value(indices.low)),
      close: numberOrNull(value(indices.close)),
      volume: numberOrNull(value(indices.volume)),
      currency: value(indices.currency) || currency,
      source,
      timeframe,
      available_at: value(indices.availableAt) || null,
    };
    if (!row.symbol || !row.date || !(row.close > 0)) {
      rejected += 1;
      if (errors.length < 20) errors.push({ line: lineIndex + 1, symbol: row.symbol || null, date: row.date || null });
      continue;
    }
    bars.push(row);
  }
  return { bars, errors, rejected, columns: header, source, currency, timeframe };
}

/** Charge un CSV/JSON du disque. Les erreurs de parsing restent explicites. */
export function loadMarketFile(filePath, options = {}) {
  const absolute = path.resolve(filePath);
  if (!fs.existsSync(absolute)) throw new Error(`File not found: ${absolute}`);
  const text = fs.readFileSync(absolute, 'utf8');
  const extension = path.extname(absolute).toLowerCase();
  if (extension === '.json') {
    const payload = JSON.parse(text);
    return { bars: barsFromJsonPayload(payload, options), errors: [], source: options.source || absolute, format: 'json' };
  }
  const parsed = parseMarketCsv(text, { ...options, source: options.source || path.basename(absolute) });
  return { ...parsed, format: 'csv', path: absolute };
}

/** Formats acceptés : [barres], {bars:[...]}, {rowsByTicker:{...}}. */
export function barsFromJsonPayload(payload, { source = 'json', currency = null } = {}) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.bars)) return payload.bars;
  if (payload?.rowsByTicker && typeof payload.rowsByTicker === 'object') {
    const map = payload.rowsByTicker instanceof Map
      ? payload.rowsByTicker
      : new Map(Object.entries(payload.rowsByTicker));
    return barsFromRowsByTicker(map, { source, currency });
  }
  throw new RangeError('Expected market JSON: array, {bars} or {rowsByTicker}.');
}

/** Lit les clôtures historisées de la base applicative AEGIS. */
export function loadBarsFromDatabase(db, {
  symbols = null,
  startDate = null,
  endDate = null,
  source = 'aegis-db',
  timeframe = '1d',
} = {}) {
  const clauses = [];
  const params = [];
  if (symbols?.length) {
    clauses.push(`q.ticker IN (${symbols.map(() => '?').join(',')})`);
    params.push(...symbols);
  }
  if (startDate) { clauses.push('q.date >= ?'); params.push(startDate); }
  if (endDate) { clauses.push('q.date <= ?'); params.push(endDate); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT q.ticker AS symbol, q.date, q.open, q.high, q.low, q.close,
    q.volume, q.source, c.currency, q.date || 'T23:59:59Z' AS available_at
    FROM quotes_daily q LEFT JOIN companies c ON c.ticker=q.ticker
    ${where} ORDER BY q.ticker, q.date`).all(...params);
  return rows.map((row) => ({ ...row, timeframe, source: row.source || source }));
}

/** Résumé de provenance attaché au rapport d'ingestion. `errors` : exemples, `rejected` : nombre total. */
export function ingestionProvenance({ format, source, path: filePath = null, rows, errors = [], rejected = errors.length }) {
  return {
    format,
    source,
    path: filePath,
    rows_read: rows,
    rejected_or_unparseable: rejected,
    error_examples: errors.slice(0, 20),
    read_at: new Date().toISOString(),
  };
}
