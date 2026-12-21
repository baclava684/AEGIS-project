#!/usr/bin/env node
/**
 * Expérience : le tilt de score composite apporte-t-il une valeur prédictive ?
 *
 * Le banc historique évalue toujours `compositeScore = 0` (défaut A7) : la
 * qualité prédictive du signal directionnel n'a jamais été mesurée. En
 * production, lorsque seules les cotations sont disponibles, une seule couche
 * est active — la couche 6 « secteur », qui est en réalité le momentum 30
 * séances du titre lui-même (défaut A8). Le score composite vaut alors
 * `clamp(mom30 × 5, −0,85 ; 0,85)` et la couverture de signal
 * `poidsCouche6 / somme des poids configurés`. **Depuis ADR-013 (2026-12-14)**,
 * cette couche est neutralisée en production : le modèle de production
 * correspond désormais à `neutre_couv` ; l'expérience reste la mesure de
 * référence pour toute réactivation.
 *
 * Sources : `--data` (CSV externe, US 2013-2018) ou `--db` (base Méridien,
 * univers Paris, séries coupées aux ruptures d'opérations sur titres).
 *
 * Cette expérience mesure l'effet **isolé** de ce tilt, toutes choses égales
 * par ailleurs :
 *
 * | Modèle | compositeScore | signalCoverage | Rôle |
 * |---|---|---|---|
 * | `neutre` | 0 | 1 | référence du banc |
 * | `neutre_couv` | 0 | production | isole l'effet de la couverture |
 * | `momentum` | momentum 30 j | production | **comparaison primaire** vs `neutre_couv` |
 * | `momentum_couv1` | momentum 30 j | 1 | tilt à pleine force vs `neutre` |
 *
 * Aucune fuite : le momentum est calculé sur `context.history`, qui ne
 * contient que les clôtures de date ≤ date d'émission.
 *
 * @module scripts/experiment-signal
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { projectForecastDistribution } from '../src/engine/forecasting.js';
import { factorIcAnalysis, makeFrame } from '../src/engine/quant/factormodel.js';
import { runForecastEvaluation } from '../src/engine/validation/harness.js';
import {
  meanSignFlipTest,
  overlapBlockLength,
  pairedBlockPermutation,
  summarizeRecords,
} from '../src/engine/validation/metrics.js';
import { REAL_DATA_SOURCE, parseStockCsv } from '../src/engine/validation/realData.js';
import { BREAK_LOG_RETURN } from '../src/engine/walkForward.js';
import { DGP_FAMILIES, buildSyntheticMarket } from '../src/engine/validation/synthetic.js';

/** Poids de la couche 6 et somme configurée — valeurs de production (`layer_weights`). */
const SECTOR_LAYER_WEIGHT = 0.13;
const CONFIGURED_WEIGHT_SUM = 0.95;
const PRODUCTION_COVERAGE = SECTOR_LAYER_WEIGHT / CONFIGURED_WEIGHT_SUM;

const DEFAULT_DATA_PATH = 'data/external/all_stocks_5yr.csv';

function parseArgs(argv) {
  const options = {
    horizons: [30, 90, 180], step: null, maxTickers: Infinity, iterations: 2000,
    json: null, data: null, db: null, download: false, families: [], seeds: 12, real: true,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index];
    if (arg === '--data') options.data = next();
    else if (arg === '--db') options.db = next();
    else if (arg === '--download') options.download = true;
    else if (arg === '--horizons') options.horizons = next().split(',').map(Number).filter(Number.isFinite);
    else if (arg === '--step') options.step = Number(next());
    else if (arg === '--max-tickers') options.maxTickers = Number(next());
    else if (arg === '--iterations') options.iterations = Number(next());
    else if (arg === '--json') options.json = next();
    else if (arg === '--families') options.families = next().split(',').map((value) => value.trim()).filter(Boolean);
    else if (arg === '--seeds') options.seeds = Number(next());
    else if (arg === '--no-real') options.real = false;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage : node scripts/experiment-signal.js [--data <csv> | --download | --db <meridien.db>] [--no-real]\n'
        + '         [--horizons 30,90,180] [--step n] [--max-tickers n] [--iterations n]\n'
        + '         [--families regime_switching,garch,jump_diffusion] [--seeds n] [--json <fichier>]');
      process.exit(0);
    } else throw new Error(`Argument inconnu : ${arg}`);
  }
  return options;
}

