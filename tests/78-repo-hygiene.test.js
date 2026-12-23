import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { I18N_CATALOG } from '../src/web/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Normalise un chemin OpenAPI ou une route serveur : segments variables → {}. */
function normalizePath(p) {
  return p.replace(/\{[^}]+\}/g, '{}');
}

/** Extrait les motifs de routes /api/v1 définis dans src/server.js et dans les modules src/routes/*.js. */
function serverApiRoutes(source) {
  const routes = new Set();
  for (const m of source.matchAll(/pathname === '([^']+)'/g)) {
    if (m[1].startsWith('/api/v1')) routes.add(m[1]);
  }
  // Table de routes d'un module : `['GET /api/v1/macro', …]`.
  for (const m of source.matchAll(/^\s*\['(?:GET|POST|PUT|PATCH|DELETE) (\/api\/v1[^']*)',/gm)) routes.add(m[1]);
  // Développe les groupes d'un motif de route : optionnels `(...)?`, alternances `(a|b)`,
  // puis remplace chaque paramètre restant `(...)` par `{}`.
  const expand = (pattern) => {
    const optional = pattern.match(/\(([^()]*)\)\?/);
    if (optional) {
      const without = pattern.replace(optional[0], '');
      const withGroup = pattern.replace(optional[0], optional[1]);
      return [...expand(without), ...expand(withGroup)];
    }
    const alt = pattern.match(/\(([^()]*\|[^()]*)\)/);
    if (alt) {
      return alt[1].split('|').flatMap((option) => expand(pattern.replace(alt[0], option)));
    }
    return [pattern.replace(/\([^()]*\)/g, '{}')];
  };
  for (const line of source.split('\n')) {
    const m = line.match(/pathname\.match\(\/\^(.+?)\$\/\)/);
    if (!m) continue;
    const r = m[1].replace(/\\\//g, '/').replace(/\\([^/])/g, '$1');
    for (const route of expand(r)) routes.add(route);
  }
  for (const m of source.matchAll(/const \w+Prefix = '([^']+)'/g)) {
    if (m[1].startsWith('/api/v1')) routes.add(`${m[1]}{}`);
  }
  return new Set([...routes].map(normalizePath));
}

/**
 * Deux gabarits de chemin sont compatibles si chaque segment est identique, ou si l'un
 * des deux est un paramètre `{}` (OpenAPI documente `{decision}` en enum, le serveur
 * l'exprime par deux routes littérales `/confirm` et `/reject`).
 */
function compatible(a, b) {
  const left = a.split('/');
  const right = b.split('/');
  if (left.length !== right.length) return false;
  return left.every((segment, i) => segment === right[i] || segment === '{}' || right[i] === '{}');
}

test('Contrats API : chaque chemin OpenAPI est servi par une route du serveur et inversement', () => {
  const openapi = new Set(
    [...read('openapi.yaml').matchAll(/^  (\/[^:\n]+):\s*$/gm)]
      .map((m) => normalizePath(m[1]))
      .filter((p) => p !== '/health'),
  );
  const routeSources = ['src/server.js', ...fs.readdirSync(path.join(ROOT, 'src', 'routes')).filter((f) => f.endsWith('.js')).sort().map((f) => `src/routes/${f}`)];
  const routes = serverApiRoutes(routeSources.map(read).join('\n'));
  const missingInServer = [...openapi].filter((p) => ![...routes].some((r) => compatible(p, r)));
  const missingInOpenapi = [...routes].filter((r) => ![...openapi].some((p) => compatible(p, r)));
  assert.deepEqual(missingInServer, [], 'chemins OpenAPI sans route serveur');
  assert.deepEqual(missingInOpenapi, [], 'routes serveur absentes d’openapi.yaml');
});

test('i18n : les dictionnaires FR et EN partagent exactement les mêmes clés, et les clés t() utilisées existent', () => {
  const fr = I18N_CATALOG['fr-FR'];
  const en = I18N_CATALOG.en;
  const frKeys = Object.keys(fr).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(frKeys.filter((k) => !(k in en)), [], 'clés absentes du dictionnaire EN');
  assert.deepEqual(enKeys.filter((k) => !(k in fr)), [], 'clés absentes du dictionnaire FR');
  const client = read('src/web/appClient.js');
  const used = [...new Set([...client.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]))];
  const unknown = used.filter((k) => !(k in fr));
  assert.deepEqual(unknown, [], 'clés t() utilisées sans traduction');
});

