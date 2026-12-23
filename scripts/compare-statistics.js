#!/usr/bin/env node
/**
 * P4-12 — comparaison mesurée des statistiques dupliquées entre
 * `src/engine/research/` (façade API) et `src/engine/discovery/` (noyau).
 *
 * Les deux implémentations reçoivent des entrées IDENTIQUES et déterministes
 * (plusieurs graines + cas limites : ex æquo, NaN, petits échantillons,
 * p-values toutes égales, variance nulle). Le script rapporte l'écart absolu
 * maximal par grandeur et les désaccords de « nullité » (une implémentation
 * rend null, l'autre une valeur).
 *
 * Usage :
 *   node scripts/compare-statistics.js                 # affiche le résumé
 *   node scripts/compare-statistics.js --label after   # écrit docs/experiments/P4-12-statistics-comparison.json (runs.after)
 *   node scripts/compare-statistics.js --snapshot PATH # écrit les sorties de la façade research/ sur les fixtures
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as research from '../src/engine/research/statistics.js';
import {
  deflatedSharpeRatio as discoveryDeflatedSharpe,
  expectedMaxSharpe,
  falseDiscoveryRate,
  neweyWestTest,
  probabilisticSharpeRatio,
  probabilityOfBacktestOverfitting as discoveryPbo,
} from '../src/engine/discovery/statistics.js';
import { normalFromRandom, pearson, seededRandom, standardDeviationDdof } from '../src/engine/discovery/canonical.js';
import { normalCdf as preciseNormalCdf } from '../src/engine/quant/linalg.js';
import { mean as canonicalMean, normalQuantile } from '../src/engine/statistics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const COMPARISON_PATH = path.join(ROOT, 'docs/experiments/P4-12-statistics-comparison.json');
export const SEEDS = [1, 7, 42, 2024, 31337];

// ---------------------------------------------------------------- fixtures

function gaussianSeries(seed, length, { drift = 0, scale = 0.01, ar = 0 } = {}) {
  const random = seededRandom(seed);
  const values = [];
  let previous = 0;
  for (let index = 0; index < length; index += 1) {
    const shock = normalFromRandom(random) * scale;
    previous = ar * previous + shock;
    values.push(drift + previous);
  }
  return values;
}

function skewedSeries(seed, length) {
  const random = seededRandom(seed);
  // Mélange asymétrique : petits gains fréquents, pertes rares et fortes.
  return Array.from({ length }, () => (random() < 0.9 ? 0.004 + 0.002 * normalFromRandom(random) : -0.03 + 0.01 * normalFromRandom(random)));
}

function uniformPValues(seed, count, { signalShare = 0.2 } = {}) {
  const random = seededRandom(seed);
  return Array.from({ length: count }, () => (random() < signalShare ? random() * 0.002 : random()));
}

/** Jeux de p-values : graines, ex æquo, toutes égales, NaN/null, bornes. */
export function pValueFixtures() {
  const fixtures = SEEDS.flatMap((seed) => [
    { name: `uniform_mixture_seed_${seed}_m200`, values: uniformPValues(seed, 200) },
    { name: `uniform_mixture_seed_${seed}_m17`, values: uniformPValues(seed + 1, 17, { signalShare: 0.4 }) },
  ]);
  fixtures.push(
    { name: 'ties', values: [0.01, 0.01, 0.01, 0.02, 0.02, 0.5, 0.5, 0.04] },
    { name: 'all_equal_small', values: Array(10).fill(0.003) },
    { name: 'all_equal_large', values: Array(10).fill(0.7) },
    { name: 'with_nan_null_out_of_range', values: [0.001, NaN, null, 0.02, -0.1, 1.2, 0.03, undefined, 0, 1] },
    { name: 'single', values: [0.04] },
    { name: 'empty_after_filter', values: [NaN, null] },
    { name: 'textbook_equal_q', values: [0.01, 0.02, 0.03, 0.04, 0.05] },
    { name: 'boundary_exact', values: [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1] },
  );
  return fixtures;
}