/** Score composite de production quand seule la couche 6 est active. */
export function momentumCompositeScore(history) {
  if (!history || history.length < 30) return 0;
  const now = history[history.length - 1].close;
  const past = history[history.length - 30].close;
  if (!(past > 0)) return 0;
  const mom30 = (now - past) / Math.max(0.01, past);
  return Math.max(-0.85, Math.min(0.85, mom30 * 5));
}

/**
 * Construit un modèle et, pour le modèle de capture, mémorise le tilt et le
 * rendement réalisé de chaque couple (date, titre) — dans l'ordre exact des
 * appels du banc, qui est aussi l'ordre des enregistrements renvoyés.
 */
function model({ tilt, coverage, capture = null }) {
  return (features, context) => {
    const score = tilt ? momentumCompositeScore(context.history) : 0;
    const projection = projectForecastDistribution(features, {
      compositeScore: score,
      signalCoverage: coverage,
      horizonDays: context.horizonDays,
      regime: 'neutre',
      calibration: null,
      now: context.now,
    });
    if (capture) {
      // La capture ne lit aucune série future : le réalisé est rattaché après
      // l'évaluation depuis les enregistrements notés par le harnais.
      capture.push({
        date: context.asOf,
        ticker: context.ticker,
        // Le tilt de momentum est mémorisé même pour un modèle qui ne l'utilise
        // pas : c'est le signal dont on mesure la valeur prédictive.
        tilt: momentumCompositeScore(context.history),
        predictedUp: projection.p50 > features.last_close,
        realizedReturn: null,
      });
    }
    return projection;
  };
}

/**
 * Taux de réussite directionnel par sens d'appel.
 *
 * Correction du 2026-12-21 : le sens de l'appel est lu sur l'enregistrement du modèle évalué
 * (`p50 > reference_price`). Auparavant il venait de la capture du modèle `neutre`, si bien que
 * les exactitudes par sens des autres modèles mélangeaient deux modèles.
 * `balanced_accuracy_pct` (conservé pour continuité) est la moyenne des précisions par sens d'appel ;
 * l'exactitude équilibrée standard (moyenne des rappels) est dans `directionalBootstrap`.
 */
