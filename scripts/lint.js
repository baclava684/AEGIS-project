import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { ROOT_DIR } from '../src/config.js';

const jsFiles = [];
function collect(dir) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'dist') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collect(full);
    else if (ent.name.endsWith('.js')) jsFiles.push(full);
  }
}
collect(path.join(ROOT_DIR, 'src'));
collect(path.join(ROOT_DIR, 'scripts'));
collect(path.join(ROOT_DIR, 'tests'));

let errors = 0;

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    console.error(`SYNTAX ERROR in ${path.relative(ROOT_DIR, file)}:\n${err.stderr?.toString()}`);
    errors += 1;
  }

  // Vérifier absence de localhost hardcodé dans le code navigateur (src/web/)
  if (file.includes(`${path.sep}web${path.sep}`)) {
    const content = fs.readFileSync(file, 'utf8');
    if (/localhost:|127\.0\.0\.1/.test(content)) {
      console.error(`FORBIDDEN localhost/127.0.0.1 in browser code: ${path.relative(ROOT_DIR, file)}`);
      errors += 1;
    }
  }
}

// Vérifier meridien.html (syntaxe JS inline, JSON-LD, zéro CDN externe)
const htmlPath = path.join(ROOT_DIR, 'meridien.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
if (!ldMatch) {
  console.error('meridien.html : JSON-LD manquant');
  errors += 1;
} else {
  try { JSON.parse(ldMatch[1]); } catch (e) { console.error('meridien.html : JSON-LD invalide', e.message); errors += 1; }
}

const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!scriptMatch) {
  console.error('meridien.html : script inline manquant');
  errors += 1;
} else {
  try { new vm.Script(scriptMatch[1]); } catch (e) { console.error('meridien.html : JS inline invalide', e.message); errors += 1; }
}

const externalUrls = html.match(/https?:\/\/(?!(meridien\.local|schema\.org|www\.w3\.org))/g) || [];
if (externalUrls.length > 0) {
  console.error('meridien.html : requêtes externes non autorisées détectées :', externalUrls);
  errors += 1;
}

if (errors > 0) {
  console.error(`Vérification de syntaxe échouée avec ${errors} erreur(s).`);
  process.exit(1);
}
console.log(`Vérification de syntaxe OK : ${jsFiles.length} fichiers JS + meridien.html (JSON-LD, JS inline, zéro CDN) vérifiés.`);
