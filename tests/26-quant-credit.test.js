// Tests de la couche crédit (2026-12-03) : Altman, Merton, KMV, CDS,
// Vasicek, CS01 — port Vibe credit.py (MIT). Valeurs dorées calculées hors
// repo (scipy.stats / algèbre à la main).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  altmanZScore,
  cdsPrice,
  creditSpreadAnalysis,
  creditSpreadDv01,
  distanceToDefault,
  edfReferenceBand,
  expectedLoss,
  hazardRateToSurvivalProbability,
  kmvDefaultPoint,
  kmvDistanceToDefault,
  mertonAssetSolve,
  mertonModel,
  normalPpf,
  spreadTermStructure,
  survivalProbabilityToHazardRate,
  vasicekCreditVar,
} from '../src/engine/quant/credit.js';
import { normalCdf } from '../src/engine/quant/linalg.js';

test('normalPpf : quantiles normaux de référence (Acklam + Halley)', () => {
  assert.ok(Math.abs(normalPpf(0.975) - 1.959963984540054) < 1e-12);
  assert.ok(Math.abs(normalPpf(0.01) - -2.3263478740408408) < 1e-12);
  assert.ok(Math.abs(normalPpf(0.5)) < 1e-12);
  assert.ok(Math.abs(normalPpf(0.999) - 3.0902323061889355) < 1e-9);
  // Round-trip Φ(Φ⁻¹(p)) ≈ p.
  for (const p of [0.001, 0.05, 0.3, 0.5, 0.9, 0.99, 0.9999]) {
    assert.ok(Math.abs(normalCdf(normalPpf(p)) - p) < 1e-9, `p=${p}`);
  }
  assert.equal(normalPpf(0), -Infinity);
  assert.equal(normalPpf(1), Infinity);
  assert.throws(() => normalPpf(-0.1), RangeError);
});

test('altmanZScore : calcul exact, zones strictes, variantes et garde-fous', () => {
  // CAS à la main : x1=0.1 x2=0.2 x3=0.15 x4=4/3 x5=1.0
  // z = 1.2(0.1)+1.4(0.2)+3.3(0.15)+0.6(4/3)+1.0 = 0.12+0.28+0.495+0.8+1.0 = 2.695 → grey.
  const result = altmanZScore({
    workingCapital: 100, retainedEarnings: 200, ebit: 150,
    equityValue: 400, totalLiabilities: 300, totalAssets: 1000, revenue: 1000,
  });
  assert.ok(Math.abs(result.zScore - 2.695) < 1e-12);
  assert.equal(result.zone, 'grey');
  assert.equal(result.model, 'original');
  assert.equal(result.safeThreshold, 2.99);
  assert.equal(result.distressThreshold, 1.81);
  assert.equal(result.components.x5, 1.0);
  assert.ok(result.labelZh.includes('灰色区'));
  // Frontières strictes : au-dessus de 2.99 → safe ; en dessous de 1.81 → distress.
  const safe = altmanZScore({
    workingCapital: 300, retainedEarnings: 300, ebit: 300,
    equityValue: 600, totalLiabilities: 100, totalAssets: 1000, revenue: 1000,
  });
  // z = 0.36+0.42+0.99+3.6+1.0 = 6.37 > 2.99
  assert.equal(safe.zone, 'safe');
  const distress = altmanZScore({
    workingCapital: -100, retainedEarnings: -100, ebit: -50,
    equityValue: 50, totalLiabilities: 400, totalAssets: 1000, revenue: 100,
  });
  // z = −0.12−0.14−0.165+0.075+0.1 = −0.25 < 1.81
  assert.equal(distress.zone, 'distress');
  // double_prime : pas de revenue nécessaire, X5 ignoré.
  const dp = altmanZScore({
    workingCapital: 100, retainedEarnings: 100, ebit: 100,
    equityValue: 200, totalLiabilities: 200, totalAssets: 1000, model: 'double_prime',
  });
  assert.equal(dp.components.x5, null);
  assert.ok(Number.isFinite(dp.zScore));
  // Garde-fous.
  assert.throws(() => altmanZScore({
    workingCapital: 1, retainedEarnings: 1, ebit: 1, equityValue: 1,
    totalLiabilities: 1, totalAssets: 1000, revenue: 100, model: 'nope',
  }), RangeError);
  assert.throws(() => altmanZScore({
    workingCapital: 1, retainedEarnings: 1, ebit: 1, equityValue: 1,
    totalLiabilities: 1, totalAssets: 1000, // revenue absent pour original
  }), RangeError);
  assert.throws(() => altmanZScore({
    workingCapital: 1, retainedEarnings: 1, ebit: 1, equityValue: 1,
    totalLiabilities: 0, totalAssets: 1000, revenue: 1,
  }), RangeError);
  assert.throws(() => altmanZScore({
    workingCapital: NaN, retainedEarnings: 1, ebit: 1, equityValue: 1,
    totalLiabilities: 1, totalAssets: 1000, revenue: 1,
  }), RangeError);
});

