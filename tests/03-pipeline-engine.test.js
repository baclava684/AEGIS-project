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

    // Contrats forecast
    assert.ok(res.forecast.p10 < res.forecast.p50 && res.forecast.p50 < res.forecast.p90);
    assert.ok(res.forecast.invalidation.length > 0);
    assert.ok(res.forecast.epistemic.faits.length > 0);
    assert.ok(res.forecast.epistemic.estimations.length > 0);
    assert.ok(res.forecast.epistemic.hypotheses.length > 0);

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
