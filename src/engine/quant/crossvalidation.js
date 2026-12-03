/**
 * Cross-validation purgé et embargué pour étiquettes financières qui se
 * chevauchent. Un K-fold classique suppose des observations indépendantes ;
 * une étiquette formée à t sur les 20 jours suivants chevauche celles des
 * 19 observations suivantes. Un split naïf laisse le train couvrir la
 * fenêtre de test : le score « hors échantillon » n'en est pas un.
 *
 * Deux corrections (Lopez de Prado) qui réparent deux fuites distinctes :
 * - **Purging** : retire du train toute observation dont l'intervalle
 *   d'étiquette chevauche l'intervalle de test — et c'est *symétrique* :
 *   un chevauche­ment compte que l'observation de train commence avant ou
 *   après l'ouverture de la fenêtre de test.
 * - **Embargo** : retire aussi les observations de train qui commencent
 *   juste après la fin du test. Le purging seul ne les rattrape pas : leurs
 *   étiquettes ne chevauchent pas, elles sont seulement corrélées en série
 *   avec la période de test. L'embargo est un instrument brutal par choix.
 *
 * L'off-by-one EST tout le point : prendre le bloc test comme [start, end]
 * et le train comme tout ce qui est hors [start, end) laisse la barre `end`
 * dans les deux. `detectBoundaryLeakage` rend cette classe d'erreur
 * assertable plutôt que relisible à l'œil — chaque splitter ici est vérifié
 * avec.
 *
 * Intervalles FERMÉS aux deux bornes : deux étiquettes qui se touchent en un
 * instant se chevauchent (lecture conservative — l'alternative garde une
 * barre de contamination à chaque frontière).
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/crossvalidation.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés : `pd.Series` (index = début, values = fin) → objet `{index, values}`
 * ; les générateurs deviennent des tableaux évalués ; `np.round` → arrondi
 * demi-vers-pair maison ; masques booléens → tableaux JS.
 *
 * SPDX-License-Identifier: MIT
 * Portions derived from Vibe-Trading (https://github.com/HKUDS/Vibe-Trading, MIT)
 * Copyright (c) 2026 Vibe-Trading Contributors
 */

export const DEFAULT_EMBARGO_FRACTION = 0.01;
export const MIN_FOLDS = 2;

/** Un partition train/test d'un échantillon. */
function makeSplit(train, test, purged, embargoed, testBounds) {
  return { train, test, purged, embargoed, testBounds };
}

// ─── Helpers ───

/** np.round : arrondi demi-vers-pair (2.5 → 2, 3.5 → 4). */
function npRound(x) {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** np.linspace(0, n, k+1).astype(int) */
function intBoundaries(total, parts) {
  return Array.from({ length: parts + 1 }, (_, i) => Math.floor((i * total) / parts));
}

function arange(start, stop) {
  return Array.from({ length: Math.max(0, stop - start) }, (_, i) => start + i);
}

/** Segments contigus de positions de test triées. */
function segmentsOf(sortedTest) {
  const starts = [];
  const ends = [];
  for (let i = 0; i < sortedTest.length; i += 1) {
    if (i === 0 || sortedTest[i] - sortedTest[i - 1] > 1) starts.push(sortedTest[i]);
    if (i === sortedTest.length - 1 || sortedTest[i + 1] - sortedTest[i] > 1) {
      ends.push(sortedTest[i]);
    }
  }
  return { starts, ends };
}

/**
 * Normalise les fins d'étiquettes en positions finales.
 * - `{index, values}` : index = instants de début (croissants uniques),
 *   values = instants de fin ; conversion en positions par recherche
 *   binaire (le dernier début ≤ fin).
 * - tableau positionnel : `ends[i]` = dernière position couverte.
 * `ends[i] ≥ i` toujours (une étiquette ne peut pas finir avant son début).
 */
function asLabelSpans(labelEndTimes, nSamples = null) {
  let ends;
  if (labelEndTimes && !Array.isArray(labelEndTimes)
    && Array.isArray(labelEndTimes.index) && Array.isArray(labelEndTimes.values)) {
    const { index: starts, values: rawEnds } = labelEndTimes;
    if (!starts.length) throw new RangeError('label_end_times is empty');
    for (let i = 1; i < starts.length; i += 1) {
      if (!(starts[i] > starts[i - 1])) {
        throw new RangeError('label_end_times index must be unique and monotonically increasing');
      }
    }
    ends = rawEnds.map((end, i) => {
      if (end === null || end === undefined || (typeof end === 'number' && Number.isNaN(end))) {
        return starts.length - 1; // fin absente → après tout l'échantillon
      }
      if (end < starts[i]) {
        throw new RangeError('a label cannot end before the observation it belongs to starts');
      }
      // Dernier start ≤ end (searchsorted side=right − 1).
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= end) lo = mid + 1;
        else hi = mid;
      }
      return Math.min(Math.max(lo - 1, i), starts.length - 1);
    });
  } else {
    if (!Array.isArray(labelEndTimes)) {
      throw new RangeError('label_end_times doit être un tableau ou {index, values}');
    }
    if (labelEndTimes.ndim !== undefined) throw new RangeError('label_end_times must be 1-D');
    if (!labelEndTimes.length) throw new RangeError('label_end_times is empty');
    if (labelEndTimes.some((value) => !Number.isFinite(value))) {
      throw new RangeError('label_end_times holds a non-finite value');
    }
    ends = labelEndTimes.map((value, i) => {
      const end = Math.trunc(value);
      if (end < i) {
        throw new RangeError('a label cannot end before the observation it belongs to starts');
      }
      return end;
    });
  }
  if (nSamples !== null && ends.length !== nSamples) {
    throw new RangeError(`label_end_times has ${ends.length} entries but the sample has ${nSamples}`);
  }
  return ends;
}

