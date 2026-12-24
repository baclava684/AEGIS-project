import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Settings, isWorkspace, prepareWorkspace, sanitizeSettings, visibleBounds } from '../desktop/settings.js';
import { TEXT_KEYS, isTranslated, text } from '../desktop/strings.js';
import { NAV_GROUPS, renderNavigation } from '../src/web/navigation.js';
import { renderLiveAppHtml } from '../src/web/appHtml.js';
import { MARK } from '../src/web/brand.js';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { createAppContext } from '../src/app.js';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-desk-'));

test('Navigation : sept catégories, chaque page une seule fois, toutes routées, rien de perdu', () => {
  assert.equal(NAV_GROUPS.length, 7);
  const links = NAV_GROUPS.flatMap((g) => g.items.map(([href]) => href));
  assert.equal(new Set(links).size, links.length);
  const routes = read('src/web/client/90-routes.js'); const spa = read('src/routes/spa.js');
  const known = [...spa.matchAll(/^ {2}\/(.+)\/,$/gm)].map((m) => new RegExp(m[1])); const client = [...routes.matchAll(/\[\/(.+?)\/, /g)].map((m) => new RegExp(m[1]));
  for (const href of links) { assert.ok(known.some((re) => re.test(href)), `serveur : ${href}`); assert.ok(client.some((re) => re.test(href)), `client : ${href}`); }
  // Toutes les pages présentes avant la réorganisation restent accessibles.
  for (const href of ['/', '/marche', '/decisions', '/analyses', '/previsions', '/registre', '/recommandations', '/strategies', '/calendrier', '/assistant', '/discord', '/insider', '/politique', '/movers', '/dividendes', '/alertes', '/cross-ref', '/simulation', '/risque', '/modeles', '/recherche', '/rapports', '/journal', '/methode', '/status', '/donnees', '/operations', '/admin', '/acces', '/settings', '/styleguide']) assert.ok(links.includes(href), href);
});

test('Navigation : seules les catégories sont visibles ; celle de la page demandée est dépliée', () => {
  const tr = (k) => k; const open = (html) => [...html.matchAll(/id="nav-h-(\w+)" aria-expanded="true"/g)].map((m) => m[1]);
  assert.deepEqual(open(renderNavigation(tr, '/')), []);
  assert.deepEqual(open(renderNavigation(tr, '/risque/resistance')), ['risque']);
  assert.deepEqual(open(renderNavigation(tr, '/analyses/AIR.PA')), ['intelligence']);
  const html = renderLiveAppHtml({ initialRoute: '/' });
  assert.match(html, /\.c-nav__items \{[^}]*visibility:hidden/, 'un groupe replié sort de l’ordre de tabulation');
  assert.match(html, /<nav[^>]*aria-label=/);
});

test('Écran de lancement : autonome, tracé de la marque, étapes jamais simulées', () => {
  const js = read('desktop/launch/launch.js'); const html = read('desktop/launch/index.html');
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(js + html, /https?:\/\//, 'aucune ressource distante');
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|WebSocket/);
  assert.ok(html.includes(MARK.body) && html.includes(MARK.keel));
  assert.ok(js.includes('[[9.5, 24], [25, 17], [25, -5.5], [9.5, -21]]'), 'flancs du symbole (repère centré en 32,32)');
  assert.match(js, /prefers-reduced-motion/);
  assert.doesNotMatch(js, /%'|pourcent/i, 'aucun pourcentage affiché');
  const steps = [...js.matchAll(/^ {4}\['(\w+)', '[^']+', '[^']+'\],$/gm)].map((m) => m[1]);
  const emitted = [...(read('src/app.js') + read('src/server.js')).matchAll(/(?:phase|onPhase)\('(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(steps, ['window', ...emitted, 'interface'], 'chaque ligne correspond à un événement réel');
});

test('Processus principal : isolation, liste fermée d’actions, aucun accès Node pour la page', () => {
  const main = read('desktop/main.js');
  assert.equal(main.match(/sandbox: true, contextIsolation: true, nodeIntegration: false/g).length, 2);
  assert.doesNotMatch(main, /nodeIntegration: true|webSecurity: false|contextIsolation: false|enableRemoteModule/);
  assert.match(main, /\['log', 'data', 'folder', 'quit', 'update-check', 'update-signin', 'update-apply'\]\.includes\(id\)/);
  assert.match(main, /senderFrame\?\.origin === origin/);
  const preload = read('desktop/app-preload.cjs');
  assert.doesNotMatch(preload, /exposeInMainWorld\([^)]*ipcRenderer\s*[,)]/);
});

test('Réglages du poste : valeurs aberrantes ignorées, écriture atomique, écran débranché', () => {
  assert.deepEqual(sanitizeSettings({ intro: 'x', background: 'oui', workspace: 'relatif', window: { width: 5, height: 5 } }), { workspace: null, intro: 'full', background: true, backgroundNoticeShown: false, updates: true, updateNotice: null, locale: 'en', newKey: false, window: null });
  const dir = tmp(); const file = path.join(dir, 'a', 'settings.json'); const s = new Settings(file);
  s.set({ intro: 'short', background: false }); assert.equal(new Settings(file).get('intro'), 'short');
  fs.writeFileSync(file, '{abîmé'); assert.equal(new Settings(file).get('intro'), 'full');
  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  assert.deepEqual(visibleBounds({ width: 1200, height: 800, x: 100, y: 50 }, displays), { width: 1200, height: 800, x: 100, y: 50 });
  assert.deepEqual(visibleBounds({ width: 1200, height: 800, x: 3000, y: 50 }, displays), { width: 1200, height: 800 }, 'second écran absent');
  assert.equal(visibleBounds(null, displays), null);
  fs.rmSync(dir, { recursive: true });
});

test('Nouveau dossier : secrets aléatoires distincts, fichier privé, existant jamais modifié', () => {
  const dir = tmp(); const a = path.join(dir, 'a'); const b = path.join(dir, 'b');
  assert.equal(prepareWorkspace(a).created, true); prepareWorkspace(b);
  const env = fs.readFileSync(path.join(a, '.env'), 'utf8'); const values = [...env.matchAll(/^\w+=([0-9a-f]{64})$/gm)].map((m) => m[1]);
  assert.equal(new Set(values).size, 3); assert.notEqual(env, fs.readFileSync(path.join(b, '.env'), 'utf8'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(a, '.env')).mode & 0o077, 0);
  assert.equal(isWorkspace(a), true); assert.equal(prepareWorkspace(a).created, false);
  assert.equal(fs.readFileSync(path.join(a, '.env'), 'utf8'), env);
  fs.rmSync(dir, { recursive: true });
});

test('Démarrage : étapes émises dans l’ordre après leur travail', async () => {
  const dir = tmp(); const seen = [];
  const ctx = await createAppContext({ silentLogs: true, skipBootstrapSync: true, startScheduler: false, onPhase: (id, d) => seen.push([id, d]), configOverrides: { dbPath: path.join(dir, 'x.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, enableScheduler: false } });
  assert.deepEqual(seen.map(([id]) => id), ['database', 'memory', 'sources', 'analysis', 'risk']);
  assert.ok(seen[0][1].migrations_applied > 30); assert.equal(seen[3][1].modules, 12); assert.equal(seen[4][1].portfolio, false);
  ctx.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('Synchronisation groupée : la boucle d’événements respire et les garde-fous restent actifs', async () => {
  const dir = tmp(); const vault = new ObsidianVaultClient({ vaultPath: path.join(dir, 'v'), backupDir: path.join(dir, 'b') });
  let ticks = 0; const timer = setInterval(() => { ticks += 1; }, 5);
  const note = (i) => ({ id: `n_${i}`, type: 'company', folder: '01_Entreprises', filename: `N${i}.md`, autoBody: `# Note ${i}` });
  await vault.batch(async () => { for (let i = 0; i < 150; i += 1) await vault.upsertNote(note(i)); });
  clearInterval(timer); assert.ok(ticks >= 3, `${ticks} respirations`);
  await vault.batch(() => assert.rejects(vault.upsertNote({ ...note(1), folder: '../dehors' }), { code: 'VAULT_PATH_ESCAPE' }));
  // Hors lot, un dossier supprimé est recréé aussitôt.
  fs.rmSync(path.join(dir, 'v', '02_Previsions'), { recursive: true, force: true }); await vault.ensureStructure();
  assert.ok(fs.readdirSync(path.join(dir, 'v')).length > 10);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Provenance : comptage des cours par index partiel, sans relire la table', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  for (const like of ['seed:%', 'unverified:legacy%']) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) AS c FROM quotes_daily WHERE source LIKE '${like}'`).all().map((r) => r.detail).join();
    assert.match(plan, /idx_quotes_(demo|legacy)_source/, plan);
  }
  db.close();
});

test('Textes natifs : chaque clé employée existe, dans les deux langues, et aucune ne reste inutilisée', () => {
  const main = read('desktop/main.js');
  assert.deepEqual(TEXT_KEYS.filter((key) => !isTranslated(key)), []);
  for (const [, key] of main.matchAll(/\bt\('([\w.]+)'/g)) assert.ok(TEXT_KEYS.includes(key), key);
  assert.deepEqual(TEXT_KEYS.filter((key) => !main.includes(`'${key}'`)), []);
  assert.equal(text('en', 'ask.create', { dir: '/x' }), 'Create /x'); assert.equal(text(undefined, 'quit'), 'Quit', 'English is the default'); assert.equal(text('fr', 'quit'), 'Quitter');
  assert.doesNotMatch(main, /[éèàêîôç][^'\n]*'\s*[,)}]/, 'aucun texte français écrit en dur dans le processus principal');
});
