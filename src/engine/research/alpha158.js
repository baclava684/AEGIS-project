/**
 * Bibliothèque de facteurs Alpha158 compatible Qlib (port JavaScript, zéro dépendance).
 *
 * Œuvre amont : Qlib (Microsoft), licence MIT, commit 8a16503.
 *   - `qlib/contrib/data/loader.py` (`Alpha158DL.get_feature_config`) : les chaînes d'expressions
 *     de `meta[NOM].expression` sont recopiées telles quelles ;
 *   - `qlib/data/ops.py` et `qlib/data/_libs/rolling.pyx` : sémantique des opérateurs glissants.
 * Avis de licence complet : THIRD_PARTY_NOTICES.md ; guide d'usage : docs/ALPHA158.md.
 *
 * Écarts assumés par rapport à Qlib (voir docs/ALPHA158.md) :
 *   1. Fenêtre complète exigée : un opérateur glissant de taille N renvoie NaN tant que N valeurs
 *      valides ne sont pas disponibles (Qlib utilise `min_periods=1` et renvoie des valeurs
 *      partielles sur fenêtre incomplète, ce qui injecte un biais de démarrage dans les facteurs).
 *      Une fenêtre contenant une valeur manquante (NaN) donne NaN.
 *   2. Variance nulle : `rollingRsquare` et `rollingCorr` renvoient NaN quand l'écart-type d'une
 *      série de la fenêtre est négligeable, avec une tolérance RELATIVE (écart-type <= 1e-12 × |moyenne|),
 *      là où Qlib dépend d'un 0/0 flottant dont le résultat varie avec l'arrondi.
 *   3. VWAP0 omis : les barres Méridien n'ont pas de champ `vwap` ; on calcule donc 157 facteurs
 *      (9 KBAR + 3 ratios de prix + 29 familles × fenêtres) au lieu de 158.
 *   4. Aucune valeur infinie : toute division par zéro (ex. `volume / Ref(volume, 1)` avec un volume
 *      nul la veille) donne NaN, jamais ±Infinity. Les prix <= 0 ou non finis et les volumes < 0 sont
 *      traités comme manquants (AGENTS.md : donnée inconnue = NaN/null, jamais 0).
 *
 * Convention : NaN = valeur manquante. Les séries d'entrée sont des tableaux ou Float64Array triés
 * par date croissante ; `null`/`undefined`/chaînes non numériques sont convertis en NaN.
 */

const EPS = 1e-12; // constante d'amortissement des dénominateurs, identique à Qlib
const REL_TOL = 1e-12; // tolérance relative de variance nulle (écart 2)
const DEFAULT_WINDOWS = Object.freeze([5, 10, 20, 30, 60]);

/** Convertit une valeur quelconque en nombre fini ou NaN (null n'est jamais 0). */
function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function toFloat64(series) {
  const out = new Float64Array(series.length);
  for (let i = 0; i < series.length; i += 1) out[i] = toNumber(series[i]);
  return out;
}

function assertWindow(n, minimum = 1) {
  if (!Number.isInteger(n) || n < minimum) {
    throw new RangeError(`Fenêtre invalide : entier >= ${minimum} attendu, reçu ${n}`);
  }
}

function nanArray(length) {
  return new Float64Array(length).fill(NaN);
}

/**
 * Parcourt les fenêtres glissantes pleines et sans NaN d'une série ; appelle `kernel(a, start)`
 * pour la fenêtre [start, start + n). Le compteur de NaN rend le test de validité O(1).
 */
function rollingKernel(series, n, kernel) {
  assertWindow(n);
  const a = toFloat64(series);
  const out = nanArray(a.length);
  let nanCount = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (Number.isNaN(a[i])) nanCount += 1;
    if (i >= n && Number.isNaN(a[i - n])) nanCount -= 1;
    if (i >= n - 1 && nanCount === 0) out[i] = kernel(a, i - n + 1);
  }
  return out;
}

/** Idem pour deux séries synchronisées (corrélation). */
function rollingKernel2(seriesA, seriesB, n, kernel) {
  assertWindow(n);
  const a = toFloat64(seriesA);
  const b = toFloat64(seriesB);
  const len = Math.min(a.length, b.length);
  const out = nanArray(len);
  let nanCount = 0;
  for (let i = 0; i < len; i += 1) {
    if (Number.isNaN(a[i]) || Number.isNaN(b[i])) nanCount += 1;
    if (i >= n && (Number.isNaN(a[i - n]) || Number.isNaN(b[i - n]))) nanCount -= 1;
    if (i >= n - 1 && nanCount === 0) out[i] = kernel(a, b, i - n + 1);
  }
  return out;
}

