// Tests quant.fixedincome — port du fixedincome.py (fichiers de recherche Vibe-Trading, MIT).
// Oracles Python (datetime + numpy + scipy) : conventions de day count
// (ACT/365F, ACT/360, ACT/ACT ISDA, 30/360 US, 30E/360), prix/YTM/durées/
// convexité/KRD/DV01, intérêts courus, courbes Nelson-Siegel et Svensson
// (évaluation + récupération de paramètres par fit).
//
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Meridian. Portions derived from Vibe-Trading
// (https://github.com/HKUDS/Vibe-Trading, MIT).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  yearFraction,
  accruedInterest,
  bondCashflows,
  bondPrice,
  ytmSolve,
  macaulayDuration,
  modifiedDuration,
  keyRateDuration,
  convexity,
  dv01,
  effectiveDuration,
  nelsonSiegel,
  svensson,
  fitYieldCurve,
  DAY_COUNT_CONVENTIONS,
  DEFAULT_KEY_RATE_TENORS,
} from '../src/engine/quant/fixedincome.js';

// ---------------------------------------------------------------- oracles

// Python datetime : yf(s, e, dc) pour les 11 cas ci-dessous.
const YF_CASES = [
  ['2024-01-01', '2024-12-31', 'ACT/365F', 1.0],
  ['2024-02-28', '2024-03-01', 'ACT/365F', 0.005479452054794521],
  ['2024-01-01', '2024-07-01', 'ACT/360', 0.5055555555555555],
  ['2024-01-31', '2024-02-29', '30/360', 0.08055555555555556],
  ['2024-01-30', '2024-01-31', '30/360', 0.0],
  ['2024-01-31', '2024-02-29', '30E/360', 0.08055555555555556],
  ['2024-02-29', '2024-03-31', '30E/360', 0.08611111111111111],
  ['2023-06-01', '2024-06-01', 'ACT/ACT', 1.0016019163111012],
  ['2024-06-01', '2025-06-01', 'ACT/ACT', 0.9983980836888988],
  ['2024-12-15', '2025-01-15', 'ACT/ACT', 0.08480425181525564],
  ['2024-03-01', '2024-01-01', 'ACT/365F', -0.1643835616438356],
];

// Obligation de référence des oracles : 5 % semestriel, 10 périodes, y = 4 %.
const FACE = 100;
const COUPON = 0.05;
const YTM = 0.04;
const N = 10;
const FREQ = 2;
const BOND = {
  price: 104.4912925031211,
  macaulay: 4.498903644526232,
  modified: 4.410689847574737,
  convexity: 22.92314562534248,
  dv01: 460.87868300347856,
};

describe('quant.fixedincome — conventions de day count', () => {
  it('yearFraction : les 5 conventions sur les cas oracle Python', () => {
    for (const [start, end, dc, expected] of YF_CASES) {
      const value = yearFraction(start, end, dc);
      assert.ok(Math.abs(value - expected) < 1e-12, `${start}→${end} ${dc}: ${value} ≠ ${expected}`);
    }
    assert.ok(DAY_COUNT_CONVENTIONS.includes('ACT/ACT'));
    // Format de date et convention inconnus.
    assert.throws(() => yearFraction('01/01/2024', '2024-02-01'), /YYYY-MM-DD/);
    assert.throws(() => yearFraction('2024-01-01', '2024-02-01', '30/365'),
      /day_count inconnu/);
    // Date calendriaire invalide (31 février).
    assert.throws(() => yearFraction('2024-02-31', '2024-03-01'), /invalide/);
  });
});

