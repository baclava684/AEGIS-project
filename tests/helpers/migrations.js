import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Liste des migrations lue dans le répertoire : les tests de rollback n'ont plus à être réindexés
 * à chaque nouvelle migration (dette constatée à 015, 016 et 017).
 */
const DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
export const MIGRATIONS = fs.readdirSync(DIR).filter((f) => f.endsWith('.up.sql')).map((f) => f.slice(0, -'.up.sql'.length)).sort();

/** Migrations dont le numéro est ≥ `prefix` (ex. '010'), dans l'ordre de montée. */
export function upFrom(prefix) {
  const list = MIGRATIONS.filter((m) => m.slice(0, 3) >= prefix);
  if (!list.length || list[0].slice(0, 3) !== prefix) throw new Error(`Migration ${prefix} introuvable.`);
  return list;
}

/** Même ensemble, dans l'ordre de descente (la plus récente d'abord). */
export function downFrom(prefix) {
  return upFrom(prefix).reverse();
}
