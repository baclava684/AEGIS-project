// Tests quant.factormodel — port du factormodel.py (fichiers de recherche Vibe-Trading, MIT).
// Oracles pandas/statsmodels/scipy : standardisation (quantiles linéaires, centre
// pondéré par cap, écart-type ddof=1), WLS pondéré √cap (coef/t/R²), IC de
// Spearman (rangs moyens), skew Fisher G1 / kurtosis de Pearson non biaisés,
// décomposition de risque factorielle d'Euler (MCR/RC/PCR), dérive de style,
// attribution. Les valeurs attendues « oracle » ont été calculées avec
// pandas/scipy/statsmodels sur les mêmes données (voir /tmp/oracle).
//
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Meridian. Portions derived from Vibe-Trading
// (https://github.com/HKUDS/Vibe-Trading, MIT).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  standardiseExposures,
  buildStyleExposures,
  crossSectionalFactorReturns,
  portfolioStyleExposure,
  styleDrift,
  factorReturnAttribution,
  factorRiskDecomposition,
  factorIcAnalysis,
  makeFrame,
  MIN_CROSS_SECTION,
} from '../src/engine/quant/factormodel.js';

// ---------------------------------------------------------------- helpers

const frame = (index, columns, data) => makeFrame(index, columns, data);

// Données de test (attendus pandas recalculés sur ces mêmes valeurs).
const CAPS = {
  A00: 148413.15930159524, A01: 118926.06345351744, A02: 268419.65138564682,
  A03: 337940.6230728433, A04: 248996.4468395752, A05: 127080.36632315486,
  A06: 361780.36465125735, A07: 223904.28095828034, A08: 477628.880408851,
  A09: 344535.8228341425,
};
const VALUES = {
  A00: 20.263147647081798, A01: 1.7506927478008655, A02: 3.1349694603297726,
  A03: 1.2872628876864244, A04: 8.69195185689634, A05: 11.814958404278015,
  A06: 3.4801389139526763, A07: 9.40358946072117, A08: 1.5735373274380745,
  A09: 6.607182261843082,
};
const SIZES = [1.0, -0.5, 0.2, 0.0, 0.7, -0.3, 0.9, 0.1, -0.8, 0.4];
const STYLE_VALUES = [0.1, 0.4, -0.3, 0.6, -0.1, 0.5, -0.2, 0.8, 0.3, -0.4];
const ASSETS10 = Object.keys(CAPS);
const sizeExps = Object.fromEntries(ASSETS10.map((a, i) => [a, SIZES[i]]));
const valueExps = Object.fromEntries(ASSETS10.map((a, i) => [a, STYLE_VALUES[i]]));
const expsFrame = () => frame(ASSETS10, ['size', 'value'],
  ASSETS10.map((_, i) => [SIZES[i], STYLE_VALUES[i]]));