describe('quant.fixedincome — cash-flows, prix, YTM', () => {
  it('bondCashflows : échéancier bullet + gardes', () => {
    const { periods, amounts } = bondCashflows(FACE, COUPON, N, FREQ);
    assert.deepEqual(periods, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(amounts[0], 2.5);
    assert.equal(amounts[9], 102.5);
    assert.throws(() => bondCashflows(0, COUPON, N, FREQ), /strictement positif/);
    assert.throws(() => bondCashflows(FACE, COUPON, 2.5, FREQ), /entier/);
    assert.throws(() => bondCashflows(FACE, COUPON, N, 0), /strictement positif/);
    assert.throws(() => bondCashflows(NaN, COUPON, N, FREQ), /doit être fini/);
  });

  it('accruedInterest : endpoints, prorata et bornes du règlement', () => {
    assert.equal(accruedInterest(FACE, COUPON, FREQ, '2024-01-01', '2024-01-01', '2024-07-01'), 0);
    assert.equal(accruedInterest(FACE, COUPON, FREQ, '2024-01-01', '2024-04-01', '2024-07-01'), 1.25);
    assert.equal(accruedInterest(FACE, COUPON, FREQ, '2024-01-01', '2024-07-01', '2024-07-01'), 2.5);
    assert.throws(() => accruedInterest(FACE, COUPON, FREQ, '2024-01-01', '2024-08-01', '2024-07-01'), /doit tomber/);
  });

  it('bondPrice oracle + compounding continue + gardes', () => {
    const price = bondPrice(FACE, COUPON, YTM, N, FREQ);
    assert.ok(Math.abs(price - BOND.price) < 1e-12, String(price));
    // Compounding continue : actualisation e^(−y·p/f).
    const { periods, amounts } = bondCashflows(FACE, COUPON, N, FREQ);
    const contExpected = amounts.reduce((sum, amount, i) =>
      sum + amount * Math.exp((-YTM * periods[i]) / FREQ), 0);
    const contPrice = bondPrice(FACE, COUPON, YTM, N, FREQ, 'continuous');
    assert.ok(Math.abs(contPrice - contExpected) < 1e-12);
    // 1 + y/f ≤ 0 refusé, compounding inconnu refusé.
    assert.throws(() => bondPrice(FACE, COUPON, -3, N, FREQ), /1 \+ ytm\/freq/);
    assert.throws(() => bondPrice(FACE, COUPON, YTM, N, FREQ, 'annual'),
      /compounding inconnu/);
    // Prix nette > par souscoupon, < par surcoupon.
    assert.ok(bondPrice(FACE, COUPON, 0.08, N, FREQ) < FACE);
    assert.ok(bondPrice(FACE, COUPON, 0.02, N, FREQ) > FACE);
  });

  it('ytmSolve : oracle scipy + roundtrip + bracket infranchissable', () => {
    // Oracle brentq : prix ×1.02 → rendement 0.03551821172201288.
    const target = BOND.price * 1.02;
    const y = ytmSolve(target, FACE, COUPON, N, FREQ);
    assert.ok(Math.abs(y - 0.03551821172201288) < 1e-9, String(y));
    // Roundtrip : prix(YTM) → ytmSolve → YTM.
    const back = ytmSolve(BOND.price, FACE, COUPON, N, FREQ);
    assert.ok(Math.abs(back - YTM) < 1e-9, String(back));
    // Roundtrip compounding continue.
    const contPrice = bondPrice(FACE, COUPON, YTM, N, FREQ, 'continuous');
    const contBack = ytmSolve(contPrice, FACE, COUPON, N, FREQ, 'continuous');
    assert.ok(Math.abs(contBack - YTM) < 1e-9);
    // Aucun prix atteignable dans le bracket → refus nommé.
    assert.throws(() => ytmSolve(-5, FACE, COUPON, N, FREQ), /aucun rendement/);
    assert.throws(() => ytmSolve(10, FACE, COUPON, N, FREQ, 'discrete', [5, 1]),
      /croissant/);
    assert.throws(() => ytmSolve(NaN, FACE, COUPON, N, FREQ), /doit être fini/);
  });
});

describe('quant.fixedincome — durées, convexité, KRD, DV01', () => {
  it('macaulay / modified / convexity / dv01 : oracles numpy', () => {
    const mac = macaulayDuration(FACE, COUPON, YTM, N, FREQ);
    const mod = modifiedDuration(FACE, COUPON, YTM, N, FREQ);
    const conv = convexity(FACE, COUPON, YTM, N, FREQ);
    const dv = dv01(FACE, COUPON, YTM, N, FREQ, 1_000_000);
    assert.ok(Math.abs(mac - BOND.macaulay) < 1e-12, String(mac));
    assert.ok(Math.abs(mod - BOND.modified) < 1e-12, String(mod));
    assert.ok(Math.abs(conv - BOND.convexity) < 1e-10, String(conv));
    assert.ok(Math.abs(dv - BOND.dv01) < 1e-9, String(dv));
    // Sous capitalisation continue : modifiée = Macaulay.
    const macC = macaulayDuration(FACE, COUPON, YTM, N, FREQ, 'continuous');
    const modC = modifiedDuration(FACE, COUPON, YTM, N, FREQ, 'continuous');
    assert.equal(modC, macC);
    // DV01 proportionnel à la position.
    const dvHalf = dv01(FACE, COUPON, YTM, N, FREQ, 500_000);
    assert.ok(Math.abs(dvHalf - BOND.dv01 / 2) < 1e-9);
    assert.throws(() => dv01(0, COUPON, YTM, N, FREQ), /non-zero/);
    assert.throws(() => dv01(FACE, COUPON, YTM, N, FREQ, NaN), /doit être fini/);
  });

  it('keyRateDuration : oracle complet + somme = durée modifiée + gardes', () => {
    const krd = keyRateDuration(FACE, COUPON, YTM, N, FREQ);
    const expected = {
      0.5: 0.01149819231599221, 1: 0.039123030371599796,
      2: 0.08647394989406652, 3: 0.20476489361057892,
      5: 4.0688297813825, 7: 0, 10: 0, 20: 0, 30: 0,
    };
    let sum = 0;
    for (const [tenor, value] of Object.entries(expected)) {
      assert.ok(Math.abs(krd[tenor] - value) < 1e-12, `KRD ${tenor}: ${krd[tenor]}`);
      sum += krd[tenor];
    }
    // Invariant : Σ KRD = durée modifiée.
    assert.ok(Math.abs(sum - BOND.modified) < 1e-12, String(sum));
    // Tenors personnalisés.
    const custom = keyRateDuration(FACE, COUPON, YTM, N, FREQ, [1, 4, 8]);
    const customSum = Object.values(custom).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(customSum - BOND.modified) < 1e-12);
    // Gardes.
    assert.throws(() => keyRateDuration(FACE, COUPON, YTM, N, FREQ, []),
      /au moins un tenor/);
    assert.throws(() => keyRateDuration(FACE, COUPON, YTM, N, FREQ, [2, 1]),
      /strictement croissants/);
    assert.throws(() => keyRateDuration(FACE, COUPON, YTM, N, FREQ, [1, NaN]),
      /doit être fini/);
    assert.ok(DEFAULT_KEY_RATE_TENORS.length === 9);
  });

  it('effectiveDuration : repricing symétrique ≈ durée modifiée', () => {
    const reprice = (y) => bondPrice(FACE, COUPON, y, N, FREQ);
    const eff = effectiveDuration(reprice, YTM);
    // Oracle : 4.410690068161836 (différence finie 1 bp vs analytique).
    assert.ok(Math.abs(eff - 4.410690068161836) < 1e-9, String(eff));
    assert.ok(Math.abs(eff - BOND.modified) / BOND.modified < 1e-6);
    assert.throws(() => effectiveDuration(reprice, YTM, 0), /strictement positif/);
    assert.throws(() => effectiveDuration(() => 0, YTM), /base price is zero/);
    assert.throws(() => effectiveDuration(reprice, NaN), /doit être fini/);
  });
});

