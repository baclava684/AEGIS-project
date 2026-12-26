/**
 * P4-12 — consolidation statistique research/ (façade) ↔ discovery/ (noyau).
 *
 * 1. Mesure : les deux implémentations reçoivent des entrées identiques
 *    (scripts/compare-statistics.js) ; écarts bornés par grandeur.
 * 2. Références : valeurs calculées à la main (ou via `statistics.NormalDist`
 *    de la bibliothèque standard Python, indépendante du code JS).
 * 3. Non-régression : la façade research/ reproduit l'instantané pris AVANT
 *    la délégation (tests/fixtures/p4-12-research-baseline.json).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { researchFacadeSnapshot, runStatisticsComparison, textbookPbo, pboFixtures } from '../scripts/compare-statistics.js';
import * as research from '../src/engine/research/statistics.js';
import { falseDiscoveryRate, probabilisticSharpeRatio, probabilityOfBacktestOverfitting } from '../src/engine/discovery/statistics.js';

const BASELINE = JSON.parse(fs.readFileSync(new URL('./fixtures/p4-12-research-baseline.json', import.meta.url), 'utf8'));
const report = runStatisticsComparison();

function close(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label} : ${actual} vs ${expected} (tolérance ${tolerance})`);
}

test('P4-12 mesure : FDR BH/BY identiques bit à bit, mêmes décisions au seuil', () => {
  for (const key of ['fdr_bh_q_value', 'fdr_by_q_value']) {
    assert.equal(report[key].max_abs_diff, 0, key);
    assert.equal(report[key].null_mismatches, 0, key);
    assert.equal(report[key].decision_mismatches, 0, key);
    assert.ok(report[key].compared_values > 1000);
  }
});

test('P4-12 mesure : PSR, E[max SR] et DSR à variance égale concordent à 1e-9', () => {
  for (const key of ['sharpe', 'skewness', 'excess_kurtosis', 'probability']) {
    assert.ok(report.psr[key].max_abs_diff <= 1e-9, `PSR ${key} : ${report.psr[key].max_abs_diff}`);
  }
  // Seule nullité divergente restante : n = 3 (research/ accepte 3 points, le noyau 4 par défaut).
  assert.ok(report.psr.probability.null_mismatch_examples.every((row) => row.where.startsWith('tiny_n3')));
  assert.ok(report.dsr.expected_max_sharpe_equal_variance.max_abs_diff <= 1e-9);
  assert.ok(report.dsr.dsr_probability_equal_variance.max_abs_diff <= 1e-9);
  assert.ok(report.normal_cdf.max_abs_diff <= 1e-9);
  assert.ok(report.normal_quantile.max_abs_diff <= 1e-9);
  assert.equal(report.pearson.max_abs_diff, 0);
});

test('P4-12 mesure : PBO du noyau = CSCV de référence ; research/ ne diffère que par ses conventions', () => {
  assert.equal(report.pbo.core_vs_textbook.max_abs_diff, 0);
  for (const row of report.pbo.rows) {
    assert.equal(row.research, row.textbook_with_research_conventions, `${row.fixture}@S=${row.partitions}`);
    assert.equal(row.core_combinations, row.textbook_combinations, 'toutes les C(S,S/2) combinaisons');
    assert.equal(row.research_splits, row.textbook_combinations);
  }
  // Pour N pair sans ex æquo, les conventions coïncident : écart nul.
  const evenRows = report.pbo.rows.filter((row) => /_N(4|6|8|12)_/.test(row.fixture));
  assert.ok(evenRows.every((row) => row.research === row.core));
});

test('référence FDR : BH et BY (c(m) = Σ 1/i) calculés à la main', () => {
  const equal = [0.01, 0.02, 0.03, 0.04, 0.05];
  // BH : p(k)·m/k = 0,05 pour tout k ; BY : × c(5) = 137/60.
  const bh = research.benjaminiHochberg(equal.map((p_value) => ({ p_value })));
  const by = research.benjaminiYekutieli(equal.map((p_value) => ({ p_value })));
  bh.forEach((row) => close(row.q_value, 0.05, 1e-15, 'BH'));
  by.forEach((row) => close(row.q_value, 0.05 * 137 / 60, 1e-15, 'BY'));
  // p = [0,01 ; 0,04 ; 0,03 ; 0,005], m = 4 : triés 0,005/0,01/0,03/0,04,
  // p·m/k = 0,02/0,02/0,04/0,04 → q (ordre d'origine) = 0,02/0,04/0,04/0,02.
  const p = [0.01, 0.04, 0.03, 0.005];
  const expectedBh = [0.02, 0.04, 0.04, 0.02];
  research.benjaminiHochberg(p.map((p_value) => ({ p_value }))).forEach((row, index) => close(row.q_value, expectedBh[index], 1e-15, 'BH'));
  research.benjaminiYekutieli(p.map((p_value) => ({ p_value }))).forEach((row, index) => close(row.q_value, Math.min(1, expectedBh[index] * 25 / 12), 1e-15, 'BY'));
  const core = falseDiscoveryRate(p, { alpha: 0.03, method: 'BH' });
  assert.deepEqual(core.results.map((row) => row.rejected), [true, false, false, true]);
  // Contrat research/ conservé : p absente ≠ p = 0, chaîne numérique acceptée.
  const mixed = research.benjaminiYekutieli([{ p_value: null }, { p_value: '0.01' }, { p_value: undefined }]);
  assert.equal(mixed[0].q_value, null);
  assert.equal(mixed[2].q_value, null);
  close(mixed[1].q_value, 0.01, 1e-15, 'm=1');
});

test('référence loi normale : Φ comparée à Python statistics.NormalDist', () => {
  const references = [[1.96, 0.9750021048517796], [-3, 0.0013498980316301035], [0.5, 0.6914624612740131], [-6, 9.865876449133282e-10]];
  for (const [x, expected] of references) close(research.normalCdf(x), expected, 1e-14, `Φ(${x})`);
  assert.equal(research.normalCdf(NaN), null);
});

test('référence PSR/DSR (Bailey & López de Prado) sur une série calculable à la main', () => {
  // x : moyenne 0,01, écart-type (ddof=1) 0,02 → SR = 0,5 ; asymétrie 0 ;
  // excès de kurtosis −1. z = 0,5·√7 / √(1 + (−1+2)/4·0,25) = 1,28338…
  const x = [0.02, -0.01, 0.03, 0.00, 0.01, -0.02, 0.04, 0.01];
  const psr = research.deflatedSharpeRatio(x, { trials: 1 });
  close(psr.sharpe, 0.5, 1e-12, 'SR');
  close(psr.skewness, 0, 1e-12, 'asymétrie');
  close(psr.excess_kurtosis, -1, 1e-12, 'excès de kurtosis');
  close(psr.probability, 0.9003201429429744, 1e-12, 'PSR(0)');
  close(probabilisticSharpeRatio(x).psr, 0.9003201429429744, 1e-12, 'PSR noyau');
  // E[max SR] à N = 10 essais, variance 1/(T−1) = 1/7 ; DSR = PSR(E[max]).
  // Tolérance 1e-9 : Φ⁻¹ est l'approximation d'Acklam (erreur relative ~1e-9)
  // alors que la référence Python utilise un Φ⁻¹ quasi exact.
  const dsr = research.deflatedSharpeRatio(x, { trials: 10 });
  close(dsr.benchmark_sharpe, 0.5951422171693708, 1e-9, 'E[max SR]');
  close(dsr.probability, 0.4035353161116525, 1e-9, 'DSR');
});

test('référence PBO CSCV : exemple 4 candidats × 4 blocs calculé à la main', () => {
  // Matrice périodes × candidats (1 période par bloc, métrique = moyenne).
  // Splits train→test : {0,1}→B gagne, rang OOS 1 (surappris) ; {0,2}→A, rang 3 ;
  // {0,3}→A, rang 1 ; {1,2}→D, rang 1 ; {1,3}→B, rang 2 ; {2,3}→A, rang 2.
  // λ <= 0 ⇔ rang <= 2,5 → 5 splits sur 6.
  const matrix = [[9, 9, 9, 1], [2, 9, 4, 7], [5, 1, 4, 7], [8, 3, 1, 1]];
  const result = probabilityOfBacktestOverfitting(matrix, { partitions: 4, metric: 'mean' });
  assert.equal(result.combinations, 6);
  close(result.pbo, 5 / 6, 1e-15, 'PBO (toutes combinaisons)');
  assert.deepEqual(result.splits.map((split) => split.test_rank), [1, 3, 1, 1, 2, 2]);
  // Avant P4-12 (bloc 0 fixé côté train, 3 combinaisons) : 2/3 sur la même matrice.
  const halfOnly = result.splits.filter((split) => split.train_blocks.includes(0));
  assert.equal(halfOnly.filter((split) => 2 * split.test_rank <= 5).length / halfOnly.length, 2 / 3);
  // Convention N impair : 3 premiers candidats, le gagnant finit 2 fois au rang
  // médian (λ = 0) → 6/6 avec λ <= 0 (noyau), 4/6 avec λ < 0 (convention research/).
  const odd = matrix.map((row) => row.slice(0, 3));
  close(probabilityOfBacktestOverfitting(odd, { partitions: 4, metric: 'mean' }).pbo, 1, 1e-15, 'λ <= 0');
  close(probabilityOfBacktestOverfitting(odd, { partitions: 4, metric: 'mean', ranking: 'ordinal', overfitRule: 'lambda_lt_0' }).pbo, 2 / 3, 1e-15, 'λ < 0');
});

test('référence PBO : façade research/ = CSCV indépendant (toutes C(S,S/2)) sur fixtures', () => {
  for (const fixture of pboFixtures().slice(0, 6)) {
    for (const partitions of [4, 6]) {
      const facade = research.probabilityOfBacktestOverfitting(fixture.matrix, { partitions });
      const reference = textbookPbo(fixture.matrix, { partitions, tieRule: 'ordinal', overfitRule: 'rank_lt_half' });
      assert.equal(facade.pbo, reference.pbo, `${fixture.name}@S=${partitions}`);
      assert.equal(facade.splits, reference.combinations);
    }
  }
});

function walk(before, after, path, tolerance, diffs) {
  if (typeof before === 'number' && typeof after === 'number') {
    if (Math.abs(before - after) > tolerance) diffs.push(`${path}: ${before} → ${after}`);
    return;
  }
  if (before === null || after === null || typeof before !== 'object' || typeof after !== 'object') {
    if (before !== after) diffs.push(`${path}: ${before} → ${after}`);
    return;
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) walk(before[key], after[key], `${path}.${key}`, tolerance, diffs);
}

test('non-régression : la façade research/ reproduit l’instantané pré-délégation', () => {
  const current = JSON.parse(JSON.stringify(researchFacadeSnapshot(), (_, value) => (typeof value === 'number' && !Number.isFinite(value) ? String(value) : value)));
  // FDR, PBO et Pearson : identiques bit à bit.
  assert.deepEqual(current.fdr, BASELINE.fdr);
  assert.deepEqual(current.pbo, BASELINE.pbo);
  // Recorded on x64. The processor of recent Macs (arm64) rounds the last digit of a sine or of a logarithm otherwise.
  if (process.arch === 'x64') assert.deepEqual(current.pearson, BASELINE.pearson);
  const lastDigits = []; walk(BASELINE.pearson, current.pearson, 'pearson', 1e-14, lastDigits); assert.deepEqual(lastDigits, []);
  // Rendements : seules différences admises = précision de Φ (A&S 7.1.26 →
  // gammaQ, ≤ 2e-7 sur les p-values) et le correctif « variance nulle »
  // documenté ci-dessous.
  const fixedName = 'zero_variance_nonzero_mean';
  const diffs = [];
  BASELINE.returns.forEach((before, index) => {
    if (before.name === fixedName) return;
    walk(before, current.returns[index], before.name, 2e-7, diffs);
  });
  assert.deepEqual(diffs, []);
  // Correctif P4-12 : une série constante (0,001 × 30) a une variance nulle ;
  // l'ancien calcul voyait un résidu flottant (~1e-38) et rendait SR ≈ 1,5e15,
  // PSR = 1. Le noyau (écart-type <= 1e-18 = variance nulle) rend désormais null.
  const before = BASELINE.returns.find((row) => row.name === fixedName);
  const after = current.returns.find((row) => row.name === fixedName);
  assert.equal(before.dsr_1.probability, 1);
  assert.ok(before.dsr_1.sharpe > 1e12);
  assert.equal(after.dsr_1.probability, null);
  assert.equal(after.dsr_1.reason, 'zero_variance');
  assert.equal(after.dsr_100.reason, 'zero_variance');
  walk(before.hac_auto, after.hac_auto, `${fixedName}.hac_auto`, 0, diffs);
  assert.deepEqual(diffs, [], 'le test HAC de research/ est inchangé sur la série constante');
});

test('donnée manquante : la façade research/ ignore null/undefined/""/booléens au lieu de les compter comme 0', () => {
  assert.deepEqual(research.numericValues([1, null, undefined, '', true, false, '2', Number.NaN, 3]), [1, 2, 3]);
  assert.equal(research.numericMean([1, null]), 1);
  assert.equal(research.numericMean([null, undefined]), null);
  assert.equal(research.sampleVariance([1, null, 3]), 2);
  assert.equal(research.hacMeanTest([0.01, null, 0.02, null, 0.03]).n, 3);
});
