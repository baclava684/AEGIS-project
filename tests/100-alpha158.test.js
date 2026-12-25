// Alpha158 (compatible Qlib) et analytique de facteurs : vecteurs vérifiés à la main, valeurs de
// référence pandas (fenêtre pleine) et garde-fous (NaN, jamais ±Infinity, performance).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALPHA158_FAMILIES,
  alpha158FeatureCount,
  computeAlpha158,
  pearsonCorrelation,
  ref,
  rollingCorr,
  rollingIdxMax,
  rollingIdxMin,
  rollingMax,
  rollingMean,
  rollingMin,
  rollingQuantile,
  rollingRank,
  rollingResi,
  rollingRsquare,
  rollingSlope,
  rollingStd,
  rollingSum,
} from '../src/engine/research/alpha158.js';
import {
  analyzeFactor,
  averageRanks,
  calcIc,
  calcLongShort,
  groupReturns,
  longShortPrecision,
  predRankAutocorr,
  turnover,
} from '../src/engine/research/factorAnalytics.js';
import { cpuMs } from './helpers/cpu-time.js';

function near(actual, expected, tolerance = 1e-6, label = '') {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label} attendu ${expected} ± ${tolerance}, obtenu ${actual}`,
  );
}

function nearArray(actual, expected, tolerance = 1e-6, label = '') {
  assert.equal(actual.length, expected.length, `${label} longueur`);
  expected.forEach((value, i) => near(actual[i], value, tolerance, `${label}[${i}]`));
}

/** Générateur déterministe de barres (LCG) : mêmes barres que celles utilisées pour la référence pandas. */
function makeBars(n, seed = 42) {
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  let price = 50;
  const bars = [];
  for (let i = 0; i < n; i += 1) {
    const open = Math.round(price * (1 + (rnd() - 0.5) * 0.02) * 100) / 100;
    const close = Math.round(open * (1 + (rnd() - 0.5) * 0.04) * 100) / 100;
    const high = Math.round(Math.max(open, close) * (1 + rnd() * 0.01) * 100) / 100;
    const low = Math.round(Math.min(open, close) * (1 - rnd() * 0.01) * 100) / 100;
    const volume = Math.round(1e5 * (0.5 + rnd()));
    price = close;
    bars.push({ date: `D${i}`, open, high, low, close, volume });
  }
  return bars;
}

describe('opérateurs glissants (vecteurs vérifiés à la main)', () => {
  it('pente, R² et résidu : y = [1,2,4,3,5], N = 5', () => {
    const y = [1, 2, 4, 3, 5];
    near(rollingSlope(y, 5)[4], 0.9, 1e-12, 'pente');
    near(rollingRsquare(y, 5)[4], 0.81, 1e-12, 'R2');
    near(rollingResi(y, 5)[4], 0.2, 1e-12, 'résidu');
    for (let i = 0; i < 4; i += 1) {
      assert.ok(Number.isNaN(rollingSlope(y, 5)[i]), 'NaN tant que la fenêtre n’est pas pleine');
    }
  });

  it('pente, R² et résidu glissants N = 3 sur [10,11,13,12,15,14] à partir de l’indice 2', () => {
    const s = [10, 11, 13, 12, 15, 14];
    nearArray(rollingSlope(s, 3).slice(2), [1.5, 0.5, 1.0, 1.0], 1e-9, 'pente');
    nearArray(rollingRsquare(s, 3).slice(2), [0.964286, 0.25, 0.428571, 0.428571], 1e-6, 'R2');
    nearArray(rollingResi(s, 3).slice(2), [0.166667, -0.5, 0.666667, -0.666667], 1e-6, 'résidu');
    assert.ok(Number.isNaN(rollingSlope(s, 3)[0]) && Number.isNaN(rollingSlope(s, 3)[1]));
  });

  it('IdxMax, IdxMin, rang, quantile sur la fenêtre [3,7,7,2,5]', () => {
    const w = [3, 7, 7, 2, 5];
    assert.equal(rollingIdxMax(w, 5)[4], 2, 'première occurrence du maximum, 1-based depuis la plus ancienne');
    assert.equal(rollingIdxMin(w, 5)[4], 4);
    near(rollingRank(w, 5)[4], 0.6, 1e-12, 'rang');
    near(rollingQuantile(w, 5, 0.8)[4], 7.0, 1e-12, 'Q80');
    near(rollingQuantile(w, 5, 0.2)[4], 2.8, 1e-12, 'Q20');
    assert.equal(rollingMax(w, 5)[4], 7);
    assert.equal(rollingMin(w, 5)[4], 2);
  });

  it('rang : ex æquo en rang moyen, soi-même inclus ([4,4,1,4] -> 0.75)', () => {
    near(rollingRank([4, 4, 1, 4], 4)[3], 0.75, 1e-12);
    near(rollingRank([5, 5, 5], 3)[2], 2 / 3, 1e-12, 'tous égaux : (0 + (3+1)/2)/3');
  });

  it('opérateurs de base : NaN avant fenêtre pleine, valeurs exactes ensuite', () => {
    const a = [2, 4, 4, 4, 5, 5, 7, 9];
    const mean = rollingMean(a, 4);
    const sum = rollingSum(a, 4);
    const std = rollingStd(a, 4);
    for (let i = 0; i < 3; i += 1) assert.ok(Number.isNaN(mean[i]) && Number.isNaN(sum[i]) && Number.isNaN(std[i]));
    nearArray(mean.slice(3), [3.5, 4.25, 4.5, 5.25, 6.5], 1e-12, 'moyenne');
    nearArray(sum.slice(3), [14, 17, 18, 21, 26], 1e-12, 'somme');
    // écart-type d'échantillon de [4,4,4,5] = sqrt(0.75/3)
    near(std[4], Math.sqrt(0.25), 1e-12, 'écart-type ddof=1');
    const refd = ref(a, 2);
    assert.ok(Number.isNaN(refd[0]) && Number.isNaN(refd[1]));
    assert.deepEqual(Array.from(refd.slice(2)), [2, 4, 4, 4, 5, 5]);
    assert.deepEqual(Array.from(ref(a, 0)), a);
  });

  it('une valeur manquante dans la fenêtre donne NaN (jamais 0), puis la fenêtre se rétablit', () => {
    const a = [1, 2, null, 4, 5, 6, 7];
    const mean = rollingMean(a, 3);
    assert.ok([2, 3, 4].every((i) => Number.isNaN(mean[i])));
    near(mean[5], 5, 1e-12);
    near(mean[6], 6, 1e-12);
    assert.ok(Number.isNaN(rollingSum([undefined, 1, 2], 2)[1]));
  });

  it('R² et corrélation : NaN sur série constante (tolérance relative), y compris à grande échelle', () => {
    assert.ok(Number.isNaN(rollingRsquare([5, 5, 5, 5], 4)[3]));
    const flatBig = [1e9 + 0.1, 1e9 + 0.1, 1e9 + 0.1, 1e9 + 0.1];
    assert.ok(Number.isNaN(rollingRsquare(flatBig, 4)[3]));
    assert.ok(Number.isNaN(rollingCorr([1, 2, 3, 4], [7, 7, 7, 7], 4)[3]));
    near(rollingSlope([5, 5, 5, 5], 4)[3], 0, 1e-15, 'pente d’une série constante');
    near(rollingResi([5, 5, 5, 5], 4)[3], 0, 1e-12, 'résidu d’une série constante');
    // une petite échelle valide ne doit PAS être confondue avec une série constante
    near(rollingRsquare([1e-6, 2e-6, 3e-6, 4e-6], 4)[3], 1, 1e-9, 'échelle 1e-6');
  });

  it('corrélation de Pearson glissante', () => {
    const x = [1, 2, 3, 4, 5, 6];
    const y = [2, 4, 5, 4, 5, 7];
    const r = rollingCorr(x, y, 5);
    // corrélation de [1..5] avec [2,4,5,4,5] : cov = 6/… = 0,7746 (valeur de référence numpy)
    near(r[4], 0.7745966692414834, 1e-12);
    near(rollingCorr(x, x.map((v) => -3 * v), 4)[3], -1, 1e-12);
    near(pearsonCorrelation([1, 2, 3], [2, 4, 6]), 1, 1e-12);
    assert.ok(Number.isNaN(pearsonCorrelation([1, 2, 3], [1, null, 3])));
  });

  it('fenêtres et quantiles invalides lèvent une RangeError', () => {
    assert.throws(() => rollingMean([1, 2], 0), RangeError);
    assert.throws(() => rollingMean([1, 2], 1.5), RangeError);
    assert.throws(() => rollingQuantile([1, 2, 3], 3, 1.2), RangeError);
    assert.throws(() => ref([1, 2], -1), RangeError);
    assert.ok(rollingStd([1, 2, 3], 1).every(Number.isNaN), 'écart-type sur 1 point : indéfini');
  });
});

describe('computeAlpha158', () => {
  const bars = makeBars(80);
  const result = computeAlpha158(bars);

  it('produit 9 + 3 + 29 × fenêtres facteurs (157 par défaut, VWAP0 omis)', () => {
    assert.equal(result.names.length, 157);
    assert.equal(result.names.length, alpha158FeatureCount());
    assert.equal(alpha158FeatureCount(3), 9 + 3 + 29 * 3);
    assert.equal(ALPHA158_FAMILIES.length, 9 + 3 + 29);
    assert.equal(new Set(result.names).size, 157, 'noms uniques');
    assert.ok(!result.names.includes('VWAP0'));
    const custom = computeAlpha158(bars, { windows: [3, 7] });
    assert.equal(custom.names.length, 9 + 3 + 29 * 2);
    assert.ok(custom.names.includes('ROC3') && custom.names.includes('VSUMD7'));
    for (const name of result.names) {
      assert.ok(result.columns[name] instanceof Float64Array, name);
      assert.equal(result.columns[name].length, 80, name);
    }
    assert.equal(result.length, 80);
    assert.equal(result.dates[0], 'D0');
  });

  it('suit l’ordre et les chaînes d’expressions de qlib loader.py', () => {
    assert.deepEqual(result.names.slice(0, 12), [
      'KMID', 'KLEN', 'KMID2', 'KUP', 'KUP2', 'KLOW', 'KLOW2', 'KSFT', 'KSFT2', 'OPEN0', 'HIGH0', 'LOW0',
    ]);
    assert.equal(result.names[12], 'ROC5');
    assert.equal(result.names[result.names.length - 1], 'VSUMD60');
    const expected = {
      KMID: '($close-$open)/$open',
      KUP: '($high-Greater($open, $close))/$open',
      KLOW2: '(Less($open, $close)-$low)/($high-$low+1e-12)',
      KSFT2: '(2*$close-$high-$low)/($high-$low+1e-12)',
      OPEN0: '$open/$close',
      ROC5: 'Ref($close, 5)/$close',
      MA10: 'Mean($close, 10)/$close',
      BETA20: 'Slope($close, 20)/$close',
      RSQR30: 'Rsquare($close, 30)',
      MIN60: 'Min($low, 60)/$close',
      QTLU5: 'Quantile($close, 5, 0.8)/$close',
      RANK20: 'Rank($close, 20)',
      RSV5: '($close-Min($low, 5))/(Max($high, 5)-Min($low, 5)+1e-12)',
      IMAX10: 'IdxMax($high, 10)/10',
      IMXD20: '(IdxMax($high, 20)-IdxMin($low, 20))/20',
      CORR5: 'Corr($close, Log($volume+1), 5)',
      CORD5: 'Corr($close/Ref($close,1), Log($volume/Ref($volume, 1)+1), 5)',
      CNTP5: 'Mean($close>Ref($close, 1), 5)',
      CNTD5: 'Mean($close>Ref($close, 1), 5)-Mean($close<Ref($close, 1), 5)',
      SUMP5: 'Sum(Greater($close-Ref($close, 1), 0), 5)/(Sum(Abs($close-Ref($close, 1)), 5)+1e-12)',
      SUMN5: 'Sum(Greater(Ref($close, 1)-$close, 0), 5)/(Sum(Abs($close-Ref($close, 1)), 5)+1e-12)',
      VMA5: 'Mean($volume, 5)/($volume+1e-12)',
      WVMA5: 'Std(Abs($close/Ref($close, 1)-1)*$volume, 5)/(Mean(Abs($close/Ref($close, 1)-1)*$volume, 5)+1e-12)',
      VSUMD5: '(Sum(Greater($volume-Ref($volume, 1), 0), 5)-Sum(Greater(Ref($volume, 1)-$volume, 0), 5))/(Sum(Abs($volume-Ref($volume, 1)), 5)+1e-12)',
    };
    for (const [name, expression] of Object.entries(expected)) {
      assert.equal(result.meta[name].expression, expression, name);
    }
    assert.deepEqual(result.meta.BETA20, { family: 'BETA', window: 20, expression: 'Slope($close, 20)/$close' });
    assert.equal(result.meta.KMID.family, 'KBAR');
    assert.equal(result.meta.KMID.window, null);
    assert.equal(result.meta.OPEN0.family, 'PRICE');
    for (const name of result.names) {
      assert.ok(result.meta[name] && typeof result.meta[name].expression === 'string' && result.meta[name].expression.length > 0, name);
    }
  });

  it('KBAR : O=10 H=12 L=9 C=11', () => {
    const r = computeAlpha158([{ date: 'x', open: 10, high: 12, low: 9, close: 11, volume: 100 }]);
    const v = (name) => r.columns[name][0];
    near(v('KMID'), 0.1, 1e-12, 'KMID');
    near(v('KLEN'), 0.3, 1e-12, 'KLEN');
    for (const name of ['KMID2', 'KUP2', 'KLOW2', 'KSFT2']) near(v(name), 1 / 3, 1e-9, name);
    for (const name of ['KUP', 'KLOW', 'KSFT']) near(v(name), 0.1, 1e-12, name);
    near(v('OPEN0'), 10 / 11, 1e-12);
    near(v('HIGH0'), 12 / 11, 1e-12);
    near(v('LOW0'), 9 / 11, 1e-12);
  });

  it('NaN avant que la fenêtre soit pleine, valeur définie ensuite', () => {
    const firstFinite = (name) => result.columns[name].findIndex(Number.isFinite);
    // familles à fenêtre d sur la clôture : première valeur à l'indice d − 1 (d pour Ref/ratios de variation)
    assert.equal(firstFinite('MA5'), 4);
    assert.equal(firstFinite('MA60'), 59);
    assert.equal(firstFinite('ROC5'), 5);
    assert.equal(firstFinite('ROC60'), 60);
    assert.equal(firstFinite('STD20'), 19);
    assert.equal(firstFinite('BETA20'), 19);
    assert.equal(firstFinite('RSQR30'), 29);
    assert.equal(firstFinite('RANK10'), 9);
    assert.equal(firstFinite('IMAX5'), 4);
    assert.equal(firstFinite('CORR5'), 4);
    // dépend de Ref(x, 1) : la première variation existe à l'indice 1, donc fenêtre pleine à l'indice d
    for (const name of ['CORD5', 'CNTP5', 'CNTN10', 'CNTD20', 'SUMP5', 'SUMD30', 'WVMA5', 'VSUMP5', 'VSUMD20']) {
      const d = Number(name.match(/\d+$/)[0]);
      assert.equal(firstFinite(name), d, name);
    }
    // aucune valeur ne doit être 0 par défaut avant la fenêtre : toutes NaN
    for (let i = 0; i < 4; i += 1) assert.ok(Number.isNaN(result.columns.MA5[i]));
    for (let i = 0; i < 59; i += 1) assert.ok(Number.isNaN(result.columns.QTLU60[i]));
    // KBAR et ratios de prix : défini dès la première barre
    assert.equal(firstFinite('KMID'), 0);
    assert.equal(firstFinite('LOW0'), 0);
    // série plus courte que la fenêtre : tout NaN
    const short = computeAlpha158(makeBars(10));
    assert.ok(short.columns.MA60.every(Number.isNaN));
    assert.ok(short.columns.MA5.some(Number.isFinite));
  });

  it('valeurs de référence pandas (fenêtre 20, dernière barre, 80 barres déterministes)', () => {
    const last = 79;
    const reference = {
      ROC20: 1.0242277407631737,
      MA20: 1.0151423379769835,
      STD20: 0.010173011094528474,
      BETA20: -0.0010243658813903324,
      RSQR20: 0.35487811530983465,
      RESI20: -0.005410862103775504,
      QTLU20: 1.0217645871189178,
      QTLD20: 1.0081970522915404,
      RANK20: 0.1,
      RSV20: 0.17786561264815207,
      IMAX20: 0.15,
      IMIN20: 0.85,
      CORR20: 0.4866202649807646,
      CORD20: 0.5456891912943286,
      CNTD20: -0.25,
      SUMD20: -0.11214953271026953,
      VMA20: 1.4596559481844495,
      WVMA20: 1.0328132744283762,
      VSUMD20: -0.009484598305705848,
      KMID: -0.013935894883535652,
      KSFT2: -0.32727272727242235,
    };
    for (const [name, expected] of Object.entries(reference)) {
      near(result.columns[name][last], expected, 1e-9, name);
    }
  });

  it('IMAX/IMIN/IMXD restent dans leurs bornes et la cohérence IMXD = IMAX − IMIN', () => {
    for (const i of [30, 50, 79]) {
      const imax = result.columns.IMAX10[i];
      const imin = result.columns.IMIN10[i];
      assert.ok(imax >= 0.1 && imax <= 1 && imin >= 0.1 && imin <= 1);
      near(result.columns.IMXD10[i], imax - imin, 1e-12);
    }
    // SUMN = 1 − SUMP (à 1e-12 près), CNTD = CNTP − CNTN, VSUMN = 1 − VSUMP
    for (const i of [30, 79]) {
      near(result.columns.SUMN20[i], 1 - result.columns.SUMP20[i], 1e-9);
      near(result.columns.CNTD20[i], result.columns.CNTP20[i] - result.columns.CNTN20[i], 1e-12);
      near(result.columns.VSUMN20[i], 1 - result.columns.VSUMP20[i], 1e-9);
    }
  });

  it('données manquantes et prix invalides : NaN propagé, jamais 0 ni Infinity', () => {
    const dirty = makeBars(30);
    dirty[10] = { ...dirty[10], close: null };
    dirty[11] = { ...dirty[11], open: 0 };
    dirty[12] = { ...dirty[12], high: -3 };
    dirty[13] = { ...dirty[13], volume: undefined };
    const r = computeAlpha158(dirty, { windows: [5] });
    assert.ok(Number.isNaN(r.columns.KMID[10]), 'close manquant');
    assert.ok(Number.isNaN(r.columns.KMID[11]) && Number.isNaN(r.columns.OPEN0[11]), 'open = 0 : division impossible');
    assert.ok(Number.isNaN(r.columns.HIGH0[12]), 'high <= 0');
    assert.ok(Number.isNaN(r.columns.VMA5[13]), 'volume manquant');
    assert.ok(Number.isNaN(r.columns.MA5[12]), 'la fenêtre contenant la clôture manquante est NaN');
    assert.ok(Number.isFinite(r.columns.MA5[20]), 'la fenêtre se rétablit après la zone sale');
    assert.ok(Number.isFinite(r.columns.KMID[9]));
    for (const name of r.names) {
      for (const v of r.columns[name]) assert.ok(!Number.isFinite(v) ? Number.isNaN(v) : true, name);
    }
  });

  it('jamais d’Infinity sur données aléatoires avec barres à volume nul ou prix constants', () => {
    let s = 7;
    const rnd = () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
    const random = [];
    for (let i = 0; i < 400; i += 1) {
      const base = 20 + rnd() * 5;
      const flat = i % 37 === 0; // barre sans amplitude : high = low = open = close
      const open = base;
      const close = flat ? base : base * (1 + (rnd() - 0.5) * 0.05);
      random.push({
        date: `R${i}`,
        open,
        close,
        high: Math.max(open, close) * (flat ? 1 : 1 + rnd() * 0.02),
        low: Math.min(open, close) * (flat ? 1 : 1 - rnd() * 0.02),
        volume: rnd() < 0.3 ? 0 : Math.floor(rnd() * 1000),
      });
    }
    const r = computeAlpha158(random);
    let finiteCount = 0;
    for (const name of r.names) {
      for (const v of r.columns[name]) {
        assert.notEqual(v, Infinity, name);
        assert.notEqual(v, -Infinity, name);
        if (Number.isFinite(v)) finiteCount += 1;
      }
    }
    assert.ok(finiteCount > 157 * 100, 'la majorité des valeurs reste définie');
    // volume nul la veille : CORD indéfini (NaN) plutôt qu'infini
    const zeroVol = makeBars(12).map((b, i) => ({ ...b, volume: i === 5 ? 0 : b.volume }));
    const z = computeAlpha158(zeroVol, { windows: [5] });
    assert.ok(Number.isNaN(z.columns.CORD5[6]) && Number.isNaN(z.columns.CORD5[10]), 'fenêtres contenant le ratio 0 -> NaN');
    // série constante : RSQR, CORR indéfinis
    const constant = Array.from({ length: 10 }, (_, i) => ({ date: `C${i}`, open: 5, high: 5, low: 5, close: 5, volume: 10 }));
    const c = computeAlpha158(constant, { windows: [5] });
    assert.ok(Number.isNaN(c.columns.RSQR5[9]) && Number.isNaN(c.columns.CORR5[9]));
    near(c.columns.BETA5[9], 0, 1e-15);
    near(c.columns.KMID2[9], 0, 1e-12);
  });

  it('arguments invalides et entrée vide', () => {
    assert.throws(() => computeAlpha158(null), TypeError);
    assert.throws(() => computeAlpha158([], { windows: [] }), RangeError);
    assert.throws(() => computeAlpha158([], { windows: [1] }), RangeError);
    assert.throws(() => computeAlpha158([], { windows: [5, 5] }), RangeError);
    const empty = computeAlpha158([]);
    assert.equal(empty.names.length, 157);
    assert.equal(empty.columns.ROC5.length, 0);
  });

  it('performance : 2 500 barres × 157 facteurs en moins d’une seconde', () => {
    const big = makeBars(2500, 99);
    let r;
    const spent = cpuMs(() => { r = computeAlpha158(big); });
    assert.equal(r.names.length, 157);
    assert.ok(spent < 1000, `trop lent : ${spent.toFixed(0)} ms`);
    // déterminisme : deux exécutions identiques
    const again = computeAlpha158(big);
    assert.deepEqual(Array.from(again.columns.RSQR60), Array.from(r.columns.RSQR60));
  });
});

describe('factorAnalytics : coupe transversale (vecteurs vérifiés à la main)', () => {
  const pred = [0.9, 0.8, 0.7, 0.4, 0.3, 0.2, 0.1, 0, -0.1, -0.2];
  const label = [0.05, 0.01, 0.03, 0, 0.02, -0.01, -0.02, 0.01, -0.03, -0.04];
  const cross = (date, shiftIdx = 0) => ({
    date,
    items: pred.map((p, i) => ({ id: `S${(i + shiftIdx) % 10}`, pred: p, label: label[i] })),
  });
  const panel = [cross('2024-01-02')];

  it('IC (Pearson) et rank IC (Spearman)', () => {
    const r = calcIc(panel);
    assert.equal(r.count, 1);
    near(r.ic[0], 0.840126, 1e-6, 'IC');
    // Spearman = Pearson des rangs MOYENS (pandas/scipy, donc Qlib) : label contient un ex æquo (0,01 x2),
    // valeur pandas 0,8206725. Le 0,781818 obtenu avec des rangs ordinaux (ex æquo départagés par l'ordre)
    // n'est atteint que sans ex æquo : voir le test suivant.
    near(r.rankIc[0], 0.8206724839680872, 1e-9, 'rankIC (rangs moyens)');
    assert.equal(r.icir, null, 'ICIR indéfini avec une seule date (écart-type ddof=1)');
    assert.equal(r.skippedCount, 0);
  });

  it('rank IC sans ex æquo : 0,781818 (= 1 − 6 Σd² / (n (n² − 1)))', () => {
    const noTies = { date: 'd', items: pred.map((p, i) => ({ id: `S${i}`, pred: p, label: i === 7 ? 0.011 : label[i] })) };
    near(calcIc([noTies]).rankIc[0], 0.781818, 1e-6);
  });

  it('ICIR = moyenne / écart-type (ddof = 1) sur plusieurs dates ; dates trop courtes sautées', () => {
    const second = {
      date: '2024-01-03',
      items: pred.map((p, i) => ({ id: `S${i}`, pred: p, label: label[(i + 1) % 10] })),
    };
    const tiny = { date: '2024-01-04', items: [{ id: 'A', pred: 1, label: 0.1 }, { id: 'B', pred: 2, label: 0.2 }] };
    const r = calcIc([panel[0], second, tiny]);
    assert.equal(r.count, 2);
    assert.equal(r.skippedCount, 1);
    assert.deepEqual(r.skipped[0], { date: '2024-01-04', reason: 'trop_peu_de_titres', names: 2 });
    const mean = (r.ic[0] + r.ic[1]) / 2;
    const std = Math.sqrt(((r.ic[0] - mean) ** 2 + (r.ic[1] - mean) ** 2) / 1);
    near(r.icMean, mean, 1e-12);
    near(r.icStd, std, 1e-12);
    near(r.icir, mean / std, 1e-12);
  });

  it('éléments à pred/label manquants écartés (jamais lus comme 0)', () => {
    const dirty = {
      date: 'd',
      items: [...panel[0].items, { id: 'X', pred: null, label: 5 }, { id: 'Y', pred: 3, label: undefined }, { id: 'Z', pred: NaN, label: 1 }],
    };
    near(calcIc([dirty]).ic[0], 0.840126, 1e-6);
  });

  it('IC indéfini (score constant) : null, jamais 0', () => {
    const flat = { date: 'd', items: pred.map((p, i) => ({ id: `S${i}`, pred: 1, label: label[i] })) };
    const r = calcIc([flat]);
    assert.equal(r.ic[0], null);
    assert.equal(r.rankIc[0], null);
    assert.equal(r.icMean, null);
  });

  it('long-short : N = 2, haut 0,03, bas −0,035, (haut − bas)/2 = 0,0325, écart brut 0,065', () => {
    const r = calcLongShort(panel);
    assert.equal(r.rows.length, 1);
    const row = r.rows[0];
    assert.equal(row.bucketSize, 2);
    near(row.longReturn, 0.03, 1e-12, 'haut');
    near(row.shortReturn, -0.035, 1e-12, 'bas');
    near(row.qlibLongShort, 0.0325, 1e-12, 'long-short Qlib');
    near(row.rawSpread, 0.065, 1e-12, 'écart brut');
    near(row.averageReturn, 0.002, 1e-12);
    near(row.longAverage, 0.028, 1e-12);
    near(r.qlibLongShortMean, 0.0325, 1e-12);
    near(r.rawSpreadMean, 0.065, 1e-12);
    assert.equal(r.quantile, 0.2);
  });

  it('dates avec moins de 2 × N titres ou N < 1 : sautées et comptées', () => {
    const four = { date: 'petit', items: panel[0].items.slice(0, 4) }; // floor(4 × 0,2) = 0
    const r = calcLongShort([four, panel[0]]);
    assert.equal(r.count, 1);
    assert.equal(r.skippedCount, 1);
    assert.equal(r.skipped[0].date, 'petit');
    assert.throws(() => calcLongShort(panel, { quantile: 0.8 }), RangeError);
    assert.throws(() => calcLongShort(panel, { quantile: 0 }), RangeError);
  });

  it('précision long/short : part de rendements > 0 en haut, < 0 en bas', () => {
    const r = longShortPrecision(panel);
    near(r.long[0], 1, 1e-12, 'haut : 0,05 et 0,01 positifs');
    near(r.short[0], 1, 1e-12, 'bas : −0,03 et −0,04 négatifs');
    const alpha = longShortPrecision(panel, { isAlpha: true }); // rendements relatifs à la moyenne 0,002
    near(alpha.long[0], 1, 1e-12);
    near(alpha.short[0], 1, 1e-12);
  });

  it('rendements par groupe : 5 groupes de 2 titres, triés par score décroissant', () => {
    const r = groupReturns(panel);
    near(r.groups.Group1[0], 0.03, 1e-12);
    near(r.groups.Group2[0], 0.015, 1e-12);
    near(r.groups.Group3[0], 0.005, 1e-12);
    near(r.groups.Group4[0], -0.005, 1e-12); // (-0.02 + 0.01) / 2
    near(r.groups.Group5[0], -0.035, 1e-12);
    near(r.longShort[0], 0.065, 1e-12);
    near(r.longAverage[0], 0.028, 1e-12);
    assert.deepEqual(Object.keys(r.groups), ['Group1', 'Group2', 'Group3', 'Group4', 'Group5']);
    // 13 titres : 13 // 5 = 2 titres par groupe, les 3 derniers sont ignorés (comportement Qlib)
    const thirteen = {
      date: 'd13',
      items: Array.from({ length: 13 }, (_, i) => ({ id: `T${i}`, pred: 13 - i, label: i === 12 ? 100 : 0.01 * i })),
    };
    const t = groupReturns([thirteen]);
    near(t.groups.Group5[0], 0.01 * 8.5, 1e-12);
    assert.equal(groupReturns([{ date: 'd', items: panel[0].items.slice(0, 3) }]).skippedCount, 1);
  });

  it('autocorrélation de rang : 1 pour un score inchangé, −1 pour un classement inversé, null à la première date', () => {
    const same = [cross('d1'), cross('d2'), cross('d3')];
    const a = predRankAutocorr(same);
    assert.equal(a.values[0], null);
    near(a.values[1], 1, 1e-12);
    near(a.values[2], 1, 1e-12);
    const reversed = [cross('d1'), { date: 'd2', items: pred.map((p, i) => ({ id: `S${i}`, pred: -p, label: label[i] })) }];
    near(predRankAutocorr(reversed).values[1], -1, 1e-12);
    assert.throws(() => predRankAutocorr(same, { lag: 0 }), RangeError);
  });

  it('turnover Qlib : 1 − recouvrement / N, nul pour un score inchangé, 1 si les groupes extrêmes changent', () => {
    const same = turnover([cross('d1'), cross('d2')]);
    assert.equal(same.top[0], null, 'première date sans score antérieur');
    near(same.top[1], 0, 1e-12);
    near(same.bottom[1], 0, 1e-12);
    const flipped = turnover([cross('d1'), { date: 'd2', items: pred.map((p, i) => ({ id: `S${i}`, pred: -p, label: label[i] })) }]);
    near(flipped.top[1], 1, 1e-12);
    near(flipped.bottom[1], 1, 1e-12);
    // un seul titre du haut remplacé sur deux : turnover 0,5
    const swap = {
      date: 'd2',
      items: pred.map((p, i) => ({ id: `S${i}`, pred: i === 1 ? -0.5 : i === 2 ? 0.85 : p, label: label[i] })),
    };
    const half = turnover([cross('d1'), swap]);
    near(half.top[1], 0.5, 1e-12);
  });

  it('analyzeFactor enchaîne toutes les mesures et reste sérialisable en JSON', () => {
    const report = analyzeFactor([cross('d1'), cross('d2')]);
    assert.deepEqual(Object.keys(report), ['ic', 'longShort', 'precision', 'groups', 'autocorr', 'turnover']);
    const json = JSON.parse(JSON.stringify(report));
    near(json.ic.ic[0], 0.840126, 1e-6);
    near(json.longShort.qlibLongShortMean, 0.0325, 1e-12);
  });

  it('rangs moyens des ex æquo et résultats déterministes sur un panel plus grand', () => {
    assert.deepEqual(averageRanks([10, 20, 20, 30]), [1, 2.5, 2.5, 4]);
    let s = 3;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
    const big = Array.from({ length: 20 }, (_, d) => ({
      date: `2024-02-${String(d + 1).padStart(2, '0')}`,
      items: Array.from({ length: 50 }, (_, i) => {
        const p = rnd();
        return { id: `K${i}`, pred: p, label: (rnd() - 0.5) * 0.05 + p * 0.02 };
      }),
    }));
    const r = analyzeFactor(big);
    assert.equal(r.ic.count, 20);
    assert.ok(r.ic.icMean > 0, 'un signal informatif donne un IC moyen positif');
    assert.ok(r.longShort.qlibLongShortMean > 0);
    assert.ok(r.groups.groupMeans.Group1 > r.groups.groupMeans.Group5);
    assert.equal(r.turnover.top[0], null);
    assert.ok(r.turnover.topMean > 0.5, 'scores indépendants d’un jour à l’autre : turnover élevé');
    assert.deepEqual(analyzeFactor(big), r);
  });
});
