#!/usr/bin/env node
/**
 * Étude de validation AEGIS : stratégies et régime de marché, en marche avant (walk-forward).
 * Écrit les résultats dans le registre des modèles. N'active jamais un modèle ; un modèle actif
 * qui échoue est rétrogradé. Même calcul que la tâche hebdomadaire `strategy_validation`.
 *
 * Usage : npm run research:validate [-- --json | --confirm]
 * --confirm : refait seulement le test de confirmation sur les titres hors étude, sans rien enregistrer.
 */
import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { listModels, recordStudy, syncRegistry } from '../src/engine/modelRegistry.js';
import { runConfirmation, runValidationStudy } from '../src/engine/validationStudy.js';

const boolean = { type: 'boolean' };
await runCommand({ usage: 'Usage: npm run research:validate -- [--json | --confirm]   (--confirm: only the confirmation test, nothing is recorded)', options: { json: boolean, confirm: boolean } }, ({ json, confirm }) => {
  const db = openDatabase(config.dbPath);
  if (confirm) {
    try { console.log(JSON.stringify(runConfirmation(db), null, 2)); } finally { closeDatabase(db); }
    return;
  }
  try {
    migrateUp(db);
    syncRegistry(db);
    const study = runValidationStudy(db);
    const outcome = recordStudy(db, study);
    const models = listModels(db);
    if (json) console.log(JSON.stringify({ outcome, models }, null, 2));
    else {
      console.log(`Study: ${study.status}. Results recorded: ${outcome.recorded ?? 0}.`);
      for (const m of models) console.log(`  ${m.status.padEnd(10)} ${m.kind.padEnd(9)} ${m.name}`);
    }
    if (study.status !== 'completed') process.exitCode = 1;
  } finally {
    closeDatabase(db);
  }
});
