// Tests quant.crossvalidation — port du crossvalidation.py (fichiers de recherche Vibe-Trading, MIT).
// Oracles : module Python original importé depuis /tmp/studies/Vibe-Trading —
// splits purgés/embargués (K-fold, groupes, walk-forward, combinatoire),
// comptes purged/embargoed, détection d'off-by-one (shared/overlapping/
// embargo_violations), spans d'étiquettes Series {index, values}, gardes.
//
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Meridian. Portions derived from Vibe-Trading
// (https://github.com/HKUDS/Vibe-Trading, MIT).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  purgedKFoldSplits,
  groupPurgedKFoldSplits,
  purgedWalkForwardSplits,
  combinatorialPurgedSplits,
  detectBoundaryLeakage,
  DEFAULT_EMBARGO_FRACTION,
  MIN_FOLDS,
} from '../src/engine/quant/crossvalidation.js';

// ---------------------------------------------------------------- helpers

function assertSplit(actual, expected, label) {
  assert.deepEqual(actual.train, expected.train, `${label} train`);
  assert.deepEqual(actual.test, expected.test, `${label} test`);
  assert.equal(actual.purged, expected.purged, `${label} purged`);
  assert.equal(actual.embargoed, expected.embargoed, `${label} embargoed`);
  assert.deepEqual(actual.testBounds, expected.test_bounds, `${label} bounds`);
}

const LABELS20 = Array.from({ length: 20 }, (_, i) => Math.min(i + 3, 19));

describe('quant.crossvalidation — purged K-fold', () => {
  it('oracle Python : 5 folds, labels i→i+3, embargo 10 % — purge + embargo', () => {
    const splits = purgedKFoldSplits(20, LABELS20, 5, 0.1);
    // Oracle : cv.purged_kfold_splits(20, labels, 5, 0.1).
    const expected = [
      { train: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], test: [0, 1, 2, 3], purged: 3, embargoed: 2, test_bounds: [0, 3] },
      { train: [0, 13, 14, 15, 16, 17, 18, 19], test: [4, 5, 6, 7], purged: 6, embargoed: 2, test_bounds: [4, 7] },
      { train: [0, 1, 2, 3, 4, 17, 18, 19], test: [8, 9, 10, 11], purged: 6, embargoed: 2, test_bounds: [8, 11] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8], test: [12, 13, 14, 15], purged: 6, embargoed: 1, test_bounds: [12, 15] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], test: [16, 17, 18, 19], purged: 3, embargoed: 0, test_bounds: [16, 19] },
    ];
    assert.equal(splits.length, 5);
    splits.forEach((split, i) => assertSplit(split, expected[i], `fold${i}`));
    // Chaque split est propre au sens de l'audit (3 fuites vides).
    for (const split of splits) {
      const report = detectBoundaryLeakage(split, LABELS20, null, 2);
      assert.equal(report.clean, true, JSON.stringify(report));
      assert.deepEqual(report.overlapping, []);
      assert.deepEqual(report.shared, []);
      assert.deepEqual(report.embargoViolations, []);
    }
  });

  it('sans labels : purging ne retire que la frontière, l\'embargo fait le reste', () => {
    const splits = purgedKFoldSplits(20, null, 5, 0.1);
    const expected = [
      { train: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], test: [0, 1, 2, 3], purged: 0, embargoed: 2, test_bounds: [0, 3] },
      { train: [0, 1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], test: [4, 5, 6, 7], purged: 0, embargoed: 2, test_bounds: [4, 7] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 14, 15, 16, 17, 18, 19], test: [8, 9, 10, 11], purged: 0, embargoed: 2, test_bounds: [8, 11] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 18, 19], test: [12, 13, 14, 15], purged: 0, embargoed: 2, test_bounds: [12, 15] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], test: [16, 17, 18, 19], purged: 0, embargoed: 0, test_bounds: [16, 19] },
    ];
    splits.forEach((split, i) => assertSplit(split, expected[i], `fold${i}`));
  });

  it('gardes : folds, effectif, embargo, spans', () => {
    assert.throws(() => purgedKFoldSplits(20, null, 1), /must be at least 2/);
    assert.throws(() => purgedKFoldSplits(3, null, 5), /3 samples cannot make 5 folds/);
    assert.throws(() => purgedKFoldSplits(20, null, 5, 1.0), /\[0, 1\)/);
    assert.throws(() => purgedKFoldSplits(20, [0, 1, 2], 5),
      /entries but the sample has 20/);
    assert.throws(() => purgedKFoldSplits(4, [0, 0, 2, 3], 2),
      /cannot end before/);
    assert.throws(() => purgedKFoldSplits(4, [3, 1, 2, 3], 2),
      /removed all training samples for fold 0/);
    // Un label finit avant son début via {index, values}.
    assert.throws(() => purgedKFoldSplits(5, {
      index: [0, 1, 2, 3, 4], values: [1, 1, 2, 3, 3],
    }, 2), /cannot end before/);
    assert.equal(DEFAULT_EMBARGO_FRACTION, 0.01);
    assert.equal(MIN_FOLDS, 2);
  });

  it('spans Series {index, values} : conversion temps → positions', () => {
    // Oracle python pd.Series([4, 9, 14, 19, 24], index=[0, 5, 10, 15, 20])
    // → positions [0, 1, 2, 3, 4] (identique à arange → aucun purge).
    const series = { index: [0, 5, 10, 15, 20], values: [4, 9, 14, 19, 24] };
    const splits = purgedKFoldSplits(5, series, 2, 0);
    for (const split of splits) assert.equal(split.purged, 0);
    // Index non monotone → refus.
    assert.throws(() => purgedKFoldSplits(5, {
      index: [0, 5, 4, 15, 20], values: [4, 9, 14, 19, 24],
    }, 2), /monotonically increasing/);
    // Fin manquante (NaN) → après tout l'échantillon (comportement NaT).
    const withNa = { index: [0, 1, 2, 3, 4], values: [1, 2, 3, 4, NaN] };
    const splitsNa = purgedKFoldSplits(5, withNa, 2, 0);
    assert.ok(splitsNa.every((split) => Number.isInteger(split.purged)));
  });
});

