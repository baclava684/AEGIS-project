/**
 * Qualité des barres journalières Yahoo : détection (jamais de réécriture silencieuse).
 *
 * Dérivé conceptuellement de yfinance (Apache-2.0, © Ran Aroussi et contributeurs) —
 * `yfinance/scrapers/history.py` : `_fix_zeroes`, `_fix_unit_random_mixups`,
 * `_fix_bad_stock_splits`, ainsi que la gestion des dates/doublons journaliers de `history()`.
 * Voir THIRD_PARTY_NOTICES.md (§ yfinance) et docs/HISTORY-QUALITY.md.
 *
 * Écarts d'adaptation par rapport à l'amont :
 * - port JavaScript pur, sans dépendance (pas de pandas, numpy ni scipy) ;
 * - DÉTECTION SEULE : yfinance « répare » (reconstruction par l'intraday, mise à l'échelle), Méridien
 *   signale (`quality_flags`) et suggère un facteur ; aucune valeur stockée n'est modifiée ;
 * - la clôture n'est jamais annulée ni réécrite (elle est validée ailleurs) ; seule la copie `cleaned`
 *   de `assessBars` met à `null` la cellule OHLC fautive, avec le drapeau correspondant ;
 * - données manquantes = `null`, jamais `0` (AGENTS.md §1).
 *
 * Toutes les fonctions sont pures : mêmes entrées, mêmes sorties, aucune E/S ni horloge.
 */
import { marketDate } from '../engine/marketQuotes.js';

/** Seuils (voir docs/HISTORY-QUALITY.md). Gelés : toute modification est un changement de contrat. */
export const QUALITY_THRESHOLDS = Object.freeze({
  /** Variation quotidienne de clôture au-delà de laquelle un volume nul est suspect (yfinance : 5 %). */
  zeroVolumeMovePct: 0.05,
  /** Tolérance relative sur « clôture hors [bas, haut] » : bruit d'arrondi flottant uniquement. */
  rangeTolerance: 1e-6,
  /** Arrondi du ratio au multiple de 20 le plus proche, comme yfinance (`round(ratio/20)*20 == 100`). */
  unitRoundTo: 20,
  unitTarget: 100,
  /** Un voisin est « cohérent » si son écart à la médiane des voisins reste dans ×/÷ 1,5. */
  neighbourSpread: 1.5,
  /** Demi-fenêtre de voisinage (2 de chaque côté = fenêtre centrée de 5 points, point exclu). */
  neighbourHalfWindow: 2,
  /** Un changement d'unité durable doit persister au moins ce nombre de barres. */
  switchMinPersistence: 5,
  /** Les splits proches de 1 (0,8 < S < 1,25) sont ignorés : indiscernables du bruit de marché. */
  splitIgnoreLow: 0.8,
  splitIgnoreHigh: 1.25,
  /** Tolérance sur le rapport de prix attendu au jour du split (15 %). */
  splitTolerance: 0.15,
  /** Écart maximal (jours calendaires) entre la date du split et la première barre disponible. */
  splitMaxGapDays: 5,
});

