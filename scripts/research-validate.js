#!/usr/bin/env node
/**
 * Étude de validation AEGIS : stratégies et régime de marché, en marche avant (walk-forward).
 * Écrit les résultats dans le registre des modèles. N'active jamais un modèle ; un modèle actif
 * qui échoue est rétrogradé. Même calcul que la tâche hebdomadaire `strategy_validation`.
 *
 * Usage : npm run research:validate [-- --json | --confirm]
 * --confirm : refait seulement le test de confirmation sur les titres hors étude, sans rien enregistrer.
 */
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { listModels, recordStudy, syncRegistry } from '../src/engine/modelRegistry.js';
import { runConfirmation, runValidationStudy } from '../src/engine/validationStudy.js';

const db = openDatabase(config.dbPath);
if (process.argv.includes('--confirm')) {
  try { console.log(JSON.stringify(runConfirmation(db), null, 2)); } finally { closeDatabase(db); }
  process.exit(0);
}
try {
  migrateUp(db);
  syncRegistry(db);
  const study = runValidationStudy(db);
  const outcome = recordStudy(db, study);
  const models = listModels(db);
  if (process.argv.includes('--json')) console.log(JSON.stringify({ outcome, models }, null, 2));
  else {
    console.log(`Étude : ${study.status}. Résultats enregistrés : ${outcome.recorded ?? 0}.`);
    for (const m of models) console.log(`  ${m.status.padEnd(10)} ${m.kind.padEnd(9)} ${m.name}`);
  }
  if (study.status !== 'completed') process.exitCode = 1;
} finally {
  closeDatabase(db);
}
