import { displayValue } from '../valueLabels.js';
import crypto from 'node:crypto';
import { slugify } from '../vault/vaultClient.js';
import { assertOutcomePrice, httpError } from '../errors.js';
import { hasVerifiedOutcome, marketDate } from './marketQuotes.js';
import {
  clamp,
  intervalScore,
  logLoss,
  mean,
  pinballLoss,
} from './statistics.js';
import { summarizeBinaryCalibration } from './calibration.js';
import { recalibrateLayerWeights } from './recalibration.js';
import { forecastError } from './forecastError.js';
import { priceInSharesOf } from './stockSplits.js';
import { partAtFault } from './partAtFault.js';
import { readable } from './readable.js';

async function replayForecastLessons(db, vault, forecastId) {
  if (!vault || vault.db !== db || typeof vault.replayQueue !== 'function') return false;
  const pending = db.prepare(`SELECT q.note_id FROM vault_queue q JOIN lessons l ON l.id = q.note_id
    WHERE l.trigger_forecast = ?`).all(forecastId);
  for (const row of pending) await vault.replayQueue({ noteId: row.note_id });
  return Boolean(db.prepare(`SELECT 1 FROM vault_queue q JOIN lessons l ON l.id = q.note_id
    WHERE l.trigger_forecast = ? LIMIT 1`).get(forecastId));
}

function misled(fault, part) {
  if (fault.key === 'no_part') return 'No part of the forecast pointed the wrong way: the move was larger than expected';
  return `What misled it most: ${part}${fault.direction === null ? '' : `, a layer that pointed ${fault.direction > 0 ? 'up' : 'down'}`}`;
}

/**
 * La résolution, la recommandation, la leçon et son outbox vault sont atomiques en SQLite.
 * L'écriture distante a lieu après COMMIT et peut être rejouée sans doubler la leçon.
 */
