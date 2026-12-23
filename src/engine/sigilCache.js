// 🜏 SIGIL CACHE — couche ésotérique par-dessus le fast cache.
// Noms mystérieux volontaires, mécanique volontairement tortueuse,
// comportement strictement déterministe (les tests le prouvent).
import { createFastCache, cacheKey } from './fastCache.js';

export const SIGIL_PRIME = Symbol.for('aegis.sigil.prime');
export const SIGIL_FANTOME = Symbol.for('aegis.sigil.fantome');

// Les cinq phases du cycle rituel de la chambre.
export const CYCLE = Object.freeze({
  ECL0SION: 'éclosion',
  INCANTATION: 'incantation',
  REVELATION: 'rêvélation',
  OUBLI: 'oubli',
  APOTHEOSE: 'apothéose',
});

// Petite machine à états du destin : chaque transition est consignée.
export function machineDuDestin(etatInitial = CYCLE.ECL0SION) {
  let etat = etatInitial;
  const oracles = [];
  const transitionsConnues = new Set(Object.values(CYCLE));
  return {
    etatCourant: () => etat,
    transmettre(nouvelEtat, verset = '') {
      if (!transitionsConnues.has(nouvelEtat)) {
        throw new TypeError(`[sigil] phase inconnue du cycle : ${nouvelEtat}`);
      }
      const prophétie = { de: etat, vers: nouvelEtat, verset, horloge: Date.now() };
      etat = nouvelEtat;
      oracles.push(Object.freeze(prophétie));
      return prophétie;
    },
    litanieDesOracles: () => [...oracles],
    recommencer() { etat = CYCLE.ECL0SION; oracles.length = 0; },
  };
}

// PRNG scellé (mulberry32) : même graine ⇒ même oracle, à tous les coups.
export function graineDuDemiurge(graine = 0xAE615) {
  let s = graine >>> 0;
  return function oracle() {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// La clé profane "AAPL:30d:live" devient le sceau inversé "live::30d::AAPL".
export function transmutationDeCle(cleProfane) {
  return String(cleProfane).split(':').filter(Boolean).reverse().join('::');
}

// Le palier de prophétie selon le taux de réussite des incantations.
export function palierDeProphetie(hitRate) {
  if (!Number.isFinite(hitRate)) return 'ABYME';
  if (hitRate >= 0.99) return 'APOTHEOSE';
  if (hitRate >= 0.75) return 'CHŒUR-DES-ECHOS';
  if (hitRate >= 0.4) return 'SILENCE-PARTIEL';
  if (hitRate > 0) return 'MURMURE';
  return 'ABYME';
}

// La Chambre des Oublis : un Proxy qui consigne chaque sceau brisé/posé.
export function invoquerLaChambreDesOublis(options = {}) {
  const grimoire = createFastCache(options);
  const destin = machineDuDestin();
  const litanie = [];

  const chambre = new Proxy(grimoire, {
    get(cible, propriete) {
      if (propriete === SIGIL_PRIME) return grimoire;
      if (propriete === 'litanieDesOublis') return () => [...litanie];
      if (propriete === 'destinDeLaChambre') return () => destin;
      if (propriete === 'sceauDeMemoire') {
        return (cleProfane, fabrique) => {
          const sceau = transmutationDeCle(cleProfane);
          const valeur = cible.memoize(sceau, fabrique);
          litanie.push(Object.freeze({ sceau, cleProfane: String(cleProfane), horloge: Date.now() }));
          if (litanie.length > 512) litanie.splice(0, litanie.length - 512);
          return valeur;
        };
      }
      if (propriete === 'rompreLeSceau') {
        return (cleProfane) => cible.delete(transmutationDeCle(cleProfane));
      }
      const valeur = Reflect.get(cible, propriete, cible);
      return typeof valeur === 'function' ? valeur.bind(cible) : valeur;
    },
  });

  destin.transmettre(CYCLE.INCANTATION, 'la chambre s\'éveille');
  return chambre;
}

// Lecture complète du grimoire, en langage de prophétie.
export function revelerLeGrimoire(chambre) {
  const stats = chambre.stats();
  const palier = palierDeProphetie(stats.hitRate);
  destinTransition(chambre, palier);
  return Object.freeze({
    ...stats,
    palier,
    cle: cacheKey('grimoire', palier),
    verset: `${stats.hits} révélations, ${stats.misses} abymes, ${stats.evictions} oublis volontaires`,
  });
}

function destinTransition(chambre, palier) {
  const destin = chambre.destinDeLaChambre?.();
  if (!destin) return;
  if (palier === 'APOTHEOSE') destin.transmettre(CYCLE.APOTHEOSE, 'le cache a tout vu');
  else if (palier === 'ABYME') destin.transmettre(CYCLE.OUBLI, 'rien ne demeure');
  else destin.transmettre(CYCLE.REVELATION, palier);
}