/** Somme des écarts quadratiques d'une fenêtre et sa moyenne. */
function windowMoments(a, start, n) {
  let sum = 0;
  for (let k = 0; k < n; k += 1) sum += a[start + k];
  const mean = sum / n;
  let ss = 0;
  for (let k = 0; k < n; k += 1) {
    const d = a[start + k] - mean;
    ss += d * d;
  }
  return { mean, ss };
}

/** Variance négligeable (tolérance relative à l'échelle de la fenêtre). */
function isDegenerate(ss, n, mean) {
  const scale = REL_TOL * Math.abs(mean);
  return !(ss > n * scale * scale);
}

// ---------------------------------------------------------------------------------------------
// Opérateurs glissants (équivalents des opérateurs de qlib/data/ops.py)
// ---------------------------------------------------------------------------------------------

/** Mean($x, N) — moyenne glissante. */
export function rollingMean(series, n) {
  return rollingKernel(series, n, (a, s) => {
    let sum = 0;
    for (let k = 0; k < n; k += 1) sum += a[s + k];
    return sum / n;
  });
}

/** Sum($x, N) — somme glissante. */
export function rollingSum(series, n) {
  return rollingKernel(series, n, (a, s) => {
    let sum = 0;
    for (let k = 0; k < n; k += 1) sum += a[s + k];
    return sum;
  });
}

/** Std($x, N) — écart-type d'échantillon (ddof = 1, comme pandas). NaN si N < 2. */
export function rollingStd(series, n) {
  assertWindow(n);
  if (n < 2) return nanArray(series.length);
  return rollingKernel(series, n, (a, s) => Math.sqrt(windowMoments(a, s, n).ss / (n - 1)));
}

/** Max($x, N) — maximum glissant. */
export function rollingMax(series, n) {
  return rollingKernel(series, n, (a, s) => {
    let m = a[s];
    for (let k = 1; k < n; k += 1) if (a[s + k] > m) m = a[s + k];
    return m;
  });
}

/** Min($x, N) — minimum glissant. */
export function rollingMin(series, n) {
  return rollingKernel(series, n, (a, s) => {
    let m = a[s];
    for (let k = 1; k < n; k += 1) if (a[s + k] < m) m = a[s + k];
    return m;
  });
}

/** Quantile($x, N, q) — quantile glissant, interpolation linéaire (position q × (N − 1)). */
export function rollingQuantile(series, n, q) {
  if (!(typeof q === 'number' && q >= 0 && q <= 1)) throw new RangeError(`Quantile invalide : ${q}`);
  const scratch = new Float64Array(n);
  return rollingKernel(series, n, (a, s) => {
    for (let k = 0; k < n; k += 1) scratch[k] = a[s + k];
    scratch.sort();
    const pos = q * (n - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, n - 1);
    return scratch[lo] + (pos - lo) * (scratch[hi] - scratch[lo]);
  });
}

/**
 * Rank($x, N) — rang percentile de la dernière valeur dans sa fenêtre, elle-même incluse, ex æquo en
 * rang moyen : (nb_inférieurs + (nb_égaux + 1) / 2) / N (pandas `rolling.rank(pct=True)`).
 */
export function rollingRank(series, n) {
  return rollingKernel(series, n, (a, s) => {
    const last = a[s + n - 1];
    let less = 0;
    let equal = 0;
    for (let k = 0; k < n; k += 1) {
      const v = a[s + k];
      if (v < last) less += 1;
      else if (v === last) equal += 1;
    }
    return (less + (equal + 1) / 2) / n;
  });
}

/** IdxMax($x, N) — position 1-based du maximum depuis la barre la plus ancienne (première occurrence). */
export function rollingIdxMax(series, n) {
  return rollingKernel(series, n, (a, s) => {
    let best = a[s];
    let idx = 0;
    for (let k = 1; k < n; k += 1) {
      if (a[s + k] > best) {
        best = a[s + k];
        idx = k;
      }
    }
    return idx + 1;
  });
}