/** Séries de rendements : graines, autocorrélation, asymétrie, cas limites. */
export function returnFixtures() {
  const fixtures = SEEDS.flatMap((seed) => [
    { name: `gaussian_seed_${seed}_n250`, values: gaussianSeries(seed, 250, { drift: 0.0006 }) },
    { name: `ar1_seed_${seed}_n120`, values: gaussianSeries(seed + 11, 120, { drift: 0.0003, ar: 0.4 }) },
    { name: `skewed_seed_${seed}_n300`, values: skewedSeries(seed + 23, 300) },
    { name: `null_seed_${seed}_n60`, values: gaussianSeries(seed + 37, 60) },
  ]);
  fixtures.push(
    { name: 'tiny_n3', values: [0.01, -0.02, 0.015] },
    { name: 'tiny_n4', values: [0.01, -0.02, 0.015, 0.002] },
    { name: 'tiny_n5', values: [0.01, -0.02, 0.015, 0.002, 0.007] },
    { name: 'zero_variance_nonzero_mean', values: Array(30).fill(0.001) },
    { name: 'zero_variance_zero_mean', values: Array(30).fill(0) },
    { name: 'with_nan', values: [0.01, NaN, -0.005, 0.012, Number.POSITIVE_INFINITY, 0.003, -0.001, 0.008, 0.004, -0.002] },
    { name: 'ties_alternating', values: [1, -1, 1, -1, 1, -1, 1, -1, 2, 0] },
  );
  return fixtures;
}

/** Matrices candidats × périodes pour le PBO (format research/). */
export function pboFixtures() {
  const fixtures = [];
  for (const seed of SEEDS) {
    for (const [candidates, length] of [[4, 96], [8, 120], [12, 240]]) {
      fixtures.push({
        name: `iid_noise_seed_${seed}_N${candidates}_T${length}`,
        matrix: Array.from({ length: candidates }, (_, candidate) => gaussianSeries(seed * 100 + candidate, length)),
      });
    }
    fixtures.push({
      name: `persistent_winner_seed_${seed}_N6_T120`,
      matrix: Array.from({ length: 6 }, (_, candidate) => gaussianSeries(seed * 1000 + candidate, 120, { drift: candidate === 0 ? 0.004 : 0 })),
    });
  }
  fixtures.push({
    name: 'ties_identical_candidates_N3_T48',
    matrix: Array.from({ length: 3 }, () => gaussianSeries(5, 48)),
  });
  fixtures.push({
    name: 'odd_N5_T60',
    matrix: Array.from({ length: 5 }, (_, candidate) => gaussianSeries(77 + candidate, 60)),
  });
  return fixtures;
}

// ---------------------------------------------------------------- helpers

class Diff {
  constructor() {
    this.max = 0;
    this.where = null;
    this.compared = 0;
    this.nullMismatch = [];
  }

  add(left, right, where) {
    const leftMissing = left === null || left === undefined || Number.isNaN(left);
    const rightMissing = right === null || right === undefined || Number.isNaN(right);
    if (leftMissing || rightMissing) {
      if (leftMissing !== rightMissing) this.nullMismatch.push({ where, research: left ?? null, discovery: right ?? null });
      return;
    }
    this.compared += 1;
    const delta = Math.abs(left - right);
    if (delta > this.max || (Number.isNaN(delta))) {
      this.max = delta;
      this.where = where;
    }
  }

  toJSON() {
    return {
      max_abs_diff: this.max,
      worst_case: this.where,
      compared_values: this.compared,
      null_mismatches: this.nullMismatch.length,
      null_mismatch_examples: this.nullMismatch.slice(0, 5),
    };
  }
}

function round(value) {
  return Number.isFinite(value) ? Number(value.toPrecision(6)) : value;
}

