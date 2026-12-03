/**
 * Algèbre linéaire et fonctions spéciales pour la bibliothèque quantique.
 *
 * Auteur original Méridien ; les conventions de portage suivent les besoins
 * des modules prédés de Vibe-Trading (**MIT**, `agent/src/quantlib/*`) qui
 * utilisent numpy/scipy : systèmes linéaires, inverses, et lois de
 * référence (chi², F, normale) pour les tests de significativité sans
 * dépendance externe.
 *
 * Conventions :
 * - une « matrice » est un tableau de lignes (tableaux de nombres) ;
 * - les fonctions de loi renvoient la valeur *complémentaire* (queue
 *   supérieure) quand le nom se termine par `Sf` — c'est la p-value des
 *   tests statistiques.
 */

/** Résolution de A x = b par élimination de Gauss avec pivot partiel. */
export function solveLinearSystem(matrix, vector) {
  const n = matrix.length;
  if (!n || matrix.some((row) => row.length !== n) || vector.length !== n) {
    throw new RangeError('solveLinearSystem attend une matrice carrée et un vecteur de même taille');
  }
  const augmented = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-14) {
      throw new RangeError('système linéaire singulier');
    }
    if (pivot !== column) [augmented[pivot], augmented[column]] = [augmented[column], augmented[pivot]];
    for (let row = column + 1; row < n; row += 1) {
      const factor = augmented[row][column] / augmented[column][column];
      if (factor === 0) continue;
      for (let col = column; col <= n; col += 1) augmented[row][col] -= factor * augmented[column][col];
    }
  }
  const solution = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = augmented[row][n];
    for (let col = row + 1; col < n; col += 1) sum -= augmented[row][col] * solution[col];
    solution[row] = sum / augmented[row][row];
  }
  return solution;
}

/** Produit matrice × vecteur. */
export function matVec(matrix, vector) {
  return matrix.map((row) => row.reduce((sum, value, index) => sum + value * vector[index], 0));
}

/** Produit matriciel. */
export function matMul(left, right) {
  const rows = left.length;
  const cols = right[0].length;
  const inner = right.length;
  const result = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) {
    for (let k = 0; k < inner; k += 1) {
      const value = left[i][k];
      if (value === 0) continue;
      for (let j = 0; j < cols; j += 1) result[i][j] += value * right[k][j];
    }
  }
  return result;
}

/** Transposée. */
export function transpose(matrix) {
  return matrix[0].map((_, column) => matrix.map((row) => row[column]));
}

/** Inverse par élimination (colonne identity augmentée). */
export function inverse(matrix) {
  const n = matrix.length;
  const augmented = matrix.map((row, index) => [
    ...row,
    ...Array.from({ length: n }, (_, column) => (column === index ? 1 : 0)),
  ]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-14) throw new RangeError('matrice singulière');
    [augmented[pivot], augmented[column]] = [augmented[column], augmented[pivot]];
    const divisor = augmented[column][column];
    for (let col = column; col < 2 * n; col += 1) augmented[column][col] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (factor === 0) continue;
      for (let col = column; col < 2 * n; col += 1) augmented[row][col] -= factor * augmented[column][col];
    }
  }
  return augmented.map((row) => row.slice(n));
}

/** Résolution des moindres carrés OLS : y = X b (X inclut la constante). */
export function ols(endog, exog) {
  const n = exog.length;
  const k = exog[0].length;
  if (endog.length !== n) throw new RangeError('endog et exog ont des longueurs différentes');
  const xt = transpose(exog);
  const xtx = matMul(xt, exog);
  const xty = matVec(xt, endog);
  const coefficients = solveLinearSystem(xtx, xty);
  const fitted = matVec(exog, coefficients);
  const residuals = endog.map((value, index) => value - fitted[index]);
  const sse = residuals.reduce((sum, value) => sum + value * value, 0);
  const yMean = endog.reduce((sum, value) => sum + value, 0) / n;
  const sst = endog.reduce((sum, value) => sum + (value - yMean) ** 2, 0);
  return {
    coefficients,
    fitted,
    residuals,
    r2: sst > 0 ? 1 - sse / sst : 0,
    sigma2: n > k ? sse / (n - k) : sse / Math.max(n, 1),
    df_resid: Math.max(n - k, 0),
  };
}

