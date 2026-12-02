import { slugify } from '../vault/vaultClient.js';
import { assertOutcomePrice, httpError } from '../errors.js';

/**
 * Résout une prévision à échéance. Idempotente : une prévision déjà résolue n'est ni
 * réécrite ni suivie d'une seconde leçon — on renvoie l'état stocké avec `already_resolved`.
 */
export async function resolveForecast(db, vault, forecastId, outcomePrice, { resolvedAt = new Date().toISOString() } = {}) {
  const price = assertOutcomePrice(outcomePrice);
  const fc = db.prepare('SELECT * FROM forecasts WHERE id = ?').get(forecastId);
  if (!fc) throw httpError(404, `Prévision introuvable : ${forecastId}`);
  if (fc.status !== 'open') {
    return {
      forecast_id: forecastId,
      outcome_price: fc.outcome_price,
      requested_outcome_price: price,
      error_pct: fc.error_pct,
      direction_correct: Boolean(fc.direction_correct),
      in_band: Boolean(fc.in_band),
      brier: fc.brier,
      lesson: null,
      already_resolved: true,
    };
  }

  const predictedMove = fc.p50 - fc.reference_price;
  const actualMove = price - fc.reference_price;
  const errorPct = Number((((price - fc.p50) / Math.max(0.01, fc.p50)) * 100).toFixed(2));
  const directionCorrect = (predictedMove >= 0 && actualMove >= 0) || (predictedMove < 0 && actualMove < 0) ? 1 : 0;
  const inBand = (price >= fc.p10 && price <= fc.p90) ? 1 : 0;
  const brier = Number(Math.pow(fc.confidence - directionCorrect, 2).toFixed(4));

  // Garde `AND status = 'open'` : deux résolutions concurrentes ne peuvent pas doubler la leçon
  const upd = db.prepare(`
    UPDATE forecasts
    SET status = 'resolved', resolved_at = ?, outcome_price = ?, error_pct = ?, direction_correct = ?, in_band = ?, brier = ?, updated = ?
    WHERE id = ? AND status = 'open'
  `).run(resolvedAt, price, errorPct, directionCorrect, inBand, brier, resolvedAt, forecastId);
  if (upd.changes === 0) {
    return { forecast_id: forecastId, outcome_price: null, requested_outcome_price: price, error_pct: null, direction_correct: false, in_band: false, brier: null, lesson: null, already_resolved: true };
  }

  // Mettre à jour la recommandation associée si présente
  db.prepare(`
    UPDATE recommendations
    SET status = ?, outcome = ?, updated = ?
    WHERE forecast_id = ?
  `).run(
    directionCorrect ? 'tenue' : 'invalidée',
    `Clôture ${price} vs P50 ${fc.p50} (erreur ${errorPct} %, Brier ${brier})`,
    resolvedAt,
    forecastId
  );

  // Attribution d'erreur & création de leçon si |erreur| > 10 % ou direction fausse (§9.6)
  let lesson = null;
  if (Math.abs(errorPct) > 10 || directionCorrect === 0) {
    const drivers = JSON.parse(fc.drivers_json || '[]');
    const actualSign = actualMove >= 0 ? 1 : -1;
    let worst = drivers[0] || { layer: 'fondamentaux', direction: 0, weight: 0.25 };
    let worstPenalty = -Infinity;
    for (const d of drivers) {
      const penalty = Math.sign(d.direction || 0) !== actualSign
        ? Math.abs((d.direction || 0) * (d.weight || 0.1))
        : 0;
      if (penalty > worstPenalty) {
        worstPenalty = penalty;
        worst = d;
      }
    }

    const errorType = directionCorrect === 0 ? 'direction_fausse' : 'amplitude_hors_cible';
    const lessonId = `lesson_${resolvedAt.slice(0, 10)}_${slugify(fc.ticker)}_${slugify(forecastId).slice(-6)}`;
    lesson = {
      id: lessonId,
      date: resolvedAt.slice(0, 10),
      ticker: fc.ticker,
      trigger_forecast: forecastId,
      responsible_layer: worst.layer,
      error_type: errorType,
      error_pct: errorPct,
      description: `Écart de ${errorPct} % sur ${fc.ticker} (réalisé ${price} vs P50 ${fc.p50}, direction ${directionCorrect ? 'correcte' : 'fausse'}). Couche principalement fautive : ${worst.layer} (direction prévue ${worst.direction}).`,
      policy_change: `Surveillance renforcée de la couche ${worst.layer} ; éligible à la recalibration bornée au prochain cycle hebdomadaire (si n ≥ 30).`,
    };

    db.prepare(`
      INSERT OR REPLACE INTO lessons
      (id, date, ticker, trigger_forecast, responsible_layer, error_type, error_pct, description, policy_change, applied, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'learning-engine', 1, ?, ?)
    `).run(
      lesson.id, lesson.date, lesson.ticker, lesson.trigger_forecast,
      lesson.responsible_layer, lesson.error_type, lesson.error_pct,
      lesson.description, lesson.policy_change, resolvedAt, resolvedAt
    );

    if (vault) {
      await vault.upsertNote({
        id: lesson.id,
        type: 'lesson',
        ticker: fc.ticker,
        filename: `LESSON--${lesson.date}--${slugify(fc.ticker)}-${slugify(forecastId).slice(-6)}.md`,
        status: 'open',
        links: [fc.ticker, forecastId],
        tags: ['apprentissage', worst.layer, errorType],
        source: { name: 'learning-engine', url: null, retrieved_at: resolvedAt },
        autoBody: `# Enseignement — ${fc.ticker} (${lesson.date})
- Prévision déclencheuse : [[${forecastId}]]
- Couche responsable : **${worst.layer}** · Type : **${errorType}** (${errorPct} %)
- Constat : ${lesson.description}
- Action : ${lesson.policy_change}`,
      });
    }
  }

  return { forecast_id: forecastId, outcome_price: price, error_pct: errorPct, direction_correct: Boolean(directionCorrect), in_band: Boolean(inBand), brier, lesson, already_resolved: false };
}