describe('quant.factormodel — standardisation', () => {
  it('winsorise aux quantiles, centre (pondéré par cap) et écarte (ddof=1)', () => {
    // Oracle pandas : quantile(0.025) = 1.3516746366305457 (linear),
    // quantile(0.975) = 18.36230506745095, centre = 5.3769521356660555,
    // spread (ddof=1) = 5.536215237024052 — A03 et A00 rognés.
    const std = standardiseExposures(VALUES, { marketCaps: CAPS, winsorise: 0.025 });
    const expected = {
      A00: 2.3455289174712552, A01: -0.6550069375218974, A02: -0.4049666747677684,
      A03: -0.727081106261191, A04: 0.5987844726593824, A05: 1.1628894457637917,
      A06: -0.34261912525153115, A07: 0.7273267300242469, A08: -0.6870063112416988,
      A09: 0.2222150103467305,
    };
    for (const [asset, value] of Object.entries(expected)) {
      assert.ok(Math.abs(std[asset] - value) < 1e-9, `${asset}: ${std[asset]}`);
    }
    // Invariant : moyenne pondérée par les cap ≈ 0 après standardisation.
    const totalCap = Object.values(CAPS).reduce((a, b) => a + b, 0);
    const weighted = Object.keys(VALUES)
      .reduce((sum, asset) => sum + std[asset] * CAPS[asset], 0);
    assert.ok(Math.abs(weighted / totalCap) < 1e-9);
    // Non fini → NaN (propagation pandas), ignoré du reste du calcul.
    const withNa = { ...VALUES, X: null };
    const capsNa = { ...CAPS, X: 50000 };
    const std2 = standardiseExposures(withNa, { marketCaps: capsNa, winsorise: 0 });
    assert.ok(Number.isFinite(std2.A00));
    assert.ok(Number.isNaN(std2.X));
  });

  it('gardes : effectif, winsorise, capitalisations manquantes, variance nulle', () => {
    const nine = Object.fromEntries(ASSETS10.slice(0, 9).map((a) => [a, VALUES[a]]));
    assert.throws(() => standardiseExposures(nine, { marketCaps: CAPS }),
      /au moins 10 valeurs finies/);
    assert.throws(() => standardiseExposures(VALUES, { marketCaps: CAPS, winsorise: 0.5 }),
      /dans \[0,0\.5\)/);
    const capsPartial = Object.fromEntries(ASSETS10.filter((a) => a !== 'A09')
      .map((a) => [a, CAPS[a]]));
    assert.throws(() => standardiseExposures(VALUES, { marketCaps: capsPartial }),
      /marketCaps manque/);
    const constant = Object.fromEntries(ASSETS10.map((a) => [a, 5]));
    assert.throws(() => standardiseExposures(constant, { marketCaps: CAPS }),
      /ne varie pas/);
  });

  it('buildStyleExposures : recette par facteur, signe, cellules manquantes comptées', () => {
    // Caractéristiques brutes (frame) → facteurs style par recette par défaut :
    // size = −standardise(log_market_cap), value = moyenne des deux z-scores.
    const assets11 = [...ASSETS10, 'A10'];
    const caps11 = { ...CAPS, A10: 50000 };
    const logCaps = Object.fromEntries(assets11.map((a) => [a, Math.log(caps11[a])]));
    const b2p = Object.fromEntries(ASSETS10.map((a, i) => [a, STYLE_VALUES[i]]));
    const e2p = Object.fromEntries(ASSETS10.map((a, i) => [a, -STYLE_VALUES[i] * 2]));
    const characteristics = frame(assets11,
      ['log_market_cap', 'book_to_price', 'earnings_to_price'],
      assets11.map((a) => [
        logCaps[a],
        a in b2p ? b2p[a] : null,
        a in e2p ? e2p[a] : null,
      ]));
    const { exposures: panel, filled } = buildStyleExposures(characteristics,
      { marketCaps: caps11 });
    assert.deepEqual(panel.columns, ['size', 'value']);
    assert.deepEqual(panel.index, assets11);
    assert.deepEqual(filled, { size: 0, value: 1 }); // A10 sans données value → 0 imputé
    // Contrôle : size = −standardise(log cap) recalculé indépendamment.
    const stdLog = standardiseExposures(logCaps, { marketCaps: caps11 });
    assets11.forEach((asset, i) => {
      assert.ok(Math.abs(panel.data[i][0] - (-stdLog[asset])) < 1e-12, asset);
    });
    // value = moyenne des deux z-scores signés.
    const stdB = standardiseExposures(b2p, { marketCaps: caps11 });
    const stdE = standardiseExposures(e2p, { marketCaps: caps11 });
    ASSETS10.forEach((asset, i) => {
      const expected = (stdB[asset] + stdE[asset]) / 2;
      assert.ok(Math.abs(panel.data[i][1] - expected) < 1e-12, asset);
    });
    assert.equal(panel.data[10][1], 0); // imputation zéro, comptée dans filled
    // Gardes.
    assert.throws(() => buildStyleExposures(frame([], [], [])),
      /characteristics est vide/);
    assert.throws(() => buildStyleExposures(frame(ASSETS10, ['unknown'],
      ASSETS10.map(() => [1]))), /aucun facteur construisible/);
    assert.ok(MIN_CROSS_SECTION >= 10);
  });
});

