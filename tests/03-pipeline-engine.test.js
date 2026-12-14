import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { validateRecommendation } from '../src/engine/validator.js';

test('Pipeline 5 étages : lecture vault obligatoire AVANT prévision, invalidation & étiquettes épistémiques présentes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-pipe-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    configOverrides: {
      dbPath: path.join(tmp, 'pipe.db'),
      vaultPath: path.join(tmp, 'vault'),
    },
  });

  try {
    // Pré-synchroniser le vault pour avoir l'historique & les leçons lisibles
    await ctx.vault.syncAllFromDb(ctx.db);

    const eventsOrder = [];
    const origGetContext = ctx.vault.getCompanyContext.bind(ctx.vault);
    ctx.vault.getCompanyContext = (ticker) => {
      eventsOrder.push('vault_read');
      return origGetContext(ticker);
    };
    const origUpsert = ctx.vault.upsertNote.bind(ctx.vault);
    ctx.vault.upsertNote = (note, opts) => {
      if (note.type === 'forecast') eventsOrder.push('vault_write_forecast');
      return origUpsert(note, opts);
    };

    const res = await ctx.pipeline.runForCompany('AIR.PA', { horizon: '3M' });

    // Preuve d'ordre : lecture vault AVANT écriture forecast
    assert.equal(eventsOrder[0], 'vault_read');
    assert.ok(eventsOrder.indexOf('vault_read') < eventsOrder.indexOf('vault_write_forecast'));
    assert.equal(res.artifacts.stages.context.vault_read, true);
    assert.ok(res.vaultContext.total_related_notes > 0);
    assert.ok(res.vaultContext.lessons.length >= 1, 'La leçon historique AIR.PA doit être lue depuis le vault');

    // Le signal sectoriel reste absent jusqu’à disposer de données sectorielles
    // relatives et d’une validation prédictive ; le momentum titre seul ne confirme rien.
    assert.ok(res.forecast.missing_layers.includes('secteur'));
    assert.ok(!res.forecast.drivers.some((driver) => driver.layer === 'secteur'));

    // Contrats forecast
    assert.ok(res.forecast.p10 < res.forecast.p50 && res.forecast.p50 < res.forecast.p90);
    assert.ok(res.forecast.invalidation.length > 0);
    assert.ok(res.forecast.epistemic.faits.length > 0);
    assert.ok(res.forecast.epistemic.estimations.length > 0);
    assert.ok(res.forecast.epistemic.hypotheses.length > 0);

    // Diagnostics descriptifs (ADR-010) : exposés partout, jamais décisionnels.
    const diag = res.artifacts.stages.analysis.diagnostics;
    assert.ok(diag && typeof diag === 'object');
    assert.deepEqual(
      Object.keys(diag).sort(),
      ['contradiction', 'divergence', 'fundamentals', 'returns', 'undervaluation', 'volume'],
    );
    for (const [key, result] of Object.entries(diag)) {
      assert.equal(typeof result.applicable, 'boolean', `diagnostic ${key} : applicable doit être un booléen`);
    }
    // Seed : une seule publication par ticker → tendance non concluante.
    assert.equal(diag.fundamentals.applicable, false);
    // Persisté avec la prévision (épistémique) et sous forme de drapeaux (modèle).
    assert.deepEqual(res.forecast.epistemic.diagnostics, diag);
    const storedDiag = ctx.db.prepare('SELECT epistemic_json, model_json FROM forecasts WHERE id = ?')
      .get(res.forecast.id);
    assert.deepEqual(JSON.parse(storedDiag.epistemic_json).diagnostics, diag);
    const storedFlags = JSON.parse(storedDiag.model_json).diagnostic_flags;
    assert.ok(Array.isArray(storedFlags));
    for (const flag of storedFlags) assert.match(flag, /^[a-z_]+$/);
    // Les diagnostics ne modifient pas le score composite : il reste borné [-1, 1].
    assert.ok(res.artifacts.stages.analysis.composite_score >= -1
      && res.artifacts.stages.analysis.composite_score <= 1);

    // Contrats recommandation
    assert.equal(res.recommendation.forecast_id, res.forecast.id);
    assert.ok(res.recommendation.arguments.length >= 3);
    assert.ok(res.recommendation.invalidation_level);
    assert.ok(res.recommendation.review_date);

    // Note créée dans le vault
    const fcNotePath = path.join(tmp, 'vault', res.artifacts.stages.persist.vault_forecast.path);
    assert.ok(fs.existsSync(fcNotePath));
    assert.ok(fs.readFileSync(fcNotePath, 'utf8').includes('vault consulté'));

    // Rejet d'une recommandation sans invalidation ni date de revue ni forecast_id
    const badReco = validateRecommendation({ action: 'acheter', thesis: 'Test', arguments: [] });
    assert.equal(badReco.valid, false);
    assert.ok(badReco.errors.length >= 3);
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Pipeline : horizon invalide rejeté avant toute écriture DB ou vault', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-horizon-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    configOverrides: {
      dbPath: path.join(tmp, 'horizon.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
    },
  });
  try {
    const counts = () => ({
      forecasts: ctx.db.prepare('SELECT COUNT(*) AS c FROM forecasts').get().c,
      recommendations: ctx.db.prepare('SELECT COUNT(*) AS c FROM recommendations').get().c,
      queue: ctx.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c,
    });
    const before = counts();
    for (const horizon of [5, '2M', '3M; DROP TABLE forecasts']) {
      await assert.rejects(
        ctx.pipeline.runForCompany('AIR.PA', { horizon }),
        (err) => err.code === 'INVALID_HORIZON' && err.statusCode === 400,
      );
    }
    assert.deepEqual(counts(), before, 'aucune ligne ne doit être écrite pour un horizon invalide');
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
