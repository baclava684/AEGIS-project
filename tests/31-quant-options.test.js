// Tests quant.options — port du options.py (fichiers de recherche Vibe-Trading, MIT).
// Oracles scipy : prix BSM (call/put, dividende, dégénéré), cinq Greeks
// (conventions θ/jour, ν et ρ par point de pourcentage), bornes sans
// arbitrage, inversion IV (Newton + bissection, NaN quand le prix est plat
// en σ), barrières Reiner-Rubinstein (16 combos + parité KI+KO exacte),
// log_ndtr (queue asymptotique), aliases d'option/barrière.
//
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Meridian. Portions derived from Vibe-Trading
// (https://github.com/HKUDS/Vibe-Trading, MIT).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bsPrice,
  bsGreeks,
  noArbitrageBounds,
  impliedVolatility,
  barrierOptionPrice,
  barrierGreeks,
  normaliseOptionType,
  normaliseBarrierType,
  logNdtr,
  MAX_SIGMA,
  MIN_SIGMA,
  SIGMA_RESOLUTION,
} from '../src/engine/quant/options.js';

describe('quant.options — prix Black-Scholes', () => {
  it('oracle scipy : call/put, dividende, dégénérés', () => {
    // bs_price(100, 100, 1, 0.05, 0.2) = 10.450583572185565 (docstring 10.45).
    assert.ok(Math.abs(bsPrice(100, 100, 1.0, 0.05, 0.2, 'call')
      - 10.450583572185565) < 1e-12);
    assert.ok(Math.abs(bsPrice(100, 100, 1.0, 0.05, 0.2, 'put')
      - 5.573526022256971) < 1e-12);
    // Avec dividende q = 0.02.
    assert.ok(Math.abs(bsPrice(100, 90, 0.5, 0.03, 0.25, 'call', 0.02)
      - 13.024061981345469) < 1e-12);
    assert.ok(Math.abs(bsPrice(100, 110, 0.5, 0.03, 0.25, 'put', 0.02)
      - 12.91085527444423) < 1e-12);
    // Dégénérés : expirée → intrinsèque ; sigma=0 → forward actualisé.
    assert.equal(bsPrice(110, 100, 0.0, 0.05, 0.2, 'call'), 10);
    assert.equal(bsPrice(90, 100, 0.0, 0.05, 0.2, 'call'), 0);
    assert.ok(Math.abs(bsPrice(100, 95, 1.0, 0.05, 0.0, 'call')
      - 9.633204672432171) < 1e-12);
    assert.equal(bsPrice(100, 95, 1.0, 0.05, 0.0, 'put'), 0);
    assert.equal(bsPrice(0, 100, 1.0, 0.05, 0.2, 'call'), 0);
    // Type inconnu : jamais de défaut silencieux (un call settle en put).
    assert.throws(() => bsPrice(100, 100, 1, 0.05, 0.2, 'kall'),
      /unrecognised option_type/);
  });
});

describe('quant.options — Greeks', () => {
  it('oracle scipy : call et put (θ/jour, ν et ρ par point)', () => {
    const call = bsGreeks(100, 100, 1.0, 0.05, 0.2, 'call');
    assert.ok(Math.abs(call.delta - 0.6368306511756191) < 1e-12, String(call.delta));
    assert.ok(Math.abs(call.gamma - 0.018762017345846895) < 1e-12);
    assert.ok(Math.abs(call.theta - (-0.01757267820941972)) < 1e-12);
    assert.ok(Math.abs(call.vega - 0.3752403469169379) < 1e-12);
    assert.ok(Math.abs(call.rho - 0.5323248154537634) < 1e-12);
    const put = bsGreeks(100, 110, 0.5, 0.03, 0.3, 'put', 0.01);
    assert.ok(Math.abs(put.delta - (-0.6133449307808525)) < 1e-12);
    assert.ok(Math.abs(put.gamma - 0.017909983634643068) < 1e-12);
    assert.ok(Math.abs(put.theta - (-0.017576965838095038)) < 1e-12);
    assert.ok(Math.abs(put.vega - 0.268649754519646) < 1e-12);
    assert.ok(Math.abs(put.rho - (-0.37620750591092367)) < 1e-12);
    // Put-call delta à l'échéance ATM : milieu 0.5 (préserve Δc − Δp = 1).
    const atm = bsGreeks(100, 100, 0.0, 0.05, 0.2, 'call');
    assert.equal(atm.delta, 0.5);
    assert.deepEqual(atm, {
      delta: 0.5, gamma: 0, theta: 0, vega: 0, rho: 0,
    });
    const itm = bsGreeks(110, 100, 0.0, 0.05, 0.2, 'call');
    assert.equal(itm.delta, 1); // jamais 0 pour un call ITM expiré
    // sigma = 0 avec du temps : premières ordonnées du forward, γ = ν = 0.
    const zv = bsGreeks(100, 95, 1.0, 0.05, 0.0, 'call', 0.02);
    assert.ok(Math.abs(zv.delta - 0.9801986733067553) < 1e-12, String(zv.delta));
    assert.equal(zv.gamma, 0);
    assert.ok(Math.abs(zv.theta - (-0.007008061424013373)) < 1e-12);
    assert.equal(zv.vega, 0);
    assert.ok(Math.abs(zv.rho - 0.9036679532756783) < 1e-12);
  });

  it('bornes sans arbitrage : forward actualisé → spot actualisé', () => {
    const [callLow, callHigh] = noArbitrageBounds(100, 95, 1.0, 0.05, 'call', 0.02);
    assert.ok(Math.abs(callLow - 7.653072003107695) < 1e-12, String(callLow));
    assert.ok(Math.abs(callHigh - 98.01986733067552) < 1e-12, String(callHigh));
    const [putLow, putHigh] = noArbitrageBounds(100, 110, 1.0, 0.05, 'put', 0.02);
    assert.ok(Math.abs(putLow - 6.615369364403023) < 1e-12);
    assert.ok(Math.abs(putHigh - 104.63523669507855) < 1e-12);
  });
});

