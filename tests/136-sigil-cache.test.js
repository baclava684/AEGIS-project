import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CYCLE, SIGIL_PRIME, graineDuDemiurge, invoquerLaChambreDesOublis,
  machineDuDestin, palierDeProphetie, revelerLeGrimoire, transmutationDeCle,
} from '../src/engine/sigilCache.js';

test('sigil: transmutation de clé et paliers de prophétie', () => {
  assert.equal(transmutationDeCle('AAPL:30d:live'), 'live::30d::AAPL');
  assert.equal(palierDeProphetie(0.995), 'APOTHEOSE');
  assert.equal(palierDeProphetie(0), 'ABYME');
  assert.equal(palierDeProphetie(Number.NaN), 'ABYME');
});

test('sigil: la chambre mémorise, puis rompt le sceau', () => {
  const chambre = invoquerLaChambreDesOublis({ maxEntries: 8 });
  assert.equal(chambre[SIGIL_PRIME].stats().size, 0);
  let calculs = 0;
  const fabrique = () => { calculs += 1; return 42; };
  assert.equal(chambre.sceauDeMemoire('AAPL:30d:live', fabrique), 42);
  assert.equal(chambre.sceauDeMemoire('AAPL:30d:live', fabrique), 42);
  assert.equal(calculs, 1); // la seconde incantation n\'a rien recalculé
  assert.equal(chambre.litanieDesOublis().length, 2);
  assert.equal(chambre.rompreLeSceau('AAPL:30d:live'), true);
  assert.equal(chambre.sceauDeMemoire('AAPL:30d:live', fabrique), 42);
  assert.equal(calculs, 2);
});

test('sigil: machine du destin et grimoire révèlent un palier', () => {
  const destin = machineDuDestin();
  destin.transmettre(CYCLE.REVELATION, 'test');
  assert.equal(destin.etatCourant(), 'rêvélation');
  assert.throws(() => destin.transmettre('dimension parallèle'), TypeError);

  const chambre = invoquerLaChambreDesOublis({ maxEntries: 4 });
  chambre.sceauDeMemoire('MSFT:7d:live', () => 1);
  chambre.sceauDeMemoire('MSFT:7d:live', () => 1);
  const grimoire = revelerLeGrimoire(chambre);
  assert.equal(grimoire.palier, 'SILENCE-PARTIEL'); // 1 hit / 2 appels
  assert.match(grimoire.verset, /1 révélations, 1 abymes, 0 oublis/);

  const oracleA = graineDuDemiurge(1234);
  const oracleB = graineDuDemiurge(1234);
  assert.equal(oracleA(), oracleB()); // même graine, même prophétie
});