/** PBO CSCV « manuel » (Bailey et al., 2017) : toutes les C(S,S/2) partitions. */
export function textbookPbo(matrixByCandidate, { partitions, tieRule = 'average', overfitRule = 'lambda_le_0', allCombinations = true }) {
  const candidates = matrixByCandidate.length;
  const length = Math.min(...matrixByCandidate.map((row) => row.length));
  const bounds = Array.from({ length: partitions + 1 }, (_, index) => Math.floor(index * length / partitions));
  const blocks = Array.from({ length: partitions }, (_, index) => [bounds[index], bounds[index + 1]]);
  const combos = [];
  const visit = (start, current) => {
    if (current.length === partitions / 2) { combos.push(current.slice()); return; }
    for (let index = start; index < partitions; index += 1) { current.push(index); visit(index + 1, current); current.pop(); }
  };
  visit(0, []);
  const used = allCombinations ? combos : combos.filter((combo) => combo[0] === 0);
  const sharpeOf = (values) => {
    const sd = standardDeviationDdof(values, { ddof: 1 });
    return sd > 0 ? canonicalMean(values) / sd : -Infinity;
  };
  let overfit = 0;
  for (const combo of used) {
    const inSet = new Set(combo);
    const pick = (inside) => blocks.filter((_, index) => inSet.has(index) === inside).flatMap(([start, end]) => Array.from({ length: end - start }, (_, offset) => start + offset));
    const inIdx = pick(true);
    const outIdx = pick(false);
    const inScores = matrixByCandidate.map((row) => sharpeOf(inIdx.map((index) => row[index])));
    const outScores = matrixByCandidate.map((row) => sharpeOf(outIdx.map((index) => row[index])));
    let best = 0;
    for (let index = 1; index < candidates; index += 1) if (inScores[index] > inScores[best]) best = index;
    let rank;
    if (tieRule === 'average') {
      const below = outScores.filter((value) => value < outScores[best]).length;
      const equal = outScores.filter((value) => value === outScores[best]).length;
      rank = below + (equal + 1) / 2;
    } else {
      rank = 1 + outScores.filter((value, index) => value < outScores[best] || (value === outScores[best] && index < best)).length;
    }
    const isOverfit = overfitRule === 'lambda_le_0' ? rank / (candidates + 1) <= 0.5 : (rank - 0.5) / candidates < 0.5;
    if (isOverfit) overfit += 1;
  }
  return { pbo: overfit / used.length, combinations: used.length };
}

function transpose(matrixByCandidate) {
  const length = Math.min(...matrixByCandidate.map((row) => row.length));
  return Array.from({ length }, (_, time) => matrixByCandidate.map((row) => row[time]));
}

// ---------------------------------------------------------------- comparison