test('mertonAssetSolve / mertonModel : reconstruction exacte du système', () => {
  // Référence scipy : V=100, σV=0.2, D=80, r=0.03, T=3
  // → E = 29.811698558918096, σE = 0.5764840452470319.
  const [assetValue, assetVol] = mertonAssetSolve({
    equityValue: 29.811698558918096,
    equityVol: 0.5764840452470319,
    debtFace: 80,
    riskFree: 0.03,
    horizon: 3,
  });
  assert.ok(Math.abs(assetValue - 100) < 1e-3, `V=${assetValue}`);
  assert.ok(Math.abs(assetVol - 0.2) < 1e-4, `σ=${assetVol}`);

  const model = mertonModel({
    equityValue: 29.811698558918096,
    equityVol: 0.5764840452470319,
    debtFace: 80,
    riskFree: 0.03,
    horizon: 3,
  });
  // dorés scipy : debtValue=70.1883014410819, spread=136.15 bp, pd=0.23246212009552536
  assert.ok(Math.abs(model.debtValue - 70.1883014410819) < 1e-3, `debt=${model.debtValue}`);
  assert.ok(Math.abs(model.creditSpreadBp - 136.1499455585373) < 0.5, `spread=${model.creditSpreadBp}`);
  assert.ok(Math.abs(model.defaultProbability - 0.23246212009552536) < 1e-6);
  assert.ok(model.debtValue < 80 * Math.exp(-0.03 * 3)); // dette risquée < actif sans risque
  assert.ok(model.creditSpread > 0);
  // Identité Merton : d2 = distance to default avec drift = r.
  const dd = distanceToDefault({
    assetValue: 100, assetVol: 0.2, defaultPoint: 80, horizon: 3, drift: 0.03,
  });
  assert.ok(Math.abs(dd - model.d2) < 1e-6, `dd=${dd} d2=${model.d2}`);
  assert.ok(Math.abs(model.distanceToDefault - model.d2) < 1e-9); // drift par défaut = r
  // Garde-fous.
  assert.throws(() => mertonAssetSolve({
    equityValue: -1, equityVol: 0.2, debtFace: 80, riskFree: 0.03, horizon: 3,
  }), RangeError);
  assert.throws(() => distanceToDefault({
    assetValue: 100, assetVol: 0, defaultPoint: 80, horizon: 3,
  }), RangeError);
});