/** IdxMin($x, N) — position 1-based du minimum depuis la barre la plus ancienne (première occurrence). */
export function rollingIdxMin(series, n) {
  return rollingKernel(series, n, (a, s) => {
    let best = a[s];
    let idx = 0;
    for (let k = 1; k < n; k += 1) {
      if (a[s + k] < best) {
        best = a[s + k];
        idx = k;
      }
    }
    return idx + 1;
  });
}

/** Régression MCO de y sur x = 1..N pour une fenêtre : pente, moyenne y, Syy, Sxy, Sxx. */
function olsWindow(a, s, n) {
  const xm = (n + 1) / 2;
  const sxx = (n * (n * n - 1)) / 12;
  const { mean, ss } = windowMoments(a, s, n);
  let sxy = 0;
  for (let k = 0; k < n; k += 1) sxy += (k + 1 - xm) * (a[s + k] - mean);
  return { xm, sxx, ym: mean, syy: ss, sxy, slope: sxy / sxx };
}

/** Slope($x, N) — pente MCO de la fenêtre (x = 1..N, dernière barre x = N). NaN si N < 2. */
export function rollingSlope(series, n) {
  assertWindow(n);
  if (n < 2) return nanArray(series.length);
  return rollingKernel(series, n, (a, s) => olsWindow(a, s, n).slope);
}

/** Rsquare($x, N) — R² de la régression MCO ; NaN si la fenêtre est (quasi) constante. */
export function rollingRsquare(series, n) {
  assertWindow(n);
  if (n < 2) return nanArray(series.length);
  return rollingKernel(series, n, (a, s) => {
    const { sxx, ym, syy, sxy } = olsWindow(a, s, n);
    if (isDegenerate(syy, n, ym)) return NaN;
    return (sxy * sxy) / (sxx * syy);
  });
}

/** Resi($x, N) — résidu de la dernière barre : y_N − ajustement MCO en x = N. NaN si N < 2. */
export function rollingResi(series, n) {
  assertWindow(n);
  if (n < 2) return nanArray(series.length);
  return rollingKernel(series, n, (a, s) => {
    const { xm, ym, slope } = olsWindow(a, s, n);
    return a[s + n - 1] - (ym + slope * (n - xm));
  });
}

/** Corr($x, $y, N) — corrélation de Pearson glissante ; NaN si l'une des séries est (quasi) constante. */
export function rollingCorr(seriesA, seriesB, n) {
  assertWindow(n);
  if (n < 2) return nanArray(Math.min(seriesA.length, seriesB.length));
  return rollingKernel2(seriesA, seriesB, n, (a, b, s) => {
    const ma = windowMoments(a, s, n);
    const mb = windowMoments(b, s, n);
    if (isDegenerate(ma.ss, n, ma.mean) || isDegenerate(mb.ss, n, mb.mean)) return NaN;
    let sab = 0;
    for (let k = 0; k < n; k += 1) sab += (a[s + k] - ma.mean) * (b[s + k] - mb.mean);
    const r = sab / Math.sqrt(ma.ss * mb.ss);
    return Math.max(-1, Math.min(1, r));
  });
}

/** Ref($x, d) — valeur d barres plus tôt (NaN pour les d premières barres). d = 0 : copie. */
export function ref(series, d) {
  if (!Number.isInteger(d) || d < 0) throw new RangeError(`Décalage invalide : ${d}`);
  const a = toFloat64(series);
  const out = nanArray(a.length);
  for (let i = d; i < a.length; i += 1) out[i] = a[i - d];
  return out;
}

/**
 * Corrélation de Pearson de deux vecteurs complets (même tolérance relative de variance nulle que
 * `rollingCorr`). NaN si moins de 2 points, une valeur non finie ou une série quasi constante.
 * Exportée pour `factorAnalytics.js`.
 */
export function pearsonCorrelation(xs, ys) {
  const n = xs.length;
  if (n < 2 || ys.length !== n) return NaN;
  const a = toFloat64(xs);
  const b = toFloat64(ys);
  for (let i = 0; i < n; i += 1) if (Number.isNaN(a[i]) || Number.isNaN(b[i])) return NaN;
  const ma = windowMoments(a, 0, n);
  const mb = windowMoments(b, 0, n);
  if (isDegenerate(ma.ss, n, ma.mean) || isDegenerate(mb.ss, n, mb.mean)) return NaN;
  let sab = 0;
  for (let k = 0; k < n; k += 1) sab += (a[k] - ma.mean) * (b[k] - mb.mean);
  return Math.max(-1, Math.min(1, sab / Math.sqrt(ma.ss * mb.ss)));
}

