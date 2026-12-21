#!/usr/bin/env node
/**
 * Assemble le client SPA : `src/web/client/*.js` (ordre des noms) → `src/web/appClient.js`.
 *
 * Les fragments sont le corps d'une IIFE unique (déclarations partagées : `root`, `t`, `esc`, `api`…) ; le
 * fichier assemblé reste le seul servi sous /app.js, testé (VM) et analysé par ESLint. On modifie les fragments,
 * jamais le fichier assemblé : `--check` (lancé par verify:all) échoue si les deux divergent.
 *
 * Usage : node scripts/build-client.js [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PARTS_DIR = path.join(ROOT, 'src', 'web', 'client');
const OUTPUT = path.join(ROOT, 'src', 'web', 'appClient.js');

const HEADER = `/* Terminal web Méridien — client SPA (zéro dépendance, ES2022).
 * Servi par le serveur sous /app.js ; toutes les URLs sont relatives (aucun hôte codé en dur).
 * Configuration injectée par le shell dans <script type="application/json" id="app-config">.
 *
 * FICHIER GÉNÉRÉ par \`npm run build:client\` depuis src/web/client/*.js : modifier les fragments, pas ce fichier.
 */
(() => {
`;
const FOOTER = '})();\n';

/** Texte assemblé à partir des fragments présents. */
export function assembleClient(partsDir = PARTS_DIR) {
  const parts = fs.readdirSync(partsDir).filter((f) => /^\d{2}-[a-z0-9-]+\.js$/.test(f)).sort();
  if (!parts.length) throw new Error(`Aucun fragment dans ${partsDir}.`);
  const body = parts.map((name) => {
    const text = fs.readFileSync(path.join(partsDir, name), 'utf8');
    if (!text.endsWith('\n')) throw new Error(`Fragment ${name} : saut de ligne final requis.`);
    return `  // ===== src/web/client/${name} =====\n${text}`;
  }).join('');
  return { text: `${HEADER}${body}${FOOTER}`, parts };
}

function main() {
  const check = process.argv.includes('--check');
  const { text, parts } = assembleClient();
  const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, 'utf8') : null;
  if (check) {
    if (current !== text) {
      console.error('src/web/appClient.js diverge de src/web/client/*.js : lancer `npm run build:client` (et ne modifier que les fragments).');
      process.exitCode = 1;
      return;
    }
    console.log(`Client SPA à jour : ${parts.length} fragments assemblés.`);
    return;
  }
  fs.writeFileSync(OUTPUT, text);
  console.log(`src/web/appClient.js assemblé depuis ${parts.length} fragments (${text.split('\n').length} lignes).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
