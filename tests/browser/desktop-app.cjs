/**
 * Parcours de l'application de bureau réelle (développement ou installée), piloté par Playwright.
 *
 *   xvfb-run -a node tests/browser/desktop-app.cjs [chemin de l'exécutable] [dossier de captures]
 *
 * Sans exécutable, lance `desktop/` avec Electron. Utilise des dossiers temporaires : aucune donnée réelle n'est touchée.
 * AEGIS_TEST_DB : copie de base à placer dans le dossier de test (facultatif).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
async function until(fn, label, ms = 25_000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`Délai dépassé : ${label}`); await wait(80); } }

function home(name, extra = '') {
  const dir = path.join(tmp, name); fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  if (process.env.AEGIS_TEST_DB) fs.copyFileSync(process.env.AEGIS_TEST_DB, path.join(dir, 'data', 'meridien.db'));
  fs.writeFileSync(path.join(dir, '.env'), `DEFAULT_ADMIN_API_KEY=${'t'.repeat(40)}\nSESSION_SECRET=${'s'.repeat(40)}\nENABLE_LIVE_FETCH=false\nENABLE_SCHEDULER=false\nVAULT_GIT_BACKUP=off\nVAULT_AUTO_RELOCATE=false\nPORT=3217\n${extra}`);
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
const win = (app, fn, arg) => app.evaluate(({ BrowserWindow }, [src, a]) => new Function('w', 'a', `return (${src})(w, a)`)(BrowserWindow.getAllWindows()[0], a), [fn.toString(), arg]);

(async () => {
  // 1. Lancement complet : étapes réelles, relais vers l'interface, aucune erreur.
  const work = home('travail'); const s = await start({ data: 'ud1', aegisHome: work, settings: { background: true, window: { width: 1280, height: 800, x: 40, y: 40, maximized: false } } });
  const intro = await s.page('launch/index.html');
  await until(async () => (await intro.locator('#steps li.is-done').count()) >= 7, 'étapes affichées'); await shot(intro, '1-lancement');
  assert.equal(await intro.locator('#steps li').nth(4).locator('span').last().textContent(), '12 modules');
  const ui = await s.page('localhost:3217'); await s.launched();
  assert.equal(await ui.locator('html').getAttribute('data-desktop'), process.platform);
  assert.equal(await ui.locator('html').getAttribute('data-launching'), null);
  assert.equal(s.app.windows().some((w) => w.url().includes('launch/index.html')), false, 'écran de lancement fermé');
  await shot(ui, '2-interface');
  const m = s.metrics(); console.log(`MESURES ${JSON.stringify(m)}`);
  assert.ok(m.first_frame < m.interface, 'l’animation précède l’interface');
  step('lancement : animation, étapes réelles, relais vers l’interface');

  // 2. Navigation : sept catégories, une seule ouverte, clavier, accès direct.
  assert.equal(await ui.locator('.c-nav__toggle').count(), 7);
  assert.equal(await ui.locator('.c-nav__group.is-open').count(), 0, 'catégories repliées au départ');
  assert.equal(await ui.locator('.c-nav a:visible').count(), 0);
  await ui.locator('#nav-h-risque').click(); await ui.locator('#nav-menu-risque a').nth(1).click();
  await ui.locator('#crumb span').last().waitFor(); assert.match(await ui.locator('#crumb').textContent(), /Tests de résistance/);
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
  await ui.goto('http://localhost:3217/settings'); await ui.locator('#desktop-card [name="desk-intro"][value="short"]').check({ force: true });
  await until(async () => JSON.parse(fs.readFileSync(path.join(s.userData, 'settings.json'), 'utf8')).intro === 'short', 'réglage enregistré');
  assert.equal(await ui.evaluate(() => Object.keys(window.aegisDesktop).sort().join()), 'act,platform,settings,update', 'pont limité');
  assert.equal(await ui.evaluate(() => typeof window.require), 'undefined');
  step('réglages du poste, pont limité');

  // 5. Fermer la fenêtre garde le service ; relancer l'icône rouvre la même instance.
  await win(s.app, (b) => { b.close(); }); await wait(300);
  assert.equal(await win(s.app, (b) => b.isVisible()), false);
  assert.equal((await fetch('http://localhost:3217/health')).status, 200, 'service toujours actif');
  spawnSync(executablePath, args, { env: s.env, timeout: 15_000 });
  await until(() => win(s.app, (b) => b.isVisible()), 'fenêtre rouverte');
  step('arrière-plan : service conservé, instance unique');

  // 6. Le service s'arrête brutalement : l'erreur est montrée, « Réessayer » relance.
  await s.app.evaluate(({ app }) => { const p = app.getAppMetrics().find((x) => x.type === 'Utility' && /AEGIS/.test(x.serviceName + x.name)); process.kill(p.pid, 'SIGKILL'); });
  const again = await s.page('launch/index.html'); await again.locator('#notice h1').waitFor(); await shot(again, '5-panne');
  assert.match(await again.locator('#notice h1').textContent(), /arrêté/);
  fs.rmSync(s.env.AEGIS_METRICS); await again.locator('#notice button', { hasText: 'Réessayer' }).click(); await s.launched();
  assert.equal((await fetch('http://localhost:3217/health')).status, 200);
  step('panne du service : message, relance');
  await closeAll(s);
  await assert.rejects(fetch('http://localhost:3217/health'), 'service arrêté avec l’application');
  step('quitter arrête tout');

  // 7. Base illisible : jamais d'animation sans fin.
  const broken = home('abime'); fs.writeFileSync(path.join(broken, 'data', 'meridien.db'), 'ceci n’est pas une base');
  const f = await start({ data: 'ud2', aegisHome: broken }); const err = await f.page('launch/index.html');
  await err.locator('#notice h1').waitFor(); assert.match(await err.locator('#notice h1').textContent(), /n’a pas pu démarrer/); assert.match(await err.locator('#notice-body').textContent(), /illisible/); await shot(err, '6-base-illisible');
  await err.locator('#notice button', { hasText: 'Quitter' }).click(); await new Promise((r) => { if (f.app.process().exitCode !== null) r(); else f.app.process().once('exit', r); });
  step('base illisible : erreur expliquée');

  // 8. Port occupé par un autre programme : port libre, sans conflit.
  const other = require('node:http').createServer((_q, r) => r.end('autre')).listen(3217, '127.0.0.1'); await wait(100);
  const p = await start({ data: 'ud3', aegisHome: home('port'), settings: { intro: 'short' } }); await p.launched();
  const moved = p.app.windows().find((w) => w.url().includes('localhost')).url(); assert.ok(!moved.includes(':3217'), moved);
  await closeAll(p); other.close();
  step('port occupé : autre port choisi');

  // 9. Application installée, premier lancement : le dossier est demandé, une clé propre au poste est créée.
  if (exe && exe !== 'dev') {
    const fresh = path.join(tmp, 'compte'); fs.mkdirSync(fresh, { recursive: true });
    Object.assign(process.env, { HOME: fresh, USERPROFILE: fresh, ENABLE_LIVE_FETCH: 'false', ENABLE_SCHEDULER: 'false', VAULT_AUTO_RELOCATE: 'false' });
    const n = await start({ data: 'ud4' }); await n.app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_w, o) => { globalThis.keyNotice = o; return { response: 1 }; }; });
    // Windows ignore USERPROFILE pour ce chemin : le dossier personnel du test est imposé, jamais celui du compte.
    await n.app.evaluate(({ app }, dir) => { app.setPath('home', dir); }, fresh);
    const ask = await n.page('launch/index.html'); await ask.locator('#notice button').nth(1).waitFor(); await wait(300); await shot(ask, '7-premier-lancement');
    await ask.locator('#notice button').nth(1).click(); await n.launched();
    const env = fs.readFileSync(path.join(fresh, 'AEGIS', '.env'), 'utf8'); const key = /^DEFAULT_ADMIN_API_KEY=([0-9a-f]{64})$/m.exec(env)?.[1]; assert.ok(key, 'clé propre au poste');
    const url = new URL(n.app.windows().find((w) => w.url().includes('localhost')).url()).origin;
    assert.equal((await fetch(`${url}/api/v1/admin/jobs`, { headers: { Authorization: `Bearer ${key}` } })).status, 200, 'la clé créée ouvre l’administration');
    assert.match(await n.app.evaluate(() => globalThis.keyNotice?.message || ''), /clé d’administration/);
    assert.ok(fs.existsSync(path.join(fresh, 'AEGIS', 'data', 'meridien.db')));
    await closeAll(n);
    step('premier lancement : dossier choisi, clé unique, base créée');
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(`\n${done.length} parcours réussis.`);
})().catch((err) => { console.error(err); process.exit(1); });