/**
 * Masque de train purgé de l'overlap + embargoé après.
 * Retour : {train, purged, embargoed}.
 */
function applyPurgeAndEmbargo(labelEnds, testMask, embargoSize) {
  const n = labelEnds.length;
  const starts = arange(0, n);
  const testPositions = [];
  testMask.forEach((flag, i) => { if (flag) testPositions.push(i); });
  if (!testPositions.length) return { train: starts, purged: 0, embargoed: 0 };
  const candidate = testMask.map((flag) => !flag);
  const purgedMask = new Array(n).fill(false);
  const embargoMask = new Array(n).fill(false);
  let segStart = testPositions[0];
  let segEnd = testPositions[0];
  const flushSegment = () => {
    const segSpanEnd = Math.max(segEnd, ...arange(segStart, segEnd + 1)
      .map((position) => labelEnds[position]));
    const overlaps = starts.map((position, i) => position <= segSpanEnd
      && labelEnds[i] >= segStart);
    for (let i = 0; i < n; i += 1) {
      if (candidate[i] && overlaps[i]) purgedMask[i] = true;
    }
    if (embargoSize > 0) {
      const embEnd = Math.min(segSpanEnd + embargoSize, n - 1);
      for (let i = 0; i < n; i += 1) {
        if (candidate[i] && i > segSpanEnd && i <= embEnd) embargoMask[i] = true;
      }
    }
  };
  for (let k = 1; k < testPositions.length; k += 1) {
    if (testPositions[k] - testPositions[k - 1] > 1) {
      flushSegment();
      segStart = testPositions[k];
    }
    segEnd = testPositions[k];
  }
  flushSegment();
  const train = [];
  let purged = 0;
  let embargoed = 0;
  for (let i = 0; i < n; i += 1) {
    if (!candidate[i]) continue;
    if (purgedMask[i]) { purged += 1; continue; }
    if (embargoMask[i]) { embargoed += 1; continue; }
    train.push(i);
  }
  return { train, purged, embargoed };
}

// ─── Splitters ───

/**
 * K blocs contigus de test, train purgé + embargoé à chaque fold. Plis
 * contigus dans le temps (le mélanger détruirait l'ordre que le purging
 * existe pour respecter). Retourne un tableau de Split chronologique.
 */
