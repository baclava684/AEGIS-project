/**
 * Audit de biais des indicateurs et facteurs : anticipation (look-ahead) et amorçage récursif.
 *
 * Provenance : **réimplémentation clean-room** des *méthodes* décrites dans la documentation
 * publique de freqtrade (`docs/lookahead-analysis.md`, `docs/recursive-analysis.md`).
 * freqtrade est sous GPL-3.0 : aucune ligne de son code n'est reprise ici (Méridien est MIT).
 * Seules les idées de protocole — qui ne sont pas protégeables — sont reprises :
 *
 * 1. **Anticipation** : calculer les colonnes sur la série complète (référence), puis sur la
 *    série tronquée à chaque point de contrôle t. Une valeur calculée à t ne doit pas dépendre
 *    des barres postérieures à t : tout écart entre référence et tronqué à l'indice t (ou à un
 *    indice antérieur) prouve une fuite du futur (agrégat global, `shift` négatif, normalisation
 *    sur tout l'échantillon…).
 * 2. **Amorçage récursif** : les indicateurs récursifs (EMA, RSI de Wilder, MACD…) dépendent de
 *    la longueur d'historique chargée. On compare la dernière valeur calculée avec
 *    `startup` barres d'amorçage à celle calculée sur toute la série ; l'écart relatif indique
 *    l'historique minimal nécessaire pour qu'un backtest et le calcul « en direct » concordent.
 *
 * Écarts d'adaptation vs freqtrade : pas de backtest ni de signaux d'entrée/sortie (Méridien
 * n'exécute pas d'ordres) ; l'audit porte directement sur des colonnes numériques produites par
 * une fonction pure `compute(slice)`. Valeurs manquantes : `null`, `undefined` et `NaN` sont
 * équivalents (« donnée manquante ») — jamais 0.
 */

import { bollinger, ema, macd, rsi, sma } from '../indicators.js';
import { computeAlpha158 } from './alpha158.js';

export const BIAS_AUDIT_VERSION = 'meridien-bias-audit-1.0.0';
export const DEFAULT_STARTUPS = Object.freeze([20, 40, 80, 100, 150, 300, 500]);
const DEFAULT_TOLERANCE = 1e-9;

function isMissing(value) {
  return value === null || value === undefined || (typeof value === 'number' && Number.isNaN(value));
}

/** Vrai si a et b diffèrent au-delà de la tolérance (relative pour les grandes valeurs). */
function differs(a, b, tolerance) {
  const ma = isMissing(a);
  const mb = isMissing(b);
  if (ma || mb) return ma !== mb;
  if (a === b) return false;
  return Math.abs(a - b) > tolerance * Math.max(1, Math.abs(a), Math.abs(b));
}

function assertSeries(series) {
  if (!Array.isArray(series)) throw new TypeError('`series` doit être un tableau.');
}

/** Normalise le retour de `compute` en { nom: tableau } et vérifie l'alignement. */
function computeColumns(compute, slice) {
  const result = compute(slice);
  const columns = result && typeof result === 'object' && result.columns && typeof result.columns === 'object' ? result.columns : result;
  if (!columns || typeof columns !== 'object') throw new TypeError('`compute` doit retourner un objet { colonne: tableau }.');
  for (const [name, column] of Object.entries(columns)) {
    if (!column || typeof column.length !== 'number') throw new TypeError(`Colonne « ${name} » : tableau attendu.`);
    if (column.length !== slice.length) {
      throw new RangeError(`Colonne « ${name} » : longueur ${column.length} ≠ ${slice.length} (sortie non alignée sur l'entrée).`);
    }
  }
  return columns;
}

/** Points de contrôle répartis uniformément dans [first, last] (entiers distincts). */
export function spreadCheckpoints(length, count, { first = 0 } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('`count` doit être un entier ≥ 1.');
  const last = length - 2; // la dernière barre ne peut pas révéler d'anticipation (aucun futur)
  if (last < first) return [];
  if (count === 1) return [last];
  const out = new Set();
  for (let k = 0; k < count; k++) out.add(Math.round(first + ((last - first) * k) / (count - 1)));
  return [...out].sort((a, b) => a - b);
}

