/**
 * Tests des diagnostics descriptifs (ADR-010) : anomalies de volume et de
 * rendement, contradiction entre couches, divergence prix/fondamentaux,
 * tendance des résultats, sous-valorisation possible.
 *
 * Ces tests vérifient le contrat « jamais de conclusion sans donnée »
 * (`applicable: false` au lieu de 0), l'absence d'effet de bord, et le fait
 * qu'aucun diagnostic n'alimente un score (module sans dépendance de pipeline).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectVolumeAnomalies,
  detectReturnOutliers,
  signalContradiction,
  priceFundamentalDivergence,
  fundamentalTrend,
  undervaluationSignal,
  runDiagnostics,
  diagnosticFlags,
} from '../src/engine/diagnostics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function flatVolumes(n, value = 1_000_000) {
  return Array.from({ length: n }, (_, index) => ({
    date: `2026-07-${String((index % 28) + 1).padStart(2, '0')}`,
    volume: value,
  }));
}

/** Volume variable autour de 1 M (MAD > 0) pour que le z robuste soit mesurable. */
function varyingVolumes(n) {
  return Array.from({ length: n }, (_, index) => ({
    date: `2026-07-${String((index % 28) + 1).padStart(2, '0')}`,
    volume: 1_000_000 + (index % 5) * 10_000,
  }));
}

test('Volume anormal : z robuste, base plate, historique insuffisant', () => {
  // Historique trop court → applicable false, jamais « pas d'anomalie ».
  const short = detectVolumeAnomalies(flatVolumes(5));
  assert.equal(short.applicable, false);
  assert.equal(short.unusual, null);
  assert.equal(short.reason, 'historique_volume_insuffisant');

  // Base variable + pic ×5 → anomalie détectée, z fini (MAD > 0).
  const quotes = varyingVolumes(25);
  quotes[24] = { date: '2026-07-25', volume: 5_000_000 };
  const spike = detectVolumeAnomalies(quotes);
  assert.equal(spike.applicable, true);
  assert.equal(spike.unusual, true);
  assert.ok(Number.isFinite(spike.robust_z) && spike.robust_z >= 3.5, `z=${spike.robust_z}`);

  // Sans pic → pas d'anomalie.
  const calm = detectVolumeAnomalies(varyingVolumes(25));
  assert.equal(calm.applicable, true);
  assert.equal(calm.unusual, false);

  // Volumes manquants exclus, jamais imputés à 0.
  const withNulls = flatVolumes(25).map((row, index) => (index === 10 ? { ...row, volume: null } : row));
  const cleaned = detectVolumeAnomalies(withNulls);
  assert.equal(cleaned.applicable, true);
  assert.equal(cleaned.n, 24);

  // Base constante : z non mesurable (null, pas 0), anomalie = écart pur.
  const constant = detectVolumeAnomalies(flatVolumes(25).map((row, index) => (index === 24 ? { ...row, volume: 2 } : row)));
  assert.equal(constant.applicable, true);
  assert.equal(constant.robust_z, null);
  assert.equal(constant.unusual, true);
});

test('Rendement extrême : seuil z, fenêtre, séries non numériques', () => {
  const returns = Array.from({ length: 60 }, (_, index) => 0.001 + ((index % 7) - 3) * 0.0004);
  const calm = detectReturnOutliers(returns);
  assert.equal(calm.applicable, true);
  assert.equal(calm.unusual, false);

  const shock = [...returns];
  shock[59] = 0.25;
  const outlier = detectReturnOutliers(shock);
  assert.equal(outlier.unusual, true);
  assert.ok(outlier.robust_z >= 3.5);

  const tooShort = detectReturnOutliers([0.01, 0.02]);
  assert.equal(tooShort.applicable, false);
  assert.equal(tooShort.unusual, null);

  // Les valeurs non finies sont filtrées, pas transformées.
  const dirty = detectReturnOutliers([...returns, NaN, Infinity].concat([0.001]));
  assert.equal(dirty.applicable, true);
  assert.ok(Number.isFinite(dirty.latest_return));
});

test('Contradiction entre couches : minorité de poids, couches actives', () => {
  // Une seule couche active → pas de contradiction possible.
  const single = signalContradiction([{ layer: 'fondamentaux', contribution: 0.2 }]);
  assert.equal(single.applicable, false);
  assert.equal(single.contradictory, false);

  // Toutes dans le même sens → pas de contradiction.
  const unanimous = signalContradiction([
    { layer: 'fondamentaux', contribution: 0.2 },
    { layer: 'dividendes', contribution: 0.1 },
    { layer: 'macro', contribution: 0.05 },
  ]);
  assert.equal(unanimous.applicable, true);
  assert.equal(unanimous.contradictory, false);
  assert.equal(unanimous.dominant, 'haussier');
  assert.equal(unanimous.minority_share, 0);

  // Déséquilibré (minorité < 25 %) → pas de contradiction.
  const slight = signalContradiction([
    { layer: 'fondamentaux', contribution: 0.3 },
    { layer: 'discord', contribution: -0.05 },
  ]);
  assert.equal(slight.applicable, true);
  assert.equal(slight.contradictory, false);
  assert.ok(slight.minority_share < 0.25);

  // Presque à égalité → contradiction signalée, côtés tracés.
  const split = signalContradiction([
    { layer: 'fondamentaux', contribution: 0.2 },
    { layer: 'actualites', contribution: -0.18 },
    { layer: 'politique', contribution: 0.02 },
  ]);
  assert.equal(split.applicable, true);
  assert.equal(split.contradictory, true);
  assert.equal(split.dominant, 'haussier');
  assert.ok(split.bull_layers.includes('fondamentaux'));
  assert.ok(split.bear_layers.includes('actualites'));

  // Contributions nulles : aucune couche active → non applicable
  // (pas « pas de contradiction » : la donnée ne permet pas de conclure).
  const zeros = signalContradiction([
    { layer: 'a', contribution: 0 },
    { layer: 'b', contribution: 0 },
  ]);
  assert.equal(zeros.applicable, false);
  assert.equal(zeros.reason, 'moins_de_deux_couches_actives');
});