const PRICE_COLUMNS = ['open', 'high', 'low', 'close'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** `round(ratio / 20) * 20 === 100` : ratio dans [90 ; 110[ (arrondi yfinance). */
function isHundredFold(ratio) {
  if (!isNum(ratio) || ratio <= 0) return false;
  const { unitRoundTo, unitTarget } = QUALITY_THRESHOLDS;
  return Math.round(ratio / unitRoundTo) * unitRoundTo === unitTarget;
}

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Date de séance d'un horodatage Yahoo (secondes) dans le fuseau de la place ; UTC si fuseau absent/invalide. */
export function yahooSessionDate(epochSeconds, timezone = null) {
  const date = new Date(Number(epochSeconds) * 1000);
  if (!Number.isFinite(date.getTime())) return null;
  if (typeof timezone === 'string' && timezone.trim()) {
    try { return marketDate(date, timezone.trim()); } catch { /* fuseau inconnu : repli UTC */ }
  }
  return date.toISOString().slice(0, 10);
}

/**
 * `events.splits` Yahoo → `[{ date, numerator, denominator, splitRatio, ratio }]` trié par date.
 * `ratio = numerator / denominator` (4:1 → 4 ; regroupement 1:10 → 0,1). Entrées invalides ignorées.
 */
export function parseYahooSplits(events, timezone = null) {
  const out = [];
  for (const raw of Object.values(events?.splits || {})) {
    const ts = Number(raw?.date);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    let numerator = Number(raw.numerator);
    let denominator = Number(raw.denominator);
    if (!(numerator > 0) || !(denominator > 0)) {
      const m = String(raw.splitRatio || '').match(/^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/);
      if (!m) continue;
      numerator = Number(m[1]);
      denominator = Number(m[2]);
    }
    if (!(numerator > 0) || !(denominator > 0)) continue;
    const date = yahooSessionDate(ts, timezone);
    if (!date) continue;
    out.push({
      date, numerator, denominator,
      splitRatio: typeof raw.splitRatio === 'string' && raw.splitRatio ? raw.splitRatio : `${numerator}:${denominator}`,
      ratio: numerator / denominator,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Copie annotée (`quality_flags` toujours un tableau) ; les valeurs d'origine ne sont jamais modifiées. */
function annotate(bars) {
  return bars.map((bar) => ({ ...bar, quality_flags: Array.isArray(bar.quality_flags) ? [...bar.quality_flags] : [] }));
}

function addFlag(bar, flag) {
  if (!bar.quality_flags.includes(flag)) bar.quality_flags.push(flag);
}

function summarize(annotated, extra = {}) {
  const byFlag = {};
  let flagged = 0;
  for (const bar of annotated) {
    if (bar.quality_flags.length) flagged += 1;
    for (const flag of bar.quality_flags) byFlag[flag] = (byFlag[flag] || 0) + 1;
  }
  return { checked: annotated.length, flagged, by_flag: byFlag, ...extra };
}

function sortedByDate(bars) {
  return [...(bars || [])].filter((b) => b && typeof b.date === 'string').sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * a) Port de `_fix_zeroes` (détection uniquement).
 *
 * Drapeaux par barre :
 * - `<col>_zero` / `<col>_missing` (col ∈ open, high, low, close) : cellule nulle ou absente ;
 * - `close_below_low`, `close_above_high`, `open_below_low`, `open_above_high` : OHLC incohérent ;
 * - `volume_zero_with_range` : volume = 0 alors que haut ≠ bas ;
 * - `volume_zero_big_move` : |Δclôture| / clôture > 5 % avec volume = 0.
 *
 * Les contrôles de volume sont sautés pour les paires de change (`=X`), les indices (`^`) et tout
 * historique dont aucun volume n'est positif (source sans volume : tout signaler serait du bruit).
 *
 * @returns {{ bars: object[], cleaned: object[], summary: object }}
 *   `bars` : copies annotées, valeurs inchangées ; `cleaned` : copies où la cellule OHLC fautive (jamais
 *   la clôture) est mise à `null` ; `summary` : comptes par drapeau.
 */
export function assessBars(bars, { ticker = '', skipVolume = false } = {}) {
  const T = QUALITY_THRESHOLDS;
  const annotated = annotate(sortedByDate(bars));
  const cleaned = annotated.map((b) => ({ ...b, quality_flags: b.quality_flags }));
  const hasPositiveVolume = annotated.some((b) => isNum(b.volume) && b.volume > 0);
  const noVolumeFeed = skipVolume || /=X$/i.test(String(ticker)) || String(ticker).startsWith('^') || !hasPositiveVolume;
  let prevClose = null;
  annotated.forEach((bar, i) => {
    const out = cleaned[i];
    const nullCell = (col) => { out[col] = null; };
    for (const col of PRICE_COLUMNS) {
      const v = bar[col];
      if (v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))) addFlag(bar, `${col}_missing`);
      else if (v === 0) {
        addFlag(bar, `${col}_zero`);
        if (col !== 'close') nullCell(col); // jamais 0 pour une valeur inconnue ; la clôture reste telle quelle
      }
    }
    const { open, high, low, close } = bar;
    const tol = isNum(close) ? Math.abs(close) * T.rangeTolerance : 0;
    if (isNum(close) && close > 0) {
      if (isNum(low) && low > 0 && close < low - tol) { addFlag(bar, 'close_below_low'); nullCell('low'); }
      if (isNum(high) && high > 0 && close > high + tol) { addFlag(bar, 'close_above_high'); nullCell('high'); }
    }
    if (isNum(open) && open > 0) {
      const tolO = open * T.rangeTolerance;
      if (isNum(low) && low > 0 && open < low - tolO) { addFlag(bar, 'open_below_low'); nullCell('open'); }
      if (isNum(high) && high > 0 && open > high + tolO) { addFlag(bar, 'open_above_high'); nullCell('open'); }
    }
    if (!noVolumeFeed && bar.volume === 0) {
      if (isNum(high) && isNum(low) && high > 0 && low > 0 && high !== low) addFlag(bar, 'volume_zero_with_range');
      if (isNum(close) && close > 0 && prevClose !== null && Math.abs(close - prevClose) / close > T.zeroVolumeMovePct) {
        addFlag(bar, 'volume_zero_big_move');
      }
    }
    if (isNum(close) && close > 0) prevClose = close;
    out.quality_flags = [...bar.quality_flags];
  });
  return { bars: annotated, cleaned, summary: summarize(annotated, { volume_checks: noVolumeFeed ? 'skipped' : 'done' }) };
}

/**
 * b) Port réduit de `_fix_unit_random_mixups` + détection d'un changement d'unité durable.
 *
 * Erreur isolée : la clôture est comparée à la médiane de ses voisins (jusqu'à 2 de chaque côté, point
 * exclu) ; si au moins n-1 voisins (min. 2) restent dans ×/÷ 1,5 de cette médiane (voisinage cohérent) et
 * que `round(ratio/20)*20 === 100` → `unit_x100_suspect` (facteur suggéré 0,01) ; si c'est le ratio
 * inverse → `unit_div100_suspect` (facteur 100).
 *
 * Changement durable : médiane des 5 clôtures avant vs 5 clôtures après chaque point ; si le rapport
 * vaut ~100 (ou ~1/100), que chaque côté est cohérent et que le palier persiste ≥ 5 barres →
 * `unit_switch_suspect` sur la première barre du palier. Facteur suggéré : celui qui ramène le palier
 * à l'unité d'avant (0,01 si le prix monte ×100, 100 s'il chute /100).
 *
 * Aucune valeur n'est modifiée ; le facteur est une suggestion.
 * @returns {{ bars: object[], findings: object[], switches: object[], summary: object }}
 */
export function detectUnitMixups(bars) {
  const T = QUALITY_THRESHOLDS;
  const annotated = annotate(sortedByDate(bars));
  const valid = [];
  annotated.forEach((bar, idx) => { if (isNum(bar.close) && bar.close > 0) valid.push(idx); });
  const closes = valid.map((idx) => annotated[idx].close);
  const findings = [];
  const switches = [];
  const within = (v, ref) => v / ref <= T.neighbourSpread && ref / v <= T.neighbourSpread;

  // Erreurs isolées.
  for (let p = 0; p < closes.length; p += 1) {
    const neighbours = [];
    for (let k = Math.max(0, p - T.neighbourHalfWindow); k <= Math.min(closes.length - 1, p + T.neighbourHalfWindow); k += 1) {
      if (k !== p) neighbours.push(closes[k]);
    }
    if (neighbours.length < 2) continue;
    const med = median(neighbours);
    const good = neighbours.filter((v) => within(v, med));
    if (good.length < Math.max(2, neighbours.length - 1)) continue; // voisinage incohérent : pas de verdict
    const ref = median(good);
    const ratio = closes[p] / ref;
    let flag = null;
    let factor = null;
    if (isHundredFold(ratio)) { flag = 'unit_x100_suspect'; factor = 0.01; }
    else if (isHundredFold(1 / ratio)) { flag = 'unit_div100_suspect'; factor = 100; }
    if (!flag) continue;
    const idx = valid[p];
    addFlag(annotated[idx], flag);
    findings.push({ index: idx, date: annotated[idx].date, flag, factor, ratio: Number(ratio.toFixed(4)), reference: ref });
  }

  // Changement d'unité durable.
  const K = T.switchMinPersistence;
  for (let p = K; p + K <= closes.length; p += 1) {
    const before = closes.slice(p - K, p);
    const after = closes.slice(p, p + K);
    const medB = median(before);
    const medA = median(after);
    if (!before.every((v) => within(v, medB)) || !after.every((v) => within(v, medA))) continue;
    const ratio = medA / medB;
    let factor = null;
    if (isHundredFold(ratio)) factor = 0.01;
    else if (isHundredFold(1 / ratio)) factor = 100;
    if (factor === null) continue;
    let persist = K;
    while (p + persist < closes.length && within(closes[p + persist], medA)) persist += 1;
    const idx = valid[p];
    addFlag(annotated[idx], 'unit_switch_suspect');
    switches.push({
      index: idx, date: annotated[idx].date, flag: 'unit_switch_suspect', factor,
      ratio: Number(ratio.toFixed(4)), persists_bars: persist,
    });
  }
  return { bars: annotated, findings, switches, summary: summarize(annotated) };
}

/**
 * c) Port réduit de `_fix_bad_stock_splits` (détection).
 *
 * Pour chaque split de rapport S (ignoré si 0,8 < S < 1,25) : on compare la clôture de la première
 * barre à partir de la date du split à celle de la barre précédente.
 * - historique non ajusté : le prix saute d'environ 1/S (à ±15 %) → `split_unadjusted_suspect` ;
 * - double ajustement (Yahoo ajuste parfois deux fois l'ancien historique) : le prix saute d'environ
 *   S → `split_double_adjusted_suspect`. Ce cas est SIGNALÉ MAIS JAMAIS CORRIGÉ automatiquement.
 * Le drapeau est posé sur la première barre post-split. Un split dont la date tombe dans un trou de
 * données (> 5 jours) ou en toute première barre n'est pas évaluable : il figure dans `skipped`.
 *
 * @param {object[]} bars
 * @param {{date:string, ratio?:number, numerator?:number, denominator?:number}[]} splits
 * @returns {{ bars: object[], findings: object[], skipped: object[], summary: object }}
 */
export function checkSplits(bars, splits) {
  const T = QUALITY_THRESHOLDS;
  const annotated = annotate(sortedByDate(bars));
  const findings = [];
  const skipped = [];
  for (const split of splits || []) {
    const S = isNum(split?.ratio) ? split.ratio : (Number(split?.numerator) / Number(split?.denominator));
    if (!isNum(S) || S <= 0 || typeof split?.date !== 'string') { skipped.push({ date: split?.date ?? null, reason: 'split_invalide' }); continue; }
    if (S > T.splitIgnoreLow && S < T.splitIgnoreHigh) { skipped.push({ date: split.date, ratio: S, reason: 'ratio_proche_de_1' }); continue; }
    const j = annotated.findIndex((b) => b.date >= split.date);
    if (j <= 0 || !(annotated[j].close > 0)) { skipped.push({ date: split.date, ratio: S, reason: 'barre_absente' }); continue; }
    let i0 = j - 1;
    while (i0 >= 0 && !(annotated[i0].close > 0)) i0 -= 1;
    if (i0 < 0) { skipped.push({ date: split.date, ratio: S, reason: 'barre_precedente_absente' }); continue; }
    if (daysBetween(split.date, annotated[j].date) > T.splitMaxGapDays || daysBetween(annotated[i0].date, annotated[j].date) > 7) {
      skipped.push({ date: split.date, ratio: S, reason: 'trou_de_donnees' });
      continue;
    }
    const observed = annotated[j].close / annotated[i0].close;
    let flag = null;
    if (Math.abs(observed * S - 1) <= T.splitTolerance) flag = 'split_unadjusted_suspect';
    else if (Math.abs(observed / S - 1) <= T.splitTolerance) flag = 'split_double_adjusted_suspect';
    if (!flag) continue;
    addFlag(annotated[j], flag);
    findings.push({
      index: j, date: annotated[j].date, flag, split_date: split.date, split_ratio: S,
      observed_close_ratio: Number(observed.toFixed(4)), auto_fixable: false,
    });
  }
  return { bars: annotated, findings, skipped, summary: summarize(annotated) };
}

/**
 * Évaluation complète d'un historique journalier (a + b + c). Ne modifie aucune valeur.
 * @returns {{ bars: object[], summary: object, findings: object }}
 */
export function assessHistory(bars, { ticker = '', splits = [] } = {}) {
  const a = assessBars(bars, { ticker });
  const b = detectUnitMixups(a.bars);
  const c = checkSplits(b.bars, splits);
  const merged = c.bars;
  const summary = summarize(merged, {
    volume_checks: a.summary.volume_checks,
    unit_mixups: b.findings.length,
    unit_switches: b.switches.length,
    splits_checked: (splits || []).length - c.skipped.length,
    splits_suspect: c.findings.length,
  });
  return { bars: merged, summary, findings: { unit_mixups: b.findings, unit_switches: b.switches, splits: c.findings, splits_skipped: c.skipped } };
}

/** Résumé compact, JSON-sérialisable, destiné aux journaux et aux réponses de parseur. */
export function qualitySummary(bars, { ticker = '', splits = [] } = {}) {
  return assessHistory(bars, { ticker, splits }).summary;
}