/**
 * Détecte l'anticipation (look-ahead) d'une fonction de colonnes.
 *
 * @param {Array} series barres ou valeurs, ordre chronologique croissant.
 * @param {(slice: Array) => Record<string, ArrayLike<number|null>>|{columns: Record<string, ArrayLike<number|null>>}} compute
 *   fonction pure ; chaque colonne doit être alignée sur l'entrée.
 * @param {{checkpoints?: number[], checkpointCount?: number, minIndex?: number, tolerance?: number, compareHistory?: boolean}} [options]
 *   `compareHistory` (défaut true) compare tous les indices ≤ t, pas seulement t.
 * @returns {{version: string, biased: boolean, checkpoints: number[], columns: Array<{name: string, biased: boolean, firstCheckpoint: number|null, firstIndex: number|null, mismatches: number, compared: number, example: {index: number, full: number|null, truncated: number|null}|null}>}}
 */
export function lookaheadAudit(series, compute, {
  checkpoints = null,
  checkpointCount = 12,
  minIndex = 0,
  tolerance = DEFAULT_TOLERANCE,
  compareHistory = true,
} = {}) {
  assertSeries(series);
  if (typeof compute !== 'function') throw new TypeError('`compute` doit être une fonction.');
  const reference = computeColumns(compute, series);
  const points = (checkpoints ?? spreadCheckpoints(series.length, checkpointCount, { first: minIndex }))
    .filter((t) => Number.isInteger(t) && t >= 0 && t < series.length - 1);
  const stats = new Map(Object.keys(reference).map((name) => [name, {
    name, biased: false, firstCheckpoint: null, firstIndex: null, mismatches: 0, compared: 0, example: null,
  }]));

  for (const t of points) {
    const truncated = computeColumns(compute, series.slice(0, t + 1));
    for (const [name, entry] of stats) {
      const full = reference[name];
      const cut = truncated[name];
      if (!cut) { // colonne disparue sur la série tronquée : comportement dépendant de la longueur
        entry.mismatches += 1;
        if (!entry.biased) Object.assign(entry, { biased: true, firstCheckpoint: t, firstIndex: t, example: { index: t, full: full[t] ?? null, truncated: null } });
        continue;
      }
      const from = compareHistory ? 0 : t;
      for (let i = from; i <= t; i++) {
        entry.compared += 1;
        if (differs(full[i], cut[i], tolerance)) {
          entry.mismatches += 1;
          if (!entry.biased) {
            const norm = (v) => (isMissing(v) ? null : v);
            Object.assign(entry, { biased: true, firstCheckpoint: t, firstIndex: i, example: { index: i, full: norm(full[i]), truncated: norm(cut[i]) } });
          }
        }
      }
    }
  }
  const columns = [...stats.values()];
  return { version: BIAS_AUDIT_VERSION, biased: columns.some((c) => c.biased), checkpoints: points, columns };
}

/**
 * Mesure la sensibilité des colonnes à la longueur d'amorçage (indicateurs récursifs).
 *
 * Pour chaque `startup` s, calcule sur les s + 1 dernières barres et compare la dernière valeur
 * à la référence calculée sur toute la série. Écart en % relatif ; `null` = non calculable
 * (historique insuffisant, valeur manquante, ou référence nulle avec valeur non nulle).
 *
 * @param {Array} series
 * @param {(slice: Array) => Record<string, ArrayLike<number|null>>|{columns: Record<string, ArrayLike<number|null>>}} compute
 * @param {{startups?: number[], tolerancePct?: number}} [options] `tolerancePct` (défaut 0,1 %) fixe l'écart
 *   jugé négligeable pour `minStableStartup`.
 * @returns {{version: string, startups: number[], reference: number, columns: Array<{name: string, reference: number|null, deviationsPct: Record<string, number|null>, recursive: boolean, minStableStartup: number|null}>}}
 */
