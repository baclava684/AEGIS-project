// Tests quant.varbacktest — port du var_backtest.py (fichiers de recherche Vibe-Trading, MIT).
// Oracles scipy : Kupiec LR (chi2 sf df=1), Christoffersen indépendance
// (chaîne de Markov, cas non identifiés), couverture conditionnelle
// (LR_cc = LR_uc + LR_ind, chi2 df=2), zones Basel (binom.cdf sur la table
// 250 j à 99 %), backtest de bout en bout avec paires non finies (les trous
// cassent les transitions) et libellés de dépassement.
//
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Meridian. Portions derived from Vibe-Trading
// (https://github.com/HKUDS/Vibe-Trading, MIT).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  violationIndicator,
  kupiecPof,
  christoffersenIndependence,
  christoffersenConditionalCoverage,
  baselTrafficLight,
  varBacktest,
  BASEL_SCALING_FACTORS,
} from '../src/engine/quant/varbacktest.js';

describe('quant.varbacktest — violationIndicator', () => {
  it('return < -var, égalité non breach, VaR négatif pas retourné, trous exclus', () => {
    const returns = [0.01, -0.03, -0.028, -0.04, NaN];
    const flags = violationIndicator(returns, 0.03);
    // −0.03 n'est PAS un dépassement (égalité = niveau promis, pas excès) ;
    // −0.028 non plus ; la paire NaN est exclue du tableau result (4 éléments).
    assert.deepEqual(flags, [false, false, false, true]);
    // VaR négatif pris tel quel : −var = +0.015 → tout rendement sous ce
    // seuil « dépasse » — compte d'implausible visible, jamais retourné.
    assert.deepEqual(violationIndicator([-0.01, -0.02], -0.015),
      [true, true]);
    // VaR vectoriel aligné positionnellement.
    assert.deepEqual(violationIndicator([-0.02, -0.02], [0.01, 0.03]),
      [true, false]);
    // Indexés : les libellés doivent coïncider exactement.
    const indexed = { index: ['d0', 'd1'], values: [-0.02, -0.01] };
    assert.deepEqual(violationIndicator(indexed, {
      index: ['d0', 'd1'], values: [0.015, 0.015],
    }), [true, false]);
    assert.throws(() => violationIndicator(indexed, {
      index: ['d0', 'dX'], values: [0.015, 0.015],
    }), /mêmes libellés/);
  });
});

describe('quant.varbacktest — Kupiec POF', () => {
  it('statistique LR_uc et p-value : oracles scipy chi2(1)', () => {
    // Oracle scipy : (4, 1000) → LR 4.70596454128431, p 0.030058130684599005.
    const r1 = kupiecPof(4, 1000);
    assert.ok(Math.abs(r1.statistic - 4.70596454128431) < 1e-12, String(r1.statistic));
    assert.ok(Math.abs(r1.pValue - 0.030058130684599005) < 1e-12, String(r1.pValue));
    assert.equal(r1.rejected, true);
    assert.ok(Math.abs(r1.expectedViolations - 10) < 1e-12);
    assert.ok(Math.abs(r1.violationRate - 0.004) < 1e-15);
    // Zero breach : 0·ln(0) = 0 bien défini, non rejeté.
    const r0 = kupiecPof(0, 100);
    assert.ok(Math.abs(r0.statistic - 2.01006717070029) < 1e-12, String(r0.statistic));
    assert.ok(Math.abs(r0.pValue - 0.15625839953484696) < 1e-12);
    assert.equal(r0.rejected, false);
    // Tous en breach : LR énorme, rejeté.
    const rAll = kupiecPof(10, 10);
    assert.ok(Math.abs(rAll.statistic - 92.10340371976181) < 1e-10, String(rAll.statistic));
    assert.equal(rAll.rejected, true);
    // Cas 250 j (table Basel).
    const r250 = kupiecPof(1, 250);
    assert.ok(Math.abs(r250.statistic - 1.1764911353210774) < 1e-12);
    assert.equal(r250.rejected, false);
    const r250b = kupiecPof(9, 250);
    assert.ok(Math.abs(r250b.pValue - 0.0013824730075046687) < 1e-12);
    assert.equal(r250b.rejected, true);
    // Gardes.
    assert.throws(() => kupiecPof(1, 0), /observations must be > 0/);
    assert.throws(() => kupiecPof(-1, 10), /violations must be in/);
    assert.throws(() => kupiecPof(11, 10), /violations must be in/);
    assert.throws(() => kupiecPof(1, 10, 1.5), /confidence must be in/);
    assert.throws(() => kupiecPof(1, 10, 0.99, 0), /significance must be in/);
  });
});