export function purgedKFoldSplits(nSamples, labelEndTimes = null, nFolds = 5,
  embargoFraction = DEFAULT_EMBARGO_FRACTION) {
  if (nFolds < MIN_FOLDS) throw new RangeError(`n_folds must be at least ${MIN_FOLDS}, got ${nFolds}`);
  if (nSamples < nFolds) throw new RangeError(`${nSamples} samples cannot make ${nFolds} folds`);
  if (!(embargoFraction >= 0 && embargoFraction < 1)) {
    throw new RangeError(`embargo_fraction must be in [0, 1), got ${embargoFraction}`);
  }
  const labelEnds = labelEndTimes === null
    ? arange(0, nSamples) : asLabelSpans(labelEndTimes, nSamples);
  const embargoSize = npRound(nSamples * embargoFraction);
  const boundaries = intBoundaries(nSamples, nFolds);
  const splits = [];
  for (let fold = 0; fold < nFolds; fold += 1) {
    const start = boundaries[fold];
    const stop = boundaries[fold + 1];
    if (stop <= start) continue;
    const testMask = new Array(nSamples).fill(false);
    for (let i = start; i < stop; i += 1) testMask[i] = true;
    const { train, purged, embargoed } = applyPurgeAndEmbargo(labelEnds, testMask, embargoSize);
    if (!train.length) {
      throw new RangeError(`Purge and embargo removed all training samples for fold ${fold}`);
    }
    splits.push(makeSplit(train, arange(start, stop), purged, embargoed,
      [start, stop - 1]));
  }
  return splits;
}

/**
 * K-fold purgé/embargué par GROUPES (panneaux multi-actifs) : toutes les
 * observations partageant un identifiant temporel restent du même côté.
 * Les chevauchements retirent un groupe entier ; l'embargo part après le
 * groupe le plus lointain atteint par les étiquettes de test.
 */
export function groupPurgedKFoldSplits(groups, nFolds = 5,
  embargoFraction = DEFAULT_EMBARGO_FRACTION, { labelEndTimes = null } = {}) {
  if (nFolds < MIN_FOLDS) throw new RangeError(`n_folds must be at least ${MIN_FOLDS}, got ${nFolds}`);
  if (!(embargoFraction >= 0 && embargoFraction < 1)) {
    throw new RangeError(`embargo_fraction must be in [0, 1), got ${embargoFraction}`);
  }
  if (!Array.isArray(groups) || !groups.length) throw new RangeError('groups array cannot be empty');
  const nSamples = groups.length;
  // Uniques dans l'ordre d'apparition.
  const uniqueGroups = [];
  const groupToRows = new Map();
  groups.forEach((group, idx) => {
    if (!groupToRows.has(group)) {
      groupToRows.set(group, []);
      uniqueGroups.push(group);
    }
    groupToRows.get(group).push(idx);
  });
  const nGroups = uniqueGroups.length;
  if (nGroups < nFolds) throw new RangeError(`${nGroups} unique groups cannot make ${nFolds} folds`);
  const groupOrder = new Map(uniqueGroups.map((group, i) => [group, i]));
  const rowGroupOrder = groups.map((group) => groupOrder.get(group));
  let groupReach;
  if (labelEndTimes === null) {
    groupReach = arange(0, nGroups);
  } else {
    for (let i = 1; i < rowGroupOrder.length; i += 1) {
      if (rowGroupOrder[i] - rowGroupOrder[i - 1] < 0) {
        throw new RangeError('groups must be contiguous and chronological when label_end_times is supplied');
      }
    }
    const labelEnds = asLabelSpans(labelEndTimes, nSamples);
    groupReach = uniqueGroups.map((group) => {
      let reach = -Infinity;
      for (const row of groupToRows.get(group)) {
        reach = Math.max(reach, rowGroupOrder[Math.min(labelEnds[row], nSamples - 1)]);
      }
      return reach;
    });
  }
  const embargoGroups = npRound(nGroups * embargoFraction);
  const boundaries = intBoundaries(nGroups, nFolds);
  const splits = [];
  for (let fold = 0; fold < nFolds; fold += 1) {
    const startG = boundaries[fold];
    const stopG = boundaries[fold + 1];
    if (stopG <= startG) continue;
    const testGroups = new Set(uniqueGroups.slice(startG, stopG));
    let testReach = -Infinity;
    for (let g = startG; g < stopG; g += 1) testReach = Math.max(testReach, groupReach[g]);
    const embargoStartG = testReach + 1;
    const embargoEndG = Math.min(nGroups, embargoStartG + embargoGroups);
    const embargoGroupsSet = new Set(uniqueGroups.slice(embargoStartG, embargoEndG));
    // Intervalles fermés : un groupe futur dans l'horizon des étiquettes
    // de test doit être purgé lui aussi.
    const purgeGroupsSet = new Set();
    for (let gIdx = 0; gIdx < nGroups; gIdx += 1) {
      if (gIdx <= testReach && groupReach[gIdx] >= startG
        && !testGroups.has(uniqueGroups[gIdx])) {
        purgeGroupsSet.add(uniqueGroups[gIdx]);
      }
    }
    const testRows = [];
    for (let g = startG; g < stopG; g += 1) testRows.push(...groupToRows.get(uniqueGroups[g]));
    if (!testRows.length) continue;
    const trainRows = [];
    for (const group of uniqueGroups) {
      if (!testGroups.has(group) && !embargoGroupsSet.has(group)
        && !purgeGroupsSet.has(group)) {
        trainRows.push(...groupToRows.get(group));
      }
    }
    if (!trainRows.length) {
      throw new RangeError(`Purge and embargo removed all training samples for fold ${fold}`);
    }
    trainRows.sort((a, b) => a - b);
    testRows.sort((a, b) => a - b);
    let embargoedCount = 0;
    for (const group of embargoGroupsSet) embargoedCount += groupToRows.get(group).length;
    let purgedCount = 0;
    for (const group of purgeGroupsSet) purgedCount += groupToRows.get(group).length;
    splits.push(makeSplit(trainRows, testRows, purgedCount, embargoedCount,
      [testRows[0], testRows[testRows.length - 1]]));
  }
  return splits;
}