describe('quant.crossvalidation — K-fold par groupes', () => {
  const groups = Array.from({ length: 20 }, (_, i) => `d${Math.floor(i / 2)}`);
  const labelEndsGroup = Array.from({ length: 20 },
    (_, i) => Math.min((Math.floor(i / 2) + 2) * 2 + 1, 19));

  it('oracle Python : groupes contigus, purge de groupe entier', () => {
    const splits = groupPurgedKFoldSplits(groups, 5, 0.1,
      { labelEndTimes: labelEndsGroup });
    const expected = [
      { train: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19], test: [0, 1, 2, 3], purged: 4, embargoed: 2, test_bounds: [0, 3] },
      { train: [14, 15, 16, 17, 18, 19], test: [4, 5, 6, 7], purged: 8, embargoed: 2, test_bounds: [4, 7] },
      { train: [0, 1, 2, 3, 18, 19], test: [8, 9, 10, 11], purged: 8, embargoed: 2, test_bounds: [8, 11] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7], test: [12, 13, 14, 15], purged: 8, embargoed: 0, test_bounds: [12, 15] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], test: [16, 17, 18, 19], purged: 4, embargoed: 0, test_bounds: [16, 19] },
    ];
    assert.equal(splits.length, 5);
    splits.forEach((split, i) => assertSplit(split, expected[i], `fold${i}`));
    // Jamais de groupe à cheval : chaque ligne de test reste hors train.
    for (const split of splits) {
      const trainSet = new Set(split.train);
      assert.ok(split.test.every((row) => !trainSet.has(row)));
    }
  });

  it('sans labels : identique au K-fold positionnel (purge nulle)', () => {
    const splits = groupPurgedKFoldSplits(groups, 5, 0.1);
    const expectedFirst = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    assert.deepEqual(splits[0].train, expectedFirst);
    assert.equal(splits[0].purged, 0);
    assert.equal(splits[0].embargoed, 2);
    // Gardes.
    assert.throws(() => groupPurgedKFoldSplits([], 2), /cannot be empty/);
    assert.throws(() => groupPurgedKFoldSplits(['a', 'a'], 5),
      /1 unique groups cannot make 5 folds/);
    assert.throws(() => groupPurgedKFoldSplits(groups, 1), /must be at least 2/);
    assert.throws(() => groupPurgedKFoldSplits(groups, 5, 1.5), /\[0, 1\)/);
    // Groupes entrelacés (non contigus) avec labels → refus.
    // (L'ordre d'apparence est accepté même inversé — seul un retour en
    // arrière dans l'ordre des groupes déclenche la garde.)
    const interleaved = groups.map((_, i) => `d${i % 6}`);
    assert.throws(() => groupPurgedKFoldSplits(interleaved, 5, 0.1,
      { labelEndTimes: Array.from({ length: 20 }, (_, i) => i) }),
    /contiguous and chronological/);
  });
});

describe('quant.crossvalidation — walk-forward', () => {
  it('oracle Python : train strictement dans le purgé, expanding et rolling', () => {
    const expanding = purgedWalkForwardSplits(20, LABELS20, 5, 0.1, true);
    const expectedExp = [
      { train: [0], test: [4, 5, 6, 7], purged: 3, embargoed: 0, test_bounds: [4, 7] },
      { train: [0, 1, 2, 3, 4], test: [8, 9, 10, 11], purged: 3, embargoed: 0, test_bounds: [8, 11] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8], test: [12, 13, 14, 15], purged: 3, embargoed: 0, test_bounds: [12, 15] },
      { train: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], test: [16, 17, 18, 19], purged: 3, embargoed: 0, test_bounds: [16, 19] },
    ];
    assert.equal(expanding.length, 4); // fold 0 jamais en test (train only)
    expanding.forEach((split, i) => assertSplit(split, expectedExp[i], `exp${i}`));
    // Jamais d'entraînement futur : max(train) < min(test) partout.
    for (const split of expanding) {
      assert.ok(Math.max(...split.train) < Math.min(...split.test));
    }
    const rolling = purgedWalkForwardSplits(20, LABELS20, 5, 0.1, false);
    const expectedRoll = [
      { train: [0], test: [4, 5, 6, 7], purged: 3, embargoed: 0, test_bounds: [4, 7] },
      { train: [4], test: [8, 9, 10, 11], purged: 3, embargoed: 0, test_bounds: [8, 11] },
      { train: [8], test: [12, 13, 14, 15], purged: 3, embargoed: 0, test_bounds: [12, 15] },
      { train: [12], test: [16, 17, 18, 19], purged: 3, embargoed: 0, test_bounds: [16, 19] },
    ];
    rolling.forEach((split, i) => assertSplit(split, expectedRoll[i], `roll${i}`));
    // Gardes identiques au K-fold.
    assert.throws(() => purgedWalkForwardSplits(3, null, 5),
      /3 samples cannot make 5 folds/);
    assert.throws(() => purgedWalkForwardSplits(20, null, 5, -0.1), /\[0, 1\)/);
  });
});