describe('quant.factormodel — WLS transversal', () => {
  it('régresse les rendements sur les expositions (poids √cap, t, R²)', () => {
    // y = 0.01 + 0.02·size − 0.015·value + bruit fixe (R² > 0 attendu).
    const noise = [0.003, -0.002, 0.001, 0.004, -0.003, 0.002, -0.001, 0.005, -0.004, 0];
    const rets = Object.fromEntries(ASSETS10.map((a, i) =>
      [a, 0.01 + 0.02 * SIZES[i] - 0.015 * STYLE_VALUES[i] + noise[i]]));
    const fit = crossSectionalFactorReturns(rets, expsFrame(),
      { marketCaps: CAPS, date: '2026-01-05' });
    assert.equal(fit.observations, 10);
    assert.equal(fit.date, '2026-01-05');
    assert.ok(fit.rSquared >= 0 && fit.rSquared <= 1, String(fit.rSquared));
    for (const name of ['market', 'size', 'value']) {
      assert.ok(Number.isFinite(fit.tStatistics[name]), name);
      assert.ok(Number.isFinite(fit.factorReturns[name]), name);
    }
    assert.equal(Object.keys(fit.residuals).length, 10);
    // Rendements moyens positifs → composante marché > 0.
    assert.ok(fit.factorReturns.market > 0);
    // Trop peu d'actifs → RangeError documenté.
    const small = { A00: 0.01, A01: 0.02 };
    const smallPanel = frame(['A00', 'A01'], ['size', 'value'], [[1, 0.1], [-0.5, 0.4]]);
    assert.throws(() => crossSectionalFactorReturns(small, smallPanel),
      /au moins 10 actifs/);
    // Capitalisation manquante → refus.
    const capsPartial = Object.fromEntries(ASSETS10.filter((a) => a !== 'A09')
      .map((a) => [a, CAPS[a]]));
    assert.throws(() => crossSectionalFactorReturns(rets, expsFrame(),
      { marketCaps: capsPartial }), /marketCaps doit être positif/);
    // Facteur exactement collinéaire avec un autre → coefficients non identifiés.
    const collinear = frame(ASSETS10, ['size', 'value'],
      ASSETS10.map((_, i) => [SIZES[i], SIZES[i]]));
    assert.throws(() => crossSectionalFactorReturns(rets, collinear,
      { marketCaps: CAPS }), /collinéaire/);
  });

  it('régression exacte : R² = 1 et coefficients récupérés', () => {
    // y = 0.02 + 0.5·size − 0.3·value exactement.
    const perfect = Object.fromEntries(ASSETS10.map((a, i) =>
      [a, 0.02 + 0.5 * SIZES[i] - 0.3 * STYLE_VALUES[i]]));
    const fit = crossSectionalFactorReturns(perfect, expsFrame(),
      { marketCaps: CAPS, date: 'd' });
    assert.ok(Math.abs(fit.rSquared - 1) < 1e-9, String(fit.rSquared));
    assert.ok(Math.abs(fit.factorReturns.market - 0.02) < 1e-8);
    assert.ok(Math.abs(fit.factorReturns.size - 0.5) < 1e-8);
    assert.ok(Math.abs(fit.factorReturns.value - (-0.3)) < 1e-8);
    // Résidus ~0 : σ² ≈ 0 → t très grand OU non défini (se = 0).
    const t = fit.tStatistics.size;
    assert.ok(Number.isNaN(t) || Math.abs(t) > 1e3, String(t));
  });
});