test('Divergence prix/fondamentaux : seuils des deux côtés, entrées manquantes', () => {
  const divergentUp = priceFundamentalDivergence({ momentum63: 0.12, fundamentalDirection: -0.5 });
  assert.equal(divergentUp.applicable, true);
  assert.equal(divergentUp.divergent, true);
  assert.equal(divergentUp.kind, 'prix_haussier_fondamentaux_baissiers');

  const divergentDown = priceFundamentalDivergence({ momentum63: -0.1, fundamentalDirection: 0.4 });
  assert.equal(divergentDown.divergent, true);
  assert.equal(divergentDown.kind, 'prix_baissier_fondamentaux_haussiers');

  const aligned = priceFundamentalDivergence({ momentum63: 0.1, fundamentalDirection: 0.5 });
  assert.equal(aligned.divergent, false);
  assert.equal(aligned.kind, null);

  // Momentum trop faible → pas de divergence tranchée.
  const flat = priceFundamentalDivergence({ momentum63: 0.01, fundamentalDirection: -0.5 });
  assert.equal(flat.divergent, false);

  // Direction fondamentale absente (couche manquante) → non applicable.
  const missing = priceFundamentalDivergence({ momentum63: 0.2, fundamentalDirection: null });
  assert.equal(missing.applicable, false);
  assert.equal(missing.divergent, null);
});

test('Tendance fondamentale : ≥3 publications, repli revenus, période unique', () => {
  // Une seule période (cas du seed) → non applicable, pas « stable ».
  const single = fundamentalTrend([
    { date_publication: '2026-10-29', period: '2026-Q3', eps: 1.48 },
  ]);
  assert.equal(single.applicable, false);
  assert.equal(single.direction, null);
  assert.equal(single.reason, 'moins_de_trois_publications_exploitables');

  // Trois trimestres en hausse → en_amélioration.
  const improving = fundamentalTrend([
    { date_publication: '2026-04-29', period: '2026-Q1', eps: 1.10 },
    { date_publication: '2026-07-29', period: '2026-Q2', eps: 1.30 },
    { date_publication: '2026-10-29', period: '2026-Q3', eps: 1.60 },
  ]);
  assert.equal(improving.applicable, true);
  assert.equal(improving.metric, 'eps');
  assert.equal(improving.direction, 'en_amélioration');
  assert.ok(improving.change_pct > 5);

  // Baisse marquée → en_fragilisation.
  const declining = fundamentalTrend([
    { date_publication: '2026-04-29', period: '2026-Q1', eps: 2.0 },
    { date_publication: '2026-07-29', period: '2026-Q2', eps: 1.5 },
    { date_publication: '2026-10-29', period: '2026-Q3', eps: 1.0 },
  ]);
  assert.equal(declining.direction, 'en_fragilisation');

  // eps manquant sur ≥3 périodes → repli sur les revenus.
  const revenueOnly = fundamentalTrend([
    { date_publication: '2026-04-29', period: '2026-Q1', revenue: 10e9 },
    { date_publication: '2026-07-29', period: '2026-Q2', revenue: 10.4e9 },
    { date_publication: '2026-10-29', period: '2026-Q3', revenue: 11.0e9 },
  ]);
  assert.equal(revenueOnly.applicable, true);
  assert.equal(revenueOnly.metric, 'revenue');

  // Variation < 5 % → stable.
  const stable = fundamentalTrend([
    { date_publication: '2026-04-29', eps: 1.00 },
    { date_publication: '2026-07-29', eps: 1.01 },
    { date_publication: '2026-10-29', eps: 1.02 },
  ]);
  assert.equal(stable.direction, 'stable');
});