export async function resolveForecast(db, vault, forecastId, outcomePrice, { resolvedAt = new Date().toISOString(), quoteDate = null, quoteSource = null, quoteVerifiedAt = null, quoteVerification = null, timezone = 'Europe/Paris' } = {}) {
  const givenPrice = assertOutcomePrice(outcomePrice);
  const fc = db.prepare('SELECT * FROM forecasts WHERE id = ?').get(forecastId);
  if (!fc) throw httpError(404, `Forecast not found: ${forecastId}`);
  const price = priceInSharesOf(db, fc.ticker, fc.issued_at, givenPrice);
  if (fc.status !== 'open') {
    const vaultQueued = await replayForecastLessons(db, vault, forecastId);
    const outcomeVerified = hasVerifiedOutcome(fc, { timezone });
    return {
      forecast_id: forecastId, outcome_price: fc.outcome_price,
      outcome_quote_date: fc.outcome_quote_date ?? null, outcome_quote_source: fc.outcome_quote_source ?? null,
      outcome_verified: outcomeVerified, requested_outcome_price: givenPrice,
      error_pct: fc.error_pct, direction_correct: fc.direction_correct === null ? null : Boolean(fc.direction_correct),
      in_band: fc.in_band === null ? null : Boolean(fc.in_band), brier: outcomeVerified ? fc.brier : null,
      lesson: null, vault_queued: vaultQueued, already_resolved: true,
    };
  }

  const resolvedTime = new Date(resolvedAt);
  if (!Number.isFinite(resolvedTime.getTime()) || resolvedTime.getTime() > Date.now()) throw httpError(400, 'Invalid or future resolution date.');
  const verified = hasVerifiedOutcome({ ...fc, resolved_at: resolvedAt, outcome_price: price, outcome_quote_date: quoteDate,
    outcome_quote_source: quoteSource, outcome_quote_verified_at: quoteVerifiedAt, outcome_quote_verification: quoteVerification },
  { now: resolvedTime, timezone });
  if ((quoteVerifiedAt !== null || quoteVerification !== null) && !verified) throw httpError(400, 'Close attestation incompatible with the maturity or resolution date.');

  const predictedMove = fc.p50 - fc.reference_price;
  const actualMove = price - fc.reference_price;
  const errorPct = Number((((price - fc.p50) / Math.max(0.01, fc.p50)) * 100).toFixed(2));
  const directionCorrect = (predictedMove >= 0 && actualMove >= 0) || (predictedMove < 0 && actualMove < 0) ? 1 : 0;
  const inBand = (price >= fc.p10 && price <= fc.p90) ? 1 : 0;
  const brier = verified ? Number(Math.pow(fc.confidence - directionCorrect, 2).toFixed(4)) : null;
  let lesson = null;
  let note = null;
  if (verified && (Math.abs(errorPct) > 10 || directionCorrect === 0)) {
    const fault = partAtFault(fc, price);
    const isLayer = fault.direction !== null;
    const part = displayValue(fault.key);
    const errorType = directionCorrect === 0 ? 'direction_fausse' : 'amplitude_hors_cible';
    const suffix = crypto.createHash('sha256').update(forecastId).digest('hex').slice(0, 12);
    const lessonId = `lesson_${resolvedAt.slice(0, 10)}_${slugify(fc.ticker)}_${suffix}`;
    lesson = {
      id: lessonId, date: resolvedAt.slice(0, 10), ticker: fc.ticker, trigger_forecast: forecastId,
      responsible_layer: fault.key, error_type: errorType, error_pct: errorPct,
      description: `${errorPct}% gap on ${fc.ticker} (actual ${readable(price)} vs P50 ${readable(fc.p50)}, direction ${directionCorrect ? 'correct' : 'wrong'}). ${misled(fault, part)}.`,
      policy_change: isLayer ? `Closer monitoring of layer ${part}; eligible for bounded recalibration at the next weekly cycle (if n ≥ 30).` : 'No layer of information to correct.',
    };
    note = {
      id: lesson.id, type: 'lesson', ticker: fc.ticker,
      filename: `LESSON--${lesson.date}--${slugify(fc.ticker)}-${suffix}.md`, status: 'open',
      links: [fc.ticker, forecastId], tags: ['apprentissage', fault.key, errorType],
      source: { name: 'learning-engine', url: null, retrieved_at: resolvedAt },
      autoBody: `# Lesson — ${fc.ticker} (${lesson.date})
- Triggering forecast: [[${forecastId}]]
- Part at fault: **${part}** · Type: **${errorType}** (${errorPct}%)
- Finding: ${lesson.description}
- Action: ${lesson.policy_change}`,
    };
    if (vault && (vault.db !== db || typeof vault.enqueueWrite !== 'function' || typeof vault.replayQueue !== 'function')) {
      throw new Error('The vault client must share the transactional database for the persistent queue.');
    }
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    const upd = db.prepare(`
      UPDATE forecasts
      SET status = 'resolved', resolved_at = ?, outcome_price = ?, error_pct = ?, direction_correct = ?, in_band = ?, brier = ?, updated = ?,
          outcome_quote_date = ?, outcome_quote_source = ?, outcome_quote_verified_at = ?, outcome_quote_verification = ?
      WHERE id = ? AND status = 'open'
    `).run(resolvedAt, price, errorPct, directionCorrect, inBand, brier, resolvedAt, quoteDate, quoteSource, quoteVerifiedAt, quoteVerification, forecastId);
    if (upd.changes === 0) {
      db.exec('COMMIT;');
      return resolveForecast(db, vault, forecastId, outcomePrice, { resolvedAt, quoteDate, quoteSource, quoteVerifiedAt, quoteVerification, timezone });
    }
    db.prepare(`UPDATE recommendations SET status = ?, outcome = ?, updated = ? WHERE forecast_id = ?`).run(
      directionCorrect ? 'tenue' : 'invalidée',
      `${verified ? 'Attested close' : 'Unverified supplied price'} ${price} vs P50 ${fc.p50} (error ${errorPct}%${brier === null ? '; excluded from calibration' : `, Brier ${brier}`})`,
      resolvedAt, forecastId);
    if (lesson) {
      db.prepare(`INSERT INTO lessons
        (id, date, ticker, trigger_forecast, responsible_layer, error_type, error_pct, description, policy_change, applied, source, schema_version, created, updated)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'learning-engine', 1, ?, ?)`)
        .run(lesson.id, lesson.date, lesson.ticker, lesson.trigger_forecast, lesson.responsible_layer, lesson.error_type,
          lesson.error_pct, lesson.description, lesson.policy_change, resolvedAt, resolvedAt);
      if (vault) vault.enqueueWrite(note, 'Waiting for synchronization after resolution.');
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const vaultQueued = note && vault ? await replayForecastLessons(db, vault, forecastId) : false;
  return { forecast_id: forecastId, outcome_price: price, outcome_quote_date: quoteDate, outcome_quote_source: quoteSource,
    outcome_quote_verified_at: quoteVerifiedAt, outcome_quote_verification: quoteVerification, outcome_verified: verified,
    error_pct: errorPct, direction_correct: Boolean(directionCorrect), in_band: Boolean(inBand), brier, lesson,
    vault_queued: vaultQueued, already_resolved: false };
}

export function recalibrateWeights(db, options = {}) {
  // Contrat historique conservé : la logique v2 (pondération temporelle,
  // rétrécissement bayésien, normalisation exacte) vit dans recalibration.js.
  return recalibrateLayerWeights(db, options);
}

export async function computeCalibrationScorecard(db, vault = null, { now = new Date(), timezone = 'Europe/Paris' } = {}) {
  const allResolved = db.prepare("SELECT * FROM forecasts WHERE status = 'resolved' ORDER BY resolved_at ASC").all();
  const resolved = allResolved.filter((row) => hasVerifiedOutcome(row, { now, timezone }));
  const openCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
  const n = resolved.length;
  const rounded = (value, digits) => value === null || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
  const brierValues = (rows) => rows.map((f) => f.brier).filter((v) => Number.isFinite(v) && v >= 0 && v <= 1);
  const directionValues = (rows) => rows.map((f) => f.direction_correct).filter((v) => v === 0 || v === 1);
  const coverageValues = resolved.map((f) => f.in_band).filter((v) => v === 0 || v === 1);
  const priceRows = resolved.filter((f) => [f.p10, f.p50, f.p90, f.outcome_price, f.reference_price].every(Number.isFinite) &&
    f.reference_price > 0 && f.p10 > 0 && f.p10 < f.p50 && f.p50 < f.p90);
  const biases = priceRows.map((f) => (f.p50 - f.outcome_price) / f.reference_price);
  const hit = mean(directionValues(resolved));
  const coverageMean = mean(coverageValues);
  const brierMean = rounded(mean(brierValues(resolved)), 4);
  const hitRate = hit === null ? null : rounded(hit * 100, 2);
  const coverage = coverageMean === null ? null : rounded(coverageMean * 100, 2);
  const bias = rounded(mean(biases), 4);

  // Diagnostic probabiliste : Brier/log-loss, compétence face au taux de base,
  // courbe de fiabilité. Aucune observation manquante n'est imputée.
  const binarySamples = resolved
    .filter((f) => Number.isFinite(f.confidence) && (f.direction_correct === 0 || f.direction_correct === 1))
    .map((f) => ({ probability: clamp(f.confidence, 0.001, 0.999), outcome: f.direction_correct ? 1 : 0, weight: 1 }));
  const binary = summarizeBinaryCalibration(binarySamples, { bins: 5 });
  const logLossMean = binarySamples.length
    ? rounded(mean(binarySamples.map((sample) => logLoss(sample.probability, sample.outcome))), 4)
    : null;

  // Diagnostics d'intervalle : Pinball (quantiles), interval score de Gneiting
  // et largeur relative. Les prix sont normalisés par le cours de référence
  // afin que des titres de niveaux très différents restent comparables.
  const pinball = { p10: [], p50: [], p90: [] };
  const intervalScores = [];
  const widths = [];
  for (const row of priceRows) {
    const scale = row.reference_price;
    pinball.p10.push(pinballLoss(row.outcome_price, row.p10, 0.10) / scale * 100);
    pinball.p50.push(pinballLoss(row.outcome_price, row.p50, 0.50) / scale * 100);
    pinball.p90.push(pinballLoss(row.outcome_price, row.p90, 0.90) / scale * 100);
    const score = intervalScore(row.outcome_price, row.p10, row.p90, 0.20);
    if (Number.isFinite(score)) intervalScores.push(score / scale * 100);
    widths.push((row.p90 - row.p10) / scale * 100);
  }
  const intervalMetrics = {
    n: priceRows.length,
    pinball_p10: rounded(mean(pinball.p10), 4),
    pinball_p50: rounded(mean(pinball.p50), 4),
    pinball_p90: rounded(mean(pinball.p90), 4),
    mean_interval_score_pct: rounded(mean(intervalScores), 4),
    mean_width_pct: rounded(mean(widths), 4),
    coverage_pct: coverage,
    coverage_target_ok: coverage === null ? null : coverage >= 73 && coverage <= 87,
    note: 'Losses normalized in % of the reference price; lower = better.',
  };

  const medianError = forecastError(priceRows, { timezone });

  const horizons = [...new Set(resolved.map((f) => f.horizon || 'inconnu'))].sort();
  const coverageByHorizon = Object.fromEntries(horizons.map((horizon) => {
    const rows = resolved.filter((f) => (f.horizon || 'inconnu') === horizon);
    const values = rows.map((f) => f.in_band).filter((v) => v === 0 || v === 1);
    const horizonHit = mean(directionValues(rows));
    const avgs = values.length ? mean(values) * 100 : null;
    return [horizon, {
      n: rows.length,
      coverage_pct: rounded(avgs, 2),
      hit_rate: horizonHit === null ? null : rounded(horizonHit * 100, 2),
      brier: rounded(mean(brierValues(rows)), 4),
    }];
  }));

  // Performance par couche : force du signal utilisée comme pondération, donc
  // une couche à faible conviction ne peut pas dominer le diagnostic.
  const layerStats = new Map();
  for (const row of resolved) {
    let drivers = [];
    try {
      const parsed = JSON.parse(row.drivers_json || '[]');
      drivers = Array.isArray(parsed) ? parsed : [];
    } catch { drivers = []; }
    const actualSign = (row.outcome_price - row.reference_price) >= 0 ? 1 : -1;
    for (const driver of drivers) {
      if (!driver?.layer || !Number.isFinite(driver.direction) || driver.direction === 0) continue;
      const intensity = clamp(Number(driver.intensity ?? 1), 0, 1);
      const seriousness = clamp(Number(driver.seriousness ?? 1), 0, 1);
      const sourceConfidence = clamp(Number(driver.source_confidence ?? 1), 0, 1);
      const strength = clamp(Math.abs(driver.direction) * intensity * seriousness * sourceConfidence, 0, 1);
      if (strength < 0.03) continue;
      if (!layerStats.has(driver.layer)) layerStats.set(driver.layer, { layer: driver.layer, signals: 0, weighted_strength: 0, weighted_hits: 0 });
      const stat = layerStats.get(driver.layer);
      stat.signals += 1;
      stat.weighted_strength += strength;
      stat.weighted_hits += strength * (Math.sign(driver.direction) === actualSign ? 1 : 0);
    }
  }
  const layerPerformance = [...layerStats.values()].map((stat) => {
    const raw = stat.weighted_strength > 0 ? stat.weighted_hits / stat.weighted_strength : null;
    const shrunk = stat.weighted_strength > 0 ? (stat.weighted_hits + 1) / (stat.weighted_strength + 2) : null;
    return {
      layer: stat.layer,
      n_signals: stat.signals,
      weighted_strength: Number(stat.weighted_strength.toFixed(3)),
      accuracy: rounded(raw, 4),
      shrunk_accuracy: rounded(shrunk, 4),
      status: stat.signals < 10 ? 'échantillon_insuffisant' : 'observé',
    };
  }).sort((a, b) => (b.accuracy ?? -1) - (a.accuracy ?? -1) || a.layer.localeCompare(b.layer));

  const nowMs = now.getTime();
  const windowStats = (days) => {
    const subset = resolved.filter((f) => {
      const date = Date.parse(f.resolved_at || f.updated);
      return Number.isFinite(date) && date <= nowMs && nowMs - date <= days * 86400000;
    });
    const subsetHit = mean(directionValues(subset));
    const subsetSamples = subset.filter((f) => Number.isFinite(f.confidence) && (f.direction_correct === 0 || f.direction_correct === 1));
    return {
      n: subset.length,
      hit_rate: subsetHit === null ? null : rounded(subsetHit * 100, 2),
      brier: rounded(mean(brierValues(subset)), 4),
      log_loss: subsetSamples.length ? rounded(mean(subsetSamples.map((f) => logLoss(clamp(f.confidence, 0.001, 0.999), f.direction_correct ? 1 : 0))), 4) : null,
    };
  };
  // Trois semaines calendaires consécutives, sans remplir les périodes absentes avec 0,25.
  const day = new Date(`${marketDate(now, timezone)}T00:00:00Z`);
  const dayOfWeek = day.getUTCDay() || 7;
  const thisMonday = day.getTime() - (dayOfWeek - 1) * 86400000;
  const weeklyMeans = [2, 1, 0].map((offset) => {
    const start = thisMonday - offset * 7 * 86400000;
    const end = start + 7 * 86400000;
    return mean(brierValues(resolved.filter((f) => {
      const instant = Date.parse(f.resolved_at || f.updated);
      if (!Number.isFinite(instant) || instant > nowMs) return false;
      const localDay = Date.parse(`${marketDate(new Date(instant), timezone)}T00:00:00Z`);
      return localDay >= start && localDay < end;
    })));
  });
  const brierAlert3w = weeklyMeans.every((v) => v !== null) && weeklyMeans[2] > weeklyMeans[1] && weeklyMeans[1] > weeklyMeans[0];

  const scorecard = {
    generated_at: now.toISOString(), n_resolved: allResolved.length, n_verified: n, n_unverified: allResolved.length - n, n_open: openCount,
    n_brier_scored: brierValues(resolved).length, n_direction_scored: directionValues(resolved).length,
    n_log_loss_scored: binarySamples.length,
    hit_rate: hitRate, brier_mean: brierMean,
    brier_target_ok: brierMean === null ? null : brierMean < 0.22,
    log_loss_mean: logLossMean,
    brier_skill_score: binary.brier_skill_score,
    expected_calibration_error: binary.expected_calibration_error,
    maximum_calibration_error: binary.maximum_calibration_error,
    base_rate: binary.base_rate,
    mean_probability: binary.mean_probability,
    calibration_curve: binary.reliability,
    coverage_p10_p90: coverage, coverage_target_ok: coverage === null ? null : coverage >= 73 && coverage <= 87,
    directional_bias: bias, brier_alert_3w: brierAlert3w,
    interval_metrics: intervalMetrics,
    median_error: medianError,
    coverage_by_horizon: coverageByHorizon,
    layer_performance: layerPerformance,
    windows: { '3M': windowStats(90), '6M': windowStats(180), '12M': windowStats(365) },
  };

  if (vault) {
    const display = (value, unit = '') => value === null ? 'Missing data' : `${value}${unit}`;
    const curveText = scorecard.calibration_curve.filter((bucket) => bucket.n > 0)
      .map((bucket) => `[${bucket.lower.toFixed(2)}–${bucket.upper.toFixed(2)}] predicted ${bucket.mean_predicted?.toFixed(2) ?? 'n/a'} / observed ${bucket.observed_frequency?.toFixed(2) ?? 'n/a'} (${bucket.n})`).join(' · ') || 'insufficient data';
    const layerText = layerPerformance.length
      ? layerPerformance.map((item) => `${displayValue(item.layer)} ${item.accuracy === null ? 'n/a' : `${(item.accuracy * 100).toFixed(1)} %`}${item.status === 'échantillon_insuffisant' ? ' (n<10)' : ''}`).join(' · ')
      : 'no usable signal';
    await vault.upsertNote({
      id: 'calibration_scorecard', type: 'calibration', folder: '11_Apprentissage', filename: 'CALIBRATION.md',
      status: brierAlert3w ? 'alert' : (n ? 'ok' : 'incomplet'), tags: ['calibration', 'apprentissage'],
      autoBody: `# Calibration scorecard — AEGIS
- Resolved forecasts: **${allResolved.length}** (open: ${openCount}) · Attested outcomes retained: **${n}** · Excluded for lack of reliable provenance: **${allResolved.length - n}**
- Historical, unattested manual and demo resolutions do not take part in calibration.
- Correct direction: **${display(hitRate, '%')}** (${scorecard.n_direction_scored} observations)
- Mean Brier: **${display(brierMean)}** (${scorecard.n_brier_scored} observations)
- Mean log-loss: **${display(logLossMean)}** · Brier skill: **${display(scorecard.brier_skill_score)}** · ECE: **${display(scorecard.expected_calibration_error)}**
- P10–P90 coverage: **${display(coverage, '%')}** (target 73–87%)
- Normalized pinball: **P10 ${display(intervalMetrics.pinball_p10)} · P50 ${display(intervalMetrics.pinball_p50)} · P90 ${display(intervalMetrics.pinball_p90)}**; interval score **${display(intervalMetrics.mean_interval_score_pct)}**
- Mean error of the median: **${display(medianError.mean_error_pct, '%')}**, against **${display(medianError.no_change_error_pct, '%')}** for "the price will not move"; better in ${medianError.months_better} of ${medianError.months_compared} months with enough forecasts
- Reliability curve: ${curveText}
- Performance by layer (accuracy weighted by signal strength): ${layerText}
- Directional bias: **${display(bias)}**
- 3-week degradation alert: **${brierAlert3w ? 'ACTIVE — MANDATORY REVIEW' : 'not triggered or insufficient data'}**`,
    });
  }
  return scorecard;
}
