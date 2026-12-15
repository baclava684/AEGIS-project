import test from 'node:test';
import assert from 'node:assert/strict';
import { independentValidationChecks } from '../src/engine/discovery/engine.js';

const validationConfig = { minFoldConsistency: 0.6, minPsr: 0.9, minDsr: 0, maxPbo: 0.5, fdrAlpha: 0.1 };
// Candidat qui passe tous les autres contrôles : seule la calculabilité de PBO / Reality Check varie.
const base = {
  metrics: { rank_ic: 0.05, fold_sign_consistency: 1, psr: 0.99, deflated_sharpe: 0.5 },
  objectives: { portfolio_sharpe: 1.2 },
  fdr: { rejected: true },
};
const passes = (checks) => Object.values(checks).every(Boolean);

test('Validation : PBO / Reality Check non calculables neutres par défaut (historique inchangé)', () => {
  for (const [pbo, realityCheck] of [[null, null], [{ error: 'trop peu de dates' }, { error: 'x' }], [{ pbo: NaN }, { p_value: undefined }]]) {
    const checks = independentValidationChecks({ ...base, pbo, realityCheck, validationConfig });
    assert.equal(checks.pbo_ok, true);
    assert.equal(checks.reality_check, true);
    assert.ok(passes(checks), 'validé comme avant l’option');
  }
});

test('Validation : requireComputableChecks bloque un contrôle absent, en erreur ou non fini', () => {
  const strict = { ...validationConfig, requireComputableChecks: true };
  for (const [pbo, realityCheck, expected] of [
    [null, { p_value: 0.01 }, { pbo_ok: false, reality_check: true }],
    [{ pbo: 0.2 }, { error: 'x' }, { pbo_ok: true, reality_check: false }],
    [{ pbo: NaN }, { p_value: NaN }, { pbo_ok: false, reality_check: false }],
  ]) {
    const checks = independentValidationChecks({ ...base, pbo, realityCheck, validationConfig: strict });
    assert.equal(checks.pbo_ok, expected.pbo_ok);
    assert.equal(checks.reality_check, expected.reality_check);
    assert.equal(passes(checks), false, 'jamais validé sans les deux contrôles calculés');
  }
  // Contrôles calculés : les seuils s'appliquent normalement dans les deux modes.
  for (const cfg of [validationConfig, strict]) {
    assert.ok(passes(independentValidationChecks({ ...base, pbo: { pbo: 0.2 }, realityCheck: { p_value: 0.05 }, validationConfig: cfg })));
    assert.equal(independentValidationChecks({ ...base, pbo: { pbo: 0.8 }, realityCheck: { p_value: 0.05 }, validationConfig: cfg }).pbo_ok, false);
    assert.equal(independentValidationChecks({ ...base, pbo: { pbo: 0.2 }, realityCheck: { p_value: 0.2 }, validationConfig: cfg }).reality_check, false);
  }
});