describe('quant.factormodel — IC de rendement', () => {
  const dates = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'];
  const panel = frame(dates, ['A0', 'A1', 'A2', 'A3'], [
    [0.5, -1.2, 0.3, 0.9], [0.1, 0.4, -0.7, 1.1], [-0.3, 0.8, 0.2, -0.5],
    [1.0, -0.1, -0.9, 0.6], [0.2, 0.7, 0.4, -1.0],
  ]);
  // Les rangs des rendements suivent exactement les rangs des expositions → IC = 1.
  const fwd = frame(dates, ['A0', 'A1', 'A2', 'A3'], [
    [0.01, -0.02, 0.005, 0.015], [0.002, 0.008, -0.01, 0.02],
    [-0.004, 0.012, 0.003, -0.008], [0.018, -0.002, -0.014, 0.009],
    [0.004, 0.011, 0.007, -0.016],
  ]);

  it('IC de Spearman : série, moments (scipy bias=False), p-value t', () => {
    const ic = factorIcAnalysis(panel, fwd, { method: 'spearman', minCrossSection: 3 });
    assert.equal(ic.nPeriods, 5);
    assert.equal(Object.keys(ic.icSeries).length, 5);
    for (const value of Object.values(ic.icSeries)) {
      assert.ok(Math.abs(value - 1) < 1e-9, String(value));
    }
    assert.ok(Math.abs(ic.icMean - 1) < 1e-9);
    assert.equal(ic.positiveIcFraction, 1);
    // IC constants → σ = 0 → IR/t/p non définis (NaN), skew 0, kurtosis 3.
    assert.equal(ic.icStd, 0);
    assert.ok(Number.isNaN(ic.icIr));
    assert.ok(Number.isNaN(ic.icTStat));
    assert.ok(Number.isNaN(ic.icPValue));
    assert.equal(ic.icSkewness, 0);
    assert.equal(ic.icKurtosis, 3);
  });

  it('valeurs manquantes ignorées, oracle scipy sur la série résultante', () => {
    const sparseFwd = frame(dates, ['A0', 'A1', 'A2', 'A3'], [
      [0.01, null, 0.005, 0.015], [0.002, 0.008, null, 0.02],
      [null, 0.001, 0.005, 0.010], [0.018, -0.002, -0.014, 0.009],
      [0.004, 0.011, 0.007, -0.016],
    ]);
    const ic = factorIcAnalysis(panel, sparseFwd,
      { method: 'spearman', minCrossSection: 3 });
    assert.equal(ic.nPeriods, 5);
    // Oracle scipy : série [1, 1, −1, 1, 1] (date 3 anti-monotone sur 3 actifs).
    const series = Object.values(ic.icSeries);
    assert.ok(Math.abs(series[2] + 1) < 1e-9);
    series.filter((_, i) => i !== 2)
      .forEach((value) => assert.ok(Math.abs(value - 1) < 1e-9, String(value)));
    assert.ok(Math.abs(ic.icMean - 0.6) < 1e-12);
    assert.ok(Math.abs(ic.icStd - 0.8944271909999161) < 1e-12);
    assert.ok(Math.abs(ic.icTStat - 1.5) < 1e-12);
    assert.ok(Math.abs(ic.icPValue - 0.208) < 1e-9, String(ic.icPValue));
    assert.ok(Math.abs(ic.icSkewness - (-2.236067977499789)) < 1e-9,
      String(ic.icSkewness));
    assert.ok(Math.abs(ic.icKurtosis - 7.999999999999995) < 1e-9,
      String(ic.icKurtosis));
    assert.ok(Math.abs(ic.positiveIcFraction - 0.8) < 1e-15);
    assert.ok(Math.abs(ic.icIr - 0.6708203932499369) < 1e-12);
  });

  it('gardes : aucune date qualifiée, méthode inconnue, cadres vides', () => {
    const tiny = frame(dates, ['A0', 'A1'], [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]]);
    assert.throws(() => factorIcAnalysis(tiny, tiny,
      { method: 'spearman', minCrossSection: 3 }), /paires valides/);
    assert.throws(() => factorIcAnalysis(panel, fwd, { method: 'kendall' }),
      /method doit être/);
    assert.throws(() => factorIcAnalysis(frame([], [], []), fwd),
      /ne peuvent pas être vides/);
  });

  it('IC de Pearson sans rangs (2 points → corrélation exacte)', () => {
    const dates4 = ['d1', 'd2', 'd3', 'd4'];
    const pPanel = frame(dates4, ['A', 'B'], [[1, 2], [2, 3], [3, 4], [4, 5]]);
    const pFwd = frame(dates4, ['A', 'B'], [[2, 4], [4, 6], [6, 8], [8, 10]]);
    const ic = factorIcAnalysis(pPanel, pFwd, { method: 'pearson', minCrossSection: 2 });
    assert.equal(ic.nPeriods, 4);
    for (const value of Object.values(ic.icSeries)) {
      assert.ok(Math.abs(value - 1) < 1e-9, String(value));
    }
    // IC constants → t non défini (comme ci-dessus).
    assert.ok(Number.isNaN(ic.icTStat));
    assert.equal(ic.icSkewness, 0);
    assert.equal(ic.icKurtosis, 3);
  });
});

