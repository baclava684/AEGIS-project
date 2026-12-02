import crypto from 'node:crypto';
import { slugify } from '../vault/vaultClient.js';
import { assertOutcomePrice, httpError } from '../errors.js';
import { hasVerifiedOutcome, marketDate } from './marketQuotes.js';

async function replayForecastLessons(db, vault, forecastId) {
  if (!vault || vault.db !== db || typeof vault.replayQueue !== 'function') return false;
  const pending = db.prepare(`SELECT q.note_id FROM vault_queue q JOIN lessons l ON l.id = q.note_id
    WHERE l.trigger_forecast = ?`).all(forecastId);
  for (const row of pending) await vault.replayQueue({ noteId: row.note_id });
  return Boolean(db.prepare(`SELECT 1 FROM vault_queue q JOIN lessons l ON l.id = q.note_id
    WHERE l.trigger_forecast = ? LIMIT 1`).get(forecastId));
}

/**
 * La résolution, la recommandation, la leçon et son outbox vault sont atomiques en SQLite.
 * L'écriture distante a lieu après COMMIT et peut être rejouée sans doubler la leçon.
 */
export async function resolveForecast(db, vault, forecastId, outcomePrice, { resolvedAt = new Date().toISOString(), quoteDate = null, quoteSource = null, quoteVerifiedAt = null, quoteVerification = null, timezone = 'Europe/Paris' } = {}) {
  const price = assertOutcomePrice(outcomePrice);
  const fc = db.prepare('SELECT * FROM forecasts WHERE id = ?').get(forecastId);
  if (!fc) throw httpError(404, `Prévision introuvable : ${forecastId}`);
  if (fc.status !== 'open') {
    const vaultQueued = await replayForecastLessons(db, vault, forecastId);
    const outcomeVerified = hasVerifiedOutcome(fc, { timezone });
    return {
      forecast_id: forecastId, outcome_price: fc.outcome_price,
      outcome_quote_date: fc.outcome_quote_date ?? null, outcome_quote_source: fc.outcome_quote_source ?? null,
      outcome_verified: outcomeVerified, requested_outcome_price: price,
      error_pct: fc.error_pct, direction_correct: fc.direction_correct === null ? null : Boolean(fc.direction_correct),
      in_band: fc.in_band === null ? null : Boolean(fc.in_band), brier: outcomeVerified ? fc.brier : null,
      lesson: null, vault_queued: vaultQueued, already_resolved: true,
    };
  }

  const resolvedTime = new Date(resolvedAt);
  if (!Number.isFinite(resolvedTime.getTime()) || resolvedTime.getTime() > Date.now()) throw httpError(400, 'Date de résolution invalide ou future.');
  const verified = hasVerifiedOutcome({ ...fc, resolved_at: resolvedAt, outcome_price: price, outcome_quote_date: quoteDate,
    outcome_quote_source: quoteSource, outcome_quote_verified_at: quoteVerifiedAt, outcome_quote_verification: quoteVerification },
  { now: resolvedTime, timezone });
  if ((quoteVerifiedAt !== null || quoteVerification !== null) && !verified) throw httpError(400, 'Attestation de clôture incompatible avec l’échéance ou la date de résolution.');

  const predictedMove = fc.p50 - fc.reference_price;
  const actualMove = price - fc.reference_price;
  const errorPct = Number((((price - fc.p50) / Math.max(0.01, fc.p50)) * 100).toFixed(2));
  const directionCorrect = (predictedMove >= 0 && actualMove >= 0) || (predictedMove < 0 && actualMove < 0) ? 1 : 0;
  const inBand = (price >= fc.p10 && price <= fc.p90) ? 1 : 0;
  const brier = verified ? Number(Math.pow(fc.confidence - directionCorrect, 2).toFixed(4)) : null;
  let lesson = null;
  let note = null;
  if (verified && (Math.abs(errorPct) > 10 || directionCorrect === 0)) {
    const drivers = JSON.parse(fc.drivers_json || '[]');
    const actualSign = actualMove >= 0 ? 1 : -1;
    let worst = drivers[0] || { layer: 'fondamentaux', direction: 0, weight: 0.25 };
    let worstPenalty = -Infinity;
    for (const d of drivers) {
      const penalty = Math.sign(d.direction || 0) !== actualSign ? Math.abs((d.direction || 0) * (d.weight || 0.1)) : 0;
      if (penalty > worstPenalty) { worstPenalty = penalty; worst = d; }
    }
    const errorType = directionCorrect === 0 ? 'direction_fausse' : 'amplitude_hors_cible';
    const suffix = crypto.createHash('sha256').update(forecastId).digest('hex').slice(0, 12);
    const lessonId = `lesson_${resolvedAt.slice(0, 10)}_${slugify(fc.ticker)}_${suffix}`;
    lesson = {
      id: lessonId, date: resolvedAt.slice(0, 10), ticker: fc.ticker, trigger_forecast: forecastId,
      responsible_layer: worst.layer, error_type: errorType, error_pct: errorPct,
      description: `Écart de ${errorPct} % sur ${fc.ticker} (réalisé ${price} vs P50 ${fc.p50}, direction ${directionCorrect ? 'correcte' : 'fausse'}). Couche principalement fautive : ${worst.layer} (direction prévue ${worst.direction}).`,
      policy_change: `Surveillance renforcée de la couche ${worst.layer} ; éligible à la recalibration bornée au prochain cycle hebdomadaire (si n ≥ 30).`,
    };
    note = {
      id: lesson.id, type: 'lesson', ticker: fc.ticker,
      filename: `LESSON--${lesson.date}--${slugify(fc.ticker)}-${suffix}.md`, status: 'open',
      links: [fc.ticker, forecastId], tags: ['apprentissage', worst.layer, errorType],
      source: { name: 'learning-engine', url: null, retrieved_at: resolvedAt },
      autoBody: `# Enseignement — ${fc.ticker} (${lesson.date})
- Prévision déclencheuse : [[${forecastId}]]
- Couche responsable : **${worst.layer}** · Type : **${errorType}** (${errorPct} %)
- Constat : ${lesson.description}
- Action : ${lesson.policy_change}`,
    };
    if (vault && (vault.db !== db || typeof vault.enqueueWrite !== 'function' || typeof vault.replayQueue !== 'function')) {
      throw new Error('Le client vault doit partager la base transactionnelle pour la file persistante.');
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
      `${verified ? 'Clôture attestée' : 'Prix fourni non vérifié'} ${price} vs P50 ${fc.p50} (erreur ${errorPct} %${brier === null ? ' ; exclu de la calibration' : `, Brier ${brier}`})`,
      resolvedAt, forecastId);
    if (lesson) {
      db.prepare(`INSERT INTO lessons
        (id, date, ticker, trigger_forecast, responsible_layer, error_type, error_pct, description, policy_change, applied, source, schema_version, created, updated)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'learning-engine', 1, ?, ?)`)
        .run(lesson.id, lesson.date, lesson.ticker, lesson.trigger_forecast, lesson.responsible_layer, lesson.error_type,
          lesson.error_pct, lesson.description, lesson.policy_change, resolvedAt, resolvedAt);
      if (vault) vault.enqueueWrite(note, 'En attente de synchronisation après résolution.');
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

export function recalibrateWeights(db, { regime = 'neutre', now = new Date().toISOString(), timezone = 'Europe/Paris' } = {}) {
  const resolved = db.prepare("SELECT * FROM forecasts WHERE status = 'resolved' AND regime = ?").all(regime)
    .filter((row) => hasVerifiedOutcome(row, { now: new Date(now), timezone }));
  const currentWeights = db.prepare('SELECT * FROM layer_weights WHERE regime = ?').all(regime);

  // Règle stricte §9.6 : pas de modification si n < 30 dans le régime courant
  if (resolved.length < 30) {
    return {
      recalibrated: false,
      reason: `Échantillon insuffisant dans le régime « ${regime} » (n = ${resolved.length} < 30). Pondérations par défaut conservées.`,
      n_observations: resolved.length,
      weights: currentWeights,
    };
  }

  // Mesurer le pouvoir prédictif moyen par couche
  const layerStats = new Map();
  for (const w of currentWeights) {
    layerStats.set(w.layer, { hits: 0, total: 0 });
  }
  for (const fc of resolved) {
    const actualSign = (fc.outcome_price - fc.reference_price) >= 0 ? 1 : -1;
    const drivers = JSON.parse(fc.drivers_json || '[]');
    for (const d of drivers) {
      if (!layerStats.has(d.layer) || !d.direction) continue;
      const st = layerStats.get(d.layer);
      st.total += 1;
      if (Math.sign(d.direction) === actualSign) st.hits += 1;
    }
  }

  const rawNew = [];
  for (const w of currentWeights) {
    const st = layerStats.get(w.layer);
    const acc = st && st.total >= 10 ? st.hits / st.total : 0.5;
    // Ajustement borné (±0.03 max par cycle autour du poids courant, dans [0.05, 0.35])
    const delta = Math.max(-0.03, Math.min(0.03, (acc - 0.5) * 0.08));
    const bounded = Math.max(0.05, Math.min(0.35, w.weight + delta));
    rawNew.push({ layer: w.layer, weight: bounded, acc, total: st?.total || 0 });
  }

  const sumW = rawNew.reduce((a, b) => a + b.weight, 0) || 1;
  const upd = db.prepare(`
    UPDATE layer_weights
    SET weight = ?, n_observations = ?, updated_at = ?, justification = ?, updated = ?
    WHERE layer = ? AND regime = ?
  `);

  const updatedWeights = [];
  for (const item of rawNew) {
    const norm = Number((item.weight / sumW).toFixed(4));
    const justif = `Recalibration bornée sur n=${resolved.length} prévisions (${item.layer} acc=${(item.acc * 100).toFixed(1)} %)`;
    upd.run(norm, resolved.length, now, justif, now, item.layer, regime);
    updatedWeights.push({ layer: item.layer, weight: norm, accuracy: Number(item.acc.toFixed(3)) });
  }

  return {
    recalibrated: true,
    regime,
    n_observations: resolved.length,
    weights: updatedWeights,
  };
}

export async function computeCalibrationScorecard(db, vault = null, { now = new Date(), timezone = 'Europe/Paris' } = {}) {
  const allResolved = db.prepare("SELECT * FROM forecasts WHERE status = 'resolved' ORDER BY resolved_at ASC").all();
  const resolved = allResolved.filter((row) => hasVerifiedOutcome(row, { now, timezone }));
  const openCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
  const n = resolved.length;
  const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const rounded = (value, digits) => value === null ? null : Number(value.toFixed(digits));
  const brierValues = (rows) => rows.map((f) => f.brier).filter((v) => Number.isFinite(v) && v >= 0 && v <= 1);
  const directionValues = (rows) => rows.map((f) => f.direction_correct).filter((v) => v === 0 || v === 1);
  const coverageValues = resolved.map((f) => f.in_band).filter((v) => v === 0 || v === 1);
  const biases = resolved.filter((f) => Number.isFinite(f.p50) && Number.isFinite(f.outcome_price) && f.reference_price > 0)
    .map((f) => (f.p50 - f.outcome_price) / f.reference_price);
  const hit = mean(directionValues(resolved));
  const coverageMean = mean(coverageValues);
  const brierMean = rounded(mean(brierValues(resolved)), 4);
  const hitRate = hit === null ? null : rounded(hit * 100, 2);
  const coverage = coverageMean === null ? null : rounded(coverageMean * 100, 2);
  const bias = rounded(mean(biases), 4);

  const nowMs = now.getTime();
  const windowStats = (days) => {
    const subset = resolved.filter((f) => {
      const date = Date.parse(f.resolved_at || f.updated);
      return Number.isFinite(date) && date <= nowMs && nowMs - date <= days * 86400000;
    });
    const subsetHit = mean(directionValues(subset));
    return { n: subset.length, hit_rate: subsetHit === null ? null : rounded(subsetHit * 100, 2), brier: rounded(mean(brierValues(subset)), 4) };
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
    hit_rate: hitRate, brier_mean: brierMean,
    brier_target_ok: brierMean === null ? null : brierMean < 0.22,
    coverage_p10_p90: coverage, coverage_target_ok: coverage === null ? null : coverage >= 73 && coverage <= 87,
    directional_bias: bias, brier_alert_3w: brierAlert3w,
    windows: { '3M': windowStats(90), '6M': windowStats(180), '12M': windowStats(365) },
  };

  if (vault) {
    const display = (value, unit = '') => value === null ? 'Donnée manquante' : `${value}${unit}`;
    await vault.upsertNote({
      id: 'calibration_scorecard', type: 'calibration', folder: '11_Apprentissage', filename: 'CALIBRATION.md',
      status: brierAlert3w ? 'alert' : (n ? 'ok' : 'incomplet'), tags: ['calibration', 'apprentissage'],
      autoBody: `# Scorecard de calibration — Méridien
- Prévisions résolues : **${allResolved.length}** (ouvertes : ${openCount}) · Résultats attestés retenus : **${n}** · Exclus faute de provenance fiable : **${allResolved.length - n}**
- Les résolutions historiques, manuelles non attestées et de démonstration ne participent pas à la calibration.
- Direction correcte : **${display(hitRate, ' %')}** (${scorecard.n_direction_scored} observations)
- Brier moyen : **${display(brierMean)}** (${scorecard.n_brier_scored} observations)
- Couverture P10–P90 : **${display(coverage, ' %')}**
- Biais directionnel : **${display(bias)}**
- Alerte dégradation 3 semaines : **${brierAlert3w ? 'ACTIVE — REVUE OBLIGATOIRE' : 'non déclenchée ou données insuffisantes'}**`,
    });
  }
  return scorecard;
}