describe('quant.crossvalidation — combinatoire purgée', () => {
  it('oracle Python : C(6,2) = 15 splits, comptes exacts', () => {
    const labels = Array.from({ length: 12 }, (_, i) => Math.min(i + 1, 11));
    const splits = combinatorialPurgedSplits(12, labels, 6, 2, 0);
    assert.equal(splits.length, 15);
    const expectedFirst3 = [
      { train: [5, 6, 7, 8, 9, 10, 11], test: [0, 1, 2, 3], purged: 1, embargoed: 0, test_bounds: [0, 3] },
      { train: [7, 8, 9, 10, 11], test: [0, 1, 4, 5], purged: 3, embargoed: 0, test_bounds: [0, 5] },
      { train: [3, 4, 9, 10, 11], test: [0, 1, 6, 7], purged: 3, embargoed: 0, test_bounds: [0, 7] },
    ];
    expectedFirst3.forEach((expected, i) => assertSplit(splits[i], expected, `combo${i}`));
    // Tous les splits sont propres (pas d'overlap, pas de partage).
    for (const split of splits) {
      const report = detectBoundaryLeakage(split, labels, null, 0);
      assert.deepEqual(report.overlapping, []);
      assert.deepEqual(report.shared, []);
    }
    // Gardes.
    assert.throws(() => combinatorialPurgedSplits(12, null, 6, 6),
      /n_test_groups must be in \[1, 5\]/);
    assert.throws(() => combinatorialPurgedSplits(3, null, 6, 2),
      /3 samples cannot make 6 groups/);
    assert.throws(() => combinatorialPurgedSplits(12, null, 6, 0),
      /n_test_groups must be in/);
    assert.throws(() => combinatorialPurgedSplits(12, null, 6, 2, 2), /\[0, 1\)/);
  });
});

describe('quant.crossvalidation — détection de fuite de frontière', () => {
  it('oracle Python : split contaminé → shared + overlapping propres', () => {
    // Split volontairement cassé : la barre 4 est dans train ET test.
    const bad = {
      train: [0, 1, 2, 4, 5], test: [3, 4], purged: 0, embargoed: 0,
      testBounds: [3, 4],
    };
    const report = detectBoundaryLeakage(bad, LABELS20, null, 2);
    assert.deepEqual(report.overlapping, [0, 1, 2, 4, 5]);
    assert.deepEqual(report.shared, [4]);
    assert.deepEqual(report.embargoViolations, []);
    assert.equal(report.clean, false);
    // Sans labels : seul le partage est meaningful.
    const good = {
      train: [0, 1, 2], test: [3, 4], purged: 0, embargoed: 0,
      testBounds: [3, 4],
    };
    const rep2 = detectBoundaryLeakage(good, LABELS20, null, 0);
    assert.deepEqual(rep2.shared, []);
    // (les labels i+3 du train atteignent le test → overlapping non vide,
    // c'est exactement ce que l'audit doit voir).
    assert.equal(rep2.clean, false);
    const repNoLabel = detectBoundaryLeakage(good, null, null, 0);
    assert.equal(repNoLabel.clean, true);
    // Fenêtre d'embargo non appliquée → violation nommée.
    const notEmbargoed = {
      train: [0, 1, 2, 7, 8], test: [3, 4, 5], purged: 0, embargoed: 0,
      testBounds: [3, 5],
    };
    // Fenêtre d'embargo (5, 5+2] = {6, 7} : 7 dedans, 8 au-delà.
    const rep3 = detectBoundaryLeakage(notEmbargoed, null, 20, 2);
    assert.deepEqual(rep3.embargoViolations, [7]);
    assert.equal(rep3.clean, false);
    // Span Series invalide → refus nommé.
    assert.throws(() => detectBoundaryLeakage(good, {
      index: [0, 5, 10, 15, 20], values: [4, 9, 14, 19, 19],
    }, null, 0), /cannot end before/);
    // Longueur de span incohérente.
    assert.throws(() => detectBoundaryLeakage(good, [0, 1], 4, 0),
      /entries but the sample has/);
  });
});
