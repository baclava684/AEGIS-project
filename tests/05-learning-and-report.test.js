import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { resolveForecast, recalibrateWeights, computeCalibrationScorecard } from '../src/engine/learning.js';
import { generateWeeklyReport, validateWeeklyReport } from '../src/engine/weeklyReport.js';
import { expectedClosingDate } from '../src/engine/marketQuotes.js';

test('Boucle d’apprentissage : résolution -> error_pct, Brier, lesson auto ; recalibration n<30 vs n>=30 ; rapport hebdo validé & banalité rejetée', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-learn-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    configOverrides: {
      dbPath: path.join(tmp, 'learn.db'),
      vaultPath: path.join(tmp, 'vault'),
    },
  });

  try {
    // 1. Créer une prévision ouverte puis la résoudre avec une erreur significative (> 10 %)
    const run = await ctx.pipeline.runForCompany('AIR.PA', { horizon: '3M' });
    const shockPrice = Number((run.forecast.p50 * 0.80).toFixed(2)); // -20 % vs P50 -> erreur > 10 %
    // La prévision créée à partir du seed est convertie en fixture explicite pour cet exercice isolé.
    ctx.db.prepare("UPDATE forecasts SET issued_at='2026-08-30T10:00:00Z', target_date='2026-11-30', source='test:fixture', sources_json='[]' WHERE id=?").run(run.forecast.id);
    const resolved = await resolveForecast(ctx.db, ctx.vault, run.forecast.id, shockPrice, {
      resolvedAt: '2026-12-01T20:00:00Z', quoteDate: '2026-11-30', quoteSource: 'test:fixture',
      quoteVerifiedAt: '2026-11-30T19:00:00Z', quoteVerification: 'Clôture vérifiée de fixture',
    });
    assert.equal(resolved.outcome_verified, true);

    assert.ok(typeof resolved.error_pct === 'number' && Math.abs(resolved.error_pct) > 10);
    assert.ok(typeof resolved.brier === 'number' && resolved.brier >= 0 && resolved.brier <= 1);
    assert.ok(resolved.lesson, 'Une leçon doit être créée sur erreur significative');

    // Vérifier écriture dans le vault (11_Apprentissage/)
    const learnFiles = fs.readdirSync(path.join(tmp, 'vault', '11_Apprentissage'));
    assert.ok(learnFiles.some((f) => f.includes('LESSON--')), 'La note LESSON-- doit exister dans 11_Apprentissage/');

    // Les exemples historiques du seed ne sont PAS des résultats réels et ne calibrent pas le modèle.
    assert.equal(recalibrateWeights(ctx.db).recalibrated, false);
    // Construire des fixtures explicitement attestées pour exercer le seuil n >= 30.
    const hist = ctx.db.prepare("SELECT id, target_date FROM forecasts WHERE source LIKE 'seed:%' AND status='resolved'").all();
    const attest = ctx.db.prepare(`UPDATE forecasts SET source='test:fixture', outcome_quote_date=?, outcome_quote_source='test:fixture',
      outcome_quote_verified_at=?, outcome_quote_verification='Clôture de fixture', resolved_at=? WHERE id=?`);
    for (const fc of hist) {
      const day = expectedClosingDate(fc.target_date);
      attest.run(day, `${day}T19:00:00Z`, `${day}T20:00:00Z`, fc.id);
    }
    // 2. Recalibration avec n >= 30 dans le régime neutre -> autorisée et somme des poids ≈ 1
    const recalOk = recalibrateWeights(ctx.db, { regime: 'neutre' });
    assert.equal(recalOk.recalibrated, true);
    assert.ok(recalOk.n_observations >= 30);
    const weightSum = recalOk.weights.reduce((a, w) => a + w.weight, 0);
    assert.ok(Math.abs(weightSum - 1) < 0.01, `Somme des poids doit valoir ~1 (${weightSum})`);

    // Recalibration dans un régime sans observations (n = 0 < 30) -> refusée proprement
    const recalBlocked = recalibrateWeights(ctx.db, { regime: 'crise_inconnue' });
    assert.equal(recalBlocked.recalibrated, false);

    // 3. Scorecard de calibration
    const scorecard = await computeCalibrationScorecard(ctx.db, ctx.vault);
    assert.ok(scorecard.n_resolved >= 30);
    assert.ok(typeof scorecard.brier_mean === 'number');
    assert.ok(typeof scorecard.coverage_p10_p90 === 'number');

    // 4. Rapport hebdomadaire généré -> passe le validateur (>= 1200 mots, 9 sections, étiquettes épistémiques)
    const rep = await generateWeeklyReport(ctx.db, ctx.vault);
    assert.equal(rep.validation.valid, true, `Rapport généré doit être valide : ${rep.validation.errors.join(' | ')}`);
    assert.ok(rep.validation.word_count >= 1200, `Rapport trop court : ${rep.validation.word_count} mots`);
    assert.ok(fs.existsSync(path.join(tmp, 'vault', '12_Rapports_Hebdo', `RAPPORT--${rep.week_iso}.md`)));

    // 5. Rapport volontairement banal -> REJETÉ par le validateur anti-banalité (§9.7 & §23)
    const banalReport = `# Rapport de la semaine\n## 1. Le fait marquant\nLe marché est volatil, il faudra surveiller les actions et diversifier son portefeuille pour un rendement garanti sans risque.`;
    const banalCheck = validateWeeklyReport(banalReport);
    assert.equal(banalCheck.valid, false, 'Un rapport banal doit être rejeté');
    assert.ok(banalCheck.errors.some((e) => e.includes('Insufficient length')));
    assert.ok(banalCheck.errors.some((e) => e.includes('Platitude or banned wording')));
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