export function recursiveAudit(series, compute, { startups = DEFAULT_STARTUPS, tolerancePct = 0.1 } = {}) {
  assertSeries(series);
  if (typeof compute !== 'function') throw new TypeError('`compute` doit être une fonction.');
  if (series.length < 2) throw new RangeError('Série trop courte pour un audit d\'amorçage (≥ 2 barres).');
  if (!(tolerancePct >= 0)) throw new RangeError('`tolerancePct` doit être ≥ 0.');
  const sizes = [...new Set(startups)]
    .filter((s) => Number.isInteger(s) && s >= 1 && s + 1 < series.length)
    .sort((a, b) => a - b);
  const reference = computeColumns(compute, series);
  const last = series.length - 1;
  const rows = Object.keys(reference).map((name) => ({
    name,
    reference: isMissing(reference[name][last]) ? null : reference[name][last],
    deviationsPct: {},
    recursive: false,
    minStableStartup: null,
  }));

  for (const s of sizes) {
    const columns = computeColumns(compute, series.slice(series.length - (s + 1)));
    for (const row of rows) {
      const value = columns[row.name]?.[s];
      let deviation = null;
      if (!isMissing(value) && row.reference !== null) {
        if (row.reference === 0) deviation = value === 0 ? 0 : null;
        else deviation = ((value - row.reference) / Math.abs(row.reference)) * 100;
      }
      row.deviationsPct[s] = deviation;
    }
  }

  for (const row of rows) {
    const values = sizes.map((s) => row.deviationsPct[s]);
    row.recursive = values.some((d) => d !== null && Math.abs(d) > tolerancePct);
    // Plus petit amorçage à partir duquel tous les amorçages plus longs restent sous la tolérance.
    for (let k = sizes.length - 1; k >= 0; k--) {
      const d = values[k];
      if (d === null || Math.abs(d) > tolerancePct) break;
      row.minStableStartup = sizes[k];
    }
  }
  return { version: BIAS_AUDIT_VERSION, startups: sizes, reference: series.length, columns: rows };
}

/** Tableau texte lisible (rapport CLI / note de recherche) d'un `recursiveAudit`. */
export function formatRecursiveTable(audit, { digits = 3 } = {}) {
  const header = ['indicateur', ...audit.startups.map(String), 'amorçage stable'];
  const lines = audit.columns.map((row) => [
    row.name,
    ...audit.startups.map((s) => {
      const d = row.deviationsPct[s];
      if (d === null) return 'n/d';
      if (Math.abs(d) < 1e-9) return '-';
      return `${d.toFixed(digits)} %`;
    }),
    row.minStableStartup === null ? 'non atteint' : String(row.minStableStartup),
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...lines.map((l) => l[i].length)));
  const fmt = (cells) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  return [fmt(header), `|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`, ...lines.map(fmt)].join('\n');
}

/**
 * Colonnes des indicateurs techniques de Méridien (`src/engine/indicators.js`) à partir de barres
 * { close }. Sert de cible par défaut aux audits.
 */
export function technicalIndicatorColumns(bars) {
  const closes = bars.map((bar) => (typeof bar === 'number' ? bar : bar.close));
  const macdRows = macd(closes);
  const bands = bollinger(closes);
  return {
    sma_20: sma(closes, 20),
    ema_20: ema(closes, 20),
    rsi_14: rsi(closes, 14),
    macd: macdRows.map((r) => r.macd),
    macd_signal: macdRows.map((r) => r.signal),
    bollinger_upper: bands.map((r) => r.upper),
    bollinger_lower: bands.map((r) => r.lower),
  };
}

/**
 * Audit complet des familles de colonnes de Méridien : indicateurs techniques et Alpha158.
 * @param {Array<{date?: string, open: number, high: number, low: number, close: number, volume: number}>} bars
 * @param {{checkpointCount?: number, startups?: number[], tolerancePct?: number, alpha158Windows?: number[]}} [options]
 */
export function auditMeridienFeatures(bars, { checkpointCount = 8, startups = DEFAULT_STARTUPS, tolerancePct = 0.1, alpha158Windows } = {}) {
  const alpha = (slice) => computeAlpha158(slice, alpha158Windows ? { windows: alpha158Windows } : {}).columns;
  const minIndex = Math.min(60, Math.max(0, bars.length - 2));
  const families = { technical: technicalIndicatorColumns, alpha158: alpha };
  const out = { version: BIAS_AUDIT_VERSION, bars: bars.length, families: {} };
  for (const [family, compute] of Object.entries(families)) {
    const lookahead = lookaheadAudit(bars, compute, { checkpointCount, minIndex });
    const recursive = recursiveAudit(bars, compute, { startups, tolerancePct });
    out.families[family] = {
      lookahead,
      recursive,
      biasedColumns: lookahead.columns.filter((c) => c.biased).map((c) => c.name),
      recursiveColumns: recursive.columns.filter((c) => c.recursive).map((c) => c.name),
    };
  }
  out.biased = Object.values(out.families).some((f) => f.biasedColumns.length > 0);
  return out;
}