describe('quant.options — volatilité implicite', () => {
  it('roundtrip prix → IV (Newton) et NaN quand le prix est plat en σ', () => {
    // Oracle : implied_volatility(bs_price(...)) ≈ σ de départ.
    const p1 = bsPrice(100, 100, 1.0, 0.05, 0.2, 'call');
    const iv1 = impliedVolatility(p1, 100, 100, 1.0, 0.05, 'call');
    assert.ok(Math.abs(iv1 - 0.2) < 1e-5, String(iv1)); // oracle 0.20000000711496005
    const p2 = bsPrice(100, 110, 0.5, 0.03, 0.3, 'put', 0.01);
    const iv2 = impliedVolatility(p2, 100, 110, 0.5, 0.03, 'put', 0.01);
    assert.ok(Math.abs(iv2 - 0.3) < 1e-5, String(iv2));
    const p3 = bsPrice(100, 90, 2.0, 0.01, 0.15, 'call');
    const iv3 = impliedVolatility(p3, 100, 90, 2.0, 0.01, 'call');
    assert.ok(Math.abs(iv3 - 0.15) < 1e-5, String(iv3));
    // Prix quasi constant en σ (deep ITM 20 jours) : aucun σ identifié → NaN,
    // jamais le bout arbitraire de la recherche.
    const flat = bsPrice(100, 50, 20 / 365, 0.05, 0.3, 'call');
    const ivFlat = impliedVolatility(flat + 1e-9, 100, 50, 20 / 365, 0.05, 'call');
    assert.ok(Number.isNaN(ivFlat), String(ivFlat));
    // Gardes.
    assert.throws(() => impliedVolatility(1.0, 100, 100, 1.0, 0.05, 'call'),
      /below intrinsic value/);
    assert.throws(() => impliedVolatility(120.0, 100, 100, 1.0, 0.05, 'call'),
      /no-arbitrage ceiling/);
    assert.throws(() => impliedVolatility(10.0, 100, 100, 0.0, 0.05, 'call'),
      /T must be > 0/);
    assert.throws(() => impliedVolatility(10.0, 0, 100, 1.0, 0.05, 'call'),
      /S and K must be > 0/);
    // Constantes documentées.
    assert.equal(MAX_SIGMA, 10);
    assert.equal(MIN_SIGMA, 1e-6);
    assert.equal(SIGMA_RESOLUTION, 0.01);
  });
});