export function runStatisticsComparison() {
  const report = {};

  // 1. FDR BH / BY : q-values et décisions au seuil alpha.
  for (const method of ['BH', 'BY']) {
    const qDiff = new Diff();
    let decisionMismatches = 0;
    let decisions = 0;
    for (const fixture of pValueFixtures()) {
      const records = fixture.values.map((p_value, index) => ({ id: index, p_value }));
      const legacy = method === 'BH' ? research.benjaminiHochberg(records) : research.benjaminiYekutieli(records);
      const core = falseDiscoveryRate(fixture.values.map((value) => (value === null || value === undefined ? NaN : value)), { alpha: 0.05, method });
      fixture.values.forEach((_, index) => {
        const coreRow = core.results[index];
        qDiff.add(legacy[index].q_value, coreRow?.q_value ?? null, `${fixture.name}[${index}]`);
        if (legacy[index].q_value !== null && coreRow?.q_value !== null && coreRow) {
          decisions += 1;
          if ((legacy[index].q_value <= 0.05) !== coreRow.rejected) decisionMismatches += 1;
        }
      });
    }
    report[`fdr_${method.toLowerCase()}_q_value`] = { ...qDiff.toJSON(), decisions_at_alpha_0_05: decisions, decision_mismatches: decisionMismatches };
  }

  // 2. Newey–West : même retard imposé, puis bande automatique de research/.
  const hac = { mean: new Diff(), standard_error: new Diff(), t_statistic: new Diff(), p_value: new Diff() };
  for (const fixture of returnFixtures()) {
    for (const lag of [0, 1, 2, 5]) {
      const legacy = research.hacMeanTest(fixture.values, { maxLag: lag });
      const core = neweyWestTest(fixture.values, { lag });
      for (const key of Object.keys(hac)) hac[key].add(legacy[key], core[key], `${fixture.name}@lag${lag}`);
    }
  }
  report.newey_west = Object.fromEntries(Object.entries(hac).map(([key, diff]) => [key, diff.toJSON()]));

  // 3. Loi normale : CDF et quantile.
  const cdf = new Diff();
  for (let x = -8; x <= 8.0000001; x += 0.01) cdf.add(research.normalCdf(x), preciseNormalCdf(x), `x=${x.toFixed(2)}`);
  const quantileDiff = new Diff();
  for (let index = 1; index < 10000; index += 1) {
    const p = index / 10000;
    quantileDiff.add(research.inverseNormalCdf(p), normalQuantile(p), `p=${p}`);
  }
  for (const p of [1e-12, 1e-9, 1e-6, 1 - 1e-6, 1 - 1e-9]) quantileDiff.add(research.inverseNormalCdf(p), normalQuantile(p), `p=${p}`);
  report.normal_cdf = { ...cdf.toJSON(), note: 'research/: Abramowitz-Stegun 7.1.26 (≈7.5e-8); core: quant/linalg.normalCdf (gammaQ, machine precision)' };
  report.normal_quantile = { ...quantileDiff.toJSON(), note: 'same Acklam approximation; only log(1-p) vs log1p(-p) differs in the upper tail' };

  // 4. PSR (benchmark fixe), moments et Sharpe.
  const psr = { sharpe: new Diff(), skewness: new Diff(), excess_kurtosis: new Diff(), probability: new Diff() };
  for (const fixture of returnFixtures()) {
    for (const benchmarkSharpe of [0, 0.05, -0.05]) {
      const legacy = research.deflatedSharpeRatio(fixture.values, { trials: 1, benchmarkSharpe });
      const core = probabilisticSharpeRatio(fixture.values.filter(Number.isFinite), { benchmarkSharpe });
      psr.sharpe.add(legacy.sharpe, core.sharpe, `${fixture.name}@SR*=${benchmarkSharpe}`);
      psr.skewness.add(legacy.skewness, core.skewness, `${fixture.name}@SR*=${benchmarkSharpe}`);
      psr.excess_kurtosis.add(legacy.excess_kurtosis, core.excess_kurtosis, `${fixture.name}@SR*=${benchmarkSharpe}`);
      psr.probability.add(legacy.probability, core.psr, `${fixture.name}@SR*=${benchmarkSharpe}`);
    }
  }
  report.psr = Object.fromEntries(Object.entries(psr).map(([key, diff]) => [key, diff.toJSON()]));

  // 5. DSR : (a) formule E[max SR] à variance égale ; (b) DSR de bout en bout
  //    à variance égale ; (c) écart de CONVENTION (variance théorique 1/(T-1)
  //    côté research/ vs dispersion empirique des Sharpes essayés côté noyau).
  const formula = new Diff();
  const dsrEqual = new Diff();
  const convention = [];
  for (const fixture of returnFixtures()) {
    const clean = fixture.values.filter(Number.isFinite);
    for (const trials of [2, 10, 100, 1000, 10000]) {
      const legacy = research.deflatedSharpeRatio(fixture.values, { trials });
      if (legacy.benchmark_sharpe === null) continue;
      const sigma = 1 / Math.sqrt(Math.max(1, clean.length - 1));
      // Deux Sharpes ±σ/√2 ont une variance d'échantillon exactement σ².
      const equalVarianceTrials = [sigma / Math.SQRT2, -sigma / Math.SQRT2];
      const rawMax = expectedMaxSharpe(equalVarianceTrials, { trialCount: trials });
      formula.add(legacy.benchmark_sharpe, Math.max(0, rawMax), `${fixture.name}@N=${trials}`);
      const core = discoveryDeflatedSharpe(clean, { trialSharpes: equalVarianceTrials, trialCount: trials });
      dsrEqual.add(legacy.probability, core.dsr, `${fixture.name}@N=${trials}`);
    }
  }
  for (const seed of SEEDS) {
    for (const [length, trials] of [[60, 50], [250, 200], [250, 2000]]) {
      const trialSharpes = Array.from({ length: trials }, (_, index) => {
        const series = gaussianSeries(seed * 7919 + index, length);
        return canonicalMean(series) / standardDeviationDdof(series, { ddof: 1 });
      });
      const empiricalSd = standardDeviationDdof(trialSharpes, { ddof: 1 });
      const theoreticalSd = 1 / Math.sqrt(length - 1);
      convention.push({
        seed, observations: length, trials,
        research_expected_max_sharpe: round(research.deflatedSharpeRatio(gaussianSeries(seed, length), { trials }).benchmark_sharpe),
        core_expected_max_sharpe: round(expectedMaxSharpe(trialSharpes, { trialCount: trials })),
        empirical_sd_of_null_sharpes: round(empiricalSd),
        theoretical_sd_1_over_sqrt_T_minus_1: round(theoreticalSd),
      });
    }
  }
  report.dsr = {
    expected_max_sharpe_equal_variance: formula.toJSON(),
    dsr_probability_equal_variance: dsrEqual.toJSON(),
    convention_on_null_trials: convention,
  };

  // 6. PBO CSCV.
  const pboRows = [];
  const vsCore = new Diff();
  const vsTextbook = new Diff();
  const coreVsTextbook = new Diff();
  for (const fixture of pboFixtures()) {
    for (const partitions of [4, 6, 8]) {
      const legacy = research.probabilityOfBacktestOverfitting(fixture.matrix, { partitions });
      let core;
      try { core = discoveryPbo(transpose(fixture.matrix), { partitions, metric: 'sharpe' }); } catch (error) { core = { pbo: null, error: error.message }; }
      const textbook = textbookPbo(fixture.matrix, { partitions });
      const textbookHalf = textbookPbo(fixture.matrix, { partitions, allCombinations: false });
      const researchConventions = textbookPbo(fixture.matrix, { partitions, tieRule: 'ordinal', overfitRule: 'rank_lt_half' });
      const where = `${fixture.name}@S=${partitions}`;
      vsCore.add(legacy.pbo, core.pbo, where);
      vsTextbook.add(legacy.pbo, textbook.pbo, where);
      coreVsTextbook.add(core.pbo, textbook.pbo, where);
      pboRows.push({
        fixture: fixture.name, partitions,
        research: legacy.pbo, research_splits: legacy.splits,
        core: core.pbo, core_combinations: core.combinations ?? null,
        textbook_all_combinations: textbook.pbo, textbook_combinations: textbook.combinations,
        textbook_half_combinations: textbookHalf.pbo,
        textbook_with_research_conventions: researchConventions.pbo,
      });
    }
  }
  report.pbo = {
    research_vs_core: vsCore.toJSON(),
    research_vs_textbook: vsTextbook.toJSON(),
    core_vs_textbook: coreVsTextbook.toJSON(),
    rows: pboRows,
  };

  // 7. Pearson, moyenne, écart-type.
  const pearsonDiff = new Diff();
  const meanDiff = new Diff();
  const sdDiff = new Diff();
  const fixtures = returnFixtures();
  for (let index = 0; index < fixtures.length; index += 1) {
    const left = fixtures[index].values;
    const right = fixtures[(index + 1) % fixtures.length].values;
    const n = Math.min(left.length, right.length);
    pearsonDiff.add(research.pearsonCorrelation(left, right), pearson(left.slice(0, n), right.slice(0, n)), `${fixtures[index].name}~next`);
    meanDiff.add(research.numericMean(left), canonicalMean(left), fixtures[index].name);
    sdDiff.add(research.sampleStandardDeviation(left), standardDeviationDdof(left, { ddof: 1 }), fixtures[index].name);
  }
  // Convention de coercition : research/ convertit null en 0 (Number(null) === 0).
  meanDiff.add(research.numericMean([null, 1, 2]), canonicalMean([null, 1, 2]), 'null_coercion[null,1,2]');
  report.pearson = pearsonDiff.toJSON();
  report.mean = meanDiff.toJSON();
  report.sample_standard_deviation = sdDiff.toJSON();
  report.spearman_rank_ic = { note: 'no implementation in research/ (its IC is a Pearson); no duplicate to consolidate' };
  return report;
}