/**
 * Walk-forward purgé : le train ne contient QUE du passé (simulation d'une
 * stratégie exécutée en temps réel), tout en purgant la frontière — la
 * dernière étiquette de train peut atteindre la fenêtre de test.
 * `embargo_fraction` est validé pour symétrie de signature mais n'affecte
 * que le compteur rapporté (rien après le test n'est jamais entraîné).
 * Un bloc dont le train serait vide est sauté.
 */
export function purgedWalkForwardSplits(nSamples, labelEndTimes = null,
  nFolds = 5, embargoFraction = DEFAULT_EMBARGO_FRACTION, expanding = true) {
  if (nFolds < MIN_FOLDS) throw new RangeError(`n_folds must be at least ${MIN_FOLDS}, got ${nFolds}`);
  if (nSamples < nFolds) throw new RangeError(`${nSamples} samples cannot make ${nFolds} folds`);
  if (!(embargoFraction >= 0 && embargoFraction < 1)) {
    throw new RangeError(`embargo_fraction must be in [0, 1), got ${embargoFraction}`);
  }
  const labelEnds = labelEndTimes === null
    ? arange(0, nSamples) : asLabelSpans(labelEndTimes, nSamples);
  const boundaries = intBoundaries(nSamples, nFolds);
  const splits = [];
  for (let fold = 1; fold < nFolds; fold += 1) {
    const start = boundaries[fold];
    const stop = boundaries[fold + 1];
    if (stop <= start) continue;
    const trainStart = expanding ? 0 : boundaries[fold - 1];
    const candidate = arange(trainStart, start);
    if (!candidate.length) continue;
    const reachesIn = candidate.map((position) => labelEnds[position] >= start);
    const train = candidate.filter((_, i) => !reachesIn[i]);
    if (!train.length) continue;
    splits.push(makeSplit(train, arange(start, stop),
      reachesIn.filter(Boolean).length, 0, [start, stop - 1]));
  }
  return splits;
}

/** Combinaisons k parmi n (itertools.combinations). */
function combinations(n, k) {
  const result = [];
  const current = [];
  const walk = (start) => {
    if (current.length === k) { result.push([...current]); return; }
    for (let i = start; i < n; i += 1) {
      current.push(i);
      walk(i + 1);
      current.pop();
    }
  };
  walk(0);
  return result;
}

/**
 * Toutes les combinaisons de `nTestGroups` blocs tenus à l'écart d'un coup :
 * C(nGroups, nTestGroups) estimations au lieu d'une, pour construire une
 * distribution de performance hors échantillon (diagnostics CSCV).
 */
