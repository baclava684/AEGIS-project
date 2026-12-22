import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Le module est-il celui que l'on a lancé (`node fichier.js`), et non importé ?
 * Comparer `import.meta.url` à `file://${argv[1]}` est faux sous Windows, avec un espace ou un accent dans le chemin, et
 * derrière un lien symbolique : le script se terminait alors sans rien faire et sans erreur.
 * @param {string} moduleUrl `import.meta.url` du module appelant
 */
export function isMain(moduleUrl) {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(moduleUrl)); } catch { return false; }
}