describe('quant.varbacktest — Christoffersen', () => {
  const seq1 = [false, true, false, true, true, false, false, true,
    false, false, true, false, false, true];

  it('indépendance : transitions, π01/π11, LR_ind — oracle scipy', () => {
    const r = christoffersenIndependence(seq1);
    // Oracle : (n00,n01,n10,n11) = (3,5,4,1), π01 = 0.625, π11 = 0.2.
    assert.deepEqual(r.transitions, [3, 5, 4, 1]);
    assert.ok(Math.abs(r.probBreachAfterCalm - 0.625) < 1e-15);
    assert.ok(Math.abs(r.probBreachAfterBreach - 0.2) < 1e-15);
    assert.ok(Math.abs(r.statistic - 2.3557915305793156) < 1e-12, String(r.statistic));
    assert.ok(Math.abs(r.pValue - 0.12481851605209512) < 1e-12, String(r.pValue));
    assert.equal(r.rejected, false);
    assert.equal(r.identified, true);
    // Sans aucun dépassement : non identifié, stat 0, aucune preuve.
    const calm = christoffersenIndependence(new Array(12).fill(false));
    assert.deepEqual(calm.transitions, [11, 0, 0, 0]);
    assert.equal(calm.statistic, 0);
    assert.equal(calm.pValue, 1);
    assert.equal(calm.identified, false);
    assert.equal(calm.rejected, false);
    // Dépassement seulement en toute fin : π11 sans échantillon → non identifié.
    const tail = christoffersenIndependence([...new Array(10).fill(false), true]);
    assert.deepEqual(tail.transitions, [9, 1, 0, 0]);
    assert.equal(tail.identified, false);
    assert.equal(tail.statistic, 0);
    // Gardes.
    assert.throws(() => christoffersenIndependence([true]), /at least 2 observations/);
    assert.throws(() => christoffersenIndependence([true, false], 1.2),
      /significance must be in/);
    assert.throws(() => christoffersenIndependence('ab'), /1-D/);
  });

  it('couverture conditionnelle : LR_cc = LR_uc + LR_ind (chi2 df=2)', () => {
    const r = christoffersenConditionalCoverage(seq1);
    // Oracle : LR_uc 36.30142067389991 + LR_ind 2.3557915305793156
    // = 38.65721220447923, p(2) = 4.03360184438531e-09.
    assert.ok(Math.abs(r.kupiec.statistic - 36.30142067389991) < 1e-10,
      String(r.kupiec.statistic));
    assert.ok(Math.abs(r.statistic - 38.65721220447923) < 1e-10, String(r.statistic));
    assert.ok(Math.abs(r.statistic - (r.kupiec.statistic + r.independence.statistic)) < 1e-12);
    assert.ok(Math.abs(r.pValue - 4.03360184438531e-09) < 1e-15, String(r.pValue));
    assert.equal(r.rejected, true);
    // Les composantes reviennent toujours avec le résultat.
    assert.equal(r.kupiec.rejected, true);
    assert.equal(r.independence.rejected, false);
    assert.throws(() => christoffersenConditionalCoverage([[true]]), /1-D/);
  });
});

describe('quant.varbacktest — feux de signal Basel', () => {
  it('zones sur binom.cdf + table 250 j à 99 % seulement sur la base tabulée', () => {
    // Oracle scipy binom.cdf : 250 j à 99 %.
    const g0 = baselTrafficLight(0, 250);
    assert.equal(g0.zone, 'green');
    assert.ok(Math.abs(g0.cumulativeProbability - 0.08105851616218125) < 1e-12);
    assert.equal(g0.scalingFactor, 3.0);
    const g4 = baselTrafficLight(4, 250);
    assert.equal(g4.zone, 'green');
    assert.ok(Math.abs(g4.cumulativeProbability - 0.8921876269036249) < 1e-12);
    assert.equal(g4.scalingFactor, 3.0);
    const y5 = baselTrafficLight(5, 250);
    assert.equal(y5.zone, 'yellow');
    assert.ok(Math.abs(y5.cumulativeProbability - 0.9588168159301514) < 1e-12);
    assert.equal(y5.scalingFactor, 3.4);
    const y7 = baselTrafficLight(7, 250);
    assert.equal(y7.zone, 'yellow');
    assert.equal(y7.scalingFactor, 3.65);
    const y9 = baselTrafficLight(9, 250);
    assert.equal(y9.zone, 'yellow');
    assert.ok(Math.abs(y9.cumulativeProbability - 0.9997498099312595) < 1e-12);
    assert.equal(y9.scalingFactor, 3.85);
    const r10 = baselTrafficLight(10, 250);
    assert.equal(r10.zone, 'red');
    assert.ok(Math.abs(r10.cumulativeProbability - 0.999946101370953) < 1e-12);
    assert.equal(r10.scalingFactor, 4.0);
    const r13 = baselTrafficLight(13, 250);
    assert.equal(r13.zone, 'red');
    assert.equal(r13.scalingFactor, 4.0);
    // Hors base : zone toujours calculée, multiplicateur refusé (null).
    const off = baselTrafficLight(1, 60);
    assert.equal(off.zone, 'green');
    assert.ok(Math.abs(off.cumulativeProbability - 0.8787667286881925) < 1e-12);
    assert.equal(off.scalingFactor, null);
    assert.match(off.scalingFactorBasis, /tabulated for 250 observations at 99%/);
    assert.match(off.scalingFactorBasis, /this sample is 60 at 99%/);
    const off2 = baselTrafficLight(10, 1000);
    assert.equal(off2.zone, 'green');
    assert.equal(off2.scalingFactor, null);
    // 11 j à 4 exceptions : zone rouge (cdf ≥ 0.9999) sans multiplicateur.
    const small = baselTrafficLight(4, 11);
    assert.equal(small.zone, 'red');
    assert.equal(small.scalingFactor, null);
    // Table complète.
    assert.equal(BASEL_SCALING_FACTORS[0], 3.0);
    assert.equal(BASEL_SCALING_FACTORS[9], 3.85);
    // Gardes.
    assert.throws(() => baselTrafficLight(1, 0), /observations must be > 0/);
    assert.throws(() => baselTrafficLight(5, 4), /violations must be in/);
    assert.throws(() => baselTrafficLight(1, 10, 0), /confidence must be in/);
  });
});