test('Sous-valorisation : seuils, état des fondamentaux, prudence', () => {
  // Rien d'exploitable → non applicable.
  const nothing = undervaluationSignal({ per: null, yieldPct: null });
  assert.equal(nothing.applicable, false);
  assert.equal(nothing.possible, null);

  // PER bas + fondamentaux stables → signal possible, mais étiqueté descriptif.
  const cheap = undervaluationSignal({ per: 12.5, yieldPct: 1.2, fundamentalDirection: 0.2 });
  assert.equal(cheap.applicable, true);
  assert.equal(cheap.possible, true);
  assert.ok(cheap.value_signals.includes('per_bas'));
  assert.match(cheap.caveat, /neither a recommendation/);

  // Rendement élevé seul suffit.
  const yieldOnly = undervaluationSignal({ per: 28, yieldPct: 4.5, fundamentalDirection: 0 });
  assert.equal(yieldOnly.possible, true);
  assert.ok(yieldOnly.value_signals.includes('rendement_eleve'));

  // Valorisation basse mais fondamentaux en dégradation → signal neutralisé.
  const trap = undervaluationSignal({ per: 10, yieldPct: 5, fundamentalDirection: -0.6 });
  assert.equal(trap.possible, false);
  assert.ok(trap.reasons.includes('fondamentaux_en_deterioration'));

  // PER négatif ou nul n'est pas « bas ».
  const lossMaking = undervaluationSignal({ per: -8, yieldPct: 0.5, fundamentalDirection: 0 });
  assert.equal(lossMaking.possible, false);
  assert.ok(lossMaking.reasons.includes('aucun_signal_de_valorisation'));
});

test('runDiagnostics : six clés, applicable booléen partout, sans effet de bord', () => {
  const inputs = {
    quotes: flatVolumes(30),
    returns: Array.from({ length: 80 }, () => 0.002),
    drivers: [
      { layer: 'fondamentaux', contribution: 0.15 },
      { layer: 'actualites', contribution: -0.12 },
    ],
    momentum63: 0.08,
    fundamentalDirection: -0.3,
    earningsHistory: [
      { date_publication: '2026-04-29', eps: 1.0 },
      { date_publication: '2026-07-29', eps: 1.2 },
      { date_publication: '2026-10-29', eps: 1.4 },
    ],
    per: 11,
    yieldPct: 4.2,
  };
  const snapshot = JSON.stringify(inputs);
  const diagnostics = runDiagnostics(inputs);
  assert.deepEqual(
    Object.keys(diagnostics).sort(),
    ['contradiction', 'divergence', 'fundamentals', 'returns', 'undervaluation', 'volume'],
  );
  for (const [key, result] of Object.entries(diagnostics)) {
    assert.equal(typeof result.applicable, 'boolean', `${key}.applicable doit être un booléen`);
  }
  // Pureté : les entrées n'ont pas été mutées.
  assert.equal(JSON.stringify(inputs), snapshot);

  // Toutes les entrées absentes → tout non applicable, aucune exception.
  const empty = runDiagnostics();
  for (const result of Object.values(empty)) assert.equal(result.applicable, false);
});

test('diagnosticFlags : drapeaux ASCII dérivés, jamais de faux positif', () => {
  const diagnostics = runDiagnostics({
    quotes: (() => { const q = flatVolumes(25); q[24] = { date: '2026-07-25', volume: 9_000_000 }; return q; })(),
    returns: Array.from({ length: 60 }, (_, i) => (i === 59 ? 0.3 : 0.001)),
    drivers: [
      { layer: 'fondamentaux', contribution: 0.2 },
      { layer: 'discord', contribution: -0.19 },
    ],
    // Prix en baisse + fondamentaux tranchés à la hausse : divergence et
    // sous-valorisation coexistent (fondamentaux non dégradés).
    momentum63: -0.15,
    fundamentalDirection: 0.5,
    earningsHistory: [
      { date_publication: '2026-04-29', eps: 1.0 },
      { date_publication: '2026-07-29', eps: 1.3 },
      { date_publication: '2026-10-29', eps: 1.7 },
    ],
    per: 9,
    yieldPct: 5,
  });
  const flags = diagnosticFlags(diagnostics);
  assert.ok(flags.includes('volume_anormal'));
  assert.ok(flags.includes('rendement_extreme'));
  assert.ok(flags.includes('signes_contradictoires'));
  assert.ok(flags.includes('divergence_prix_fondamentaux'));
  assert.ok(flags.includes('fondamentaux_en_amelioration'));
  assert.ok(flags.includes('sous_valorisation_possible'));
  for (const flag of flags) assert.match(flag, /^[a-z_]+$/);

  // Aucun diagnostic applicable → aucun drapeau.
  const quiet = diagnosticFlags(runDiagnostics());
  assert.deepEqual(quiet, []);

  // Entrée invalide → tableau vide, pas d'exception.
  assert.deepEqual(diagnosticFlags(null), []);
});

test('ADR-010 : le module diagnostics reste descriptif (aucun lien vers le pipeline)', () => {
  const source = fs.readFileSync(path.join(HERE, '..', 'src', 'engine', 'diagnostics.js'), 'utf8');
  assert.ok(!source.includes("from './pipeline.js'"), 'diagnostics ne doit pas importer le pipeline');
  assert.ok(!source.includes("from './forecasting.js'"), 'diagnostics ne doit pas importer le moteur de prévision');
  assert.ok(!source.includes('composite'), 'diagnostics ne doit référencer aucun score composite');
  assert.ok(!source.includes('addLayer'), 'diagnostics ne doit référencer aucune couche');
});