// ---------------------------------------------------------------------------------------------
// Opérations élément par élément (propagation de NaN, jamais d'infini)
// ---------------------------------------------------------------------------------------------

/** a / b ; NaN si l'un est manquant, si b = 0 ou si le résultat n'est pas fini. */
function divide(a, b) {
  const out = nanArray(a.length);
  for (let i = 0; i < a.length; i += 1) {
    if (Number.isNaN(a[i]) || Number.isNaN(b[i]) || b[i] === 0) continue;
    const r = a[i] / b[i];
    if (Number.isFinite(r)) out[i] = r;
  }
  return out;
}

function map1(a, fn) {
  const out = nanArray(a.length);
  for (let i = 0; i < a.length; i += 1) {
    if (Number.isNaN(a[i])) continue;
    const r = fn(a[i]);
    if (Number.isFinite(r)) out[i] = r;
  }
  return out;
}

function map2(a, b, fn) {
  const len = Math.min(a.length, b.length);
  const out = nanArray(len);
  for (let i = 0; i < len; i += 1) {
    if (Number.isNaN(a[i]) || Number.isNaN(b[i])) continue;
    const r = fn(a[i], b[i]);
    if (Number.isFinite(r)) out[i] = r;
  }
  return out;
}

/** Remplace tout ±Infinity résiduel par NaN (filet de sécurité de la colonne finale). */
function finiteOrNaNColumn(a) {
  for (let i = 0; i < a.length; i += 1) if (!Number.isFinite(a[i])) a[i] = NaN;
  return a;
}

// ---------------------------------------------------------------------------------------------
// Définition des facteurs
// ---------------------------------------------------------------------------------------------

const KBAR_NAMES = Object.freeze(['KMID', 'KLEN', 'KMID2', 'KUP', 'KUP2', 'KLOW', 'KLOW2', 'KSFT', 'KSFT2']);

/** Chaînes Qlib des 9 facteurs KBAR (loader.py, ordre identique à KBAR_NAMES). */
const KBAR_EXPRESSIONS = Object.freeze([
  '($close-$open)/$open',
  '($high-$low)/$open',
  '($close-$open)/($high-$low+1e-12)',
  '($high-Greater($open, $close))/$open',
  '($high-Greater($open, $close))/($high-$low+1e-12)',
  '(Less($open, $close)-$low)/$open',
  '(Less($open, $close)-$low)/($high-$low+1e-12)',
  '(2*$close-$high-$low)/$open',
  '(2*$close-$high-$low)/($high-$low+1e-12)',
]);

/**
 * Familles glissantes dans l'ordre exact de loader.py. `expression(d)` reproduit la chaîne Qlib ;
 * `compute(ctx, d)` renvoie la colonne. `ctx` contient les séries nettoyées et les intermédiaires
 * partagés entre fenêtres (calculés une seule fois).
 */