export function combinatorialPurgedSplits(nSamples, labelEndTimes = null,
  nGroups = 6, nTestGroups = 2, embargoFraction = DEFAULT_EMBARGO_FRACTION) {
  if (nGroups > nSamples) throw new RangeError(`${nSamples} samples cannot make ${nGroups} groups`);
  if (!(nTestGroups >= 1 && nTestGroups < nGroups)) {
    throw new RangeError(`n_test_groups must be in [1, ${nGroups - 1}], got ${nTestGroups}`);
  }
  if (!(embargoFraction >= 0 && embargoFraction < 1)) {
    throw new RangeError(`embargo_fraction must be in [0, 1), got ${embargoFraction}`);
  }
  const labelEnds = labelEndTimes === null
    ? arange(0, nSamples) : asLabelSpans(labelEndTimes, nSamples);
  const embargoSize = npRound(nSamples * embargoFraction);
  const boundaries = intBoundaries(nSamples, nGroups);
  const blocks = Array.from({ length: nGroups },
    (_, i) => arange(boundaries[i], boundaries[i + 1]));
  const splits = [];
  for (const chosen of combinations(nGroups, nTestGroups)) {
    const test = [];
    for (const block of chosen) test.push(...blocks[block]);
    if (!test.length) continue;
    const testMask = new Array(nSamples).fill(false);
    for (const position of test) testMask[position] = true;
    const { train, purged, embargoed } = applyPurgeAndEmbargo(labelEnds, testMask, embargoSize);
    if (!train.length) {
      throw new RangeError('Purge and embargo removed all training samples for fold');
    }
    const sortedTest = [...test].sort((a, b) => a - b);
    splits.push(makeSplit(train, sortedTest, purged, embargoed,
      [sortedTest[0], sortedTest[sortedTest.length - 1]]));
  }
  return splits;
}

// ─── Audit ───

/**
 * Audite un split pour les trois façons dont le train peut voir la période
 * de test : labels qui se chevauchent (purging raté), indices partagés
 * (off-by-one à la frontière), indices dans la fenêtre d'embargo non
 * appliquée. `clean` = les trois vides.
 */
export function detectBoundaryLeakage(split, labelEndTimes = null,
  nSamples = null, embargoSize = 0) {
  const trainSet = new Set(split.train);
  const shared = split.test.filter((position) => trainSet.has(position));
  const sortedTest = [...split.test].sort((a, b) => a - b);
  const segments = segmentsOf(sortedTest);
  let overlapping = [];
  if (labelEndTimes !== null) {
    const labelEnds = asLabelSpans(labelEndTimes, nSamples);
    const trainStarts = split.train;
    const trainEnds = split.train.map((position) => labelEnds[position]);
    for (let s = 0; s < segments.starts.length; s += 1) {
      const segStart = segments.starts[s];
      const segEnd = segments.ends[s];
      const segSpanEnd = Math.max(segEnd, ...arange(segStart, segEnd + 1)
        .map((position) => labelEnds[position]));
      trainStarts.forEach((trainStart, i) => {
        if (trainStart <= segSpanEnd && trainEnds[i] >= segStart) {
          overlapping.push(trainStart);
        }
      });
    }
    overlapping = [...new Set(overlapping)].sort((a, b) => a - b);
  }
  let violations = [];
  if (embargoSize > 0) {
    const labelEnds = labelEndTimes !== null
      ? asLabelSpans(labelEndTimes, nSamples)
      : arange(0, nSamples ?? (Math.max(...split.test) + 1));
    for (let s = 0; s < segments.starts.length; s += 1) {
      const segStart = segments.starts[s];
      const segEnd = segments.ends[s];
      const segSpanEnd = Math.max(segEnd, ...arange(segStart, segEnd + 1)
        .map((position) => labelEnds[position]));
      split.train.forEach((trainPosition) => {
        if (trainPosition > segSpanEnd && trainPosition <= segSpanEnd + embargoSize) {
          violations.push(trainPosition);
        }
      });
    }
    violations = [...new Set(violations)].sort((a, b) => a - b);
  }
  return {
    overlapping,
    shared,
    embargoViolations: violations,
    clean: overlapping.length === 0 && shared.length === 0 && violations.length === 0,
  };
}