describe('quant.factormodel — exposition, dérive, attribution', () => {
  const panel = frame(['A0', 'A1', 'A2', 'A3'], ['size', 'value'], [
    [1.0, 0.1], [-0.5, 0.4], [0.2, -0.3], [0.0, 0.6],
  ]);

  it('exposition du portefeuille (+ benchmark actif, non apparié documenté)', () => {
    const holdings = { A0: 0.5, A1: 0.3, A3: 0.2 };
    const exposure = portfolioStyleExposure(holdings, panel);
    assert.ok(Math.abs(exposure.size - 0.35) < 1e-12);
    assert.ok(Math.abs(exposure.value - 0.29) < 1e-12);
    assert.equal(exposure.unmatched_weight, 0);
    const bench = { A0: 0.25, A2: 0.25 };
    const active = portfolioStyleExposure(holdings, panel, { benchmark: bench });
    // (0.5−0.25)·1 + 0.3·(−0.5) − 0.25·0.2 = 0.05
    assert.ok(Math.abs(active.size - 0.05) < 1e-12);
    // Actif hors panel → poids non apparié rapporté, jamais droppé.
    const ghost = portfolioStyleExposure({ A0: 0.6, GHOST: 0.4 }, panel);
    assert.ok(Math.abs(ghost.unmatched_weight - 0.4) < 1e-12);
    assert.ok(Math.abs(ghost.size - 0.6) < 1e-12);
    assert.throws(() => portfolioStyleExposure({}, panel), /holdings est vide/);
  });

  it('styleDrift : moyenne, écart-type (ddof=1), variation max et totale', () => {
    const history = frame(['d1', 'd2', 'd3'], ['size', 'value'], [
      [0.5, 0.1], [0.7, -0.2], [0.6, 0.0],
    ]);
    const drift = styleDrift(history);
    assert.ok(Math.abs(drift.meanExposure.size - 0.6) < 1e-12);
    assert.ok(Math.abs(drift.stdExposure.size - 0.1) < 1e-12); // ddof=1 oracle
    assert.ok(Math.abs(drift.maxAbsChange.size - 0.2) < 1e-12);
    assert.ok(Math.abs(drift.totalChange.value - (-0.1)) < 1e-12);
    assert.ok(Math.abs(drift.firstExposure.size - 0.5) < 1e-12);
    assert.ok(Math.abs(drift.lastExposure.size - 0.6) < 1e-12);
    // Garde : moins de 2 dates → RangeError (pandas renverrait NaN, parti pris
    // documenté du port).
    assert.throws(() => styleDrift(frame(['d1'], ['size'], [[0.4]])),
      /au moins 2 dates/);
    assert.throws(() => styleDrift(frame([], ['size'], [])), /au moins 2 dates/);
  });

  it('factorReturnAttribution : composantes somment au rendement total', () => {
    const attribution = factorReturnAttribution(
      { size: 0.5, value: 0.2, unmatched_weight: 0.1 },
      { size: 0.02, value: -0.01, market: 0.005 },
      0.012,
    );
    assert.ok(Math.abs(attribution.size - 0.01) < 1e-15);
    assert.ok(Math.abs(attribution.value - (-0.002)) < 1e-15);
    assert.ok(Math.abs(attribution.specific - 0.004) < 1e-15);
    assert.ok(Math.abs(attribution.total - 0.012) < 1e-15);
    const sum = Object.entries(attribution)
      .filter(([k]) => k !== 'total')
      .reduce((acc, [, v]) => acc + v, 0);
    assert.ok(Math.abs(sum - 0.012) < 1e-15);
    // Facteur absent des expositions → contribution nulle (pas de clé).
    const partial = factorReturnAttribution({ size: 0.5 },
      { size: 0.02, value: 0.01 }, 0.01);
    assert.ok(Math.abs(partial.value ?? 0) < 1e-15);
    assert.ok(Math.abs(partial.specific - 0.0) < 1e-15);
    // Aucun facteur commun → refus explicite.
    assert.throws(() => factorReturnAttribution({ momentum: 0.5 },
      { size: 0.02 }, 0.01), /aucun facteur commun/);
  });
});