const ROLLING_FAMILIES = Object.freeze([
  { name: 'ROC', expression: (d) => `Ref($close, ${d})/$close`, compute: (c, d) => divide(ref(c.close, d), c.close) },
  { name: 'MA', expression: (d) => `Mean($close, ${d})/$close`, compute: (c, d) => divide(rollingMean(c.close, d), c.close) },
  { name: 'STD', expression: (d) => `Std($close, ${d})/$close`, compute: (c, d) => divide(rollingStd(c.close, d), c.close) },
  { name: 'BETA', expression: (d) => `Slope($close, ${d})/$close`, compute: (c, d) => divide(rollingSlope(c.close, d), c.close) },
  { name: 'RSQR', expression: (d) => `Rsquare($close, ${d})`, compute: (c, d) => rollingRsquare(c.close, d) },
  { name: 'RESI', expression: (d) => `Resi($close, ${d})/$close`, compute: (c, d) => divide(rollingResi(c.close, d), c.close) },
  { name: 'MAX', expression: (d) => `Max($high, ${d})/$close`, compute: (c, d) => divide(rollingMax(c.high, d), c.close) },
  { name: 'MIN', expression: (d) => `Min($low, ${d})/$close`, compute: (c, d) => divide(rollingMin(c.low, d), c.close) },
  { name: 'QTLU', expression: (d) => `Quantile($close, ${d}, 0.8)/$close`, compute: (c, d) => divide(rollingQuantile(c.close, d, 0.8), c.close) },
  { name: 'QTLD', expression: (d) => `Quantile($close, ${d}, 0.2)/$close`, compute: (c, d) => divide(rollingQuantile(c.close, d, 0.2), c.close) },
  { name: 'RANK', expression: (d) => `Rank($close, ${d})`, compute: (c, d) => rollingRank(c.close, d) },
  {
    name: 'RSV',
    expression: (d) => `($close-Min($low, ${d}))/(Max($high, ${d})-Min($low, ${d})+1e-12)`,
    compute: (c, d) => {
      const lo = rollingMin(c.low, d);
      const hi = rollingMax(c.high, d);
      return map2(map2(c.close, lo, (x, y) => x - y), map2(hi, lo, (x, y) => x - y + EPS), (x, y) => x / y);
    },
  },
  { name: 'IMAX', expression: (d) => `IdxMax($high, ${d})/${d}`, compute: (c, d) => map1(rollingIdxMax(c.high, d), (x) => x / d) },
  { name: 'IMIN', expression: (d) => `IdxMin($low, ${d})/${d}`, compute: (c, d) => map1(rollingIdxMin(c.low, d), (x) => x / d) },
  {
    name: 'IMXD',
    expression: (d) => `(IdxMax($high, ${d})-IdxMin($low, ${d}))/${d}`,
    compute: (c, d) => map2(rollingIdxMax(c.high, d), rollingIdxMin(c.low, d), (x, y) => (x - y) / d),
  },
  { name: 'CORR', expression: (d) => `Corr($close, Log($volume+1), ${d})`, compute: (c, d) => rollingCorr(c.close, c.logVolume1, d) },
  {
    name: 'CORD',
    expression: (d) => `Corr($close/Ref($close,1), Log($volume/Ref($volume, 1)+1), ${d})`,
    compute: (c, d) => rollingCorr(c.closeRatio, c.logVolumeRatio1, d),
  },
  { name: 'CNTP', expression: (d) => `Mean($close>Ref($close, 1), ${d})`, compute: (c, d) => rollingMean(c.up, d) },
  { name: 'CNTN', expression: (d) => `Mean($close<Ref($close, 1), ${d})`, compute: (c, d) => rollingMean(c.down, d) },
  {
    name: 'CNTD',
    expression: (d) => `Mean($close>Ref($close, 1), ${d})-Mean($close<Ref($close, 1), ${d})`,
    compute: (c, d) => map2(rollingMean(c.up, d), rollingMean(c.down, d), (x, y) => x - y),
  },
  {
    name: 'SUMP',
    expression: (d) => `Sum(Greater($close-Ref($close, 1), 0), ${d})/(Sum(Abs($close-Ref($close, 1)), ${d})+1e-12)`,
    compute: (c, d) => sumRatio(c.gain, c.absChange, d),
  },
  {
    name: 'SUMN',
    expression: (d) => `Sum(Greater(Ref($close, 1)-$close, 0), ${d})/(Sum(Abs($close-Ref($close, 1)), ${d})+1e-12)`,
    compute: (c, d) => sumRatio(c.loss, c.absChange, d),
  },
  {
    name: 'SUMD',
    expression: (d) => `(Sum(Greater($close-Ref($close, 1), 0), ${d})-Sum(Greater(Ref($close, 1)-$close, 0), ${d}))/(Sum(Abs($close-Ref($close, 1)), ${d})+1e-12)`,
    compute: (c, d) => sumDiffRatio(c.gain, c.loss, c.absChange, d),
  },
  { name: 'VMA', expression: (d) => `Mean($volume, ${d})/($volume+1e-12)`, compute: (c, d) => map2(rollingMean(c.volume, d), c.volume, (m, v) => m / (v + EPS)) },
  { name: 'VSTD', expression: (d) => `Std($volume, ${d})/($volume+1e-12)`, compute: (c, d) => map2(rollingStd(c.volume, d), c.volume, (s, v) => s / (v + EPS)) },
  {
    name: 'WVMA',
    expression: (d) => `Std(Abs($close/Ref($close, 1)-1)*$volume, ${d})/(Mean(Abs($close/Ref($close, 1)-1)*$volume, ${d})+1e-12)`,
    compute: (c, d) => map2(rollingStd(c.weightedMove, d), rollingMean(c.weightedMove, d), (s, m) => s / (m + EPS)),
  },
  {
    name: 'VSUMP',
    expression: (d) => `Sum(Greater($volume-Ref($volume, 1), 0), ${d})/(Sum(Abs($volume-Ref($volume, 1)), ${d})+1e-12)`,
    compute: (c, d) => sumRatio(c.volGain, c.volAbsChange, d),
  },
  {
    name: 'VSUMN',
    expression: (d) => `Sum(Greater(Ref($volume, 1)-$volume, 0), ${d})/(Sum(Abs($volume-Ref($volume, 1)), ${d})+1e-12)`,
    compute: (c, d) => sumRatio(c.volLoss, c.volAbsChange, d),
  },
  {
    name: 'VSUMD',
    expression: (d) => `(Sum(Greater($volume-Ref($volume, 1), 0), ${d})-Sum(Greater(Ref($volume, 1)-$volume, 0), ${d}))/(Sum(Abs($volume-Ref($volume, 1)), ${d})+1e-12)`,
    compute: (c, d) => sumDiffRatio(c.volGain, c.volLoss, c.volAbsChange, d),
  },
]);

