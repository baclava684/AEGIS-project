/**
 * Parcours de l'application de bureau réelle (développement ou installée), piloté par Playwright.
 *
 *   xvfb-run -a node tests/browser/desktop-app.cjs [chemin de l'exécutable] [dossier de captures]
 *
 * Sans exécutable, lance `desktop/` avec Electron. Utilise des dossiers temporaires : aucune donnée réelle n'est touchée.
 * AEGIS_TEST_DB, AEGIS_TEST_KEY : copie de base à placer dans le dossier de test, et sa clé d'administration (facultatifs).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const DESKTOP = path.resolve(__dirname, '../../desktop');
const [exe, shotsDir] = process.argv.slice(2);
const executablePath = exe && exe !== 'dev' ? exe : path.join(DESKTOP, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-desktop-'));
const sandbox = process.platform === 'linux' && process.getuid() === 0 ? ['--no-sandbox'] : [];
const args = [...(exe && exe !== 'dev' ? [] : [DESKTOP]), ...sandbox];
const done = [];
const step = (name) => { done.push(name); console.log(`ok - ${name}`); };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(fn, label, ms = 25_000, every = 80) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`Délai dépassé : ${label}`); await wait(every); } }

function home(name, extra = '') {
  const dir = path.join(tmp, name); fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  if (process.env.AEGIS_TEST_DB) fs.copyFileSync(process.env.AEGIS_TEST_DB, path.join(dir, 'data', 'aegis.db'));
  fs.writeFileSync(path.join(dir, '.env'), `DEFAULT_ADMIN_API_KEY=${KEY}\nSESSION_SECRET=${'s'.repeat(40)}\nENABLE_LIVE_FETCH=false\nENABLE_SCHEDULER=false\nVAULT_GIT_BACKUP=off\nVAULT_AUTO_RELOCATE=false\nPORT=3217\n${extra}`);
  return dir;
}
async function start({ data, aegisHome, settings }) {
  const userData = path.join(tmp, data); fs.mkdirSync(userData, { recursive: true });
  if (settings) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings));
  const env = { ...process.env, AEGIS_USER_DATA: userData, AEGIS_METRICS: path.join(userData, 'metrics.json') };
  delete env.AEGIS_HOME; delete env.PORT; delete env.DB_PATH; if (aegisHome) env.AEGIS_HOME = aegisHome;
  const app = await electron.launch({ executablePath, args, env });
  const page = (part) => until(async () => app.windows().find((w) => w.url().includes(part)), `page ${part}`);
  const metrics = () => JSON.parse(fs.readFileSync(env.AEGIS_METRICS, 'utf8'));
  return { app, env, page, metrics, userData, launched: () => until(async () => fs.existsSync(env.AEGIS_METRICS), 'fin du lancement') };
}
const closeAll = async ({ app }) => { const gone = new Promise((r) => { app.process().once('exit', r); }); await app.evaluate(({ app: a }) => { a.quit(); }).catch(() => {}); await Promise.race([gone, wait(35_000).then(() => { throw new Error('l’application ne s’arrête pas'); })]); };
const shot = async (page, name) => { if (shotsDir) { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, `${name}.png`) }); } };
const KEY = process.env.AEGIS_TEST_KEY || 't'.repeat(40);
const call = (route, method = 'GET', body = undefined) => fetch(`http://127.0.0.1:3217${route}`, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
const booted = () => until(async () => (await (await call('/health')).json()).bootstrap === 'ready', 'initialisation terminée', 60_000, 250);
const exited = (app) => new Promise((r) => { if (app.process().exitCode !== null) r(app.process().exitCode); else app.process().once('exit', r); });
const win = (app, fn, arg) => app.evaluate(({ BrowserWindow }, [src, a]) => new Function('w', 'a', `return (${src})(w, a)`)(BrowserWindow.getAllWindows()[0], a), [fn.toString(), arg]);

(async () => {
  // 1. Lancement complet : étapes réelles, relais vers l'interface, aucune erreur.
  const work = home('travail'); const s = await start({ data: 'ud1', aegisHome: work, settings: { background: true, window: { width: 1280, height: 800, x: 40, y: 40, maximized: false } } });
  const intro = await s.page('launch/index.html');
  await until(async () => (await intro.locator('#steps li.is-done').count()) >= 7, 'étapes affichées'); await shot(intro, '1-lancement');
  assert.equal(await intro.locator('#steps li').nth(4).locator('span').last().textContent(), '12 modules');
  const ui = await s.page('127.0.0.1:3217'); await s.launched();
  assert.equal(await ui.locator('html').getAttribute('data-desktop'), process.platform);
  assert.equal(await ui.locator('html').getAttribute('data-launching'), null);
  assert.equal(s.app.windows().some((w) => w.url().includes('launch/index.html')), false, 'écran de lancement fermé');
  await shot(ui, '2-interface');
  const m = s.metrics(); console.log(`METRICS ${JSON.stringify(m)}`);
  // Sur une machine sans carte graphique, la première image peut arriver en même temps que l'interface ; jamais après son affichage.
  assert.ok(m.first_frame < m.revealed, 'l’animation précède l’interface');
  step('lancement : animation, étapes réelles, relais vers l’interface');

  // 2. Navigation : sept catégories, une seule ouverte, clavier, accès direct.
  assert.equal(await ui.locator('.c-nav__toggle').count(), 7);
  assert.equal(await ui.locator('.c-nav__group.is-open').count(), 0, 'catégories repliées au départ');
  assert.equal(await ui.locator('.c-nav a:visible').count(), 0);
  await ui.locator('#nav-h-risque').click(); await ui.locator('#nav-menu-risque a').nth(1).click();
  await ui.locator('#crumb span').last().waitFor(); assert.match(await ui.locator('#crumb').textContent(), /Stress tests/);
  await ui.locator('#nav-h-portefeuille').click(); assert.equal(await ui.locator('.c-nav__group.is-open').count(), 1);
  await ui.locator('#nav-h-portefeuille').press('ArrowDown'); assert.equal(await ui.evaluate(() => document.activeElement.getAttribute('href')), '/portefeuille');
  await ui.keyboard.press('ArrowLeft'); assert.equal(await ui.locator('.c-nav__group.is-open').count(), 0);
  await ui.keyboard.press('Control+k'); await ui.locator('.c-finder input').fill('regime'); await ui.keyboard.press('Enter');
  await until(async () => ui.url().endsWith('/marche'), 'accès direct'); await shot(ui, '3-navigation');
  step('navigation : catégories, clavier, accès direct');

  // 3. Fenêtre : tailles, réduction, plein écran.
  for (const [w, h] of [[720, 520], [1024, 700], [1366, 768]]) {
    await win(s.app, (b, a) => b.setSize(a[0], a[1]), [w, h]); await wait(250);
    assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `débordement horizontal à ${w}`);
    await shot(ui, `4-fenetre-${w}`);
  }
  await win(s.app, (b) => { b.minimize(); }); await wait(200); await win(s.app, (b) => { b.restore(); b.show(); });
  await win(s.app, (b) => { b.setFullScreen(true); }); await wait(400); await win(s.app, (b) => { b.setFullScreen(false); });
  step('fenêtre : tailles, réduction, plein écran');

  // 4. Réglages du poste, depuis la page Paramètres.
  await ui.goto('http://127.0.0.1:3217/settings'); await ui.locator('#desktop-card [name="desk-intro"][value="short"]').check({ force: true });
  await until(async () => JSON.parse(fs.readFileSync(path.join(s.userData, 'settings.json'), 'utf8')).intro === 'short', 'réglage enregistré');
  assert.equal(await ui.evaluate(() => Object.keys(window.aegisDesktop).sort().join()), 'act,platform,settings,update', 'pont limité');
  assert.equal(await ui.evaluate(() => typeof window.require), 'undefined');
  step('réglages du poste, pont limité');

  // 5. Les calculs (fil séparé) et les scripts d'exploitation (processus séparés) fonctionnent dans l'application.
  await booted();
  const decisions = await call('/api/v1/decisions/refresh', 'POST', {}); assert.equal(decisions.status, 200, await decisions.text());
  for (const [id, params] of [['backup', {}], ['readiness', { online: 'no' }], ['holiday_scan', {}], ['bias_audit', {}]]) {
    const started = await call(`/api/v1/admin/operations/${id}/run`, 'POST', { params }); assert.equal(started.status, 202, `${id} : ${started.status}`);
    const runId = (await started.json()).run.id;
    const run = await until(async () => { const { run: r } = await (await call(`/api/v1/admin/operations/runs/${runId}`)).json(); return r.status === 'running' ? null : r; }, id, 120_000, 1000);
    assert.equal(run.status, 'succeeded', `${id} : ${run.error}`);
  }
  assert.ok(fs.readdirSync(path.join(work, '.vault-backups', 'sqlite')).length, 'sauvegarde écrite dans le dossier de données');
  step('calculs et opérations : décisions, sauvegarde vérifiée, contrôles');

  // 6. Langue : les menus natifs suivent l'interface.
  const menu = () => s.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label).join());
  assert.match(await menu(), /File/); await ui.locator('[data-locale="fr-FR"]').click(); await until(async () => /Fichier/.test(await menu()), 'menus en français');
  await ui.locator('[data-locale="en"]').click(); await until(async () => /File/.test(await menu()), 'menus en anglais');
  step('langue : menus natifs');

  // 7. Fermer la fenêtre garde le service ; relancer l'icône rouvre la même instance.
  await win(s.app, (b) => { b.close(); }); await wait(300);
  assert.equal(await win(s.app, (b) => b.isVisible()), false);
  assert.equal((await fetch('http://127.0.0.1:3217/health')).status, 200, 'service toujours actif');
  spawnSync(executablePath, args, { env: s.env, timeout: 15_000 });
  await until(() => win(s.app, (b) => b.isVisible()), 'fenêtre rouverte');
  step('arrière-plan : service conservé, instance unique');

  // 8. Le service s'arrête brutalement : l'erreur est montrée, « Réessayer » relance.
  await s.app.evaluate(({ app }) => { const p = app.getAppMetrics().find((x) => x.type === 'Utility' && /AEGIS/.test(x.serviceName + x.name)); process.kill(p.pid, 'SIGKILL'); });
  const again = await s.page('launch/index.html'); await again.locator('#notice h1').waitFor(); await shot(again, '5-panne');
  assert.match(await again.locator('#notice h1').textContent(), /stopped/);
  fs.rmSync(s.env.AEGIS_METRICS); await again.locator('#notice button', { hasText: 'Try again' }).click(); await s.launched();
  assert.equal((await fetch('http://127.0.0.1:3217/health')).status, 200);
  step('panne du service : message, relance');
  await (await s.page('127.0.0.1:3217')).goto('http://127.0.0.1:3217/settings'); const over = exited(s.app);
  await (await s.page('127.0.0.1:3217')).locator('[data-desk="quit"]').click(); assert.equal(await over, 0, 'arrêt propre');
  await assert.rejects(fetch('http://127.0.0.1:3217/health'), 'service arrêté avec l’application');
  step('bouton Quitter : tout s’arrête');

  // 9. Fermer pendant l'animation, puis relancer : arrêt propre, aucun service oublié, aucun verrou.
  const early = await start({ data: 'ud1', aegisHome: work }); await early.page('launch/index.html'); const left = exited(early.app);
  await win(early.app, (b) => { b.close(); }).catch(() => {}); assert.equal(await left, 0);
  await assert.rejects(call('/health'), 'aucun service oublié'); fs.rmSync(early.env.AEGIS_METRICS, { force: true });
  const back = await start({ data: 'ud1', aegisHome: work, settings: { intro: 'short' } }); await back.launched(); assert.equal((await call('/health')).status, 200); await closeAll(back);
  step('fermeture pendant le lancement, puis relance');

  // Icône recliquée pendant que le service termine une requête : la relance est programmée, une seule fois.
  const busy = await start({ data: 'ud1', aegisHome: work, settings: { intro: 'short' } }); await busy.launched(); await booted();
  await busy.app.evaluate(({ app }) => { globalThis.relaunches = 0; app.relaunch = () => { globalThis.relaunches += 1; }; });
  const slow = http.request({ host: '127.0.0.1', port: 3217, path: '/api/v1/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': 2 } }); slow.on('error', () => {}); slow.write('{'); await wait(300);
  const stopped = exited(busy.app); await busy.app.evaluate(({ app }) => { app.quit(); }).catch(() => {}); await wait(300);
  for (let i = 0; i < 2; i += 1) spawnSync(executablePath, args, { env: busy.env, timeout: 15_000 });
  assert.equal(await busy.app.evaluate(() => globalThis.relaunches), 1); assert.equal(await win(busy.app, (b) => b.isVisible()), false, 'aucune fenêtre mourante');
  slow.end('}'); assert.equal(await stopped, 0);
  step('icône recliquée pendant l’arrêt : relance programmée');

  // 10. Base illisible : jamais d'animation sans fin.
  const broken = home('abime'); fs.writeFileSync(path.join(broken, 'data', 'aegis.db'), 'ceci n’est pas une base');
  const f = await start({ data: 'ud2', aegisHome: broken }); const err = await f.page('launch/index.html');
  await err.locator('#notice h1').waitFor(); assert.match(await err.locator('#notice h1').textContent(), /could not start/); assert.match(await err.locator('#notice-body').textContent(), /unreadable/); await shot(err, '6-base-illisible');
  const end = exited(f.app); await err.locator('#notice button', { hasText: 'Quit' }).click(); await end;
  step('base illisible : erreur expliquée');

  // 10 bis. Data under another file name: the file is named, and no empty database is created beside it.
  const stray = home('autre-nom'); const data = path.join(stray, 'data');
  fs.rmSync(path.join(data, 'aegis.db'), { force: true });
  const { DatabaseSync } = require('node:sqlite'); const old = new DatabaseSync(path.join(data, 'previous.db'));
  old.exec("CREATE TABLE schema_migrations(version TEXT); INSERT INTO schema_migrations VALUES('001_init'); CREATE TABLE companies(source TEXT); INSERT INTO companies VALUES('yahoo')"); old.close();
  const n = await start({ data: 'ud-autre-nom', aegisHome: stray }); const named = await n.page('launch/index.html');
  await named.locator('#notice h1').waitFor(); assert.match(await named.locator('#notice h1').textContent(), /could not start/);
  assert.match(await named.locator('#notice-detail').textContent(), /previous\.db[\s\S]*rename that file to aegis\.db/); await shot(named, '6-autre-nom');
  assert.deepEqual(fs.readdirSync(data), ['previous.db']);
  const closed = exited(n.app); await named.locator('#notice button', { hasText: 'Quit' }).click(); await closed;
  step('données sous un autre nom : fichier indiqué, aucune base vide créée');

  // 11. Dossier de données absent (disque débranché) : question posée, jamais de base vide créée en silence.
  const gone = path.join(tmp, 'disque', 'AEGIS');
  const g = await start({ data: 'ud5', settings: { workspace: gone, intro: 'short' } }); const lost = await g.page('launch/index.html');
  await lost.locator('#notice h1').waitFor(); assert.match(await lost.locator('#notice h1').textContent(), /no longer there/); await shot(lost, '6-dossier-absent');
  assert.equal(fs.existsSync(gone), false); fs.mkdirSync(path.dirname(gone), { recursive: true }); fs.renameSync(home('rebranche'), gone);
  await lost.locator('#notice button', { hasText: 'Try again' }).click(); await g.launched(); assert.equal((await call('/health')).status, 200); await closeAll(g);
  step('dossier absent : question, puis reprise');

  // 12. Instance déjà active dont la page ne se déclare jamais prête : l'animation se retire quand même.
  const older = http.createServer((q, r) => { r.setHeader('Content-Type', q.url === '/health' ? 'application/json' : 'text/html'); r.end(q.url === '/health' ? '{"vault":{},"jobs":{},"version":"0.9.0"}' : '<!DOCTYPE html><title>Ancienne</title><h1>Ancienne interface</h1>'); }).listen(3217, '127.0.0.1'); await wait(100);
  const o = await start({ data: 'ud6', aegisHome: home('ancienne'), settings: { intro: 'short' } }); await o.launched();
  assert.equal(await (await o.page('127.0.0.1:3217')).locator('h1').textContent(), 'Ancienne interface'); assert.equal(o.app.windows().some((w) => w.url().includes('launch/index.html')), false);
  await closeAll(o); older.closeAllConnections(); await new Promise((r) => { older.close(r); });
  step('interface muette : montrée malgré tout');

  // 13. Port occupé par un autre programme : port libre, sans conflit.
  const other = http.createServer((_q, r) => r.end('autre')).listen(3217, '127.0.0.1'); await wait(100);
  const p = await start({ data: 'ud3', aegisHome: home('port'), settings: { intro: 'short' } }); await p.launched();
  const moved = p.app.windows().find((w) => w.url().includes('127.0.0.1')).url(); assert.ok(!moved.includes(':3217'), moved);
  await closeAll(p); other.closeAllConnections(); other.close();
  step('port occupé : autre port choisi');

  // 14. Application installée, premier lancement : le dossier est demandé, une clé propre au poste est créée.
  if (exe && exe !== 'dev') {
    const fresh = path.join(tmp, 'compte'); fs.mkdirSync(fresh, { recursive: true });
    Object.assign(process.env, { HOME: fresh, USERPROFILE: fresh, ENABLE_LIVE_FETCH: 'false', ENABLE_SCHEDULER: 'false', VAULT_AUTO_RELOCATE: 'false' });
    const n = await start({ data: 'ud4' }); await n.app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_w, o) => { globalThis.keyNotice = o; return { response: 1 }; }; });
    // Windows ignore USERPROFILE pour ce chemin : le dossier personnel du test est imposé, jamais celui du compte.
    await n.app.evaluate(({ app }, dir) => { app.setPath('home', dir); }, fresh);
    const ask = await n.page('launch/index.html'); await ask.locator('#notice button').nth(1).waitFor(); await wait(300); await shot(ask, '7-premier-lancement');
    await ask.locator('#notice button').nth(1).click(); await n.launched();
    const env = fs.readFileSync(path.join(fresh, 'AEGIS', '.env'), 'utf8'); const key = /^DEFAULT_ADMIN_API_KEY=([0-9a-f]{64})$/m.exec(env)?.[1]; assert.ok(key, 'clé propre au poste');
    const url = new URL(n.app.windows().find((w) => w.url().includes('127.0.0.1')).url()).origin;
    assert.equal((await fetch(`${url}/api/v1/admin/jobs`, { headers: { Authorization: `Bearer ${key}` } })).status, 200, 'la clé créée ouvre l’administration');
    assert.match(await n.app.evaluate(() => globalThis.keyNotice?.message || ''), /administration key/);
    assert.ok(fs.existsSync(path.join(fresh, 'AEGIS', 'data', 'aegis.db')));
    await closeAll(n);
    step('premier lancement : dossier choisi, clé unique, base créée');
  }

  // 15. Dossier d'une version antérieure, avec la clé publiée dans le dépôt : remplacée, montrée une fois, l'ancienne n'ouvre plus rien.
  const before = home('ancien'); const published = 'mrd_dev_admin_key_replace_in_prod'; fs.rmSync(path.join(before, 'data', 'aegis.db'), { force: true });
  fs.writeFileSync(path.join(before, '.env'), fs.readFileSync(path.join(before, '.env'), 'utf8').replace(KEY, published));
  const src = (file) => JSON.stringify(require('node:url').pathToFileURL(path.resolve(__dirname, '../../src', file)).href);
  const made = spawnSync('node', ['--no-warnings', '--input-type=module', '-e', `import { openDatabase } from ${src('db/database.js')}; import { migrateUp } from ${src('db/migrator.js')}; import { seedDatabase } from ${src('db/seed.js')};
    const db = openDatabase(${JSON.stringify(path.join(before, 'data', 'aegis.db'))}); migrateUp(db); seedDatabase(db, { adminApiKey: '${published}' }); db.close();`], { encoding: 'utf8' }); assert.equal(made.status, 0, made.stderr);
  const k = await start({ data: 'ud5', aegisHome: before, settings: { intro: 'none' } }); await k.app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_w, o) => { globalThis.keyNotice = o; return { response: 1 }; }; });
  await k.launched(); const notice = await until(() => k.app.evaluate(() => globalThis.keyNotice), 'clé remplacée annoncée'); assert.match(notice.message, /was replaced/);
  const file = path.join(before, 'data', 'admin-key.txt'); assert.ok(notice.detail.includes(file)); const fresh = /^mrd_[0-9a-f]{48}$/m.exec(fs.readFileSync(file, 'utf8'))[0];
  const admin = async (key) => (await fetch('http://127.0.0.1:3217/api/v1/admin/jobs', { headers: { Authorization: `Bearer ${key}` } })).status;
  assert.equal(await admin(fresh), 200); assert.equal(await admin(published), 401); assert.ok(!fs.readFileSync(path.join(k.userData, 'logs', 'aegis.log'), 'utf8').includes(fresh), 'jamais dans le journal');
  await closeAll(k); step('clé publiée d’une ancienne version : remplacée et annoncée');

  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(`\n${done.length} parcours réussis.`);
})().catch((err) => { console.error(err); process.exit(1); });
