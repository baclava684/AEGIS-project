/**
 * Analytique de facteurs en coupe transversale, calquée sur Qlib (IC, rank IC, ICIR, long-short,
 * précision long/short, rendements par groupe, autocorrélation des rangs, turnover).
 *
 * Œuvre amont : Qlib (Microsoft), licence MIT, commit 8a16503 —
 *   `qlib/contrib/eva/alpha.py` (calc_ic, calc_long_short_return, calc_long_short_prec, pred_autocorr) et
 *   `qlib/contrib/report/analysis_model/analysis_model_performance.py` (_group_return, _pred_autocorr,
 *   _pred_turnover). Avis : THIRD_PARTY_NOTICES.md ; guide : docs/ALPHA158.md.
 *
 * Entrée commune (`panel`) : `[{ date, items: [{ id, pred, label }] }]`, une entrée par date, triée par
 * date croissante. `pred` = score du facteur, `label` = rendement réalisé (brut, jamais un score).
 *
 * Conventions AEGIS :
 *   - un élément dont `pred` ou `label` n'est pas un nombre fini est écarté (jamais lu comme 0) ;
 *   - une statistique non définie vaut `null` (jamais 0) ; les séries par date gardent leurs dates et
 *     portent `null` aux dates où la mesure est indéfinie ;
 *   - les dates trop petites sont sautées et rapportées dans `skipped` / `skippedCount`.
 *
 * Écarts par rapport à Qlib : turnover et autocorrélation de la première date sont `null` (Qlib
 * renvoie un turnover de 1 car il n'existe aucun score antérieur) ; le « score précédent » est celui de
 * la date précédente du panel (décalage par date, et non par ligne d'instrument).
 */
import { pearsonCorrelation } from './alpha158.js';

const DEFAULT_QUANTILE = 0.2;
const DEFAULT_BUCKETS = 5;

// ---------------------------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------------------------

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Normalise un panel : dates valides, éléments à pred/label finis. */
function normalizePanel(panel) {
  if (!Array.isArray(panel)) throw new TypeError('`panel` must be an array [{ date, items }]');
  return panel.map((entry, index) => {
    const date = entry && entry.date !== undefined && entry.date !== null ? String(entry.date) : `#${index}`;
    const items = [];
    for (const item of (entry && Array.isArray(entry.items) ? entry.items : [])) {
      if (item && isFiniteNumber(item.pred) && isFiniteNumber(item.label)) {
        items.push({ id: item.id, pred: item.pred, label: item.label });
      }
    }
    return { date, items };
  });
}

function assertQuantile(quantile) {
  if (!(isFiniteNumber(quantile) && quantile > 0 && quantile <= 0.5)) {
    throw new RangeError(`invalid quantile: expected (0, 0.5], received ${quantile}`);
  }
}

function assertBuckets(buckets) {
  if (!Number.isInteger(buckets) || buckets < 2) throw new RangeError(`invalid number of buckets: expected integer >= 2, received ${buckets}`);
}

/** Moyenne des valeurs finies ; null si aucune. */
export function meanOf(values) {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (isFiniteNumber(v)) {
      sum += v;
      n += 1;
    }
  }
  return n > 0 ? sum / n : null;
}

/** Écart-type d'échantillon (ddof = 1) des valeurs finies ; null si moins de 2 valeurs. */
export function stdOf(values) {
  const finite = values.filter(isFiniteNumber);
  if (finite.length < 2) return null;
  const mean = meanOf(finite);
  let ss = 0;
  for (const v of finite) ss += (v - mean) ** 2;
  return Math.sqrt(ss / (finite.length - 1));
}

/** Rangs 1..n, ex æquo en rang moyen (équivalent de pandas `rank()` méthode « average »). */
export function averageRanks(values) {
  const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b] || a - b);
  const ranks = new Array(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j += 1;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[order[k]] = rank;
    i = j + 1;
  }
  return ranks;
}

/** Indices triés par `pred` décroissant (stable : l'ordre d'entrée départage les ex æquo, comme `nlargest`). */
function sortedDesc(items) {
  return items.map((it, i) => i).sort((a, b) => items[b].pred - items[a].pred || a - b);
}

/** Indices triés par `pred` croissant (stable, comme `nsmallest`). */
function sortedAsc(items) {
  return items.map((it, i) => i).sort((a, b) => items[a].pred - items[b].pred || a - b);
}

