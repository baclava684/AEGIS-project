import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { computeContributorScore, ingestDiscordMessage, resolveDiscordForecast } from '../src/engine/discord.js';
import { applyDiscordGuardrail } from '../src/engine/validator.js';

test('Discord : n=5 -> échantillon insuffisant (poids 0), n=25 -> score bayésien calculé, garde-fou > 35 %', () => {
  // 1. Contributeur n = 5 (même à 100 % de réussite !) -> JAMAIS fiable
  const smallSample = computeContributorScore({ nResolved: 5, nCorrect: 5 });
  assert.equal(smallSample.reliability_tier, 'insufficient_sample');
  assert.equal(smallSample.is_reliable, false);
  assert.equal(smallSample.layer_weight, 0);

  // 2. Contributeur n = 25, k = 19 -> p̂ = (19 + 10) / (25 + 20) = 29/45 = 0.6444 -> fiable & pondéré
  const sufficient = computeContributorScore({ nResolved: 25, nCorrect: 19 });
  assert.equal(sufficient.shrunk_score, 0.6444);
  assert.equal(sufficient.reliability_tier, 'reliable');
  assert.equal(sufficient.is_reliable, true);
  assert.ok(sufficient.layer_weight > 0 && sufficient.layer_weight <= 0.4);

  // 3. Garde-fou Discord > 35 % sans corroboration par une couche dure -> rétrogradation en surveiller
  const guard = applyDiscordGuardrail('acheter', [
    { layer: 'discord', contribution: 0.08 },
    { layer: 'fondamentaux', contribution: -0.01 },
    { layer: 'macro', contribution: 0.02 },
  ]);
  assert.equal(guard.downgraded, true);
  assert.equal(guard.action, 'surveiller');

  // Avec corroboration couche dure (fondamentaux dans le même sens) -> conservé
  const corroborated = applyDiscordGuardrail('acheter', [
    { layer: 'discord', contribution: 0.08 },
    { layer: 'fondamentaux', contribution: 0.05 },
    { layer: 'macro', contribution: 0.01 },
  ]);
  assert.equal(corroborated.downgraded, false);
  assert.equal(corroborated.action, 'acheter');

  // 4. Ingestion DB : message sans prix de référence ni cours -> rejeté ; message valide -> enregistré & résolu
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-disc-'));
  const db = openDatabase(path.join(tmp, 'disc.db'));
  try {
    migrateUp(db);
    seedDatabase(db);

    const rejected = ingestDiscordMessage(db, {
      raw_text: 'Je pense que ça va monter bientôt !',
      author: 'anon_user',
      source_slug: 'bourse-europe-alpha',
      posted_at: '2026-11-28T10:00:00Z',
    }, { knownTickers: ['AIR.PA'] });
    assert.equal(rejected.accepted, false);

    const accepted = ingestDiscordMessage(db, {
      raw_text: 'Achat $AIR.PA à 172€, cible 188€ avant 2027-02-28.',
      author: 'v_delacroix',
      source_slug: 'bourse-europe-alpha',
      posted_at: '2026-11-28T10:00:00Z',
    }, { knownTickers: ['AIR.PA'] });
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.forecast.ticker, 'AIR.PA');

    const resolved = resolveDiscordForecast(db, accepted.forecast.id, 190.0);
    assert.equal(resolved.status, 'réalisée');
    assert.equal(resolved.dirCorrect, true);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