test('i18n : aucun texte français codé en dur dans le client SPA hors appels t()', () => {
  const client = read('src/web/appClient.js');
  const offenders = [];
  client.split('\n').forEach((line, index) => {
    if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
    const stripped = line
      .replace(/t\('[^']*'(\s*,\s*\{[^{}]*\})?\)/g, 'T')
      .replace(/t\('[^']*',\s*\{[^}]*\}\)/g, 'T');
    if (/[éèêàçùôûîëÉÀ«»’]/.test(stripped)) offenders.push(`${index + 1}: ${line.trim().slice(0, 100)}`);
  });
  assert.deepEqual(offenders, [], 'chaînes françaises hors t() détectées');
});

test('Configuration : .env.example en mode réel par défaut, local et sans clé dupliquée', () => {
  const env = read('.env.example');
  const keys = env.split('\n')
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
    .map((line) => line.split('=')[0]);
  const duplicates = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepEqual(duplicates, [], 'clés dupliquées dans .env.example');
  assert.match(env, /^HOST=127\.0\.0\.1$/m, 'écoute sur loopback par défaut');
  assert.match(env, /^ENABLE_LIVE_FETCH=true$/m, 'mode réel par défaut : sources live actives');
  assert.match(env, /^SEED_DEMO_DATA=false$/m, 'aucune donnée de démonstration par défaut');
  assert.match(env, /^REQUIRE_AUTH_FOR_WRITES=true$/m, 'les écritures exigent une authentification');
});

test('Licence : fichier LICENSE présent, champ package.json cohérent, mentions tierces conservées', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')), 'fichier LICENSE à la racine');
  const license = read('LICENSE');
  assert.match(license, /^MIT License/m);
  assert.match(license, /THIRD_PARTY_NOTICES\.md/, 'renvoi aux notices tierces');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'MIT');
  assert.match(read('THIRD_PARTY_NOTICES.md'), /Vibe-Trading/);
});

test('Tests : aucun préfixe numérique dupliqué entre fichiers de test', () => {
  const prefixes = fs.readdirSync(path.join(ROOT, 'tests'))
    .filter((name) => name.endsWith('.test.js'))
    .map((name) => name.split('-')[0]);
  const duplicates = prefixes.filter((p, i) => prefixes.indexOf(p) !== i);
  assert.deepEqual(duplicates, [], 'préfixes de tests dupliqués');
});

test('Isolation : les moteurs expérimentaux discovery/simulation ne sont importés que par le noyau statistique consolidé (P4-12)', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const full = path.join(dir, ent.name);
    return ent.isDirectory() ? walk(full) : (ent.name.endsWith('.js') ? [full] : []);
  });
  const experimental = ['src/engine/discovery', 'src/engine/simulation'];
  // Seule exception documentée : P4-12 fait de discovery/ le noyau statistique de
  // research/statistics.js (façade), mesuré par tests/65-statistics-consolidation.test.js.
  // ADR-020 : le portefeuille SIMULÉ réutilise le modèle d'exécution (et lui seul) ; l'étude de validation est de la
  // recherche hors ligne qui n'alimente que le registre de modèles. Aucun des deux n'atteint le pipeline d'analyse.
  const allowedConsumers = new Set(['src/engine/research/statistics.js', 'src/engine/validationStudy.js']);
  const violations = [];
  for (const file of walk(path.join(ROOT, 'src'))) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (experimental.some((dir) => rel.startsWith(`${dir}/`))) continue;
    if (allowedConsumers.has(rel)) continue;
    const content = fs.readFileSync(file, 'utf8');
    const imports = [...content.matchAll(/from '([^']*(?:discovery|simulation)\/[^']*)'/g)].map((m) => m[1]);
    if (rel === 'src/paper/engine.js' && imports.every((i) => i === '../engine/simulation/execution.js')) continue;
    if (imports.length || /engine\/(discovery|simulation)\//.test(content)) violations.push(rel);
  }
  for (const rel of ['src/engine/pipeline.js', 'src/engine/forecasting.js', 'src/engine/strategies.js', 'src/engine/validator.js']) {
    assert.doesNotMatch(read(rel), /paper\/|validationStudy|modelRegistry/, `${rel} ne dépend pas de la simulation`);
  }
  assert.deepEqual(violations, [], 'import d’un moteur expérimental depuis le chemin de production');
});

test('Docs : toutes les suites de tests citées en référence existent sur disque', () => {
  const docFiles = [
    ...fs.readdirSync(ROOT).filter((n) => n.endsWith('.md')),
    ...fs.readdirSync(path.join(ROOT, 'docs')).filter((n) => n.endsWith('.md')).map((n) => path.join('docs', n)),
  ];
  const missing = [];
  for (const file of docFiles) {
    const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const m of content.matchAll(/tests\/[0-9]{2}[a-z]?-[a-z0-9-]+\.(?:test\.js|cjs|mjs)/g)) {
      if (!fs.existsSync(path.join(ROOT, m[0]))) missing.push(`${file}: ${m[0]}`);
    }
  }
  assert.deepEqual(missing, [], 'références de tests inexistantes dans la documentation');
});