function nullIfNaN(value) {
  return Number.isFinite(value) ? value : null;
}

function summarize(values) {
  const finite = values.filter(isFiniteNumber);
  return { mean: meanOf(finite), std: stdOf(finite), count: finite.length };
}

// ---------------------------------------------------------------------------------------------
// IC et rank IC
// ---------------------------------------------------------------------------------------------

/**
 * IC (Pearson) et rank IC (Spearman) par date.
 *
 * @param {Array} panel
 * @param {{minNames?: number}} [options] `minNames` (défaut 3) : en deçà, la date est sautée.
 * @returns {{dates: string[], ic: Array<number|null>, rankIc: Array<number|null>,
 *   icMean: number|null, icStd: number|null, icir: number|null,
 *   rankIcMean: number|null, rankIcStd: number|null, rankIcir: number|null,
 *   count: number, skippedCount: number, skipped: Array<{date: string, reason: string, names: number}>}}
 *   ICIR = moyenne / écart-type (ddof = 1), comme Qlib.
 */
export function calcIc(panel, options = {}) {
  const minNames = options.minNames ?? 3;
  const dates = [];
  const ic = [];
  const rankIc = [];
  const skipped = [];
  for (const { date, items } of normalizePanel(panel)) {
    if (items.length < Math.max(2, minNames)) {
      skipped.push({ date, reason: 'trop_peu_de_titres', names: items.length });
      continue;
    }
    const preds = items.map((it) => it.pred);
    const labels = items.map((it) => it.label);
    dates.push(date);
    ic.push(nullIfNaN(pearsonCorrelation(preds, labels)));
    rankIc.push(nullIfNaN(pearsonCorrelation(averageRanks(preds), averageRanks(labels))));
  }
  const icStats = summarize(ic);
  const rankStats = summarize(rankIc);
  const ratio = (s) => (s.std !== null && s.std > 0 ? s.mean / s.std : null);
  return {
    dates,
    ic,
    rankIc,
    icMean: icStats.mean,
    icStd: icStats.std,
    icir: ratio(icStats),
    rankIcMean: rankStats.mean,
    rankIcStd: rankStats.std,
    rankIcir: ratio(rankStats),
    count: dates.length,
    skippedCount: skipped.length,
    skipped,
  };
}

// ---------------------------------------------------------------------------------------------
// Long-short, précision long/short
// ---------------------------------------------------------------------------------------------

/**
 * Rendements long/short par date : N = floor(m × quantile) meilleurs / moins bons scores.
 * Dates sautées si N < 1 ou m < 2 × N.
 *
 * Champs explicites par date :
 *   - `longReturn`, `shortReturn` : moyennes de `label` du haut et du bas ;
 *   - `qlibLongShort` = (long − short) / 2, définition de `calc_long_short_return` de Qlib ;
 *   - `rawSpread` = long − short, écart brut ;
 *   - `averageReturn` : moyenne de `label` de toute la coupe ; `longAverage` = long − moyenne.
 */
export function calcLongShort(panel, options = {}) {
  const quantile = options.quantile ?? DEFAULT_QUANTILE;
  assertQuantile(quantile);
  const rows = [];
  const skipped = [];
  for (const { date, items } of normalizePanel(panel)) {
    const n = Math.floor(items.length * quantile);
    if (n < 1 || items.length < 2 * n) {
      skipped.push({ date, reason: 'trop_peu_de_titres', names: items.length });
      continue;
    }
    const top = sortedDesc(items).slice(0, n);
    const bottom = sortedAsc(items).slice(0, n);
    const longReturn = meanOf(top.map((i) => items[i].label));
    const shortReturn = meanOf(bottom.map((i) => items[i].label));
    const averageReturn = meanOf(items.map((it) => it.label));
    rows.push({
      date,
      names: items.length,
      bucketSize: n,
      longReturn,
      shortReturn,
      averageReturn,
      qlibLongShort: (longReturn - shortReturn) / 2,
      rawSpread: longReturn - shortReturn,
      longAverage: longReturn - averageReturn,
    });
  }
  const col = (key) => rows.map((r) => r[key]);
  return {
    quantile,
    rows,
    qlibLongShortMean: meanOf(col('qlibLongShort')),
    qlibLongShortStd: stdOf(col('qlibLongShort')),
    rawSpreadMean: meanOf(col('rawSpread')),
    rawSpreadStd: stdOf(col('rawSpread')),
    longAverageMean: meanOf(col('longAverage')),
    count: rows.length,
    skippedCount: skipped.length,
    skipped,
  };
}