export function recalibrateWeights(db, { regime = 'neutre', now = new Date().toISOString() } = {}) {
  const resolved = db.prepare("SELECT * FROM forecasts WHERE status = 'resolved' AND regime = ?").all(regime);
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

export async function computeCalibrationScorecard(db, vault = null) {
  const resolved = db.prepare("SELECT * FROM forecasts WHERE status = 'resolved' ORDER BY resolved_at ASC").all();
  const openCount = db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE status = 'open'").get().c;
  const n = resolved.length;
  if (n === 0) {
    return {
      n_resolved: 0,
      n_open: openCount,
      hit_rate: null,
      brier_mean: null,
      coverage_p10_p90: null,
      coverage_target_ok: null,
      directional_bias: null,
      brier_alert_3w: false,
      windows: {},
    };
  }

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
  const hitRate = Number((mean(resolved.map((f) => f.direction_correct || 0)) * 100).toFixed(2));
  const brierMean = Number(mean(resolved.map((f) => f.brier ?? 0.25)).toFixed(4));
  const coverage = Number((mean(resolved.map((f) => f.in_band || 0)) * 100).toFixed(2));
  const bias = Number(mean(resolved.map((f) => (f.p50 - f.outcome_price) / Math.max(0.01, f.reference_price))).toFixed(4));

  // Vérifier si le Brier se dégrade 3 périodes glissantes consécutives
  let brierAlert3w = false;
  if (n >= 12) {
    const q = Math.floor(n / 4);
    const b1 = mean(resolved.slice(0, q).map((f) => f.brier ?? 0.25));
    const b2 = mean(resolved.slice(q, 2 * q).map((f) => f.brier ?? 0.25));
    const b3 = mean(resolved.slice(2 * q, 3 * q).map((f) => f.brier ?? 0.25));
    const b4 = mean(resolved.slice(3 * q).map((f) => f.brier ?? 0.25));
    brierAlert3w = b4 > b3 && b3 > b2 && b2 > b1;
  }

  const nowMs = Date.now();
  const windowStats = (days) => {
    const subset = resolved.filter((f) => nowMs - Date.parse(f.resolved_at || f.updated) <= days * 86400000);
    if (subset.length === 0) return { n: 0, hit_rate: null, brier: null };
    return {
      n: subset.length,
      hit_rate: Number((mean(subset.map((f) => f.direction_correct || 0)) * 100).toFixed(2)),
      brier: Number(mean(subset.map((f) => f.brier ?? 0.25)).toFixed(4)),
    };
  };

  const scorecard = {
    generated_at: new Date().toISOString(),
    n_resolved: n,
    n_open: openCount,
    hit_rate: hitRate,
    brier_mean: brierMean,
    brier_target_ok: brierMean < 0.22,
    coverage_p10_p90: coverage,
    coverage_target_ok: coverage >= 73 && coverage <= 87,
    directional_bias: bias,
    brier_alert_3w: brierAlert3w,
    windows: {
      '3M': windowStats(90),
      '6M': windowStats(180),
      '12M': windowStats(365),
    },
  };

  if (vault) {
    await vault.upsertNote({
      id: 'calibration_scorecard',
      type: 'calibration',
      folder: '11_Apprentissage',
      filename: 'CALIBRATION.md',
      status: brierAlert3w ? 'alert' : 'ok',
      tags: ['calibration', 'apprentissage'],
      autoBody: `# Scorecard de calibration — Méridien
- Prévisions résolues : **${n}** (ouvertes : ${openCount})
- Direction correcte : **${hitRate} %**
- Brier score moyen : **${brierMean}** (cible < 0,22 → ${scorecard.brier_target_ok ? 'ATTEINTE' : 'HORS CIBLE'})
- Couverture réelle P10–P90 : **${coverage} %** (cible 80 % ± 7 pts → ${scorecard.coverage_target_ok ? 'OK' : 'À AJUSTER'})
- Biais directionnel : **${bias}**
- Alerte dégradation 3 semaines : **${brierAlert3w ? 'ACTIVE — REVUE OBLIGATOIRE' : 'non'}**`,
    });
  }

  return scorecard;
}