test('KMV : point de défaut, DD linéaire et bandes EDF', () => {
  const dp = kmvDefaultPoint({ shortTermDebt: 30, longTermDebt: 70 });
  assert.equal(dp, 65); // 30 + 0.5×70
  assert.equal(kmvDefaultPoint({ shortTermDebt: 30, longTermDebt: 70, longTermWeight: 0 }), 30);
  const kmvDd = kmvDistanceToDefault({ assetValue: 100, assetVol: 0.2, defaultPoint: 65 });
  assert.ok(Math.abs(kmvDd - 1.75) < 1e-12); // (100−65)/(100×0.2)
  // Négatif = actifs déjà sous le point de défaut.
  assert.ok(kmvDistanceToDefault({ assetValue: 50, assetVol: 0.2, defaultPoint: 65 }) < 0);
  // Bandes (sols stricts) : 5→[0,0.001], 3→[0.001,0.01], 1.5→[0.01,0.05], 0.5→[0.05,∞), 1.0→passe au sol inférieur.
  assert.deepEqual(edfReferenceBand(5), [0, 0.001]);
  assert.deepEqual(edfReferenceBand(3), [0.001, 0.01]);
  assert.deepEqual(edfReferenceBand(1.5), [0.01, 0.05]);
  assert.deepEqual(edfReferenceBand(0.5), [0.05, Infinity]);
  assert.deepEqual(edfReferenceBand(1.0), [0.05, Infinity]); // « > floor », 1.0 n'est pas > 1.0
  assert.throws(() => edfReferenceBand(NaN), RangeError);
  assert.throws(() => kmvDefaultPoint({ shortTermDebt: -1, longTermDebt: 5 }), RangeError);
  assert.throws(() => kmvDefaultPoint({ shortTermDebt: 1, longTermDebt: 5, longTermWeight: 2 }), RangeError);
});

test('hazard ↔ survie : aller-retour exact', () => {
  const survival = hazardRateToSurvivalProbability(0.02, 5);
  assert.ok(Math.abs(survival - Math.exp(-0.1)) < 1e-15);
  assert.ok(Math.abs(survivalProbabilityToHazardRate(survival, 5) - 0.02) < 1e-12);
  assert.equal(hazardRateToSurvivalProbability(0, 10), 1);
  assert.equal(survivalProbabilityToHazardRate(1, 3), 0);
  assert.throws(() => hazardRateToSurvivalProbability(-0.01, 5), RangeError);
  assert.throws(() => survivalProbabilityToHazardRate(0, 5), RangeError);
  assert.throws(() => survivalProbabilityToHazardRate(0.5, 0), RangeError);
});

test('cdsPrice : triangle credit, jambes discrétisées et MTM', () => {
  const price = cdsPrice({
    spreadBps: 150, recoveryRate: 0.4, tenorYears: 5,
    riskFreeRate: 0.03, couponBps: 100, notional: 1e7, paymentFrequency: 4,
  });
  // λ = s/(1−R) = 0.015/0.6 = 0.025 ; survie = exp(−0.025×5) = exp(−0.125).
  assert.ok(Math.abs(price.hazardRate - 0.025) < 1e-15, `lambda=${price.hazardRate}`);
  assert.ok(Math.abs(price.survivalProbability - Math.exp(-0.125)) < 1e-15);
  assert.ok(Math.abs(price.defaultProbability - (1 - Math.exp(-0.125))) < 1e-15);
  assert.ok(price.rpv01 > 0);
  assert.ok(price.protectionLegPv > 0 && price.premiumLegPv > 0);
  // Par recalculé ≈ quoted (documenté ~0.4 % d'écart pour un IG 5 ans).
  assert.ok(Math.abs(price.parSpreadBps / 150 - 1) < 0.01, `par=${price.parSpreadBps}`);
  // MTM acheteur = montant upfront.
  assert.equal(price.buyerMtm, price.upfrontAmount);
  assert.ok(Math.abs(price.upfrontPct - (price.protectionLegPv - price.premiumLegPv)) < 1e-15);
  assert.ok(Math.abs(price.upfrontAmount - price.upfrontPct * 1e7) < 1e-9);
  // Coupon standard IG : protection > premium à 150 bp → upfront positif (acheteur paie).
  assert.ok(price.upfrontPct > 0, `upfrontPct=${price.upfrontPct}`);
  // Spread nul : λ=0, survie=1, par=0.
  const flat = cdsPrice({ spreadBps: 0, tenorYears: 5 });
  assert.equal(flat.hazardRate, 0);
  assert.equal(flat.survivalProbability, 1);
  assert.ok(Math.abs(flat.parSpreadBps) < 1e-9);
  // Garde-fous.
  assert.throws(() => cdsPrice({ spreadBps: -1 }), RangeError);
  assert.throws(() => cdsPrice({ spreadBps: 100, recoveryRate: 1.5 }), RangeError);
  assert.throws(() => cdsPrice({ spreadBps: 100, tenorYears: 0 }), RangeError);
  assert.throws(() => cdsPrice({ spreadBps: 100, notional: 0 }), RangeError);
});