/**
 * Précision long/short (`calc_long_short_prec`) : part des N titres du haut dont le rendement est > 0
 * (`long`) et part des N titres du bas dont le rendement est < 0 (`short`).
 * `isAlpha: true` retranche d'abord la moyenne de la coupe (rendement relatif).
 */
export function longShortPrecision(panel, options = {}) {
  const quantile = options.quantile ?? DEFAULT_QUANTILE;
  assertQuantile(quantile);
  const dates = [];
  const long = [];
  const short = [];
  const skipped = [];
  for (const { date, items } of normalizePanel(panel)) {
    const n = Math.floor(items.length * quantile);
    if (n < 1 || items.length < 2 * n) {
      skipped.push({ date, reason: 'trop_peu_de_titres', names: items.length });
      continue;
    }
    const offset = options.isAlpha ? meanOf(items.map((it) => it.label)) : 0;
    const top = sortedDesc(items).slice(0, n);
    const bottom = sortedAsc(items).slice(0, n);
    dates.push(date);
    long.push(top.filter((i) => items[i].label - offset > 0).length / n);
    short.push(bottom.filter((i) => items[i].label - offset < 0).length / n);
  }
  return {
    quantile,
    dates,
    long,
    short,
    longMean: meanOf(long),
    shortMean: meanOf(short),
    count: dates.length,
    skippedCount: skipped.length,
    skipped,
  };
}

// ---------------------------------------------------------------------------------------------
// Rendements par groupe
// ---------------------------------------------------------------------------------------------

/**
 * Rendement moyen par groupe (`_group_return`) : titres triés par score décroissant, groupe i =
 * tranche [len//G × i ; len//G × (i+1)[ (les `len % G` derniers titres, les moins bien classés, sont
 * ignorés comme dans Qlib). Dates sautées si moins de G titres.
 *
 * @returns {{buckets:number, dates:string[], groups: Record<string, Array<number>>,
 *   longShort: number[], longAverage: number[], groupMeans: Record<string, number|null>, ...}}
 *   `Group1` = meilleurs scores. `longShort` = Group1 − GroupG ; `longAverage` = Group1 − moyenne de la coupe.
 */
export function groupReturns(panel, options = {}) {
  const buckets = options.buckets ?? DEFAULT_BUCKETS;
  assertBuckets(buckets);
  const dates = [];
  const groups = {};
  for (let g = 1; g <= buckets; g += 1) groups[`Group${g}`] = [];
  const longShort = [];
  const longAverage = [];
  const skipped = [];
  for (const { date, items } of normalizePanel(panel)) {
    const size = Math.floor(items.length / buckets);
    if (size < 1) {
      skipped.push({ date, reason: 'trop_peu_de_titres', names: items.length });
      continue;
    }
    const order = sortedDesc(items);
    dates.push(date);
    const means = [];
    for (let g = 0; g < buckets; g += 1) {
      const slice = order.slice(size * g, size * (g + 1));
      const mean = meanOf(slice.map((i) => items[i].label));
      means.push(mean);
      groups[`Group${g + 1}`].push(mean);
    }
    longShort.push(means[0] - means[buckets - 1]);
    longAverage.push(means[0] - meanOf(items.map((it) => it.label)));
  }
  const groupMeans = {};
  for (const key of Object.keys(groups)) groupMeans[key] = meanOf(groups[key]);
  const cumulative = (series) => {
    let acc = 0;
    return series.map((v) => (acc += v));
  };
  return {
    buckets,
    dates,
    groups,
    longShort,
    longAverage,
    groupMeans,
    longShortMean: meanOf(longShort),
    longAverageMean: meanOf(longAverage),
    cumulativeLongShort: cumulative(longShort), // somme cumulée, comme `t_df.cumsum()` de Qlib
    count: dates.length,
    skippedCount: skipped.length,
    skipped,
  };
}

// ---------------------------------------------------------------------------------------------
// Autocorrélation des rangs et turnover
// ---------------------------------------------------------------------------------------------

/** Association id -> score de la date précédente (décalage `lag` dans le panel). */
function previousScores(normalized, index, lag) {
  const source = index - lag >= 0 ? normalized[index - lag] : null;
  if (!source) return null;
  const map = new Map();
  for (const it of source.items) map.set(it.id, it.pred);
  return map;
}

