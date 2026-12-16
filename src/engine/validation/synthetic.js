/**
 * Moteur de validation — générateurs de marchés synthétiques (DGP).
 *
 * Un banc unique ne prouve rien : un modèle peut gagner sur un processus
 * générateur et perdre sur un autre. Ce module fournit plusieurs familles de
 * DGP volontairement différentes, toutes déterministes (graine explicite) :
 *
 * - `regimeSwitchingMarket` — régimes de volatilité persistants non annoncés,
 *   chocs de Student-t, structure à facteur marché + secteur + idiosyncratique.
 *   C'est le DGP historique du banc Méridien (reproduit à l'identique).
 * - `garchMarket` — volatilité GARCH(1,1) : grappes de volatilité et retour
 *   vers la moyenne, sans régime discret.
 * - `jumpDiffusionMarket` — diffusion avec sauts (Merton) : chocs rares et
 *   forts que la volatilité seule ne capture pas.
 *
 * Aucun de ces marchés n'est un marché réel : ils servent à mesurer le
 * comportement d'un estimateur sous des hypothèses connues, jamais à prédire
 * une performance financière.
 *
 * @module engine/validation/synthetic
 */

import { clamp, mulberry32, studentTQuantile } from '../statistics.js';

const DAY_MS = 86400000;

/** Début et longueur du marché synthétique historique (partagés avec les régimes). */
export const SYNTHETIC_START = Date.parse('2020-01-02T00:00:00Z');
export const SYNTHETIC_DAYS = 1500;

/**
 * Student-t standardisée (variance 1) par transformée inverse.
 * @param {() => number} random
 * @param {number} degreesOfFreedom
 * @returns {number}
 */
export function standardizedStudentT(random, degreesOfFreedom) {
  const probability = clamp(random(), 1e-6, 1 - 1e-6);
  const raw = studentTQuantile(probability, degreesOfFreedom);
  return raw / Math.sqrt(degreesOfFreedom / (degreesOfFreedom - 2));
}

/**
 * Tirage normal standard par Box-Muller (déterministe via le PRNG fourni).
 * @param {() => number} random
 * @returns {number}
 */
export function standardNormal(random) {
  const u1 = clamp(random(), 1e-12, 1);
  const u2 = random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Régime de volatilité d'une date sur le marché à régimes.
 * @param {string} dateIso
 * @param {number} [days=SYNTHETIC_DAYS]
 * @returns {'calme'|'modere'|'stress'}
 */
export function regimeOf(dateIso, days = SYNTHETIC_DAYS) {
  const dayIndex = Math.floor((Date.parse(`${dateIso}T00:00:00Z`) - SYNTHETIC_START) / DAY_MS);
  if (dayIndex < days * 0.4) return 'calme';
  if (dayIndex < days * 0.7) return 'modere';
  return 'stress';
}

/**
 * Marché synthétique à trois régimes de volatilité persistants.
 *
 * Reproduction exacte du DGP historique du banc (`scripts/benchmark-algorithm.js`) :
 * l'ordre des tirages du PRNG est identique, donc les prix sont identiques
 * bit à bit pour une même graine.
 *
 * @param {Object} [options]
 * @param {number} [options.seed=20261202]
 * @param {number} [options.assets=6]
 * @param {number} [options.days=SYNTHETIC_DAYS]
 * @returns {{tickers: string[], sectors: Object<string,string>, rowsByTicker: Map<string, Object[]>, meta: Object}}
 */
export function regimeSwitchingMarket({ seed = 20261202, assets = 6, days = SYNTHETIC_DAYS } = {}) {
  const random = mulberry32(seed);
  const tickers = Array.from({ length: assets }, (_, index) => `SYN${index + 1}`);
  const sectorOf = (index) => `Secteur${Math.floor(index / 2)}`;
  const sectors = Object.fromEntries(tickers.map((ticker, index) => [ticker, sectorOf(index)]));
  const marketShock = [];
  const sectorShocks = new Map();
  for (let index = 0; index < 20; index += 1) sectorShocks.set(`Secteur${index}`, []);
  // Trois régimes de volatilité persistants, sans annonce : le modèle ne les
  // connaît pas. Le choc marché de chaque séance est `volatilityPath[dayIndex]`
  // (volatilité du régime en cours) × Student-t standardisé — la volatilité
  // conditionnelle du régime est donc réellement injectée dans les prix.
  const volatilityPath = Array.from({ length: days }, (_, index) => {
    if (index < days * 0.4) return 0.010;
    if (index < days * 0.7) return 0.016;
    return 0.024;
  });
  const rowsByTicker = new Map(tickers.map((ticker) => [ticker, []]));
  const prices = new Map(tickers.map((ticker) => [ticker, 100 + random() * 40]));
  // Hétérogénéité volontaire : bêta, chargement sectoriel et risque spécifique
  // différents, sinon la parité de risque serait indiscernable d'une équipondération.
  const profiles = Object.fromEntries(tickers.map((ticker, index) => [ticker, {
    beta: 0.55 + 0.15 * index,
    sectorLoad: 0.20 + 0.06 * (index % 3),
    idiosyncraticVol: 0.005 + 0.0015 * (index % 4),
    drift: 0.00012 + 0.00004 * index,
  }]));
  const start = SYNTHETIC_START;
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const date = new Date(start + dayIndex * DAY_MS);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const iso = date.toISOString().slice(0, 10);
    marketShock.push(volatilityPath[dayIndex] * standardizedStudentT(random, 5));
    for (const key of sectorShocks.keys()) sectorShocks.get(key).push(0.008 * standardizedStudentT(random, 4));
    tickers.forEach((ticker) => {
      const sector = sectors[ticker];
      const profile = profiles[ticker];
      const idiosyncratic = profile.idiosyncraticVol * standardizedStudentT(random, 5);
      const dailyReturn = profile.drift + profile.beta * marketShock.at(-1) +
        profile.sectorLoad * sectorShocks.get(sector).at(-1) + idiosyncratic;
      prices.set(ticker, prices.get(ticker) * Math.exp(dailyReturn));
      rowsByTicker.get(ticker).push({
        ticker,
        date: iso,
        close: Number(prices.get(ticker).toFixed(4)),
        source: 'synthetic:benchmark',
        close_verified_at: `${iso}T19:00:00Z`,
        close_verification: 'Benchmark synthétique',
      });
    });
  }
  return {
    tickers,
    sectors,
    rowsByTicker,
    meta: { family: 'regime_switching', seed, assets, days, regimes: ['calme', 'modere', 'stress'] },
  };
}

