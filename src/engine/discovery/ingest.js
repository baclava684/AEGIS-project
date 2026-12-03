/**
 * Ingestion de données historiques pour la recherche.
 *
 * Trois sources déterministes et sans réseau : CSV, JSON et base Méridien.
 * Les lignes brutes sont conservées telles quelles ; `normalizeBars` applique
 * ensuite la politique qualité et l'empreinte. Le parseur CSV gère les champs
 * entre guillemets (les virgules dans un libellé ne cassent pas une ligne).
 *
 * @module engine/discovery/ingest
 */

import fs from 'node:fs';
import path from 'node:path';
import { barsFromRowsByTicker } from './data.js';

/** Parse une ligne CSV RFC 4180 simplifiée (guillemets doublés). */
export function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') { current += '"'; index += 1; }
        else quoted = false;
      } else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { fields.push(current); current = ''; }
    else current += char;
  }
  if (quoted) throw new RangeError('Champ CSV entre guillemets non terminé.');
  fields.push(current);
  return fields.map((field) => field.trim());
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Convertit un CSV en barres brutes.
 *
 * Les noms de colonnes sont insensibles à la casse. Alias acceptés : ticker,
 * symbol, name pour `symbol` ; adj_close est ignoré par le contrat OHLCV (les
 * ajustements doivent être une version de données explicite, pas un mélange
 * silencieux de close et adj_close).
 */
export function parseMarketCsv(text, {
  symbol = null,
  source = 'csv',
  currency = null,
  timeframe = '1d',
  delimiter = null,
} = {}) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) throw new RangeError('CSV vide.');
  const separator = delimiter || (lines[0].includes('\t') ? '\t' : ',');
  const header = (separator === '\t' ? lines[0].split('\t') : parseCsvLine(lines[0])).map((column) => column.toLowerCase());
  const find = (...names) => header.findIndex((column) => names.includes(column));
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
    throw new RangeError(`Colonnes CSV insuffisantes : date=${indices.date}, close=${indices.close}, symbol=${indices.symbol}`);
  }
  const bars = [];
  const errors = [];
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
      if (errors.length < 20) errors.push({ line: lineIndex + 1, symbol: row.symbol || null, date: row.date || null });
      continue;
    }
    bars.push(row);
  }
  return { bars, errors, columns: header, source, currency, timeframe };
}

/** Charge un CSV/JSON du disque. Les erreurs de parsing restent explicites. */
export function loadMarketFile(filePath, options = {}) {
  const absolute = path.resolve(filePath);
  if (!fs.existsSync(absolute)) throw new Error(`Fichier introuvable : ${absolute}`);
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
  throw new RangeError('JSON de marché attendu : tableau, {bars} ou {rowsByTicker}.');
}

/** Lit les clôtures historisées de la base applicative Méridien. */
export function loadBarsFromDatabase(db, {
  symbols = null,
  startDate = null,
  endDate = null,
  source = 'meridien-db',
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

/** Résumé de provenance attaché au rapport d'ingestion. */
export function ingestionProvenance({ format, source, path: filePath = null, rows, errors = [] }) {
  return {
    format,
    source,
    path: filePath,
    rows_read: rows,
    rejected_or_unparseable: errors.length,
    error_examples: errors.slice(0, 20),
    read_at: new Date().toISOString(),
  };
}