describe('quant.factormodel — décomposition du risque (Euler)', () => {
  const exposures = frame(['A00', 'A01', 'A02', 'A03'], ['size', 'value'],
    [[1.0, 0.1], [-0.5, 0.4], [0.2, -0.3], [0.0, 0.6]]);
  const fCov = frame(['size', 'value'], ['size', 'value'],
    [[0.04, 0.006], [0.006, 0.09]]);
  const weights = { A00: 0.4, A01: 0.3, A02: 0.2, A03: 0.1 };
  const dSpecific = { A00: 0.02, A01: 0.03, A02: 0.01, A03: 0.05 };

  it('oracle : variances, MCR/PCR factoriels et spécifiques (somme = 1)', () => {
    const risk = factorRiskDecomposition(weights, exposures, fCov, dSpecific);
    // Oracle pandas/scipy (compare-factor : ALL MATCH, 69 checks).
    assert.ok(Math.abs(risk.factorVariance - 0.0062248) < 1e-12);
    assert.ok(Math.abs(risk.specificVariance - 0.006800000000000001) < 1e-12);
    assert.ok(Math.abs(risk.totalVariance - 0.013024800000000003) < 1e-12);
    assert.ok(Math.abs(risk.portfolioExposures.size - 0.29) < 1e-12);
    assert.ok(Math.abs(risk.factorMarginalContributions.size - 0.11005356307401372) < 1e-12);
    assert.ok(Math.abs(risk.factorPcr.size - 0.2796511270806461) < 1e-12);
    assert.ok(Math.abs(risk.assetMarginalContributions.A00 - 0.19429360729324682) < 1e-12);
    assert.ok(Math.abs(risk.assetPcr.A01 - 0.21135065413672373) < 1e-12);
    assert.ok(Math.abs(risk.specificRiskContributions.A00 - 0.02803912435006719) < 1e-12);
    assert.ok(Math.abs(risk.factorVolatility - Math.sqrt(0.0062248)) < 1e-12);
    // Invariant d'Euler : Σ PCR actifs = 1.
    const pcrSum = Object.values(risk.assetPcr).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(pcrSum - 1) < 1e-12, String(pcrSum));
    // Contribution factorielle + spécifique = vol totale.
    const factorTotal = Object.values(risk.factorRiskContributions)
      .reduce((a, b) => a + b, 0);
    const specTotal = Object.values(risk.specificRiskContributions)
      .reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(factorTotal + specTotal - risk.totalVolatility) < 1e-12);
    assert.ok(risk.totalVolatility > 0);
    assert.equal(risk.unmatchedWeight, 0);
    assert.ok(Math.abs(risk.factorVarianceFraction
      + risk.specificVarianceFraction - 1) < 1e-12);
  });

  it('gardes : covariance non PSD, asymétrie, variance négative, cadres invalides', () => {
    // Symétrique mais à valeur propre négative (déterminant < 0).
    const badCov = frame(['size', 'value'], ['size', 'value'],
      [[0.04, 0.5], [0.5, -0.09]]);
    assert.throws(() => factorRiskDecomposition(weights, exposures, badCov,
      dSpecific), /semi-définie positive/);
    // Asymétrie au-delà de 1e-8.
    const asymCov = frame(['size', 'value'], ['size', 'value'],
      [[0.04, 0.006], [0.007, 0.09]]);
    assert.throws(() => factorRiskDecomposition(weights, exposures, asymCov,
      dSpecific), /symétrique/);
    assert.throws(() => factorRiskDecomposition(weights, exposures, fCov,
      { A00: -0.01, A01: 0.03, A02: 0.01, A03: 0.05 }), /non négatif/);
    assert.throws(() => factorRiskDecomposition({}, exposures, fCov, dSpecific),
      /ne peut pas être vide/);
    assert.throws(() => factorRiskDecomposition({ A00: 0.4, A01: NaN }, exposures,
      fCov, dSpecific), /non finies/);
    assert.throws(() => factorRiskDecomposition({ GHOST: 1 }, exposures, fCov,
      dSpecific), /aucun actif commun/);
    assert.throws(() => factorRiskDecomposition(weights, exposures,
      frame(['other'], ['other'], [[0.01]]), dSpecific), /aucun facteur commun/);
    const nanExposures = frame(['A00', 'A01'], ['size'], [[1], [null]]);
    assert.throws(() => factorRiskDecomposition({ A00: 1, A01: 1 }, nanExposures,
      frame(['size'], ['size'], [[0.04]]), null), /non finies/);
  });

  it('actif présent dans les expositions mais sans poids : ignoré, pas d\'erreur', () => {
    const withExtra = frame(['A00', 'A01', 'A02', 'A03', 'A04'], ['size', 'value'],
      [[1.0, 0.1], [-0.5, 0.4], [0.2, -0.3], [0.0, 0.6], [0.3, -0.2]]);
    const partial = factorRiskDecomposition(weights, withExtra, fCov, dSpecific);
    assert.equal(partial.unmatchedWeight, 0);
    assert.ok(!('A04' in partial.assetPcr));
    assert.equal(Object.keys(partial.assetPcr).length, 4);
    // Covariance sans un facteur → variance factorielle de ce facteur = 0.
    const smallCov = frame(['size'], ['size'], [[0.04]]);
    const missing = factorRiskDecomposition(weights, exposures, smallCov, dSpecific);
    assert.ok(Math.abs(missing.factorVariance - 0.04 * 0.29 * 0.29) < 1e-12);
    assert.ok(!('value' in missing.factorPcr));
  });
});
