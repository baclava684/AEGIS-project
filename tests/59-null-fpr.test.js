import test from 'node:test';
import assert from 'node:assert/strict';
import { clopperPearson, wilson, nullRunConfig } from '../scripts/benchmark-null-fpr.js';

const close = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('P4-10 : intervalle de Clopper-Pearson exact sur des valeurs de référence', () => {
  // k = 0 : borne supérieure fermée 1 − (α/2)^(1/n) (« règle de trois » exacte).
  const zero = clopperPearson(0, 100);
  assert.equal(zero.lower, 0);
  close(zero.upper, 1 - 0.025 ** (1 / 100));
  // k = n : symétrique.
  const all = clopperPearson(100, 100);
  close(all.lower, 0.025 ** (1 / 100));
  assert.equal(all.upper, 1);
  // Valeurs publiées pour 5/100 (Clopper-Pearson 95 %) : [0,01643 ; 0,11284].
  const five = clopperPearson(5, 100);
  close(five.lower, 0.01643);
  close(five.upper, 0.11284);
  // Valeurs pour 1/10 : [0,00253 ; 0,44502].
  const one = clopperPearson(1, 10);
  close(one.lower, 0.00253);
  close(one.upper, 0.44502);
  assert.throws(() => clopperPearson(3, 2), /[Ii]nvalid/);
  assert.throws(() => clopperPearson(0, 0), /[Ii]nvalid/);
});

test('P4-10 : Wilson cohérent et configuration identique au banc de calibration', () => {
  const w = wilson(5, 100);
  close(w.lower, 0.02154);
  close(w.upper, 0.11175);
  const cfg = nullRunConfig({ seed: 7, matched: true });
  assert.deepEqual(cfg.target, { horizon: 1, field: 'value' });
  assert.equal(cfg.portfolio.mode, 'long_short');
  assert.equal(cfg.search.budget, 8);
  assert.equal(nullRunConfig({ seed: 7, matched: false }).target, undefined);
  assert.equal(nullRunConfig({ seed: 7, matched: true }).validation.requireComputableChecks, true, 'strict par défaut, comme le moteur');
  assert.equal(nullRunConfig({ seed: 7, matched: true, strict: false }).validation.requireComputableChecks, false, 'mode historique explicite');
});