/** Sorties de la façade research/ sur les fixtures (instantané de non-régression). */
export function researchFacadeSnapshot() {
  const fdr = pValueFixtures().map((fixture) => {
    const records = fixture.values.map((p_value, index) => ({ id: index, p_value }));
    return {
      name: fixture.name,
      bh: research.benjaminiHochberg(records).map((row) => row.q_value),
      by: research.benjaminiYekutieli(records).map((row) => row.q_value),
    };
  });
  const returns = returnFixtures().map((fixture) => ({
    name: fixture.name,
    hac_auto: research.hacMeanTest(fixture.values),
    hac_lag2: research.hacMeanTest(fixture.values, { maxLag: 2 }),
    dsr_1: research.deflatedSharpeRatio(fixture.values, { trials: 1 }),
    dsr_100: research.deflatedSharpeRatio(fixture.values, { trials: 100 }),
  }));
  const pbo = pboFixtures().map((fixture) => ({ name: fixture.name, pbo6: research.probabilityOfBacktestOverfitting(fixture.matrix, { partitions: 6 }) }));
  const pearsonRows = returnFixtures().map((fixture, index, all) => ({ name: fixture.name, r: research.pearsonCorrelation(fixture.values, all[(index + 1) % all.length].values) }));
  return { fdr, returns, pbo, pearson: pearsonRows };
}

