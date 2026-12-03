/**
 * Tests de la validation hors échantillon du modèle de risque (VaR).
 *
 * Le point critique : la VaR testée doit être estimée sur le passé uniquement.
 * Un test qui validerait la VaR sur son propre échantillon d'estimation
 * passerait toujours — c'est précisément ce que ce module interdit.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { MIN_VAR_BACKTEST_OBSERVATIONS, rollingVarBacktest } from '../src/engine/riskModel.js';
import { mulberry32 } from '../src/engine/statistics.js';

function gaussian(seed, count, sigma, { drift = 0 } = {}) {
  const random = mulberry32(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return Array.from({ length: count }, () => drift + sigma * normal());
}

test('VaR glissante : couverture correcte sur rendements iid gaussiens', () => {
  const returns = gaussian(20261202, 1500, 0.012, { drift: 0.0004 });
  const report = rollingVarBacktest(returns, { confidence: 0.95, window: 250 });
  assert.equal(report.status, 'calculated');
  assert.equal(report.observations, 1250);
  assert.equal(report.expected_violations, 62.5);
  // Taux de dépassement proche de 5 % : ni rejet de Kupiec, ni rejet de couverture conditionnelle.
  assert.ok(report.violation_rate > 0.03 && report.violation_rate < 0.075, `taux ${report.violation_rate}`);
  assert.equal(report.kupiec.rejected, false);
  assert.equal(report.conditional_coverage.rejected, false);
  assert.ok(report.kupiec.p_value > 0.05);
  assert.equal(report.traffic_light, 'green');
  // Le facteur de scaling de Bâle n'est pas rapporté hors de la base 250 j / 99 %.
  assert.equal(report.traffic_light_scaling_factor, null);
});

test('VaR glissante : détecte un modèle inadéquat (volatilité qui double en cours d\'échantillon)', () => {
  const low = gaussian(7, 750, 0.006);
  const high = gaussian(8, 750, 0.03);
  const report = rollingVarBacktest([...low, ...high], { confidence: 0.95, window: 250 });
  assert.equal(report.status, 'calculated');
  assert.ok(report.violation_rate > 0.06, `taux ${report.violation_rate}`);
  assert.equal(report.kupiec.rejected, true, 'Kupiec doit rejeter un modèle dont la couverture est trop faible');
  assert.ok(report.kupiec.p_value < 0.01);
});

test('VaR glissante : aucune fuite — la VaR testée ne voit jamais le rendement qu\'elle juge', () => {
  // Un rendement extrême en position `t` ne doit pas influencer la VaR prévue pour `t`
  // (mais influence celles des 250 observations suivantes).
  const base = gaussian(11, 700, 0.01);
  const shocked = [...base];
  shocked[600] = -0.5;
  const clean = rollingVarBacktest(base, { confidence: 0.95, window: 250 });
  const dirty = rollingVarBacktest(shocked, { confidence: 0.95, window: 250 });
  assert.equal(clean.observations, dirty.observations);
  // Le choc crée exactement un dépassement supplémentaire (la VaR de la date 600 ignore le choc).
  assert.equal(dirty.violations, clean.violations + 1);
});

test('VaR glissante : échantillons insuffisants ou invalides → statut explicite, jamais de verdict', () => {
  const short = rollingVarBacktest(gaussian(1, 300, 0.01));
  assert.equal(short.status, 'insufficient_data');
  assert.equal(short.violations, null);
  assert.equal(short.kupiec, null);
  assert.match(short.reason, /observation/);
  assert.ok(300 - 250 < MIN_VAR_BACKTEST_OBSERVATIONS);

  const invalid = rollingVarBacktest(gaussian(1, 1000, 0.01), { window: 10 });
  assert.equal(invalid.status, 'insufficient_data');
  assert.match(invalid.reason, /Fenêtre invalide/);

  const empty = rollingVarBacktest([]);
  assert.equal(empty.status, 'insufficient_data');
  assert.equal(empty.observations, 0);

  const withHoles = rollingVarBacktest([...gaussian(1, 400, 0.01), NaN, null, undefined, ...gaussian(2, 400, 0.01)]);
  assert.equal(withHoles.status, 'calculated');
  assert.equal(withHoles.observations, 550);
});

test('VaR glissante : déterminisme et monotonie du taux attendu', () => {
  const returns = gaussian(99, 900, 0.015);
  const first = rollingVarBacktest(returns);
  const second = rollingVarBacktest(returns);
  assert.deepEqual(first, second);
  assert.equal(first.expected_violation_rate, 0.05);
  assert.equal(rollingVarBacktest(returns, { confidence: 0.99 }).expected_violation_rate, 0.01);
});