describe('quant.varbacktest — varBacktest de bout en bout', () => {
  const returns = [-0.01, -0.05, 0.003, -0.031, -0.028, 0.01, -0.04,
    NaN, -0.02, -0.005, -0.06, 0.02];

  it('alignement, trous (positions), tous les tests + dates de breach', () => {
    const labels = Array.from({ length: 12 }, (_, i) => `d${i}`);
    const report = varBacktest({ index: labels, values: returns },
      { index: labels, values: new Array(12).fill(0.03) });
    // Oracle python : 11 observés (1 trou), 4 violations positions [1,3,6,10].
    assert.equal(report.observations, 11);
    assert.equal(report.violations, 4);
    assert.equal(report.droppedObservations, 1);
    // Kupiec oracle : LR 22.561467164023107, p 2.035260391891487e-06.
    assert.ok(Math.abs(report.kupiec.statistic - 22.561467164023107) < 1e-10,
      String(report.kupiec.statistic));
    assert.ok(Math.abs(report.kupiec.pValue - 2.035260391891487e-06) < 1e-15);
    assert.equal(report.kupiec.rejected, true);
    // Indépendance SUR PAIRS ADJACENTS SEULEMENT (le trou casse 6→8) :
    // oracle (n00,n01,n10,n11) = (2,4,3,0), LR 4.7271383592140666.
    assert.deepEqual(report.independence.transitions, [2, 4, 3, 0]);
    assert.ok(Math.abs(report.independence.probBreachAfterCalm - 2 / 3) < 1e-15);
    assert.equal(report.independence.probBreachAfterBreach, 0);
    assert.ok(Math.abs(report.independence.statistic - 4.7271383592140666) < 1e-12,
      String(report.independence.statistic));
    assert.ok(Math.abs(report.independence.pValue - 0.029690244075892117) < 1e-12);
    assert.equal(report.independence.identified, true);
    // Conditionnelle : 22.561467164023107 + 4.7271383592140666, p df=2.
    assert.ok(Math.abs(report.conditionalCoverage.statistic - 27.288605523237173) < 1e-10,
      String(report.conditionalCoverage.statistic));
    assert.ok(Math.abs(report.conditionalCoverage.pValue - 1.1867373230812573e-06) < 1e-15);
    // Traffic : 4/11 → rouge, hors base → pas de multiplicateur.
    assert.equal(report.trafficLight.zone, 'red');
    assert.equal(report.trafficLight.scalingFactor, null);
    assert.ok(Math.abs(report.trafficLight.cumulativeProbability
      - 0.9999999560610736) < 1e-12);
    // Dates de breach : libellés survivants des positions originales
    // [1, 3, 6, 10] → d1, d3, d6, d10 (le trou exclut l'index 7).
    assert.deepEqual(report.breachDates, ['d1', 'd3', 'd6', 'd10']);
    assert.equal(report.confidence, 0.99);
  });

  it('sans index → breachDates null ; gardes d alignement', () => {
    const report = varBacktest(returns, 0.03);
    assert.equal(report.observations, 11);
    assert.equal(report.violations, 4);
    assert.equal(report.breachDates, null);
    // Longueurs différentes.
    assert.throws(() => varBacktest([0.01, -0.02], [0.03]), /même longueur/);
    // Retours vides.
    assert.throws(() => varBacktest([], []), /vide/);
    // Aucune paire finie.
    assert.throws(() => varBacktest([NaN, NaN], [NaN, NaN]),
      /aucune observation/);
    // Moins de 2 paires survivantes.
    assert.throws(() => varBacktest([NaN, -0.05, NaN], 0.03),
      /at least 2 aligned observations/);
    // Index partiel → erreur nommée (jamais de join silencieux).
    const labels = ['a', 'b', 'c'];
    assert.throws(() => varBacktest({ index: labels, values: [0.01, -0.02, -0.03] },
      { index: ['a', 'b', 'x'], values: [0.03, 0.03, 0.03] }),
    /mêmes libellés/);
    // Scalaire non fini.
    assert.throws(() => varBacktest([0.01, 0.02], NaN), /scalaire doit être fini/);
    // Sortie invalide de returns.
    assert.throws(() => varBacktest(0.01, [0.03]), /1-D/);
  });
});