function sanitize(value) {
  return JSON.parse(JSON.stringify(value, (_, item) => (typeof item === 'number' && !Number.isFinite(item) ? String(item) : item)));
}

function summaryLine(name, entry) {
  return `${name.padEnd(42)} max|Δ|=${Number(entry.max_abs_diff).toExponential(2)}  n=${entry.compared_values}  nulls≠=${entry.null_mismatches}`;
}

function main(argv) {
  const labelIndex = argv.indexOf('--label');
  const snapshotIndex = argv.indexOf('--snapshot');
  if (snapshotIndex >= 0) {
    const target = path.resolve(argv[snapshotIndex + 1]);
    fs.writeFileSync(target, `${JSON.stringify(sanitize(researchFacadeSnapshot()), null, 2)}\n`);
    console.log(`research/ snapshot written: ${path.relative(ROOT, target)}`);
    return;
  }
  const report = runStatisticsComparison();
  const lines = [
    summaryLine('FDR BH q-value', report.fdr_bh_q_value),
    summaryLine('FDR BY q-value', report.fdr_by_q_value),
    ...Object.entries(report.newey_west).map(([key, entry]) => summaryLine(`Newey-West ${key}`, entry)),
    summaryLine('normalCdf', report.normal_cdf),
    summaryLine('inverseNormalCdf', report.normal_quantile),
    ...Object.entries(report.psr).map(([key, entry]) => summaryLine(`PSR ${key}`, entry)),
    summaryLine('E[max SR] (equal variance)', report.dsr.expected_max_sharpe_equal_variance),
    summaryLine('DSR (equal variance)', report.dsr.dsr_probability_equal_variance),
    summaryLine('PBO research vs noyau', report.pbo.research_vs_core),
    summaryLine('PBO research vs manual (C(S,S/2))', report.pbo.research_vs_textbook),
    summaryLine('PBO core vs manual (C(S,S/2))', report.pbo.core_vs_textbook),
    summaryLine('Pearson', report.pearson),
    summaryLine('mean', report.mean),
    summaryLine('standard deviation (ddof=1)', report.sample_standard_deviation),
  ];
  console.log(lines.join('\n'));
  if (labelIndex >= 0) {
    const label = argv[labelIndex + 1];
    const existing = fs.existsSync(COMPARISON_PATH) ? JSON.parse(fs.readFileSync(COMPARISON_PATH, 'utf8')) : null;
    const document = existing || {
      task: 'P4-12',
      description: 'Maximum absolute differences between src/engine/research/ (facade) and src/engine/discovery/ (core) on identical, deterministic inputs.',
      seeds: SEEDS,
      command: 'node scripts/compare-statistics.js --label <before|after>',
      runs: {},
    };
    document.runs[label] = sanitize(report);
    fs.mkdirSync(path.dirname(COMPARISON_PATH), { recursive: true });
    fs.writeFileSync(COMPARISON_PATH, `${JSON.stringify(document, null, 2)}\n`);
    console.log(`\nWritten: ${path.relative(ROOT, COMPARISON_PATH)} (runs.${label})`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