function directionalSummary(records) {
  let upCalls = 0; let upHits = 0; let downCalls = 0; let downHits = 0;
  records.forEach((record) => {
    if (record.direction === null) return;
    const up = record.p50 > record.reference_price;
    const hit = record.direction === 1;
    if (up) { upCalls += 1; if (hit) upHits += 1; } else { downCalls += 1; if (hit) downHits += 1; }
  });
  const upRate = upCalls ? upHits / upCalls : null;
  const downRate = downCalls ? downHits / downCalls : null;
  return {
    up_calls: upCalls,
    down_calls: downCalls,
    hit_rate_up_pct: upRate === null ? null : Number((upRate * 100).toFixed(2)),
    hit_rate_down_pct: downRate === null ? null : Number((downRate * 100).toFixed(2)),
    balanced_accuracy_pct: upRate === null || downRate === null ? null : Number(((upRate + downRate) / 2 * 100).toFixed(2)),
  };
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Le modèle bat-il le hasard ? Bootstrap par blocs de dates (les prévisions d'une même date sont
 * corrélées entre titres ; les dates sont espacées d'au moins un horizon, donc sans chevauchement).
 *
 * - `balanced_accuracy` : moyenne du rappel sur les issues haussières et baissières. Vaut 50 % pour
 *   toute règle constante ou aléatoire, quel que soit le taux de base : c'est le test du hasard.
 * - `excess_over_constant` : taux de réussite − meilleure règle constante (toujours haussier ou toujours
 *   baissier, choisie a posteriori sur l'échantillon, donc favorable à la règle triviale).
 */
function directionalBootstrap(records, { iterations = 2000, seed = 20261221, confidence = 0.95 } = {}) {
  const byDate = new Map();
  for (const record of records) {
    if (record.direction === null || Number.isNaN(record.direction)) continue;
    const actualUp = record.outcome_price > record.reference_price;
    const calledUp = record.p50 > record.reference_price;
    if (record.outcome_price === record.reference_price) continue; // issue nulle : ni hausse ni baisse
    let entry = byDate.get(record.date);
    if (!entry) { entry = { n: 0, hits: 0, up: 0, upHits: 0, downHits: 0 }; byDate.set(record.date, entry); }
    entry.n += 1;
    if (record.direction === 1) entry.hits += 1;
    if (actualUp) { entry.up += 1; if (calledUp) entry.upHits += 1; } else if (!calledUp) entry.downHits += 1;
  }
  const blocks = [...byDate.values()];
  const stats = (sample) => {
    let n = 0; let hits = 0; let up = 0; let upHits = 0; let downHits = 0;
    for (const b of sample) { n += b.n; hits += b.hits; up += b.up; upHits += b.upHits; downHits += b.downHits; }
    const down = n - up;
    if (!n || !up || !down) return null;
    const balanced = (upHits / up + downHits / down) / 2;
    const constant = Math.max(up, down) / n;
    return { balanced, excess: hits / n - constant, hitRate: hits / n, constant };
  };
  const observed = stats(blocks);
  if (!observed || blocks.length < 2) return { dates: blocks.length, observed: null };
  const random = seededRandom(seed);
  const balanced = [];
  const excess = [];
  for (let i = 0; i < iterations; i += 1) {
    const sample = Array.from({ length: blocks.length }, () => blocks[Math.floor(random() * blocks.length)]);
    const value = stats(sample);
    if (!value) continue;
    balanced.push(value.balanced);
    excess.push(value.excess);
  }
  const quantile = (values, q) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
  };
  const alpha = (1 - confidence) / 2;
  const pct = (v) => Number((v * 100).toFixed(2));
  return {
    dates: blocks.length,
    iterations: balanced.length,
    confidence,
    hit_rate_pct: pct(observed.hitRate),
    best_constant_rule_pct: pct(observed.constant),
    balanced_accuracy_pct: pct(observed.balanced),
    balanced_accuracy_ci_pct: [pct(quantile(balanced, alpha)), pct(quantile(balanced, 1 - alpha))],
    excess_over_constant_pts: pct(observed.excess),
    excess_over_constant_ci_pts: [pct(quantile(excess, alpha)), pct(quantile(excess, 1 - alpha))],
    beats_chance: quantile(balanced, alpha) > 0.5,
    beats_constant_rule: quantile(excess, alpha) > 0,
  };
}

/**
 * Sépare les dates selon le rendement moyen du marché sur l'horizon.
 *
 * Objet : un tilt qui ne fait que déplacer les appels vers « haussier » gagne
 * mécaniquement en taux de réussite dans un marché haussier, sans aucune
 * valeur prédictive. Si le gain vient du signal, il doit subsister (ou au
 * moins ne pas s'inverser) quand le marché baisse.
 */
function marketRegimeSplit(records, realized) {
  const byDate = new Map();
  realized.forEach((item, index) => {
    if (!byDate.has(item.date)) byDate.set(item.date, []);
    byDate.get(item.date).push(index);
  });
  const groups = { up_market: [], down_market: [] };
  for (const indices of byDate.values()) {
    const marketReturn = indices.reduce((sum, index) => sum + realized[index].realizedReturn, 0) / indices.length;
    const bucket = marketReturn > 0 ? groups.up_market : groups.down_market;
    for (const index of indices) bucket.push(index);
  }
  const summarize = (indices) => {
    if (!indices.length) return null;
    const result = { dates: new Set(indices.map((index) => realized[index].date)).size, observations: indices.length };
    for (const [name, modelRecords] of Object.entries(records)) {
      const directional = directionalSummary(indices.map((index) => modelRecords[index]));
      const positive = indices.filter((index) => realized[index].realizedReturn > 0).length;
      result[name] = { ...directional, hit_rate_pct: Number((indices.reduce((sum, index) => sum + modelRecords[index].direction, 0) / indices.length * 100).toFixed(2)), base_rate_up_pct: Number((positive / indices.length * 100).toFixed(2)) };
    }
    return result;
  };
  return { up_market: summarize(groups.up_market), down_market: summarize(groups.down_market) };
}

/**
 * IC de rang (Spearman) par date entre le tilt de momentum et le rendement
 * ultérieur, puis test de signe par blocs sur la série des IC.
 */
function informationCoefficient(realized, blockLength, iterations) {
  const dates = [...new Set(realized.map((item) => item.date))];
  const tickers = [...new Set(realized.map((item) => item.ticker))];
  const indexByDate = new Map(dates.map((date, index) => [date, index]));
  const columnByTicker = new Map(tickers.map((ticker, index) => [ticker, index]));
  const tiltData = dates.map(() => new Array(tickers.length).fill(NaN));
  const returnData = dates.map(() => new Array(tickers.length).fill(NaN));
  for (const item of realized) {
    const i = indexByDate.get(item.date);
    const j = columnByTicker.get(item.ticker);
    tiltData[i][j] = item.tilt;
    returnData[i][j] = item.realizedReturn;
  }
  // Sections transversales synthétiques (6 titres) : seuil abaissé à 5 paires.
  const analysis = factorIcAnalysis(makeFrame(dates, tickers, tiltData), makeFrame(dates, tickers, returnData), { method: 'spearman', minCrossSection: 5 });
  const series = dates.map((date) => analysis.icSeries[date]).filter(Number.isFinite);
  const test = meanSignFlipTest(series, { blockLength, iterations });
  return {
    ic_mean: Number(analysis.icMean.toFixed(4)),
    ic_std: Number(analysis.icStd.toFixed(4)),
    ic_ir: Number(analysis.icIr.toFixed(4)),
    positive_ic_fraction: Number(analysis.positiveIcFraction.toFixed(4)),
    periods: analysis.nPeriods,
    sign_flip: test,
    // Le t-test de `factorIcAnalysis` suppose des périodes indépendantes ;
    // il n'est rapporté qu'à titre indicatif.
    naive_t_p_value: Number(analysis.icPValue.toFixed(4)),
  };
}

/** Rempli à l'exécution par le modèle `neutre` (premier appelé à chaque date). */
let realizedCapture = [];

function buildModels() {
  realizedCapture = [];
  return {
    neutre: model({ tilt: false, coverage: 1, capture: realizedCapture }),
    neutre_couv: model({ tilt: false, coverage: PRODUCTION_COVERAGE }),
    momentum: model({ tilt: true, coverage: PRODUCTION_COVERAGE }),
    momentum_couv1: model({ tilt: true, coverage: 1 }),
  };
}

/**
 * Rattache le réalisé aux captures depuis les enregistrements du modèle neutre.
 * Les deux tableaux suivent le même ordre (date, titre) et ont même longueur.
 */
function completeCapture(capture, records) {
  if (capture.length !== records.length) {
    throw new RangeError(`Capture désalignée : ${capture.length} signaux, ${records.length} enregistrements.`);
  }
  return capture.map((item, index) => {
    const record = records[index];
    if (item.date !== record.date || item.ticker !== record.ticker) {
      throw new RangeError(`Capture désalignée à l'index ${index} : ${item.ticker}/${record.ticker}.`);
    }
    if (!(record.reference_price > 0) || !(record.outcome_price > 0)) {
      throw new RangeError(`Prix de référence ou réalisé invalide à l'index ${index}.`);
    }
    return { ...item, realizedReturn: record.outcome_price / record.reference_price - 1 };
  });
}

/** Remplace les directions nulles par NaN pour que les paires sans appel soient exclues. */
function directionalRecords(records) {
  return records.map((record) => ({ ...record, direction: record.direction === null ? NaN : record.direction }));
}

function compare(nameA, nameB, records, blockLength, iterations) {
  const a = records[nameA];
  const b = records[nameB];
  return {
    interval: pairedBlockPermutation(a, b, { metric: 'interval', blockLength, iterations }),
    direction: pairedBlockPermutation(directionalRecords(a), directionalRecords(b), { metric: 'direction', blockLength, iterations }),
    absError: pairedBlockPermutation(a, b, { metric: 'absError', blockLength, iterations }),
  };
}

function describe(label, evaluation, blockLength, iterations, realized) {
  const summary = Object.fromEntries(Object.entries(evaluation.records).map(([name, records]) => [name, summarizeRecords(records)]));
  const directional = Object.fromEntries(Object.entries(evaluation.records).map(([name, records]) => [name, directionalSummary(records)]));
  const versusChance = Object.fromEntries(Object.entries(evaluation.records).map(([name, records]) => [name, directionalBootstrap(records, { iterations })]));
  const positive = realized.filter((item) => item.realizedReturn > 0).length;
  const baseRate = realized.length ? positive / realized.length : null;
  return {
    label,
    horizon_days: evaluation.horizonDays,
    step_days: evaluation.stepDays,
    dates: evaluation.dates.length,
    block_length: blockLength,
    base_rate_up_pct: baseRate === null ? null : Number((baseRate * 100).toFixed(2)),
    trivial_baselines: {
      always_up_hit_rate_pct: baseRate === null ? null : Number((baseRate * 100).toFixed(2)),
      always_down_hit_rate_pct: baseRate === null ? null : Number(((1 - baseRate) * 100).toFixed(2)),
      balanced_accuracy_pct: 50,
    },
    models: summary,
    directional,
    versus_chance: versusChance,
    market_regime_split: marketRegimeSplit(evaluation.records, realized),
    information_coefficient: informationCoefficient(realized, blockLength, iterations),
    significance: {
      momentum_vs_neutre_couv: compare('momentum', 'neutre_couv', evaluation.records, blockLength, iterations),
      momentum_couv1_vs_neutre: compare('momentum_couv1', 'neutre', evaluation.records, blockLength, iterations),
      neutre_couv_vs_neutre: compare('neutre_couv', 'neutre', evaluation.records, blockLength, iterations),
    },
  };
}

function printReport(report) {
  const s = report.models;
  console.log(`  ${report.label} — horizon ${report.horizon_days} j, ${report.dates} dates, blocs de ${report.block_length}`);
  for (const [name, m] of Object.entries(s)) {
    console.log(`    ${name.padEnd(16)} couv ${m.coverage_pct.toFixed(2)}  IS ${m.interval_score_pct.toFixed(3)}  MAE ${m.mae_pct.toFixed(3)}  dir ${m.hit_rate_pct.toFixed(2)} (${m.directional_calls} appels)`);
  }
  const primary = report.significance.momentum_vs_neutre_couv;
  console.log(`    tilt (momentum − neutre_couv) : ΔIS ${primary.interval.observed_mean_diff}  p ${primary.interval.p_value}`
    + `  | Δdirection ${primary.direction.observed_mean_diff}  p ${primary.direction.p_value}  (min ${primary.direction.min_p_value})`);
  const full = report.significance.momentum_couv1_vs_neutre;
  console.log(`    tilt pleine force (momentum_couv1 − neutre) : ΔIS ${full.interval.observed_mean_diff}  p ${full.interval.p_value}`
    + `  | Δdirection ${full.direction.observed_mean_diff}  p ${full.direction.p_value}`);
  console.log(`    taux de base haussier ${report.base_rate_up_pct} %  →  toujours-haussier ${report.trivial_baselines.always_up_hit_rate_pct} %, toujours-baissier ${report.trivial_baselines.always_down_hit_rate_pct} %`);
  for (const [name, d] of Object.entries(report.directional)) {
    console.log(`    ${name.padEnd(16)} exactitude équilibrée ${d.balanced_accuracy_pct}  (haussier ${d.hit_rate_up_pct} % sur ${d.up_calls} appels ; baissier ${d.hit_rate_down_pct} % sur ${d.down_calls})`);
  }
  for (const [name, v] of Object.entries(report.versus_chance)) {
    if (!v.balanced_accuracy_ci_pct) continue;
    console.log(`    ${name.padEnd(16)} vs hasard : exact. équilibrée ${v.balanced_accuracy_pct} [${v.balanced_accuracy_ci_pct.join(' ; ')}]`
      + `  | réussite ${v.hit_rate_pct} − règle constante ${v.best_constant_rule_pct} = ${v.excess_over_constant_pts} pts [${v.excess_over_constant_ci_pts.join(' ; ')}]`
      + `  → ${v.beats_chance ? 'bat le hasard' : 'ne bat pas le hasard'}, ${v.beats_constant_rule ? 'bat' : 'ne bat pas'} la règle constante`);
  }
  for (const [label, group] of Object.entries(report.market_regime_split)) {
    if (!group) { console.log(`    ${label} : aucune date`); continue; }
    const neutral = group.neutre_couv;
    const tilted = group.momentum;
    console.log(`    ${label === 'up_market' ? 'marché haussier' : 'marché baissier'} (${group.dates} dates, base ${neutral.base_rate_up_pct} %) :`
      + ` taux de réussite ${neutral.hit_rate_pct} → ${tilted.hit_rate_pct} ; exact. équilibr. ${neutral.balanced_accuracy_pct} → ${tilted.balanced_accuracy_pct}`);
  }
  const ic = report.information_coefficient;
  console.log(`    IC de rang tilt → rendement : moyenne ${ic.ic_mean}  écart-type ${ic.ic_std}  IR ${ic.ic_ir}  IC > 0 : ${(ic.positive_ic_fraction * 100).toFixed(0)} % des dates`
    + `  | test de signe par blocs p ${ic.sign_flip.p_value} (min ${ic.sign_flip.min_p_value}, ${ic.sign_flip.blocks} blocs)`);
}

/**
 * Charge l'univers depuis une base Méridien (lecture seule) au format attendu par le banc :
 * cours de clôture non issus de démonstration, au moins 300 séances par titre. Les clôtures
 * historiques ne sont pas « attestées » : elles servent ici d'observations passées, comme
 * dans le jeu CSV externe.
 */
async function loadDatabaseUniverse(path) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(resolve(path), { readOnly: true });
  try {
    const rows = db.prepare(`SELECT ticker, date, close, volume FROM quotes_daily
      WHERE close > 0 AND source NOT LIKE 'seed:%' AND source NOT LIKE '%demo%'
      ORDER BY ticker, date`).all();
    // Même règle que la validation walk-forward de production (BREAK_LOG_RETURN) : une variation
    // d'une séance au-delà de ×2,5 signale une opération sur titres non ajustée. La série est coupée
    // à la rupture ; chaque segment devient un pseudo-titre « TICKER#k » (les segments ne se
    // recouvrent pas dans le temps, donc aucun double compte transversal à une même date).
    const lines = ['date,close,volume,Name'];
    let segments = 0;
    let previous = null;
    let segment = 0;
    for (const r of rows) {
      if (!previous || previous.ticker !== r.ticker) segment = 0;
      else if (Math.abs(Math.log(r.close / previous.close)) > BREAK_LOG_RETURN) { segment += 1; segments += 1; }
      lines.push(`${r.date},${r.close},${r.volume ?? ''},${segment ? `${r.ticker}#${segment}` : r.ticker}`);
      previous = r;
    }
    console.log(`  ruptures d'opérations sur titres (> ×2,5 en une séance) : ${segments} coupures`);
    return lines.join('\n');
  } finally {
    db.close();
  }
}

async function ensureData(options) {
  if (options.db) {
    const path = resolve(options.db);
    if (!existsSync(path)) throw new Error(`Base absente : ${path}`);
    return { path, text: await loadDatabaseUniverse(path), downloaded: false, database: true };
  }
  const path = resolve(options.data || DEFAULT_DATA_PATH);
  if (existsSync(path)) return { path, text: readFileSync(path, 'utf8'), downloaded: false };
  if (!options.download) {
    throw new Error(`Données absentes : ${path}\n  → fournir --data <csv> ou lancer avec --download (source : ${REAL_DATA_SOURCE.url})`);
  }
  mkdirSync(dirname(path), { recursive: true });
  const response = await fetch(REAL_DATA_SOURCE.raw_url);
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}) : ${REAL_DATA_SOURCE.raw_url}`);
  const text = await response.text();
  writeFileSync(path, text);
  return { path, text, downloaded: true };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = {
    generated_at: new Date().toISOString(),
    question: 'Le tilt de score composite (momentum 30 séances, couche 6) améliore-t-il la prévision ?',
    models: {
      neutre: 'compositeScore 0, signalCoverage 1 (référence du banc)',
      neutre_couv: `compositeScore 0, signalCoverage ${PRODUCTION_COVERAGE.toFixed(4)} (couverture de production)`,
      momentum: `compositeScore = clamp(mom30 × 5, ±0,85), signalCoverage ${PRODUCTION_COVERAGE.toFixed(4)}`,
      momentum_couv1: 'compositeScore = clamp(mom30 × 5, ±0,85), signalCoverage 1',
    },
    caveats: [
      options.db
        ? 'Biais de survivance : univers actuel de la base (titres cotés aujourd’hui), cours bruts non ajustés des dividendes ; séries coupées aux ruptures > ×2,5.'
        : 'Biais de survivance du jeu réel (constituents présents fin 2018 uniquement).',
      'Le momentum 30 j est la seule composante calculable sans données fondamentales ou d’actualité.',
      'Un tilt non significatif ne démontre pas l’absence d’effet : la puissance dépend du nombre de blocs.',
      'Depuis ADR-013 (2026-12-14), ce tilt n’entre plus dans le score de production : `neutre_couv` est le modèle de production quand seules les cotations sont disponibles.',
    ],
    real: null,
    synthetic: {},
  };

  if (options.real) {
    const { path, text, downloaded, database } = await ensureData(options);
    const sha256 = createHash('sha256').update(text).digest('hex');
    const datasetSource = database ? 'dataset:meridien-db/quotes_daily' : 'dataset:plotly/all_stocks_5yr';
    const parsed = parseStockCsv(text, { source: datasetSource, minObservations: 300 });
    let tickers = parsed.tickers;
    if (Number.isFinite(options.maxTickers) && options.maxTickers < tickers.length) tickers = tickers.slice(0, options.maxTickers);
    const rowsByTicker = new Map(tickers.map((ticker) => [ticker, parsed.rowsByTicker.get(ticker)]));
    const market = { tickers, rowsByTicker };
    console.log(`Données : ${path}\n  ${tickers.length} titres, sha256 ${sha256.slice(0, 16)}…${downloaded ? ' (téléchargé)' : ''}`);
    const sourceInfo = database
      ? { name: 'Base Méridien locale (quotes_daily, sources non démo)', local_path: path, first_date: parsed.stats.first_date, last_date: parsed.stats.last_date }
      : { ...REAL_DATA_SOURCE, local_path: path };
    report.real = { source: { ...sourceInfo, sha256, downloaded }, tickers: tickers.length, horizons: [] };
    for (const horizonDays of options.horizons) {
      const stepDays = options.step ?? horizonDays;
      const started = Date.now();
      const evaluation = runForecastEvaluation({ market, models: buildModels(), horizonDays, stepDays, warmup: 260 });
      const blockLength = overlapBlockLength(horizonDays, stepDays);
      const described = describe('réel', evaluation, blockLength, options.iterations, completeCapture(realizedCapture, evaluation.records.neutre));
      described.elapsed_ms = Date.now() - started;
      report.real.horizons.push(described);
      printReport(described);
    }
  }

  for (const family of options.families) {
    if (!Object.hasOwn(DGP_FAMILIES, family)) throw new Error(`Famille inconnue : ${family} (attendu : ${Object.keys(DGP_FAMILIES).join(', ')})`);
    const runs = [];
    for (let index = 0; index < options.seeds; index += 1) {
      const seed = 20261202 + index * 7919;
      const market = buildSyntheticMarket(family, { seed });
      const evaluation = runForecastEvaluation({ market, models: buildModels(), horizonDays: 90, stepDays: 5, warmup: 260 });
      const blockLength = overlapBlockLength(90, 5);
      const described = describe(`${family} seed ${seed}`, evaluation, blockLength, options.iterations, completeCapture(realizedCapture, evaluation.records.neutre));
      runs.push({
        seed,
        base_rate_up_pct: described.base_rate_up_pct,
        market_regime_split: described.market_regime_split,
        models: Object.fromEntries(Object.entries(described.models).map(([name, m]) => [name, { ...m, balanced_accuracy_pct: described.directional[name].balanced_accuracy_pct }])),
        information_coefficient: described.information_coefficient,
        significance: described.significance,
      });
    }
    report.synthetic[family] = { horizon_days: 90, step_days: 5, seeds: options.seeds, runs };
    const mean = (name, key) => runs.reduce((sum, run) => sum + run.models[name][key], 0) / runs.length;
    const wins = (pair, metric) => runs.filter((run) => run.significance[pair][metric].observed_mean_diff < 0).length;
    const significant = (pair, metric) => runs.filter((run) => run.significance[pair][metric].p_value < 0.05).length;
    console.log(`  ${family} — ${options.seeds} graines, horizon 90 j, pas 5`);
    for (const name of Object.keys(runs[0].models)) {
      console.log(`    ${name.padEnd(16)} IS ${mean(name, 'interval_score_pct').toFixed(3)}  dir ${mean(name, 'hit_rate_pct').toFixed(2)}  exact. équilibr. ${mean(name, 'balanced_accuracy_pct').toFixed(2)}  (moyenne)`);
    }
    const icMean = runs.reduce((sum, run) => sum + run.information_coefficient.ic_mean, 0) / runs.length;
    console.log(`    IC de rang moyen : ${icMean.toFixed(4)}`);
    console.log(`    tilt : IS mieux ${wins('momentum_vs_neutre_couv', 'interval')}/${runs.length} (sig. ${significant('momentum_vs_neutre_couv', 'interval')}),`
      + ` direction mieux ${wins('momentum_vs_neutre_couv', 'direction')}/${runs.length} (sig. ${significant('momentum_vs_neutre_couv', 'direction')})`);
  }

  if (options.json) {
    mkdirSync(dirname(resolve(options.json)), { recursive: true });
    writeFileSync(resolve(options.json), JSON.stringify(report, null, 2));
    console.log(`  JSON écrit : ${options.json}`);
  }
}

main().catch((error) => {
  console.error(`Erreur : ${error.message}`);
  process.exit(1);
});