/**
 * Marché synthétique GARCH(1,1) : σ²ₜ = ω + α·r²ₜ₋₁ + β·σ²ₜ₋₁.
 *
 * Différence structurale avec le DGP à régimes : la volatilité varie en
 * continu, revient vers sa moyenne et se regroupe en grappes courtes. Un
 * estimateur qui gagne sur les régimes discrets peut perdre ici.
 *
 * @param {Object} [options]
 * @param {number} [options.seed=20261202]
 * @param {number} [options.assets=6]
 * @param {number} [options.days=SYNTHETIC_DAYS]
 * @param {number} [options.omega=2.0e-6]  Variance inconditionnelle ≈ 2 %/jour.
 * @param {number} [options.alpha=0.08]
 * @param {number} [options.beta=0.90]
 * @param {number} [options.leverage=0]    Effet de levier (terme r<0), 0 = symétrique.
 * @returns {{tickers: string[], sectors: Object<string,string>, rowsByTicker: Map<string, Object[]>, meta: Object}}
 */
export function garchMarket({
  seed = 20261202, assets = 6, days = SYNTHETIC_DAYS,
  omega = 2.0e-6, alpha = 0.08, beta = 0.90, leverage = 0,
} = {}) {
  const random = mulberry32(seed);
  const tickers = Array.from({ length: assets }, (_, index) => `SYN${index + 1}`);
  const sectorOf = (index) => `Secteur${Math.floor(index / 2)}`;
  const sectors = Object.fromEntries(tickers.map((ticker, index) => [ticker, sectorOf(index)]));
  const rowsByTicker = new Map(tickers.map((ticker) => [ticker, []]));
  const prices = new Map(tickers.map((ticker) => [ticker, 100 + random() * 40]));
  const unconditional = omega / Math.max(1e-9, 1 - alpha - beta);
  // Un facteur marché GARCH commun + un terme idiosyncratique GARCH par titre.
  const market = { variance: unconditional, lastReturn: 0 };
  const profiles = Object.fromEntries(tickers.map((ticker, index) => [ticker, {
    beta: 0.55 + 0.15 * index,
    sectorLoad: 0.20 + 0.06 * (index % 3),
    idiosyncraticScale: 0.45 + 0.08 * (index % 4),
    drift: 0.00012 + 0.00004 * index,
    variance: unconditional,
    lastReturn: 0,
  }]));
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const date = new Date(SYNTHETIC_START + dayIndex * DAY_MS);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const iso = date.toISOString().slice(0, 10);
    const marketReturn = Math.sqrt(market.variance) * standardNormal(random);
    market.variance = omega + alpha * marketReturn * marketReturn + beta * market.variance
      + leverage * market.lastReturn * market.lastReturn * (market.lastReturn < 0 ? 1 : 0);
    market.lastReturn = marketReturn;
    tickers.forEach((ticker) => {
      const profile = profiles[ticker];
      const idiosyncratic = Math.sqrt(profile.variance) * standardNormal(random) * profile.idiosyncraticScale;
      const dailyReturn = profile.drift + profile.beta * marketReturn + profile.sectorLoad * 0.25 * marketReturn + idiosyncratic;
      profile.variance = omega + alpha * idiosyncratic * idiosyncratic / (profile.idiosyncraticScale ** 2)
        + beta * profile.variance;
      profile.lastReturn = idiosyncratic;
      prices.set(ticker, prices.get(ticker) * Math.exp(dailyReturn));
      rowsByTicker.get(ticker).push({
        ticker,
        date: iso,
        close: Number(prices.get(ticker).toFixed(4)),
        source: 'synthetic:garch',
        close_verified_at: `${iso}T19:00:00Z`,
        close_verification: 'Benchmark synthétique GARCH',
      });
    });
  }
  return { tickers, sectors, rowsByTicker, meta: { family: 'garch', seed, assets, days, omega, alpha, beta, leverage } };
}