// ---------------------------------------------------------------------------
// Fonctions spéciales : gamma, chi², F, normale — portées des approximations
// classiques (Numerical Recipes / Cody) pour remplacer scipy.stats.
// ---------------------------------------------------------------------------

function logGamma(x) {
  // Lanczos (g=7, n=9).
  const coefficients = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = coefficients[0];
  const t = x + 7.5;
  for (let i = 1; i < coefficients.length; i += 1) a += coefficients[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Régularisée inférieure P(a, x) de l'incomplète gamma. */
function gammaSeries(a, x) {
  // P(a, x) par série (x < a+1).
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 0; n < 500; n += 1) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function gammaContinued(a, x) {
  // Q(a, x) par fraction continue (x ≥ a+1) — la forme NR `gcf`.
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 500; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

/** Gamma incomplète régularisée inférieure P(a, x). */
function gammaP(a, x) {
  if (x < 0 || a <= 0) return NaN;
  if (x === 0) return 0;
  if (x < a + 1) return gammaSeries(a, x);
  return 1 - gammaContinued(a, x);
}

/** Gamma incomplète régularisée supérieure Q(a, x) — précise en queue. */
function gammaQ(a, x) {
  if (x < 0 || a <= 0) return NaN;
  if (x === 0) return 1;
  if (x < a + 1) return 1 - gammaSeries(a, x);
  return gammaContinued(a, x);
}

/** Fonction gamma complète. */
export function gammaFn(a) {
  return Math.exp(logGamma(a));
}

/** Fonction de répartition chi² (inférieure). */
export function chi2Cdf(x, df) {
  if (!(df > 0)) return NaN;
  if (x <= 0) return 0;
  return gammaP(df / 2, x / 2);
}

/** Fonction de survie chi² (queue supérieure) — la p-value des tests chi². */
export function chi2Sf(x, df) {
  if (!(df > 0)) return NaN;
  if (x <= 0) return 1;
  return gammaQ(df / 2, x / 2);
}

function betacf(a, b, x) {
  const tiny = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 500; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}

function betaI(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (front * betacf(a, b, x)) / a;
  return 1 - (front * betacf(b, a, 1 - x)) / b;
}

/** Fonction de répartition F (inférieure). */
export function fCdf(x, d1, d2) {
  if (!(d1 > 0 && d2 > 0)) return NaN;
  if (x <= 0) return 0;
  return betaI(d1 / 2, d2 / 2, (d1 * x) / (d1 * x + d2));
}

/** Fonction de survie F (queue supérieure) — la p-value du test F. */
export function fSf(x, d1, d2) {
  return 1 - fCdf(x, d1, d2);
}

/** Densité standard normale. */
export function normalPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/** Fonction de répartition normale standard — exacte via la gamma complémentaire. */
export function normalCdf(x) {
  // Φ(x) = ½·Q(½, x²/2) pour x ≤ 0, 1 − ½·Q(½, x²/2) pour x > 0
  // (erfc(z) = Q(½, z²)), précision machine grâce à gammaQ — là où
  // l'approximation A&S 7.1.26 plafonne à ~1,5e-7 (insuffisant pour
  // l'inverse de la loi normale et les p-values de queue).
  if (Number.isNaN(x)) return NaN;
  if (x === Infinity) return 1;
  if (x === -Infinity) return 0;
  const upper = gammaQ(0.5, (x * x) / 2);
  return x < 0 ? 0.5 * upper : 1 - 0.5 * upper;
}

/** Répartition de la loi t de Student. */
export function studentTCdf(t, df) {
  if (!(df > 0)) return NaN;
  const x = df / (df + t * t);
  const tail = 0.5 * betaI(df / 2, 0.5, x);
  return t >= 0 ? 1 - tail : tail;
}
