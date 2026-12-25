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

const HEADER = `/* AEGIS web terminal — SPA client (zero dependencies, ES2022).
 * Served by the server at /app.js; all URLs are relative (no hard-coded host).
 * Configuration injected by the shell in <script type="application/json" id="app-config">.
 *
 * GENERATED FILE from src/web/client/*.js by \`npm run build:client\`: edit the fragments, not this file.
 */
(() => {
`;
const FOOTER = '})();\n';

/**
 * Comments that fill whole lines stay in the fragments: they were a tenth of what a first visit downloads. Lines only, so that the program itself is never touched;
 * tests/116 compares both programs symbol by symbol.
 */
export const withoutComments = (code) => code.replace(/^[ \t]*\/\/.*\n/gm, '').replace(/^[ \t]*\/\*(?:(?!\*\/)[\s\S])*\*\/[ \t]*\n/gm, '');

/** Texte assemblé à partir des fragments présents. */
export function assembleClient(partsDir = PARTS_DIR) {
  const parts = fs.readdirSync(partsDir).filter((f) => /^\d{2}-[a-z0-9-]+\.js$/.test(f)).sort();
  if (!parts.length) throw new Error(`No fragment in ${partsDir}.`);
  const body = parts.map((name) => {
    const text = fs.readFileSync(path.join(partsDir, name), 'utf8');
    if (!text.endsWith('\n')) throw new Error(`Fragment ${name}: trailing newline required.`);
    return `  // ===== src/web/client/${name} =====\n${withoutComments(text)}`;
  }).join('');
  return { text: `${HEADER}${body}${FOOTER}`, parts };
}

function main() {
  const check = process.argv.includes('--check');
  const { text, parts } = assembleClient();
  const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, 'utf8') : null;
  if (check) {
    if (current !== text) {
      console.error('src/web/appClient.js diverges from src/web/client/*.js: run `npm run build:client` (and edit only the fragments).');
      process.exitCode = 1;
      return;
    }
    console.log(`SPA client up to date: ${parts.length} fragments assembled.`);
    return;
  }
  fs.writeFileSync(OUTPUT, text);
  console.log(`src/web/appClient.js assembled from ${parts.length} fragments (${text.split('\n').length} lines).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