/**
 * Marché synthétique à sauts (Merton) : diffusion brownienne + sauts rares.
 *
 * Les sauts créent des queues épaisses que ni la volatilité conditionnelle ni
 * un Student-t à degrés de liberté estimés sur l'historique ne capturent
 * entièrement — un test de robustesse pour les intervalles de prévision.
 *
 * @param {Object} [options]
 * @param {number} [options.seed=20261202]
 * @param {number} [options.assets=6]
 * @param {number} [options.days=SYNTHETIC_DAYS]
 * @param {number} [options.jumpIntensity=0.02]  Probabilité de saut par séance.
 * @param {number} [options.jumpMean=-0.02]     Saut moyen (log-rendement).
 * @param {number} [options.jumpStd=0.06]
 * @param {number} [options.baseVolatility=0.012]
 * @returns {{tickers: string[], sectors: Object<string,string>, rowsByTicker: Map<string, Object[]>, meta: Object}}
 */
export function jumpDiffusionMarket({
  seed = 20261202, assets = 6, days = SYNTHETIC_DAYS,
  jumpIntensity = 0.02, jumpMean = -0.02, jumpStd = 0.06, baseVolatility = 0.012,
} = {}) {
  const random = mulberry32(seed);
  const tickers = Array.from({ length: assets }, (_, index) => `SYN${index + 1}`);
  const sectorOf = (index) => `Secteur${Math.floor(index / 2)}`;
  const sectors = Object.fromEntries(tickers.map((ticker, index) => [ticker, sectorOf(index)]));
  const rowsByTicker = new Map(tickers.map((ticker) => [ticker, []]));
  const prices = new Map(tickers.map((ticker) => [ticker, 100 + random() * 40]));
  const profiles = Object.fromEntries(tickers.map((ticker, index) => [ticker, {
    beta: 0.55 + 0.15 * index,
    sectorLoad: 0.20 + 0.06 * (index % 3),
    idiosyncraticVol: 0.005 + 0.0015 * (index % 4),
    drift: 0.00012 + 0.00004 * index,
  }]));
  let marketJump = 0;
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const date = new Date(SYNTHETIC_START + dayIndex * DAY_MS);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const iso = date.toISOString().slice(0, 10);
    // Saut de marché : une tirage d'intensité, un tirage d'amplitude (ordre fixe).
    const jumpTrigger = random();
    const jumpDraw = standardNormal(random);
    marketJump = jumpTrigger < jumpIntensity ? jumpMean + jumpStd * jumpDraw : 0;
    const marketReturn = baseVolatility * standardNormal(random) + marketJump;
    tickers.forEach((ticker) => {
      const profile = profiles[ticker];
      const idiosyncratic = profile.idiosyncraticVol * standardNormal(random);
      const dailyReturn = profile.drift + profile.beta * marketReturn +
        profile.sectorLoad * 0.5 * marketReturn + idiosyncratic;
      prices.set(ticker, prices.get(ticker) * Math.exp(dailyReturn));
      rowsByTicker.get(ticker).push({
        ticker,
        date: iso,
        close: Number(prices.get(ticker).toFixed(4)),
        source: 'synthetic:jump',
        close_verified_at: `${iso}T19:00:00Z`,
        close_verification: 'Benchmark synthétique à sauts',
      });
    });
  }
  return { tickers, sectors, rowsByTicker, meta: { family: 'jump_diffusion', seed, assets, days, jumpIntensity, jumpMean, jumpStd, baseVolatility } };
}

/**
 * Catalogue des familles de DGP disponibles.
 * @type {Object<string, Function>}
 */
export const DGP_FAMILIES = Object.freeze({
  regime_switching: regimeSwitchingMarket,
  garch: garchMarket,
  jump_diffusion: jumpDiffusionMarket,
});

/**
 * Construit un marché synthétique par nom de famille.
 * @param {string} family
 * @param {Object} [options]
 * @returns {{tickers: string[], sectors: Object<string,string>, rowsByTicker: Map<string, Object[]>, meta: Object}}
 */
export function buildSyntheticMarket(family, options = {}) {
  // Propriété propre seulement : « constructor », « __proto__ »… ne sont pas des familles.
  const builder = Object.hasOwn(DGP_FAMILIES, family) ? DGP_FAMILIES[family] : null;
  if (!builder) throw new RangeError(`Famille de DGP inconnue : ${family} (attendu : ${Object.keys(DGP_FAMILIES).join(', ')})`);
  return builder(options);
}