test('expectedLoss / vasicekCreditVar : EL exact et WCDR de référence Basel', () => {
  assert.equal(expectedLoss(1000000, 0.01, 0.45), 4500);
  assert.throws(() => expectedLoss(-1, 0.01, 0.45), RangeError);
  assert.throws(() => expectedLoss(100, 1.5, 0.45), RangeError);
  // Doré scipy : PD=1 %, ρ=0.15, α=0.999 → WCDR = 0.11026475655474616.
  const var999 = vasicekCreditVar(1000000, 0.01, 0.45, 0.15, 0.999);
  assert.ok(Math.abs(var999.wcdr - 0.11026475655474616) < 1e-9, `wcdr=${var999.wcdr}`);
  assert.ok(Math.abs(var999.expectedLoss - 4500) < 1e-9);
  assert.ok(Math.abs(var999.worstCaseLoss - 1000000 * 0.45 * var999.wcdr) < 1e-6);
  assert.ok(Math.abs(var999.unexpectedLoss - (var999.worstCaseLoss - var999.expectedLoss)) < 1e-6);
  assert.ok(Math.abs(var999.capitalRatio - var999.unexpectedLoss / 1000000) < 1e-15);
  // WCDR > PD (dégradation en queue) ; croissant en confiance.
  assert.ok(var999.wcdr > 0.01);
  const conf95 = vasicekCreditVar(1000000, 0.01, 0.45, 0.15, 0.95);
  assert.ok(conf95.wcdr < var999.wcdr);
  // Croissant en corrélation systématique.
  const rho50 = vasicekCreditVar(1000000, 0.01, 0.45, 0.5, 0.999);
  assert.ok(rho50.wcdr > var999.wcdr);
  // Garde-fous domaines.
  assert.throws(() => vasicekCreditVar(0, 0.01, 0.45, 0.15), RangeError);
  assert.throws(() => vasicekCreditVar(100, 0, 0.45, 0.15), RangeError);
  assert.throws(() => vasicekCreditVar(100, 0.01, 0.45, 1.5), RangeError);
  assert.throws(() => vasicekCreditVar(100, 0.01, 0.45, 0.15, 1.0), RangeError);
});

test('creditSpreadDv01 : formule CS01 exacte', () => {
  // 5 × (98/100) × 1e-4 × 1e6 = 490.
  const cs01 = creditSpreadDv01(5, { price: 98, face: 100, parAmount: 1e6 });
  assert.ok(Math.abs(cs01 - 490) < 1e-9);
  assert.equal(creditSpreadDv01(0), 0);
  assert.throws(() => creditSpreadDv01(-1), RangeError);
  assert.throws(() => creditSpreadDv01(5, { price: 0 }), RangeError);
});