/** Rang percentile (rang moyen / nombre de valeurs valides), équivalent de pandas `rank(pct=True)`. */
function percentileRanks(values) {
  const ranks = averageRanks(values);
  return ranks.map((r) => r / values.length);
}

/**
 * Autocorrélation de rang du score entre la date t et t − lag (`_pred_autocorr`) : corrélation de
 * Pearson des rangs percentiles. Les rangs du score courant portent sur toute la coupe, ceux du score
 * précédent sur les titres qui en ont un ; la corrélation est calculée sur les titres ayant les deux.
 * Première(s) date(s) sans score antérieur : `null`.
 */
export function predRankAutocorr(panel, options = {}) {
  const lag = options.lag ?? 1;
  if (!Number.isInteger(lag) || lag < 1) throw new RangeError(`invalid lag: expected integer >= 1, received ${lag}`);
  const normalized = normalizePanel(panel);
  const dates = [];
  const values = [];
  normalized.forEach(({ date, items }, index) => {
    dates.push(date);
    const previous = previousScores(normalized, index, lag);
    if (!previous || items.length < 2) {
      values.push(null);
      return;
    }
    const currentRanks = percentileRanks(items.map((it) => it.pred));
    const withLast = [];
    items.forEach((it, i) => {
      if (previous.has(it.id)) withLast.push(i);
    });
    if (withLast.length < 2) {
      values.push(null);
      return;
    }
    const lastRanks = percentileRanks(withLast.map((i) => previous.get(items[i].id)));
    values.push(nullIfNaN(pearsonCorrelation(withLast.map((i) => currentRanks[i]), lastRanks)));
  });
  return { lag, dates, values, mean: meanOf(values), count: values.filter(isFiniteNumber).length };
}

/**
 * Turnover à la Qlib (`_pred_turnover`) : n = len // N ; haut = 1 − |top n (t) ∩ top n (t − lag)| / n,
 * idem pour le bas. Le top n du score antérieur est pris parmi les titres de la coupe courante qui
 * ont un score antérieur. Première date sans antérieur : `null` (Qlib y renvoie 1).
 */
export function turnover(panel, options = {}) {
  const buckets = options.buckets ?? DEFAULT_BUCKETS;
  assertBuckets(buckets);
  const lag = options.lag ?? 1;
  if (!Number.isInteger(lag) || lag < 1) throw new RangeError(`invalid lag: expected integer >= 1, received ${lag}`);
  const normalized = normalizePanel(panel);
  const dates = [];
  const top = [];
  const bottom = [];
  normalized.forEach(({ date, items }, index) => {
    dates.push(date);
    const previous = previousScores(normalized, index, lag);
    const n = Math.floor(items.length / buckets);
    if (!previous || n < 1) {
      top.push(null);
      bottom.push(null);
      return;
    }
    const withLast = items.map((it, i) => i).filter((i) => previous.has(items[i].id));
    const lastItems = withLast.map((i) => ({ id: items[i].id, pred: previous.get(items[i].id) }));
    const overlap = (currentOrder, lastOrder) => {
      const lastIds = new Set(lastOrder.slice(0, n).map((i) => lastItems[i].id));
      let hits = 0;
      for (const i of currentOrder.slice(0, n)) if (lastIds.has(items[i].id)) hits += 1;
      return hits;
    };
    top.push(1 - overlap(sortedDesc(items), sortedDesc(lastItems)) / n);
    bottom.push(1 - overlap(sortedAsc(items), sortedAsc(lastItems)) / n);
  });
  return { buckets, lag, dates, top, bottom, topMean: meanOf(top), bottomMean: meanOf(bottom) };
}

// ---------------------------------------------------------------------------------------------
// Rapport complet
// ---------------------------------------------------------------------------------------------

/**
 * Enchaîne toutes les analyses d'un facteur et renvoie un rapport sérialisable en JSON.
 * @param {Array} panel
 * @param {{quantile?: number, buckets?: number, lag?: number, isAlpha?: boolean}} [options]
 */
export function analyzeFactor(panel, options = {}) {
  return {
    ic: calcIc(panel, options),
    longShort: calcLongShort(panel, options),
    precision: longShortPrecision(panel, options),
    groups: groupReturns(panel, options),
    autocorr: predRankAutocorr(panel, options),
    turnover: turnover(panel, options),
  };
}