describe('quant.fixedincome — courbes Nelson-Siegel / Svensson', () => {
  const TAUS = [0.5, 1.0, 2.0, 5.0, 10.0, 30.0];
  const NS_EVAL = [
    0.014330626211475786, 0.01756708559516296, 0.02184100715471068,
    0.02675028204656923, 0.028489182612688613, 0.029499999980419037,
  ];
  const SV_EVAL = [
    0.014480515872330343, 0.01785472497885617, 0.02237098757792556,
    0.027791883475822357, 0.029910639440946903, 0.030684387589997645,
  ];

  it('nelsonSiegel / svensson : oracles numpy (scalaire et vecteur)', () => {
    const ns = nelsonSiegel(TAUS, 0.03, -0.02, 0.01, 1.5);
    NS_EVAL.forEach((expected, i) => {
      assert.ok(Math.abs(ns[i] - expected) < 1e-12, `NS[${i}]: ${ns[i]}`);
    });
    // Scalaire → scalaire.
    const nsScalar = nelsonSiegel(5.0, 0.03, -0.02, 0.01, 1.5);
    assert.ok(Math.abs(nsScalar - NS_EVAL[3]) < 1e-12);
    const sv = svensson(TAUS, 0.03, -0.02, 0.01, 0.005, 1.5, 8.0);
    SV_EVAL.forEach((expected, i) => {
      assert.ok(Math.abs(sv[i] - expected) < 1e-12, `SV[${i}]: ${sv[i]}`);
    });
    // Gardes : decay non positif, beta non fini, maturité négative.
    assert.throws(() => nelsonSiegel(1, 0.03, -0.02, 0.01, 0), /must be positive/);
    assert.throws(() => nelsonSiegel(1, NaN, -0.02, 0.01, 1.5), /doit être fini/);
    assert.throws(() => nelsonSiegel(-1, 0.03, -0.02, 0.01, 1.5),
      /non-negative/);
    assert.throws(() => svensson(1, 0.03, -0.02, 0.01, 0.005, 1.5, -8),
      /must be positive/);
  });

  it('fitYieldCurve Nelson-Siegel : récupère les vrais paramètres (oracle scipy)', () => {
    // Données sans bruit générées par NS(0.03, −0.02, 0.01, λ=1.5).
    const tau = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30];
    const yields = tau.map((t) => nelsonSiegel(t, 0.03, -0.02, 0.01, 1.5));
    const fit = fitYieldCurve(tau, yields, 'nelson_siegel');
    assert.equal(fit.model, 'nelson_siegel');
    assert.equal(fit.params.length, 4);
    // Oracle scipy : params ≈ vrais (1e-12), rmse ≈ 1.9e-14.
    const [b0, b1, b2, lambda] = fit.params;
    assert.ok(Math.abs(b0 - 0.03) < 1e-6, String(b0));
    assert.ok(Math.abs(b1 - (-0.02)) < 1e-6, String(b1));
    assert.ok(Math.abs(b2 - 0.01) < 1e-6, String(b2));
    assert.ok(Math.abs(lambda - 1.5) < 1e-4, String(lambda));
    assert.ok(fit.rmse < 1e-9, String(fit.rmse));
    // evaluate() reproduit la courbe oracle.
    const check = fit.evaluate([0.5, 1.0, 2.0, 5.0, 10.0, 30.0]);
    NS_EVAL.forEach((expected, i) => {
      assert.ok(Math.abs(check[i] - expected) < 1e-8, `fit[${i}]: ${check[i]}`);
    });
    // Scalaire → scalaire.
    assert.ok(Number.isFinite(fit.evaluate(7.5)));
  });

  it('fitYieldCurve Svensson : 6 paramètres récupérés + gardes', () => {
    const tau = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30];
    const yields = tau.map((t) =>
      svensson(t, 0.03, -0.02, 0.01, 0.005, 1.5, 8.0));
    const fit = fitYieldCurve(tau, yields, 'svensson');
    assert.equal(fit.params.length, 6);
    const [b0, b1, b2, b3, l1, l2] = fit.params;
    assert.ok(Math.abs(b0 - 0.03) < 1e-6, String(b0));
    assert.ok(Math.abs(b1 - (-0.02)) < 1e-6, String(b1));
    assert.ok(Math.abs(b2 - 0.01) < 1e-6, String(b2));
    assert.ok(Math.abs(b3 - 0.005) < 1e-6, String(b3));
    assert.ok(Math.abs(l1 - 1.5) < 1e-3, String(l1));
    assert.ok(Math.abs(l2 - 8.0) < 1e-3, String(l2));
    assert.ok(fit.rmse < 1e-9, String(fit.rmse));
    // Gardes.
    assert.throws(() => fitYieldCurve(tau, yields, 'vasicek'), /inconnu/);
    assert.throws(() => fitYieldCurve([1, 2], [0.01], 'nelson_siegel'),
      /même longueur/);
    assert.throws(() => fitYieldCurve([1, 2], [0.01, NaN], 'nelson_siegel'),
      /doit être fini/);
    assert.throws(() => fitYieldCurve([0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6],
      'nelson_siegel'), /strictly positive/);
    assert.throws(() => fitYieldCurve([1, 2, 3], [0.01, 0.02, 0.03],
      'nelson_siegel'), /observations/);
    assert.throws(() => fitYieldCurve(tau, yields, 'nelson_siegel', [5, 1]),
      /0 < low < high/);
  });
});