test('creditSpreadAnalysis : z glissant causal, percentile tout-échantillon, signaux', () => {
  // Spread bp croissant puis retombant : 100, 110, 120, 90, 80 (window 3).
  const bond = [5.0, 5.1, 5.2, 4.9, 4.8];
  const rf = [4.0, 4.0, 4.0, 4.0, 4.0];
  const rows = creditSpreadAnalysis(bond, rf, { window: 3, lookbackPeriods: 2, signalZ: 1.0, inputUnit: 'percent' });
  assert.equal(rows.length, 5);
  assert.equal(rows[0].spreadBp, 100); // (5.0−4.0)×100
  assert.ok(Math.abs(rows[4].spreadBp - 80) < 1e-9, `s=${rows[4].spreadBp}`);
  // Rolling : les 2 premières fenêtres vides (NaN).
  assert.ok(Number.isNaN(rows[0].rollingMeanBp));
  assert.ok(Number.isNaN(rows[1].rollingMeanBp));
  assert.ok(Math.abs(rows[2].rollingMeanBp - 110) < 1e-12); // (100+110+120)/3
  // z du rang 3 : (120−110)/std(100,110,120) ; std = 10 → z ≈ 1.
  assert.ok(Math.abs(rows[2].zScore - 1) < 1e-9, `z=${rows[2].zScore}`);
  // Frontière stricte sensible aux flottants : on asserte la cohérence
  // signal/z (le contrat), pas la frontière elle-même.
  assert.equal(rows[2].signal,
    rows[2].zScore > 1.0 ? 'cheap' : rows[2].zScore < -1.0 ? 'rich' : 'neutral');
  // Chute nette sous la moyenne glissante → 'cheap' devient 'rich'.
  assert.equal(rows[3].signal, 'rich');
  // Changements.
  assert.ok(Math.abs(rows[1].change1pBp - 10) < 1e-9, `chg=${rows[1].change1pBp}`);
  assert.ok(Number.isNaN(rows[0].change1pBp));
  assert.ok(Math.abs(rows[2].changeLookbackBp - 20) < 1e-9, `lb=${rows[2].changeLookbackBp}`); // 120 − 100
  assert.ok(Number.isNaN(rows[1].changeLookbackBp));
  // Percentile tout-échantillon (look-ahead) : rang de 80 = 1/5, de 120 = 5/5.
  assert.ok(Math.abs(rows[4].historicalPercentile - 0.2) < 1e-12);
  assert.ok(Math.abs(rows[2].historicalPercentile - 1.0) < 1e-12);
  // Signal riche : spread en chute profonde sous la moyenne.
  const rich = creditSpreadAnalysis([5.0, 5.1, 5.2, 2.0], [4, 4, 4, 4], { window: 3, signalZ: 1.0 });
  assert.equal(rich[3].signal, 'rich');
  // Index différent → erreur (jamais NaN silencieux).
  assert.throws(() => creditSpreadAnalysis([1, 2, 3], [1, 2]), RangeError);
  assert.throws(() => creditSpreadAnalysis([1, 2], [1, 2], { window: 0 }), RangeError);
  assert.throws(() => creditSpreadAnalysis([1, 2], [1, 2], { inputUnit: 'coins' }), RangeError);
});

test('spreadTermStructure : grille émetteurs × dixièmes, tenor manquant → NaN', () => {
  const rows = spreadTermStructure(
    { ACME: { 2: 0.05, 5: 0.06 }, GLOBEX: { 5: 0.07, 10: 0.08 } },
    { 2: 0.03, 5: 0.035 },
    { inputUnit: 'decimal', decimals: 1 },
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].issuer, 'ACME');
  assert.equal(rows[0]['2Y_spread_bp'], 200); // (0.05−0.03)×10000
  assert.equal(rows[0]['5Y_spread_bp'], 250);
  assert.equal(rows[1]['5Y_spread_bp'], 350);
  assert.ok(Number.isNaN(rows[1]['10Y_spread_bp'])); // 10 absent de la courbe → NaN, pas d'erreur
  assert.throws(() => spreadTermStructure({}, {}), RangeError);
  assert.throws(() => spreadTermStructure({ A: { 1: 0.05 } }, {}, { inputUnit: 'zzz' }), RangeError);
  // Tenor entier vs flottant : mêmes colonnes.
  const mixed = spreadTermStructure({ A: { 5: 0.06, '5.0': 0.06 } }, { 5: 0.035, '5.0': 0.035 }, { inputUnit: 'decimal', decimals: null });
  assert.ok(Math.abs(mixed[0]['5Y_spread_bp'] - 250) < 1e-9, `raw=${mixed[0]['5Y_spread_bp']}`);
});