function sumRatio(numerator, absChange, d) {
  return map2(rollingSum(numerator, d), rollingSum(absChange, d), (s, a) => s / (a + EPS));
}

function sumDiffRatio(gain, loss, absChange, d) {
  const g = rollingSum(gain, d);
  const l = rollingSum(loss, d);
  const a = rollingSum(absChange, d);
  const out = nanArray(g.length);
  for (let i = 0; i < out.length; i += 1) {
    if (Number.isNaN(g[i]) || Number.isNaN(l[i]) || Number.isNaN(a[i])) continue;
    const r = (g[i] - l[i]) / (a[i] + EPS);
    if (Number.isFinite(r)) out[i] = r;
  }
  return out;
}

/** Noms et familles dans l'ordre de `computeAlpha158` (utile à l'UI et aux tests). */
export const ALPHA158_FAMILIES = Object.freeze([
  ...KBAR_NAMES,
  'OPEN0',
  'HIGH0',
  'LOW0',
  ...ROLLING_FAMILIES.map((f) => f.name),
]);

/** Nombre de facteurs produits pour un nombre de fenêtres donné (9 + 3 + 29 × fenêtres). */
export function alpha158FeatureCount(windowCount = DEFAULT_WINDOWS.length) {
  return KBAR_NAMES.length + 3 + ROLLING_FAMILIES.length * windowCount;
}

/** Prix valide : fini et strictement positif, sinon NaN (un prix <= 0 rend les ratios inconnus). */
function cleanPrice(value) {
  const n = toNumber(value);
  return n > 0 ? n : NaN;
}

/** Volume valide : fini et >= 0, sinon NaN. */
function cleanVolume(value) {
  const n = toNumber(value);
  return n >= 0 ? n : NaN;
}

/** Construit le contexte partagé (séries nettoyées et intermédiaires indépendants de la fenêtre). */
function buildContext(bars) {
  const len = bars.length;
  const open = new Float64Array(len);
  const high = new Float64Array(len);
  const low = new Float64Array(len);
  const close = new Float64Array(len);
  const volume = new Float64Array(len);
  for (let i = 0; i < len; i += 1) {
    const bar = bars[i] || {};
    open[i] = cleanPrice(bar.open);
    high[i] = cleanPrice(bar.high);
    low[i] = cleanPrice(bar.low);
    close[i] = cleanPrice(bar.close);
    volume[i] = cleanVolume(bar.volume);
  }
  const prevClose = ref(close, 1);
  const prevVolume = ref(volume, 1);
  const closeRatio = divide(close, prevClose);
  return {
    open,
    high,
    low,
    close,
    volume,
    logVolume1: map1(volume, (v) => Math.log(v + 1)),
    closeRatio,
    logVolumeRatio1: map1(divide(volume, prevVolume), (r) => Math.log(r + 1)),
    up: map2(close, prevClose, (c, p) => (c > p ? 1 : 0)),
    down: map2(close, prevClose, (c, p) => (c < p ? 1 : 0)),
    gain: map2(close, prevClose, (c, p) => Math.max(c - p, 0)),
    loss: map2(prevClose, close, (p, c) => Math.max(p - c, 0)),
    absChange: map2(close, prevClose, (c, p) => Math.abs(c - p)),
    volGain: map2(volume, prevVolume, (v, p) => Math.max(v - p, 0)),
    volLoss: map2(prevVolume, volume, (p, v) => Math.max(p - v, 0)),
    volAbsChange: map2(volume, prevVolume, (v, p) => Math.abs(v - p)),
    weightedMove: map2(closeRatio, volume, (r, v) => Math.abs(r - 1) * v),
  };
}

