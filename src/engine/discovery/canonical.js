/**
 * Primitives de reproductibilité du moteur de découverte.
 *
 * Toute configuration, définition de variable ou expérience reçoit une
 * empreinte SHA-256 calculée sur une représentation JSON canonique (clés
 * triées, nombres non finis refusés). Deux exécutions avec les mêmes données
 * et la même graine produisent les mêmes identifiants et les mêmes tirages.
 *
 * @module engine/discovery/canonical
 */

import crypto from 'node:crypto';
import { hashSeed, mulberry32 } from '../statistics.js';

/** Sérialisation JSON déterministe : les clés d'objets sont triées. */
export function canonicalize(value, { allowUndefined = false } = {}) {
  const seen = new WeakSet();
  const normalize = (input) => {
    if (input === null) return null;
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) throw new TypeError('Un nombre non fini ne peut pas être canonicalisé.');
      return Object.is(input, -0) ? 0 : input;
    }
    if (typeof input === 'string' || typeof input === 'boolean') return input;
    if (typeof input === 'bigint') return input.toString();
    if (typeof input === 'undefined') {
      if (allowUndefined) return undefined;
      throw new TypeError('Une valeur undefined ne peut pas être canonicalisée.');
    }
    if (typeof input === 'function' || typeof input === 'symbol') {
      throw new TypeError(`Type non sérialisable : ${typeof input}`);
    }
    if (input instanceof Date) return input.toISOString();
    if (Array.isArray(input)) return input.map(normalize);
    if (typeof input === 'object') {
      if (seen.has(input)) throw new TypeError('Cycle détecté dans la valeur canonique.');
      seen.add(input);
      const output = {};
      for (const key of Object.keys(input).sort()) {
        const normalized = normalize(input[key]);
        if (normalized !== undefined) output[key] = normalized;
      }
      seen.delete(input);
      return output;
    }
    throw new TypeError(`Type non sérialisable : ${typeof input}`);
  };
  return JSON.stringify(normalize(value));
}

/** Empreinte SHA-256 hexadécimale d'une chaîne ou d'une valeur canonique. */
export function sha256(value) {
  const text = typeof value === 'string' ? value : canonicalize(value);
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Identifiant stable préfixé, lisible et court (96 bits d'entropie). */
export function stableId(prefix, value) {
  if (!/^[a-z][a-z0-9_-]*$/i.test(prefix)) throw new TypeError('Préfixe d’identifiant invalide.');
  return `${prefix}_${sha256(value).slice(0, 24)}`;
}

/** Générateur uniforme déterministe à partir d'une graine nombre ou texte. */
export function seededRandom(seed) {
  const numeric = typeof seed === 'number' && Number.isFinite(seed)
    ? seed >>> 0
    : hashSeed(String(seed));
  return mulberry32(numeric);
}

/** Normale standard par Box–Muller, sans état caché (reproductible). */
export function normalFromRandom(random) {
  const u1 = Math.max(random(), Number.EPSILON);
  const u2 = random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Moyenne arithmétique, ou null si vide. */
export function mean(values) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((sum, value) => sum + value, 0) / clean.length : null;
}

/** Écart-type d'échantillon (ddof=1) ou de population (ddof=0). */
export function standardDeviation(values, { ddof = 1 } = {}) {
  const clean = values.filter(Number.isFinite);
  if (clean.length <= ddof) return null;
  const avg = mean(clean);
  return Math.sqrt(clean.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (clean.length - ddof));
}

/** Quantile empirique par interpolation linéaire (p dans [0,1]). */
export function quantile(values, probability) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  if (clean.length === 1) return clean[0];
  const position = (clean.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return clean[lower];
  return clean[lower] + (clean[upper] - clean[lower]) * (position - lower);
}

/** Médiane. */
export function median(values) {
  return quantile(values, 0.5);
}

/** Rangs moyens (1..n), ex æquo traités par leur rang moyen. */
export function averageRanks(values) {
  // Tri d'indices : pas d'objet intermédiaire par valeur (appelé des dizaines
  // de milliers de fois lors du criblage cross-sectionnel).
  const order = Array.from({ length: values.length }, (_, index) => index);
  order.sort((left, right) => values[left] - values[right] || left - right);
  const ranks = new Array(values.length);
  let cursor = 0;
  while (cursor < order.length) {
    let end = cursor + 1;
    while (end < order.length && values[order[end]] === values[order[cursor]]) end += 1;
    const rank = (cursor + 1 + end) / 2;
    for (let position = cursor; position < end; position += 1) ranks[order[position]] = rank;
    cursor = end;
  }
  return ranks;
}

/** Corrélation de Pearson sur paires finies. */
export function pearson(left, right) {
  if (left.length !== right.length) throw new RangeError('Les séries appariées doivent avoir la même longueur.');
  const pairs = left.map((value, index) => [value, right[index]])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (pairs.length < 3) return null;
  const xs = pairs.map(([a]) => a);
  const ys = pairs.map(([, b]) => b);
  const mx = mean(xs);
  const my = mean(ys);
  let numerator = 0;
  let sx = 0;
  let sy = 0;
  for (let index = 0; index < pairs.length; index += 1) {
    const dx = xs[index] - mx;
    const dy = ys[index] - my;
    numerator += dx * dy;
    sx += dx * dx;
    sy += dy * dy;
  }
  return sx > 0 && sy > 0 ? numerator / Math.sqrt(sx * sy) : null;
}

/** Corrélation de Spearman (Pearson des rangs moyens). */
export function spearman(left, right) {
  if (left.length !== right.length) throw new RangeError('Les séries appariées doivent avoir la même longueur.');
  const pairs = left.map((value, index) => [value, right[index]])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (pairs.length < 3) return null;
  return pearson(averageRanks(pairs.map(([a]) => a)), averageRanks(pairs.map(([, b]) => b)));
}

/** Mélange de Fisher–Yates déterministe (copie, ne mute pas l'entrée). */
export function shuffle(values, random) {
  const result = values.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/** Échantillonnage sans remise. */
export function sampleWithoutReplacement(values, count, random) {
  return shuffle(values, random).slice(0, Math.max(0, Math.min(count, values.length)));
}

/** Clamp numérique. */
export function clamp(value, lower, upper) {
  return Math.min(upper, Math.max(lower, value));
}

/** Somme de Kahan (réduit la dérive flottante sur les longues séries). */
export function kahanSum(values) {
  let sum = 0;
  let compensation = 0;
  for (const value of values) {
    const adjusted = value - compensation;
    const next = sum + adjusted;
    compensation = (next - sum) - adjusted;
    sum = next;
  }
  return sum;
}
