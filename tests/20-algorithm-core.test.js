/**
 * Tests du socle algorithmique v2 : statistiques robustes, calibration
 * probabiliste sans fuite temporelle, distribution prédictive à queues
 * épaisses, allocation HRP contrainte et recalibration bornée.
 *
 * Ces tests sont déterministes et n'utilisent que des fixtures explicites.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { initializeLayerWeights, DEFAULT_LAYERS } from '../src/db/seed.js';
import {
  clamp,
  effectiveSampleSize,
  ewmaVariance,
  historicalExpectedShortfall,
  intervalScore,
  logLoss,
  maxDrawdown,
  mean,
  medianAbsoluteDeviation,
  mulberry32,
  normalQuantile,
  omegaRatio,
  pinballLoss,
  quantile,
  simpleReturns,
  standardDeviation,
  studentTCdf,
  studentTQuantile,
  variance,
  weightedQuantile,
  winsorize,
} from '../src/engine/statistics.js';
import {
  buildCalibrationProfile,
  empiricalIntervalCalibration,
  fitPlattCalibrator,
  impliedAnnualVolatility,
  reliabilityBins,
  summarizeBinaryCalibration,
} from '../src/engine/calibration.js';
import {
  FORECAST_MODEL,
  buildMarketFeatures,
  detectMarketRegime,
  projectForecastDistribution,
} from '../src/engine/forecasting.js';
import {
  constrainedScoreTiltedHrp,
  correlationBetween,
  covarianceFromReturns,
  diversificationRatio,
  effectiveNumberOfBets,
  equalRiskContributionWeights,
  equalVolatilityWeights,
  herfindahl,
  hierarchicalRiskParity,
  projectWithCaps,
  returnsFromCommonCloses,
  riskContributions,
  roundWeights,
} from '../src/engine/portfolio.js';
import { recalibrateLayerWeights, normalizeWeightRows } from '../src/engine/recalibration.js';
import { recalibrateWeights } from '../src/engine/learning.js';
import { historicalBacktest } from '../src/engine/backtest.js';
import { createAppContext } from '../src/app.js';

const AS_OF = new Date('2026-12-02T20:00:00Z');

function makeDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-algo-'));
  const db = openDatabase(path.join(tmp, 'test.db'));
  migrateUp(db);
  initializeLayerWeights(db);
  db.prepare(`INSERT INTO companies (ticker, name, sector, country, currency, source, created, updated)
    VALUES ('AAA.PA', 'Société A', 'Industrie', 'FR', 'EUR', 'fixture:autorisee', ?, ?)`)
    .run(AS_OF.toISOString(), AS_OF.toISOString());
  return { db, tmp, close() { closeDatabase(db); fs.rmSync(tmp, { recursive: true, force: true }); } };
}

function verifiedQuote(ticker, date, close) {
  return {
    ticker,
    date,
    close,
    source: 'fixture:cours',
    close_verified_at: `${date}T19:00:00Z`,
    close_verification: 'Clôture de fixture attestée',
  };
}

function syntheticQuotes({ ticker = 'AAA.PA', days = 320, start = '2024-01-02', seed = 11, drift = 0.0004, vol = 0.013 } = {}) {
  const random = mulberry32(seed);
  const quotes = [];
  let price = 100;
  const startMs = Date.parse(`${start}T00:00:00Z`);
  for (let index = 0; index < days; index += 1) {
    const date = new Date(startMs + index * 86400000);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const iso = date.toISOString().slice(0, 10);
    price *= Math.exp(drift + vol * (random() * 2 - 1) + (random() < 0.02 ? -6 * vol : 0));
    quotes.push(verifiedQuote(ticker, iso, Number(price.toFixed(4))));
  }
  return quotes;
}

function insertResolved(db, {
  id,
  issuedAt = '2026-10-01T08:00:00Z',
  targetDate = '2026-11-30',
  resolvedAt = '2026-11-30T20:00:00Z',
  outcome = null,
  reference = 100,
  drivers = [],
  confidence = 0.62,
  horizon = '3M',
  regime = 'neutre',
  source = 'fixture:prevision',
}) {
  const actualOutcome = outcome ?? reference + 10;
  db.prepare(`INSERT INTO forecasts
    (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence,
     scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, regime, status, resolved_at,
     outcome_price, direction_correct, in_band, brier, source, created, updated,
     outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification)
    VALUES (?, 'AAA.PA', ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, '[]', '{}', '[]', ?, 'resolved', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'fixture:cours', ?, 'Clôture de fixture')`)
    .run(id, issuedAt, horizon, targetDate, reference, reference * 0.88, reference * 1.02, reference * 1.18, 2,
      confidence, JSON.stringify(drivers), regime, resolvedAt, actualOutcome,
      actualOutcome >= reference ? 1 : 0,
      actualOutcome >= reference * 0.88 && actualOutcome <= reference * 1.18 ? 1 : 0,
      0.25, source, issuedAt, resolvedAt, targetDate, `${targetDate}T19:00:00Z`);
}

test('Statistiques : quantiles, Student-t, pertes et drawdown sans imputation', () => {
  assert.ok(Math.abs(normalQuantile(0.9) - 1.2815515655) < 1e-6);
  assert.ok(Math.abs(normalQuantile(0.5)) < 1e-9);
  assert.ok(Math.abs(studentTCdf(studentTQuantile(0.9, 6), 6) - 0.9) < 1e-6);
  assert.ok(Math.abs(studentTQuantile(0.1, 6) + studentTQuantile(0.9, 6)) < 1e-6);
  // Queues plus épaisses : le quantile 90 % de Student-t dépasse celui de la normale.
  assert.ok(studentTQuantile(0.9, 5) > normalQuantile(0.9));
  assert.equal(quantile([3, 1, 2], 0.5), 2);
  assert.equal(quantile([], 0.5), null);
  assert.throws(() => quantile([1], 1.4), RangeError);
  assert.equal(weightedQuantile([1, 2, 3], [1, 0, 1], 0.5), 1);
  assert.equal(weightedQuantile([1, 2, 3], [1, 1, 4], 0.5), 3);
  assert.equal(weightedQuantile([1, 2], [0, 0], 0.5), null);
  assert.equal(mean([1, Number.NaN, 3]), 2);
  assert.equal(variance([2, 2, 2]), 0);
  assert.equal(standardDeviation([1]), null);
  assert.equal(clamp(5, 0, 1), 1);
  assert.ok(Math.abs(medianAbsoluteDeviation([1, 2, 3, 4, 5]) - 1.482602218505602) < 1e-9);
  assert.deepEqual(simpleReturns([100, 110, 99]).map((value) => Number(value.toFixed(4))), [0.1, -0.1]);
  assert.ok(ewmaVariance([0.01, -0.02, 0.015], { lambda: 0.94 }) > 0);
  // Épinglage du dédoublonnage EWMA : λ=0,965 partagé reproduit bit à bit
  // l'ancien calcul inline de forecasting (seed variance puis boucle).
  const ewmaFixture = [0.01, -0.02, 0.015, 0.004, -0.011, 0.008, 0.002];
  const inlineEwma = (() => {
    let current = variance(ewmaFixture) ?? ewmaFixture[0] ** 2;
    for (const value of ewmaFixture) current = 0.965 * current + (1 - 0.965) * value * value;
    return Math.max(0, current);
  })();
  assert.equal(ewmaVariance(ewmaFixture, { lambda: 0.965 }), inlineEwma,
    "ewmaVariance(λ=0,965) doit égaler l'implémentation inline historique");
  assert.equal(ewmaVariance([], { lambda: 0.965 }), null);
  assert.equal(ewmaVariance([0.02], { lambda: 0.965 }), 0.02 * 0.02);
  assert.ok(Math.abs(effectiveSampleSize([1, 1, 1, 1]) - 4) < 1e-12);
  assert.ok(Math.abs(effectiveSampleSize([1, 0, 0]) - 1) < 1e-12);
  assert.deepEqual(winsorize([1, 2, 3, 4, 5, 100], 0.1, 0.9).length, 6);
  const drawdown = maxDrawdown([100, 120, 90, 110]);
  assert.ok(Math.abs(drawdown.max_drawdown - (-0.25)) < 1e-12);
  assert.equal(drawdown.longest_duration_observations, 2);
  const shortfall = historicalExpectedShortfall([-0.05, -0.02, 0.01, 0.03], 0.25);
  assert.ok(shortfall.expected_shortfall <= shortfall.value_at_risk);
  assert.ok(pinballLoss(110, 100, 0.9) > pinballLoss(110, 105, 0.9), 'Sous-estimer un quantile haut doit coûter plus cher');
  assert.ok(pinballLoss(90, 100, 0.1) > pinballLoss(90, 95, 0.1), 'Sur estimer un quantile bas doit coûter plus cher');
  assert.ok(pinballLoss(110, 100, 0.1) > pinballLoss(110, 105, 0.1));
  assert.ok(intervalScore(130, 90, 110) > intervalScore(105, 90, 110));
  assert.ok(logLoss(1, 1) < 1e-9);
  assert.ok(Number.isFinite(logLoss(0, 1)));
});

test('Calibration : Platt régularisé, fiabilité et probabilités extrêmes maîtrisées', () => {
  const identity = fitPlattCalibrator([{ probability: 0.7, outcome: 1, weight: 1 }]);
  assert.equal(identity.kind, 'identity');
  assert.equal(identity.predict(0.7), 0.7);
  const random = mulberry32(4242);
  const overconfident = Array.from({ length: 500 }, (_, index) => ({
    probability: 0.8,
    outcome: random() < 0.55 ? 1 : 0,
    weight: index % 5 === 0 ? 0.5 : 1,
  }));
  const fitted = fitPlattCalibrator(overconfident);
  assert.equal(fitted.kind, 'platt_regularized');
  assert.ok(fitted.a < 0.85, `La pente doit corriger la surconfiance (a=${fitted.a})`);
  assert.ok(fitted.predict(0.8) < 0.65, 'La probabilité recalibrée doit être nettement réduite');
  assert.ok(fitted.predict(0.99) < 0.99 && fitted.predict(0.001) > 0);

  const summary = summarizeBinaryCalibration(overconfident);
  assert.ok(summary.brier > 0.2);
  assert.ok(summary.brier_skill_score < 0.1, 'Une prévision constante surconfiante ne bat pas le taux de base');
  assert.ok(summary.expected_calibration_error > 0.2);
  assert.equal(summary.reliability.reduce((sum, bucket) => sum + bucket.n, 0), overconfident.length);

  const perfect = summarizeBinaryCalibration([
    { probability: 0.9, outcome: 1, weight: 1 }, { probability: 0.9, outcome: 1, weight: 1 },
    { probability: 0.1, outcome: 0, weight: 1 }, { probability: 0.1, outcome: 0, weight: 1 },
  ]);
  assert.ok(perfect.brier_skill_score > 0.7);
  assert.ok(perfect.log_loss < 0.2);
  assert.equal(reliabilityBins([], { bins: 3 }).length, 3);
  const empty = summarizeBinaryCalibration([]);
  assert.equal(empty.n, 0);
  assert.equal(empty.brier, null);

  assert.ok(impliedAnnualVolatility({ horizon: '3M', reference_price: 100, p10: 90, p90: 110 }) > 0.05);
  assert.equal(impliedAnnualVolatility({ reference_price: 0 }), null);
});

test('Calibration empirique : élargissement, asymétrie de prudence et pondération de régime', () => {
  const rows = Array.from({ length: 60 }, (_, index) => ({
    horizon: '3M',
    reference_price: 100,
    p10: 90,
    p50: 100,
    p90: 110,
    outcome_price: index % 2 === 0 ? 128 : 72,
    resolved_at: `2026-${String(1 + (index % 9)).padStart(2, '0')}-15T20:00:00Z`,
  }));
  const widened = empiricalIntervalCalibration(rows, { now: AS_OF });
  assert.equal(widened.n, 60);
  assert.ok(widened.interval_scale > 1.4, `L'échelle doit élargir les bandes (${widened.interval_scale})`);
  assert.equal(widened.coverage, 0);

  // Bande trop large : la réduction reste bornée à 10 %.
  const narrowRows = rows.map((row) => ({ ...row, outcome_price: 100.5 }));
  const narrowed = empiricalIntervalCalibration(narrowRows, { now: AS_OF });
  assert.ok(narrowed.interval_scale >= 0.9 && narrowed.interval_scale < 1.01);

  // Régime très différent : seuls les échantillons dont la volatilité implicite
  // est proche de la volatilité courante conservent leur poids.
  const heterogeneous = Array.from({ length: 60 }, (_, index) => ({
    ...rows[index],
    p10: index % 2 === 0 ? 90 : 60,
    p90: index % 2 === 0 ? 110 : 140,
  }));
  const regime = empiricalIntervalCalibration(heterogeneous, { now: AS_OF, regimeVolatility: 0.6, regimeBandwidth: 0.2 });
  const unconditioned = empiricalIntervalCalibration(heterogeneous, { now: AS_OF });
  assert.ok(regime.effective_sample_size < unconditioned.effective_sample_size,
    `La pondération de régime doit réduire la taille effective (${regime.effective_sample_size} vs ${unconditioned.effective_sample_size})`);

  const empty = empiricalIntervalCalibration([], { now: AS_OF });
  assert.equal(empty.interval_scale, 1);
  assert.equal(empty.location_bias, 0);

  // Cible de couverture optionnelle (défaut 0,8) : un quantile plus élevé
  // élargit la bande brute, et la valeur est bornée à [0,5 ; 0,98].
  const scale80 = empiricalIntervalCalibration(rows, { now: AS_OF, targetCoverage: 0.8 });
  const scale90 = empiricalIntervalCalibration(rows, { now: AS_OF, targetCoverage: 0.9 });
  assert.ok(scale90.raw_interval_scale >= scale80.raw_interval_scale,
    `Un quantile de couverture plus élevé ne peut qu'élargir (${scale90.raw_interval_scale} vs ${scale80.raw_interval_scale})`);
  const scale99 = empiricalIntervalCalibration(rows, { now: AS_OF, targetCoverage: 0.99 });
  const scale98 = empiricalIntervalCalibration(rows, { now: AS_OF, targetCoverage: 0.98 });
  assert.equal(scale99.raw_interval_scale, scale98.raw_interval_scale, 'targetCoverage doit être borné à 0,98');
  const scale30 = empiricalIntervalCalibration(rows, { now: AS_OF, targetCoverage: 0.3 });
  const scale50 = empiricalIntervalCalibration(rows, { now: AS_OF, targetCoverage: 0.5 });
  assert.equal(scale30.raw_interval_scale, scale50.raw_interval_scale, 'targetCoverage doit être borné à 0,5');

  const profile = buildCalibrationProfile([
    ...Array.from({ length: 40 }, (_, index) => ({
      horizon: '3M', confidence: 0.7, direction_correct: index % 2,
      p10: 90, p50: 101, p90: 112, reference_price: 100, outcome_price: index % 2 ? 112 : 92,
      resolved_at: `2026-${String(1 + (index % 10)).padStart(2, '0')}-10T20:00:00Z`,
    })),
  ], { now: AS_OF, regimeVolatility: 0.2 });
  assert.equal(profile.n, 40);
  assert.ok(profile.n_directional > 0);
  assert.ok(profile.calibrator.predict(0.7) > 0 && profile.calibrator.predict(0.7) < 1);
  assert.ok(profile.effective_sample_size > 0);

  // intervalOptions est propagé jusqu'à l'étalonnage d'intervalle.
  const profileTarget = buildCalibrationProfile([
    ...Array.from({ length: 40 }, (_, index) => ({
      horizon: '3M', confidence: 0.7, direction_correct: index % 2,
      p10: 90, p50: 101, p90: 112, reference_price: 100, outcome_price: index % 2 ? 112 : 92,
      resolved_at: `2026-${String(1 + (index % 10)).padStart(2, '0')}-10T20:00:00Z`,
    })),
  ], { now: AS_OF, intervalOptions: { targetCoverage: 0.9 } });
  const directTarget = empiricalIntervalCalibration([
    ...Array.from({ length: 40 }, (_, index) => ({
      horizon: '3M', confidence: 0.7, direction_correct: index % 2,
      p10: 90, p50: 101, p90: 112, reference_price: 100, outcome_price: index % 2 ? 112 : 92,
      resolved_at: `2026-${String(1 + (index % 10)).padStart(2, '0')}-10T20:00:00Z`,
    })),
  ], { now: AS_OF, targetCoverage: 0.9 });
  assert.equal(profileTarget.intervals.raw_interval_scale, directTarget.raw_interval_scale,
    'intervalOptions.targetCoverage doit atteindre empiricalIntervalCalibration');
});

test('Prévisions : Student-t, horizon agrégé, absence de fuite et qualité prudente', () => {
  const quotes = syntheticQuotes({ days: 420 });
  const features = buildMarketFeatures(quotes, {
    now: new Date('2025-07-25T20:00:00Z'),
    ticker: 'AAA.PA',
    timezone: 'Europe/Paris',
  });
  assert.ok(features.observations >= 100);
  assert.equal(features.volatility.measured, true);
  assert.ok(features.volatility.annualized > 0.05 && features.volatility.annualized < 1.5);
  assert.ok(features.quality.score > 0.6);
  assert.equal(features.regularity.regular, true);
  assert.equal(features.last_date <= '2025-07-25', true, 'Aucune cotation future ne doit entrer dans les variables');
  assert.ok(Number.isFinite(features.trend.daily_log_slope));
  assert.ok(features.momentum.m63 !== null);

  const projection = projectForecastDistribution(features, {
    compositeScore: 0.4, signalCoverage: 0.85, horizonDays: 90, regime: 'neutre',
  });
  assert.equal(projection.model.name, FORECAST_MODEL.name);
  assert.equal(projection.model.distribution, 'student_t_logreturn');
  assert.ok(projection.p10 < projection.p50 && projection.p50 < projection.p90);
  assert.ok(projection.model.degrees_of_freedom >= 4 && projection.model.degrees_of_freedom <= 60);
  assert.ok(projection.model.log_scale > 0);
  assert.ok(projection.confidence >= 0.35 && projection.confidence <= 0.85);
  assert.ok(projection.model.distribution_direction_probability >= 0.5);
  const scenarioSum = projection.scenarios.base + projection.scenarios.bull + projection.scenarios.bear;
  assert.ok(Math.abs(scenarioSum - 1) < 1e-9);
  assert.ok(projection.scenarios.bull > projection.scenarios.bear, 'Un score positif doit favoriser le scénario bull');
  assert.equal(projection.scenarios.bear >= 0.05, true);

  const oneMonth = projectForecastDistribution(features, { horizonDays: 30 });
  const oneYear = projectForecastDistribution(features, { horizonDays: 365 });
  assert.ok((oneYear.p90 - oneYear.p10) / features.last_close > (oneMonth.p90 - oneMonth.p10) / features.last_close);
  assert.ok(oneYear.model.degrees_of_freedom > oneMonth.model.degrees_of_freedom,
    'L’agrégation sur un horizon long doit rapprocher les quantiles centraux de la normale');

  // Historique insuffisant : aucune volatilité n'est présentée comme mesurée.
  const short = buildMarketFeatures(quotes.slice(0, 8), {
    now: new Date('2025-07-25T20:00:00Z'), ticker: 'AAA.PA', timezone: 'Europe/Paris',
  });
  assert.equal(short.volatility.measured, false);
  assert.equal(short.quality.status, 'mixed');
  assert.ok(short.volatility.annualized > 0.05);
  assert.equal(detectMarketRegime(short).regime, 'indetermine');

  const degraded = buildMarketFeatures(quotes.slice(-60).map((quote) => ({ ...quote, source: 'seed:demo' })), {
    now: new Date('2025-07-25T20:00:00Z'), ticker: 'AAA.PA', timezone: 'Europe/Paris',
  });
  assert.ok(degraded.quality.score < features.quality.score);
});

test('Portefeuille : HRP, covariance alignée, bornes de position et de secteur', () => {
  assert.deepEqual(roundWeights([0.3333, 0.3333, 0.3334], 3).reduce((a, b) => a + b, 0), 1);
  assert.equal(roundWeights([1, 1, 1], 2).join(','), '0.34,0.33,0.33');
  assert.ok(Math.abs(correlationBetween([0.01, -0.02, 0.03, 0.005], [0.02, -0.04, 0.06, 0.01]) - 1) < 1e-9);
  assert.ok(Math.abs(correlationBetween([0.01, -0.02, 0.03, 0.005], [-0.02, 0.04, -0.06, -0.01]) + 1) < 1e-9);
  assert.equal(correlationBetween([0.01], [0.02]), null);
  assert.ok(Math.abs(herfindahl([0.5, 0.5]) - 0.5) < 1e-12);
  assert.ok(Math.abs(effectiveNumberOfBets([0.5, 0.5]) - 2) < 1e-12);

  const random = mulberry32(9);
  const tickers = ['LOW', 'MID', 'HIGH', 'OTHER'];
  const returnsByTicker = new Map(tickers.map((ticker) => [ticker, []]));
  for (let index = 0; index < 200; index += 1) {
    const common = 0.008 * (random() * 2 - 1);
    returnsByTicker.get('LOW').push(common + 0.003 * (random() * 2 - 1));
    returnsByTicker.get('MID').push(1.4 * common + 0.006 * (random() * 2 - 1));
    returnsByTicker.get('HIGH').push(2.6 * common + 0.012 * (random() * 2 - 1));
    returnsByTicker.get('OTHER').push(0.4 * common + 0.004 * (random() * 2 - 1));
  }
  const covariance = covarianceFromReturns(returnsByTicker, tickers, { shrinkage: 0.2 });
  assert.equal(covariance.matrix.length, 4);
  assert.equal(covariance.shrinkage, 0.2);
  assert.ok(covariance.matrix[0][0] > 0);
  assert.ok(covariance.matrix[0][2] >= 0, 'La covariance rétrécie reste semi-définie positive sur la diagonale');

  const hrp = hierarchicalRiskParity(returnsByTicker, tickers);
  assert.equal(hrp.method, 'hierarchical_risk_parity');
  assert.ok(Math.abs(hrp.weights.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(hrp.weights[2] < hrp.weights[0], 'L’actif le plus volatil reçoit moins de poids');
  assert.equal(hrp.order.length, 4);

  const portfolio = constrainedScoreTiltedHrp({
    returnsByTicker,
    tickers,
    scores: { LOW: 70, MID: 55, HIGH: 40, OTHER: 50 },
    sectors: { LOW: 'Tech', MID: 'Tech', HIGH: 'Santé', OTHER: 'Énergie' },
    positionCap: 0.35,
    sectorCap: 0.55,
    riskLevel: 'moderee',
  });
  assert.ok(Math.abs(portfolio.weights.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Math.max(...portfolio.weights) <= 0.351);
  const techWeight = portfolio.weights[0] + portfolio.weights[1];
  assert.ok(techWeight <= 0.551, `Le plafond sectoriel doit être respecté (${techWeight})`);
  assert.equal(portfolio.diagnostics.method, 'hierarchical_risk_parity');
  assert.ok(portfolio.diagnostics.effective_bets > 1);

  const contributions = riskContributions(portfolio.weights, covariance, tickers);
  assert.equal(contributions.length, 4);
  assert.ok(Math.abs(contributions.reduce((sum, item) => sum + item.contribution_pct, 0) - 100) < 0.1);

  const capped = projectWithCaps([0.9, 0.05, 0.05], [0.5, 0.5, 0.5]);
  assert.ok(Math.max(...capped) <= 0.5000001);
  assert.ok(Math.abs(capped.reduce((a, b) => a + b, 0) - 1) < 1e-9);

  // Dates strictement communes : les séances manquantes ne sont pas inventées.
  const closesByTicker = new Map([
    ['AAA', [{ date: '2026-01-01', close: 10 }, { date: '2026-01-02', close: 11 }, { date: '2026-01-05', close: 12 }]],
    ['BBB', [{ date: '2026-01-02', close: 20 }, { date: '2026-01-05', close: 21 }]],
  ]);
  const aligned = returnsFromCommonCloses(closesByTicker, ['AAA', 'BBB']);
  assert.deepEqual(aligned.dates, ['2026-01-05']);
  assert.ok(Math.abs(aligned.returns.get('AAA')[0] - (12 / 11 - 1)) < 1e-12);
});

test('Prédation Vibe-Trading : omega, règles de référence et hystérésis de régime', () => {
  // --- Ratio d'Omega (metrics.py) : > 1 quand le bilan gain/perte est favorable.
  const mixed = [0.01, -0.02, 0.03, -0.005, 0.02, -0.01];
  const omega = omegaRatio(mixed, 0);
  assert.ok(omega !== null && omega > 1, `Omega d'une série mixte doit dépasser 1 (${omega})`);
  assert.equal(omegaRatio([0.01, 0.02, 0.03], 0), null, 'Sans perte, omega non défini');
  assert.equal(omegaRatio([0.01], 0), null, 'Série trop courte');
  assert.equal(omegaRatio([0.01, -0.02], 0), 0.5, 'Deux éléments suffisent : gains 0,01 / pertes 0,02');
  assert.equal(omegaRatio([0, 0, 0], 0), null, 'Masse nulle, non défini');

  // --- Règles de référence : inverse-volatilité et contribution égale.
  const random = mulberry32(7);
  const tickers = ['AAA', 'BBB', 'CCC', 'DDD'];
  const returnsByTicker = new Map(tickers.map((ticker) => [ticker, []]));
  for (let index = 0; index < 200; index += 1) {
    const common = 0.006 * (random() * 2 - 1);
    returnsByTicker.get('AAA').push(common + 0.004 * (random() * 2 - 1));
    returnsByTicker.get('BBB').push(1.5 * common + 0.008 * (random() * 2 - 1));
    returnsByTicker.get('CCC').push(0.5 * common + 0.003 * (random() * 2 - 1));
    returnsByTicker.get('DDD').push(2 * common + 0.012 * (random() * 2 - 1));
  }
  const invVol = equalVolatilityWeights(returnsByTicker, tickers);
  assert.equal(invVol.method, 'equal_volatility');
  assert.ok(Math.abs(invVol.weights.reduce((sum, weight) => sum + weight, 0) - 1) < 1e-9);
  // L'actif le plus volatil (DDD) doit recevoir le poids le plus faible.
  const dddIndex = tickers.indexOf('DDD');
  const cccIndex = tickers.indexOf('CCC');
  assert.ok(invVol.weights[dddIndex] < invVol.weights[cccIndex]);

  const covariance = covarianceFromReturns(returnsByTicker, tickers);
  const erc = equalRiskContributionWeights(covariance);
  assert.equal(erc.method, 'equal_risk_contribution');
  assert.equal(erc.converged, true, 'ERC doit converger sur une covariance régulière');
  assert.ok(Math.abs(erc.weights.reduce((sum, weight) => sum + weight, 0) - 1) < 1e-9);
  const ercContributions = riskContributions(erc.weights, covariance, tickers)
    .map((item) => item.contribution_pct);
  const contributionSpread = Math.max(...ercContributions) - Math.min(...ercContributions);
  assert.ok(contributionSpread < 0.5, `ERC doit égaliser les contributions (écart ${contributionSpread})`);
  // Covariance dégénérée : repli inverse-volatilité assumé, jamais d'exception.
  const degenerate = equalRiskContributionWeights({
    matrix: [[0, 0], [0, 0]], tickers: ['X', 'Y'], observations: 10, shrinkage: 0,
  });
  assert.equal(degenerate.method, 'inverse_volatility_fallback');
  assert.ok(degenerate.weights.every((weight) => Number.isFinite(weight)));

  // --- Taux de diversification : ≥ 1, égal à 1 pour deux actifs parfaitement corrélés.
  const dr = diversificationRatio(erc.weights, covariance);
  assert.ok(dr !== null && dr >= 1);
  const perfectlyCorrelated = {
    matrix: [[0.04, 0.06], [0.06, 0.09]], tickers: ['X', 'Y'], observations: 100, shrinkage: 0,
  };
  const drOne = diversificationRatio([0.5, 0.5], perfectlyCorrelated);
  assert.ok(Math.abs(drOne - 1) < 1e-9, `DR de corr=1 doit valoir 1 (${drOne})`);
  assert.equal(diversificationRatio([0.5, 0.5], null), null);

  // --- Hystérésis de Schmitt (regime.py) : bande morte 30–38 %.
  const alternating = (annualized, length) => {
    const step = annualized / Math.sqrt(252);
    return Array.from({ length }, (_, index) => (index % 2 === 0 ? step : -step));
  };
  const features = (annualized, returns) => ({
    volatility: { measured: true, annualized },
    trend: { annualized_return: 0.02 },
    drawdown_from_peak: null,
    returns,
  });
  // 1) Entrée franchie puis refroidissement dans la bande morte : stress maintenu.
  const inBand = detectMarketRegime(features(0.34, [...alternating(0.45, 130), ...alternating(0.34, 130)]));
  assert.equal(inBand.regime, 'stress');
  assert.ok(inBand.reason.includes('hysteresis'));
  // 2) Jamais entré : pas de stress (même snapshot à 0,34).
  assert.equal(detectMarketRegime(features(0.34, alternating(0.30, 260))).regime, 'neutre');
  // 3) Entré puis sorti sous 30 % : retour au neutre.
  assert.equal(detectMarketRegime(features(0.34, [...alternating(0.45, 130), ...alternating(0.28, 130)])).regime, 'neutre');
  // 4) Seuil ponctuel historique préservé (snapshot 0,45).
  assert.equal(detectMarketRegime(features(0.45, alternating(0.30, 260))).regime, 'stress');
  // 5) Drawdown historique préservé.
  assert.equal(detectMarketRegime({ ...features(0.30, alternating(0.30, 260)), drawdown_from_peak: -0.25 }).regime, 'stress');
  // 6) Court historique : indéterminé, jamais un régime affirmé.
  assert.equal(detectMarketRegime({ volatility: { measured: false }, returns: [] }).regime, 'indetermine');
});

test('Recalibration : seuil n≥30, bornes, pondération temporelle et normalisation exacte', () => {
  const layerNames = DEFAULT_LAYERS.map((layer) => layer.layer);
  const driversFor = (index, right) => layerNames.map((layer, layerIndex) => ({
    layer,
    direction: layer === 'fondamentaux' ? (right ? 1 : -1) : layer === 'actualites' ? (right ? -1 : 1) : layerIndex % 2 ? 1 : -1,
    intensity: 1,
    seriousness: 1,
    source_confidence: 1,
  }));
  assert.deepEqual(normalizeWeightRows([
    { layer: 'a', weight: 1 }, { layer: 'b', weight: 1 }, { layer: 'c', weight: 1 },
  ]).map((row) => row.weight), [0.3334, 0.3333, 0.3333]);

  const h = makeDb();
  try {
    for (let index = 0; index < 12; index += 1) {
      insertResolved(h.db, { id: `early_${index}`, drivers: driversFor(index, index % 2 === 0), outcome: 112 });
    }
    assert.equal(recalibrateLayerWeights(h.db, { now: AS_OF.toISOString() }).recalibrated, false);

    for (let index = 0; index < 40; index += 1) {
      // Le marché monte puis baisse : `fondamentaux` a toujours raison, `actualites` toujours tort.
      const actual = index % 2 === 0 ? 1 : -1;
      const drivers = driversFor(index, true).map((driver) => ({
        ...driver,
        direction: driver.layer === 'fondamentaux' ? actual : driver.layer === 'actualites' ? -actual : driver.direction,
      }));
      insertResolved(h.db, {
        id: `recent_${index}`,
        issuedAt: '2026-10-01T08:00:00Z',
        resolvedAt: '2026-11-30T20:00:00Z',
        drivers,
        outcome: actual > 0 ? 112 : 88,
      });
    }
    // Résolution future : elle ne doit jamais influencer la recalibration.
    insertResolved(h.db, {
      id: 'future_1', issuedAt: '2027-01-01T08:00:00Z', targetDate: '2027-02-28',
      resolvedAt: '2027-02-28T20:00:00Z',
      drivers: [{ layer: 'actualites', direction: 1, intensity: 1, seriousness: 1, source_confidence: 1 }, ...driversFor(0, true)],
      outcome: 80,
    });

    const before = h.db.prepare("SELECT layer, weight FROM layer_weights WHERE regime = 'neutre'").all();
    const beforeByLayer = Object.fromEntries(before.map((row) => [row.layer, row.weight]));
    const result = recalibrateLayerWeights(h.db, { now: AS_OF.toISOString() });
    assert.equal(result.recalibrated, true);
    assert.equal(result.n_observations, 52);
    const total = result.weights.reduce((sum, row) => sum + row.weight, 0);
    assert.ok(Math.abs(total - 1) < 1e-9, `Somme exactement 1 (${total})`);
    for (const row of result.weights) {
      assert.ok(row.weight >= 0.05 && row.weight <= 0.35);
      assert.ok(Number.isFinite(row.effective_observations));
      assert.ok(row.brier === null || (row.brier >= 0 && row.brier <= 1));
    }
    const fundamental = result.weights.find((row) => row.layer === 'fondamentaux');
    const news = result.weights.find((row) => row.layer === 'actualites');
    assert.ok(fundamental.weight > beforeByLayer.fondamentaux, 'La couche fiable doit gagner du poids');
    assert.ok(news.weight < beforeByLayer.actualites, 'La couche systématiquement erronée doit en perdre');

    // Deux appels consécutifs restent bornés et normalisés.
    const again = recalibrateLayerWeights(h.db, { now: AS_OF.toISOString() });
    assert.ok(Math.abs(again.weights.reduce((sum, row) => sum + row.weight, 0) - 1) < 1e-9);
    assert.ok(again.weights.every((row) => row.weight >= 0.05 && row.weight <= 0.35));
    // Contrat historique préservé.
    assert.equal(recalibrateWeights(h.db, { now: AS_OF.toISOString() }).recalibrated, true);
  } finally { h.close(); }
});

test('Backtest : rééquilibrage coûteux, métriques de risque et méthodologie explicite', () => {
  const h = makeDb();
  try {
    h.db.prepare(`INSERT INTO companies (ticker, name, sector, country, currency, source, created, updated)
      VALUES ('BBB.PA', 'Société B', 'Industrie', 'FR', 'EUR', 'fixture:autorisee', ?, ?)`)
      .run(AS_OF.toISOString(), AS_OF.toISOString());
    for (let index = 0; index < 1000; index += 1) {
      const date = new Date(Date.parse('2024-01-02T00:00:00Z') + index * 86400000);
      if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
      const iso = date.toISOString().slice(0, 10);
      const insert = h.db.prepare(`INSERT OR REPLACE INTO quotes_daily (ticker, date, close, source, close_verified_at, close_verification, created, updated)
        VALUES (?, ?, ?, 'fixture:cours', ?, 'Clôture de fixture', ?, ?)`);
      insert.run('AAA.PA', iso, 100 + index * 0.12 + 8 * Math.sin(index / 9), `${iso}T19:00:00Z`, AS_OF.toISOString(), AS_OF.toISOString());
      insert.run('BBB.PA', iso, 80 - index * 0.02 + 3 * Math.cos(index / 13), `${iso}T19:00:00Z`, AS_OF.toISOString(), AS_OF.toISOString());
    }
    const allocations = [{ ticker: 'AAA.PA', weight: 0.6 }, { ticker: 'BBB.PA', weight: 0.4 }];
    const free = historicalBacktest(h.db, allocations, { now: AS_OF, years: 2 });
    const costly = historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, rebalance: 'monthly', transactionCostBps: 100 });
    assert.ok(free.total_return !== null && costly.total_return !== null);
    assert.ok(costly.total_return < free.total_return, 'Les frais de rééquilibrage doivent réduire la performance');
    assert.equal(free.methodology.rebalancing.frequency, 'none');
    assert.ok(free.methodology.limitations.some((line) => line.includes('excluding dividends')));
    assert.ok(!free.methodology.limitations.some((line) => line.includes('rééquilibrage')));
    assert.ok(costly.methodology.limitations.some((line) => line.includes('rebalancing fees')));
    assert.ok(costly.methodology.risk_metrics.initial_cost_pct > 0);
    assert.ok(costly.methodology.risk_metrics.turnover_pct > 0);
    assert.equal(costly.methodology.risk_metrics.rebalance_count > 0, true);
    // Omega (Vibe-Trading, MIT) : présent, fini, et > 0 sur une série mixte.
    assert.ok(Number.isFinite(costly.methodology.risk_metrics.omega_ratio));
    assert.ok(costly.methodology.risk_metrics.omega_ratio > 0);
    const bootstrapped = historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, bootstrapSamples: 120 });
    assert.equal(bootstrapped.methodology.bootstrap.samples, 120);
    assert.ok(bootstrapped.methodology.bootstrap.probability_positive_pct >= 0);
    assert.equal(bootstrapped.methodology.bootstrap.total_return_pct_ci90.length, 2);
  } finally { h.close(); }
});

test('Pipeline : le modèle v2 est exposé et les probabilités de scénarios sont cohérentes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-pipeline-v2-'));
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(tmp, 'test.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup') },
  });
  try {
    const run = await ctx.pipeline.runForCompany('AIR.PA', { horizon: '3M' });
    const forecast = run.forecast;
    assert.equal(forecast.model.name, FORECAST_MODEL.name);
    assert.equal(forecast.model.distribution, 'student_t_logreturn');
    assert.ok(forecast.model.degrees_of_freedom >= 4);
    assert.ok(forecast.p10 < forecast.p50 && forecast.p50 < forecast.p90);
    assert.ok(forecast.market_regime.regime.length > 0);
    const scenarios = forecast.scenarios;
    assert.ok(Math.abs(scenarios.base.probability + scenarios.bull.probability + scenarios.bear.probability - 1) < 0.011);
    assert.ok(run.artifacts.stages.forecast.data_quality.score >= 0);
    const stored = ctx.db.prepare('SELECT drivers_json, scenarios_json, model_json FROM forecasts WHERE id = ?').get(forecast.id);
    assert.ok(JSON.parse(stored.drivers_json).length > 0);
    const storedModel = JSON.parse(stored.model_json);
    assert.equal(storedModel.distribution, 'student_t_logreturn');
    assert.equal(storedModel.version, FORECAST_MODEL.version);
    assert.ok(storedModel.calibration_scope);
    assert.ok(Number.isFinite(storedModel.mean_return_pct));
    assert.ok(JSON.parse(stored.scenarios_json).bull.probability > 0);
    assert.ok(forecast.epistemic.estimations.length >= 3, 'Les estimations doivent expliquer le modèle et la calibration');
    const scorecard = await import('../src/engine/learning.js').then((module) => module.computeCalibrationScorecard(ctx.db));
    assert.ok(Array.isArray(scorecard.calibration_curve));
    assert.ok(scorecard.interval_metrics && scorecard.interval_metrics.n === 0);
    assert.ok(Array.isArray(scorecard.layer_performance));
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('A3 — le régime est descriptif : il n\'entre dans aucune formule de dérive', () => {
  const quotes = Array.from({ length: 300 }, (_, index) => ({
    date: new Date(Date.UTC(2024, 0, 1) + index * 86400000).toISOString().slice(0, 10),
    close: 100 * Math.exp(0.0004 * index + 0.01 * Math.sin(index / 7)),
    source: 'test',
  }));
  const features = buildMarketFeatures(quotes, { now: new Date('2024-10-27T20:00:00Z'), ticker: 'TEST.PA', timezone: 'UTC' });
  const drifts = ['neutre', 'stress', 'haussier', 'baissier', 'indetermine', 'crise', 'expansion']
    .map((regime) => projectForecastDistribution(features, { regime, horizonDays: 90 }).model.log_drift);
  assert.equal(new Set(drifts).size, 1, `la dérive varie avec le régime : ${drifts.join(', ')}`);
});

test('Prévisions : une action à très bas prix garde trois niveaux distincts, et la même espérance que les autres', () => {
  const quotes = syntheticQuotes({ days: 420 });
  const options = { now: new Date('2025-07-25T20:00:00Z'), ticker: 'AAA.PA', timezone: 'Europe/Paris' };
  const last = quotes.filter((quote) => quote.date <= '2025-07-25').at(-1).close;
  const at = (price) => {
    const scaled = quotes.map((quote) => ({ ...quote, close: quote.close * price / last }));
    const { p10, p50, p90 } = projectForecastDistribution(buildMarketFeatures(scaled, options), { compositeScore: 0.4, signalCoverage: 0.85, horizonDays: 90, regime: 'neutre' });
    return { p10, p50, p90, expected: p50 / price - 1 };
  };
  const usual = at(100).expected;
  for (const price of [0.0001, 0.0003, 0.0009]) {
    const level = at(price);
    assert.ok(level.p10 < level.p50 && level.p50 < level.p90, JSON.stringify(level));
    assert.ok(Math.abs(level.expected - usual) < 0.01, `${price}: ${level.expected} against ${usual}`);
    for (const value of [level.p10, level.p50, level.p90]) assert.ok(String(value).length <= 8, `readable: ${value}`);
  }
});