/**
 * Calcule les facteurs Alpha158 (sans VWAP0) pour une série de barres journalières.
 *
 * @param {Array<{date?:string, open:number, high:number, low:number, close:number, volume:number}>} bars
 *   barres triées par date croissante (non vérifié : l'ordre est la responsabilité de l'appelant).
 * @param {{windows?: number[]}} [options] fenêtres glissantes (entiers >= 2), défaut [5, 10, 20, 30, 60].
 * @returns {{names: string[], columns: Record<string, Float64Array>, meta: Record<string, {family:string, window:number|null, expression:string}>, dates: Array<string|null>, length: number}}
 */
export function computeAlpha158(bars, options = {}) {
  if (!Array.isArray(bars)) throw new TypeError('computeAlpha158 : `bars` doit être un tableau de barres');
  const windows = options.windows ?? DEFAULT_WINDOWS;
  if (!Array.isArray(windows) || windows.length === 0) throw new RangeError('`windows` doit être un tableau non vide');
  const seen = new Set();
  for (const w of windows) {
    assertWindow(w, 2);
    if (seen.has(w)) throw new RangeError(`Fenêtre dupliquée : ${w}`);
    seen.add(w);
  }

  const ctx = buildContext(bars);
  const names = [];
  const columns = {};
  const meta = {};
  const add = (name, family, window, expression, column) => {
    names.push(name);
    columns[name] = finiteOrNaNColumn(column);
    meta[name] = { family, window, expression };
  };

  // KBAR : barre seule, pas de fenêtre. Greater/Less = max/min élément par élément.
  const { open, high, low, close } = ctx;
  const range = map2(high, low, (h, l) => h - l);
  const rangeEps = map1(range, (r) => r + EPS);
  const bodyTop = map2(open, close, (o, c) => Math.max(o, c));
  const bodyBottom = map2(open, close, (o, c) => Math.min(o, c));
  const body = map2(close, open, (c, o) => c - o);
  const upperShadow = map2(high, bodyTop, (h, t) => h - t);
  const lowerShadow = map2(bodyBottom, low, (b, l) => b - l);
  const shift = map2(map1(close, (c) => 2 * c), map2(high, low, (h, l) => h + l), (a, b) => a - b);
  const kbar = [
    divide(body, open),
    divide(range, open),
    divide(body, rangeEps),
    divide(upperShadow, open),
    divide(upperShadow, rangeEps),
    divide(lowerShadow, open),
    divide(lowerShadow, rangeEps),
    divide(shift, open),
    divide(shift, rangeEps),
  ];
  KBAR_NAMES.forEach((name, i) => add(name, 'KBAR', null, KBAR_EXPRESSIONS[i], kbar[i]));

  // Ratios de prix à d = 0 (VWAP0 omis : pas de champ vwap dans les barres Méridien).
  add('OPEN0', 'PRICE', 0, '$open/$close', divide(open, close));
  add('HIGH0', 'PRICE', 0, '$high/$close', divide(high, close));
  add('LOW0', 'PRICE', 0, '$low/$close', divide(low, close));

  for (const family of ROLLING_FAMILIES) {
    for (const d of windows) {
      add(`${family.name}${d}`, family.name, d, family.expression(d), family.compute(ctx, d));
    }
  }

  return {
    names,
    columns,
    meta,
    dates: bars.map((bar) => (bar && typeof bar.date === 'string' ? bar.date : null)),
    length: bars.length,
  };
}