describe('quant.options — barrières Reiner-Rubinstein', () => {
  // 16 combos oracle scipy (S=100, T=1, r=0.05, σ=0.2, q=0.01, rebate=1).
  const ORACLE = {
    'down-and-out|call|90': 8.102745465377115,
    'down-and-out|call|110': 4.098277299691813,
    'down-and-out|put|90': 0.7388072115839293,
    'down-and-out|put|110': 0.9827833042343037,
    'down-and-in|call|90': 8.749108044808018,
    'down-and-in|call|110': 2.455438670484405,
    'down-and-in|put|90': 2.718711128748666,
    'down-and-in|put|110': 11.201185986103642,
    'up-and-out|call|90': 1.0180586513326286,
    'up-and-out|call|110': 0.7861753000373266,
    'up-and-out|put|90': 2.1912261498579806,
    'up-and-out|put|110': 5.260425287830428,
    'up-and-in|call|90': 15.833794858852505,
    'up-and-in|call|110': 5.767540670138891,
    'up-and-in|put|90': 1.2662921904746145,
    'up-and-in|put|110': 6.923544002507518,
  };

  it('oracle scipy : les 8 types × call/put × deux strikes', () => {
    for (const [key, expected] of Object.entries(ORACLE)) {
      const [bt, typ, strike] = key.split('|');
      const H = bt.startsWith('down') ? 95 : 105;
      const price = barrierOptionPrice(100, Number(strike), H, 1.0, 0.05, 0.2,
        bt, typ, 0.01, 1.0);
      assert.ok(Math.abs(price - expected) < 1e-9, `${key}: ${price} ≠ ${expected}`);
    }
  });

  it('parité KI + KO = vanilla + rebate actualisé (identité exacte)', () => {
    const vanilla = bsPrice(100, 110, 1.0, 0.05, 0.2, 'call', 0.01);
    const ki = barrierOptionPrice(100, 110, 95, 1.0, 0.05, 0.2,
      'down-and-in', 'call', 0.01, 1.0);
    const ko = barrierOptionPrice(100, 110, 95, 1.0, 0.05, 0.2,
      'down-and-out', 'call', 0.01, 1.0);
    // Oracle : ki 2.455438670484405 + ko 4.098277299691813
    // = 5.602486545675504 + e^{−0.05} = 6.553715970176218.
    assert.ok(Math.abs(ki - 2.455438670484405) < 1e-9);
    assert.ok(Math.abs(ko - 4.098277299691813) < 1e-9);
    assert.ok(Math.abs(ki + ko - (vanilla + Math.exp(-0.05))) < 1e-9,
      String(ki + ko));
    // Up-call aussi (K < H).
    const vanillaUp = bsPrice(100, 90, 1.0, 0.05, 0.2, 'call', 0.01);
    const kiUp = barrierOptionPrice(100, 90, 105, 1.0, 0.05, 0.2,
      'up-and-in', 'call', 0.01, 1.0);
    const koUp = barrierOptionPrice(100, 90, 105, 1.0, 0.05, 0.2,
      'up-and-out', 'call', 0.01, 1.0);
    assert.ok(Math.abs(kiUp + koUp - (vanillaUp + Math.exp(-0.05))) < 1e-9);
  });

  it('conditions frontières + greeks en différences finies + log_ndtr', () => {
    // Déjà à travers la barrière : out → rebate PV, in → vanilla.
    assert.ok(Math.abs(barrierOptionPrice(90, 100, 95, 1.0, 0.05, 0.2,
      'down-and-out', 'call', 0.0, 2.0) - 1.902458849001428) < 1e-9);
    assert.ok(Math.abs(barrierOptionPrice(90, 100, 95, 1.0, 0.05, 0.2,
      'down-and-in', 'call', 0.0, 2.0) - 5.091222078817552) < 1e-9);
    assert.ok(Math.abs(barrierOptionPrice(100, 100, 95, 1.0, 0.05, 0.2,
      'down-and-out', 'call') - 5.636258109069814) < 1e-9);
    // Greeks barrière : oracle différences centrales python.
    const g = barrierGreeks(100, 100, 95, 1.0, 0.05, 0.25,
      'down-and-out', 'call', 0.01, 1.0);
    assert.ok(Math.abs(g.delta - 0.9900617320448113) < 1e-9, String(g.delta));
    assert.ok(Math.abs(g.gamma - (-0.008522586547599076)) < 1e-9);
    assert.ok(Math.abs(g.theta - (-0.002731145250415956)) < 1e-9);
    assert.ok(Math.abs(g.vega - 0.004765149429131199) < 1e-9);
    assert.ok(Math.abs(g.rho - 0.2490494152696865) < 1e-9);
    // log_ndtr : oracle np.log(norm.cdf(x)) — queue via asymptotique.
    const expected = {
      2: -0.02301290932896349,
      0: -0.6931471805599453,
      [-1]: -1.8410216450092634,
      [-3]: -6.60772622151035,
      [-5]: -15.064998393988727,
      [-8]: -35.01343715991456,
    };
    for (const [x, value] of Object.entries(expected)) {
      assert.ok(Math.abs(logNdtr(Number(x)) - value) < 1e-9,
        `logNdtr(${x}) = ${logNdtr(Number(x))}`);
    }
    // Barrière invalide.
    assert.throws(() => barrierOptionPrice(100, 100, 95, 1, 0.05, 0.2, 'sideways'),
      /unknown barrier type/);
    assert.throws(() => barrierOptionPrice(0, 100, 95, 1, 0.05, 0.2, 'do'),
      /strictly positive/);
  });

  it('aliases : pliages non ambigus, inconnus refusés', () => {
    assert.equal(normaliseOptionType('C'), 'call');
    assert.equal(normaliseOptionType(' calls '), 'call');
    assert.equal(normaliseOptionType('认购'), 'call');
    assert.equal(normaliseOptionType('PUT'), 'put');
    assert.equal(normaliseBarrierType('UI'), 'up-and-in');
    assert.equal(normaliseBarrierType('do'), 'down-and-out');
    assert.throws(() => normaliseOptionType('kall'), /unrecognised option_type/);
    assert.throws(() => normaliseBarrierType('sideways'), /unknown barrier type/);
  });
});
