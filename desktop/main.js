/**
 * AEGIS — processus principal de l'application de bureau.
 *
 * Ordre voulu : fenêtre noire → écran de lancement (fichier local) → serveur en processus séparé → interface chargée
 * sous l'écran de lancement → l'écran se retire. Rien de lent ne tourne ici : ce fil ne fait que relayer des messages.
 */
import { app, BrowserWindow, WebContentsView, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, screen, session, shell, utilityProcess } from 'electron';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Settings, isWorkspace, prepareWorkspace, visibleBounds } from './settings.js';
import { launcherRoot, planRepair } from './shortcuts.js';
import { text } from './strings.js';
import { REPOSITORY, Updater, Versions } from './updates.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Version livrée avec l'installeur : serveur à côté de l'archive. Version reçue par mise à jour : dépôt complet, `desktop/` compris.
const ROOT = app.isPackaged && HERE === app.getAppPath() ? path.join(process.resourcesPath, 'server') : path.resolve(HERE, '..');
const NIGHT = '#050706';
const NIGHT_CHROME = { color: NIGHT, symbolColor: '#A6ADA8' };
const launchedAt = process.getCreationTime() || Date.now();
const marks = {};
const mark = (name) => { marks[name] ??= Math.round(Date.now() - launchedAt); };

app.setName('AEGIS');
if (process.platform === 'linux') process.env.GTK_THEME ||= 'Adwaita:dark';
// Aucune requête du navigateur embarqué vers l'extérieur : l'application ne parle qu'au service local.
for (const s of ['disable-component-update', 'disable-background-networking', 'disable-domain-reliability', 'no-pings']) app.commandLine.appendSwitch(s);
if (process.platform === 'win32') app.setAppUserModelId('com.aegis.terminal');
if (process.env.AEGIS_USER_DATA) app.setPath('userData', path.resolve(process.env.AEGIS_USER_DATA));
nativeTheme.themeSource = 'dark';
if (!app.requestSingleInstanceLock()) app.exit(0);

let settings; let win = null; let launch = null; let server = null; let tray = null;
let state = 'starting'; // starting → ready → (failed) ; `quitting` prime sur tout
let origin = null; let quitting = false; let owned = false; let newKey = null; let watch = null;
let pageChrome = NIGHT_CHROME;
// `off` : aucune mise à jour (développement, tests). Une autre adresse : dépôt de test.
const UPDATE_SOURCE = process.env.AEGIS_UPDATE_SOURCE || (app.isPackaged ? REPOSITORY : 'off');
const versions = new Versions(path.join(app.getPath('userData'), 'updates')); let updater = null;
const queue = [];
const t = (key, vars) => text(settings?.get('locale'), key, vars);

const logFile = () => path.join(app.getPath('userData'), 'logs', 'aegis.log');
function openLogStream() {
  const file = logFile(); fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (fs.statSync(file).size > 5e6) fs.renameSync(file, `${file}.1`); } catch { /* premier lancement */ }
  return fs.createWriteStream(file, { flags: 'a' });
}
/** Derniers messages du journal, en clair : heure et texte, sans enveloppe JSON. */
const logTail = () => {
  try {
    return fs.readFileSync(logFile(), 'utf8').split('\n').filter((l) => l && !/ExperimentalWarning|trace-warnings/.test(l)).slice(-6)
      .map((l) => { try { const m = JSON.parse(l); return `${new Date(m.ts).toLocaleTimeString(settings?.get('locale') === 'fr' ? 'fr-FR' : 'en-GB')}  ${m.message}`; } catch { return l; } }).join('\n').slice(-1200);
  } catch { return ''; }
};
/** Causes connues, dites simplement avec quoi faire. Le message technique reste affiché en dessous. */
const CAUSES = [
  [/not a database|malformed|SQLITE_CORRUPT/i, 'cause.corrupt'], [/SQLITE_BUSY|database is locked/i, 'cause.busy'], [/ENOSPC|disk is full/i, 'cause.full'],
  // On a full disk, SQLite cannot even create its journal, and only says "disk I/O error".
  [/disk I\/O error|SQLITE_IOERR|\bEIO\b/i, 'cause.io'],
  [/EACCES|EPERM|EROFS|readonly/i, 'cause.denied'], [/Production configuration refused/i, 'cause.production'],
];

// --- Écran de lancement ---------------------------------------------------------------------------------------------
function tell(message) { if (launch?.listening) launch.view.webContents.send('launch', message); else queue.push(message); }

function openLaunch() {
  if (launch) return;
  const view = new WebContentsView({ webPreferences: { preload: path.join(HERE, 'launch-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
  view.setBackgroundColor('#00000000');
  launch = { view, listening: false };
  win.contentView.addChildView(view); fitLaunch(); paintChrome();
  view.webContents.loadFile(path.join(HERE, 'launch', 'index.html'), { query: { intro: settings.get('intro'), lang: settings.get('locale') } });
  view.webContents.on('render-process-gone', () => closeLaunch());
}
function fitLaunch() { if (launch && win) { const { width, height } = win.getContentBounds(); launch.view.setBounds({ x: 0, y: 0, width, height }); } }
/** Boutons et liseré de la fenêtre dans la teinte de ce qui est affiché : écran de lancement (noir) ou en-tête de la page. */
function paintChrome() {
  if (!win || win.isDestroyed() || process.platform === 'darwin') return;
  const chrome = launch ? NIGHT_CHROME : pageChrome;
  win.setTitleBarOverlay({ ...chrome, height: 47 });
  if (process.platform === 'win32') win.setAccentColor(chrome.color);
}
function closeLaunch() {
  if (!launch) return;
  const { view } = launch; launch = null; queue.length = 0; paintChrome();
  if (win && !win.isDestroyed()) { win.contentView.removeChildView(view); win.webContents.focus(); }
  if (!view.webContents.isDestroyed()) view.webContents.close();
  mark('revealed'); writeMetrics(); repairShortcuts();
  if (newKey) announceKey();
}

/** Le logo de l'en-tête prend le relais du symbole animé avant que l'écran de lancement ne disparaisse. */
function settleApp() { win?.webContents.send('launched'); setTimeout(closeLaunch, 60); }

function fail(title, body, detail = '') {
  clearTimeout(watch); state = 'failed'; openLaunch();
  tell({ type: 'notice', title: t(title), body: t(body), detail, actions: [{ id: 'retry', label: t('retry') }, { id: 'log', label: t('openLog'), keep: true }, { id: 'folder', label: t('changeFolder') }, { id: 'quit', label: t('quit') }] });
}

// --- Dossier de données ---------------------------------------------------------------------------------------------
const defaultWorkspace = () => path.join(app.getPath('home'), 'AEGIS');
function resolveWorkspace() {
  if (process.env.AEGIS_HOME) return path.resolve(process.env.AEGIS_HOME);
  if (settings.get('workspace')) return settings.get('workspace');
  if (!app.isPackaged) return ROOT;
  return isWorkspace(defaultWorkspace()) ? defaultWorkspace() : null;
}
async function chooseWorkspace() {
  const r = await dialog.showOpenDialog(win, { title: t('folder.dialog'), defaultPath: settings.get('workspace') || app.getPath('home'), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}
function askWorkspace() {
  tell({ type: 'notice', title: t('ask.title'), body: t('ask.body'), actions: [{ id: 'existing', label: t('ask.existing') }, { id: 'create', label: t('ask.create', { dir: defaultWorkspace() }) }] });
}
/** Dossier connu mais introuvable ou vidé (disque débranché, dossier déplacé) : ne jamais y recréer une base vide en silence. */
function openWorkspace(dir) {
  if (!dir) return askWorkspace();
  if (isWorkspace(dir)) return startServer(dir);
  state = 'failed'; openLaunch();
  return tell({ type: 'notice', title: t('missing.title'), body: t('missing.body', { dir }),
    actions: [{ id: 'retry', label: t('retry') }, { id: 'folder', label: t('changeFolder') }, ...(fs.existsSync(dir) ? [{ id: 'here', label: t('missing.create') }] : []), { id: 'quit', label: t('quit') }] });
}
function useWorkspace(dir) {
  try {
    const made = prepareWorkspace(dir); if (made.created) newKey = { file: made.env };
    settings.set({ workspace: dir }); startServer(dir);
  } catch (err) { fail('folder.refused', 'folder.refusedBody', err.message); }
}
function announceKey() {
  const { file, reason } = newKey; newKey = null; let content = ''; try { content = fs.readFileSync(file, 'utf8'); } catch { /* supprimé entre-temps : le chemin reste affiché */ }
  const key = /^(?:DEFAULT_ADMIN_API_KEY=)?([0-9a-f]{64}|mrd_[0-9a-f]{48})$/m.exec(content)?.[1]; const [title, body] = reason === 'replaced' ? ['keyReplaced.title', 'keyReplaced.body'] : ['key.title', 'key.body'];
  dialog.showMessageBox(win, { type: 'info', title: 'AEGIS', message: t(title), detail: t(body, { file }), buttons: [t('key.copy'), t('close')], defaultId: 0, cancelId: 1, noLink: true })
    .then(({ response }) => { if (response === 0 && key) clipboard.writeText(key); });
}

// --- Serveur --------------------------------------------------------------------------------------------------------
function startServer(home) {
  state = 'starting'; origin = null; owned = true; tell({ type: 'reset' });
  const child = utilityProcess.fork(path.join(HERE, 'server-process.js'), [ROOT, home, path.join(app.getPath('userData'), 'code-cache')], { serviceName: 'AEGIS — local service', stdio: 'pipe', cwd: home });
  server = child; let failure = null;
  const log = openLogStream(); child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  const slow = setTimeout(() => tell({ type: 'note', text: t('slow') }), 12_000);
  child.on('message', (m) => {
    if (m.type === 'admin-key') newKey = { file: m.file, reason: m.reason };
    else if (m.type === 'step') { mark(`step_${m.id}`); tell({ type: 'step', id: m.id, detail: m.detail }); if (m.id === 'server') { clearTimeout(slow); openApp(m.detail.port); } }
    else if (m.type === 'existing') {
      clearTimeout(slow); owned = false;
      for (const id of ['database', 'memory', 'sources', 'analysis', 'risk']) tell({ type: 'step', id, detail: { existing: true } });
      tell({ type: 'step', id: 'server', detail: { existing: true } }); openApp(m.port);
    } else if (m.type === 'failed') failure = m;
  });
  child.on('exit', (code) => {
    clearTimeout(slow); log.end(); if (server === child) server = null;
    if (quitting) { app.quit(); return; }
    if (!owned) return;
    // Arrêt propre demandé par l'application (restauration de base) : le service repart, puis la page se recharge.
    if (code === 0 && state === 'ready') { openLaunch(); startServer(home); return; }
    const cause = failure && CAUSES.find(([re]) => re.test(`${failure.code || ''} ${failure.message}`))?.[1];
    // Disque plein, base verrouillée… : la nouvelle version n'y est pour rien. Sinon, si elle est à l'essai, la précédente revient.
    if (cause) versions.forgive(); else if (state !== 'ready' && rollBack()) return;
    fail(state === 'ready' ? 'service.stopped' : 'start.failed', cause || (failure ? 'start.reported' : 'service.silent'), failure?.message || logTail());
  });
}

/** Nouvel essai : jamais deux services sur la même base, celui qui tourne encore est d'abord arrêté. */
async function restart(dir) {
  const old = server;
  if (old) { owned = false; const gone = new Promise((resolve) => { old.once('exit', resolve); }); old.postMessage({ type: 'shutdown' }); setTimeout(() => old.kill(), 8000).unref(); await gone; }
  openWorkspace(dir);
}

/** Adresse numérique : « localhost » ferait d'abord essayer IPv6, où rien n'écoute (jusqu'à 300 ms perdues sous Windows). */
function openApp(port) {
  origin = `http://127.0.0.1:${port}`; clearTimeout(watch);
  watch = setTimeout(() => { if (!rollBack()) fail('page.silent', 'page.silentBody'); }, 45_000);
  win.webContents.loadURL(`${origin}/`).then(() => {
    // Page chargée mais jamais déclarée prête (instance d'une autre version, erreur dans la page) : elle est montrée telle
    // quelle. L'animation ne doit rien cacher.
    clearTimeout(watch); watch = setTimeout(() => { if (state === 'starting' && !quitting) appReady(null); }, 12_000);
  }).catch((err) => { if (!quitting && err.code !== 'ERR_ABORTED') fail('page.silent', 'page.silentBody', err.message); });
}
function appReady(rect) {
  clearTimeout(watch); mark('interface'); state = 'ready';
  if (!launch) { win.webContents.send('launched'); return; }
  const logo = rect && ['x', 'y', 'size'].every((k) => Number.isFinite(rect[k])) ? rect : null;
  tell({ type: 'step', id: 'interface', detail: {} }); tell({ type: 'ready', logo });
}

// --- Raccourcis de Windows ----------------------------------------------------------------------------------------------
/** Anciens raccourcis faits à la main : icône et nom de l'application (règles dans `shortcuts.js`). */
async function repairShortcuts() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const exe = app.getPath('exe'); const roaming = app.getPath('appData');
  const folders = [[app.getPath('desktop')], [path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs')], [path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'), true]];
  for (const [dir, pinned] of folders) {
    let names = []; try { names = fs.readdirSync(dir).filter((n) => /\.lnk$/i.test(n)); } catch { /* dossier absent */ }
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const link = shell.readShortcutLink(file); const root = launcherRoot(link.target); if (!root) continue;
        // Le script imposait le dossier du projet. L'application le retient si elle n'en connaît aucun : mêmes données qu'avant.
        const own = settings.get('workspace') || (isWorkspace(defaultWorkspace()) ? defaultWorkspace() : null);
        if (!own && isWorkspace(root)) settings.set({ workspace: root });
        const plan = planRepair({ file, target: link.target, icon: link.icon, exe, workspace: own || settings.get('workspace'), exists: fs.existsSync, pinned });
        if (plan?.trash) await shell.trashItem(file);
        else if (plan && shell.writeShortcutLink(file, 'update', { target: plan.target, cwd: plan.cwd, icon: plan.icon, iconIndex: 0 }) && plan.rename) fs.renameSync(file, plan.rename);
      } catch { /* raccourci illisible ou protégé : laissé tel quel */ }
    }
  }
}

// --- Mises à jour -----------------------------------------------------------------------------------------------------
function writeLog(level, message) { try { fs.mkdirSync(path.dirname(logFile()), { recursive: true }); fs.appendFileSync(logFile(), `${JSON.stringify({ ts: new Date().toISOString(), level, job: 'updates', message })}\n`); } catch { /* journal indisponible */ } }
/** Une AppImage relancée par son chemin interne ne se trouverait plus : elle repart de son propre fichier. */
const relaunch = () => app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args: process.argv.slice(1) } : undefined);
/** Version à l'essai qui ne démarre pas, sans cause connue côté données : la précédente revient. */
function rollBack() {
  if (!updater || !versions.reject()) return false;
  writeLog('error', 'The new version does not start: back to the previous one.'); relaunch(); quit(); return true;
}
/** Le code de la fenêtre ne peut pas être exécuté deux fois : on vérifie au moins qu'il se lit. */
const readable = (file) => new Promise((resolve, reject) => { execFile(process.execPath, ['--check', file], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 30_000 }, (err, _out, text) => (err ? reject(new Error(`${path.basename(file)}: ${String(text || err.message).trim().slice(-300)}`)) : resolve())); });
/** Essai d'une version : son service démarre sur un dossier vide, sans réseau, et sert l'interface. Aucune donnée réelle n'est lue. */
async function tryOut(folder) {
  const code = path.join(folder, 'desktop');
  for (const name of fs.readdirSync(code).filter((n) => /\.c?js$/.test(n) && n !== 'boot.js')) await readable(path.join(code, name));
  const home = fs.mkdtempSync(path.join(app.getPath('temp'), 'aegis-check-')); const secret = () => crypto.randomBytes(24).toString('hex');
  const env = { ...process.env, AEGIS_HOME: home, AEGIS_IGNORE_DOTENV: '1', NODE_ENV: 'development', PORT: '0', HOST: '127.0.0.1', ENABLE_LIVE_FETCH: 'false', ENABLE_SCHEDULER: 'false', SEED_DEMO_DATA: 'false', VAULT_AUTO_RELOCATE: 'false', VAULT_GIT_BACKUP: 'off', OBSIDIAN_CONFIG_PATH: 'off', DEFAULT_ADMIN_API_KEY: secret(), SESSION_SECRET: secret() };
  for (const name of ['DB_PATH', 'OBSIDIAN_VAULT_PATH', 'VAULT_BACKUP_DIR', 'OBSIDIAN_REST_URL', 'OBSIDIAN_REST_KEY']) delete env[name];
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(folder, 'desktop', 'server-process.js'), [folder, home, ''], { serviceName: 'Update check', stdio: 'ignore', cwd: home, env });
    let verdict = new Error('no answer'); let closing = null;
    const finish = (err) => { if (closing) return; verdict = err; child.postMessage({ type: 'shutdown' }); closing = setTimeout(() => child.kill(), 10_000); };
    const limit = setTimeout(() => finish(new Error('the service did not start in 90 s')), 90_000);
    child.on('message', (m) => {
      if (m.type === 'failed') verdict = new Error(m.message);
      if (m.type !== 'step' || m.id !== 'server') return;
      const get = async (route) => { const r = await fetch(`http://127.0.0.1:${m.detail.port}${route}`, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${route}: ${r.status}`); return r.text(); };
      Promise.all(['/health', '/', '/start.js', '/texts.en.js', '/texts.fr-FR.js', '/app.js'].map(get)).then(() => finish(null), finish);
    });
    child.on('exit', (code) => {
      if (verdict?.message === 'no answer') verdict = new Error(`no answer (exit code ${code})`);
      clearTimeout(limit); clearTimeout(closing); try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* dossier temporaire */ }
      if (verdict) reject(verdict); else resolve();
    });
  });
}
let announced = false; let notice = null;
function notifyUpdate(title, body, onClick) { if (!Notification.isSupported()) return; notice = new Notification({ title, body }); notice.on('click', onClick); notice.show(); }
/** États qui demandent une action de l'utilisateur, et le texte qui la dit. */
const BLOCKED = { nogit: 'update.nogit', signin: 'update.signin', installer: 'update.installer' };
async function checkUpdates({ interactive = false } = {}) {
  if (!updater) return;
  const status = await updater.check({ interactive }); if (quitting) return;
  if (status === 'ready' && !announced) { announced = true; notifyUpdate(t('update.ready'), t('update.readyBody', { title: updater.summary().pending?.title || '' }), applyUpdate); }
  // Ce qui demande une action (Git absent, compte non connecté, nouvel installeur) est dit une seule fois ; le détail reste dans les Paramètres.
  else if (BLOCKED[status] && settings.get('updateNotice') !== status) { settings.set({ updateNotice: status }); notifyUpdate(t('update.blocked'), t(BLOCKED[status]), show); }
  else if (['latest', 'ready'].includes(status) && settings.get('updateNotice')) settings.set({ updateNotice: null });
}
function startUpdates() {
  if (UPDATE_SOURCE === 'off') return;
  updater = new Updater({ versions, tryOut, source: UPDATE_SOURCE, log: writeLog });
  const auto = () => { if (settings.get('updates') && !quitting) checkUpdates(); };
  setTimeout(auto, Number(process.env.AEGIS_UPDATE_DELAY_MS) || 20_000); setInterval(auto, 10 * 60_000); powerMonitor.on('resume', () => setTimeout(auto, 15_000));
}
function applyUpdate() { if (quitting || !versions.read().pending) return false; relaunch(); quit(); return true; }

// --- Fenêtre --------------------------------------------------------------------------------------------------------
function createWindow() {
  const saved = settings.get('window'); const bounds = visibleBounds(saved, screen.getAllDisplays()) || { width: 1440, height: 900 };
  const maximize = !saved || saved.maximized;
  win = new BrowserWindow({
    ...(maximize ? screen.getDisplayMatching({ x: 0, y: 0, ...bounds }).workArea : bounds), minWidth: 720, minHeight: 520, show: false, backgroundColor: NIGHT, title: 'AEGIS', icon: process.platform === 'darwin' ? undefined : path.join(HERE, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    // Linux : le cadre GTK peindrait une image claire avant la nôtre ; les boutons viennent de `titleBarOverlay`.
    frame: process.platform !== 'linux', autoHideMenuBar: true, titleBarStyle: 'hidden', ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 18, y: 17 } } : { titleBarOverlay: { ...NIGHT_CHROME, height: 47 } }),
    // Liseré dans notre teinte, quelle que soit la couleur d'accentuation choisie dans Windows.
    ...(process.platform === 'win32' ? { accentColor: NIGHT } : {}),
    webPreferences: { preload: path.join(HERE, 'app-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  // Créée à sa taille finale : la retailler au moment de l'afficher laisserait passer un cadre vide.
  const settle = () => { if (maximize) win.maximize(); if (saved?.fullscreen) win.setFullScreen(true); mark('window'); };
  // Affichée avec sa première image noire : plus tôt, Windows montre son propre gris. Si Chromium tarde (premier lancement,
  // disque froid), elle l'est quand même au bout de 0,5 s : un clic doit toujours avoir une réponse.
  if (process.platform !== 'linux') {
    const reveal = () => { clearTimeout(limit); if (win && !win.isVisible() && !quitting) { win.show(); settle(); } };
    const limit = setTimeout(reveal, 500); win.once('ready-to-show', reveal);
  } else win.once('ready-to-show', () => {
    // X11 peint le fond clair du thème pendant une image : la fenêtre naît hors écran, puis se place une fois noire.
    const at = win.getBounds(); win.setPosition(-32_000, at.y); win.showInactive();
    setTimeout(() => { if (!win) return; win.setPosition(at.x, at.y); win.focus(); settle(); }, 50);
  });
  win.loadFile(path.join(HERE, 'launch', 'blank.html'));
  const remember = () => { if (!win || win.isMinimized()) return; const b = win.getNormalBounds(); settings.set({ window: { ...b, maximized: win.isMaximized(), fullscreen: win.isFullScreen() } }); };
  for (const e of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize']) win.on(e, fitLaunch);
  win.on('close', (event) => {
    remember();
    if (quitting) return;
    if (owned && server && state === 'ready' && settings.get('background')) { event.preventDefault(); win.hide(); keepInBackground(); } else { event.preventDefault(); quit(); }
  });
  win.on('closed', () => { win = null; });
  const { webContents } = win;
  // La page ne sort jamais du service local ; un lien externe s'ouvre dans le navigateur.
  webContents.on('will-navigate', (event, url) => { if (!origin || new URL(url).origin !== origin) { event.preventDefault(); openExternal(url); } });
  webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  const crashes = [];
  webContents.on('render-process-gone', (_e, d) => {
    if (quitting || d.reason === 'clean-exit' || !origin) return;
    crashes.push(Date.now());
    if (crashes.filter((at) => Date.now() - at < 60_000).length > 3) { crashes.length = 0; fail('page.crashed', 'page.crashedBody', d.reason); } else webContents.reload();
  });
  webContents.session.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'));
}
function openExternal(url) { try { if (['https:', 'http:', 'obsidian:'].includes(new URL(url).protocol)) shell.openExternal(url); } catch { /* adresse invalide ignorée */ } }

function show() {
  if (!win) return;
  // Fenêtre rouverte depuis l'arrière-plan : c'est le bon moment pour passer à la nouvelle version, rien n'est en cours à l'écran.
  if (updater && state === 'ready' && !win.isVisible() && applyUpdate()) { if (Notification.isSupported()) new Notification({ title: 'AEGIS', body: t('update.applying') }).show(); return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
function keepInBackground() {
  if (!tray) {
    try {
      tray = new Tray(path.join(HERE, 'build', process.platform === 'win32' ? 'icon.ico' : 'tray.png')); tray.on('click', show); labelTray();
    } catch { /* bureau sans zone de notification : l'icône de l'application rouvre la fenêtre */ }
  }
  if (!settings.get('backgroundNoticeShown') && Notification.isSupported()) {
    new Notification({ title: t('bg.title'), body: t('bg.body', { keys: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q' }) }).show();
    settings.set({ backgroundNoticeShown: true });
  }
}
function labelTray() {
  tray?.setToolTip(t('tray.tip'));
  tray?.setContextMenu(Menu.buildFromTemplate([{ label: t('tray.open'), click: show }, { type: 'separator' }, { label: t('quit'), click: quit }]));
}
function quit() {
  if (quitting) return;
  quitting = true; updater?.close();
  if (state === 'starting') versions.forgive();
  if (server && owned) {
    server.postMessage({ type: 'shutdown' });
    win?.hide();
    // Le service termine ses écritures ; au-delà de 32 s il est arrêté (il s'impose lui-même 30 s).
    setTimeout(() => { server?.kill(); app.exit(0); }, 32_000).unref();
  } else app.quit();
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: t('menu.file'), submenu: [{ label: t('menu.folder'), click: () => act('folder') }, { label: t('openLog'), click: () => act('log') }, { type: 'separator' }, { label: t('quit'), accelerator: 'CmdOrCtrl+Q', click: quit }] },
    { role: 'editMenu', label: t('menu.edit') },
    { label: t('menu.view'), submenu: [{ role: 'reload', label: t('menu.reload') }, { type: 'separator' }, { role: 'resetZoom', label: t('menu.reset') }, { role: 'zoomIn', label: t('menu.in') }, { role: 'zoomOut', label: t('menu.out') }, { type: 'separator' }, { role: 'togglefullscreen', label: t('menu.full'), accelerator: mac ? 'Ctrl+Cmd+F' : 'F11' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
  ]));
}

/** Actions nommées : liste fermée, seules commandes que l'écran de lancement et la page peuvent demander. */
async function act(id) {
  if (id === 'log') return shell.openPath(logFile());
  if (id === 'data') return shell.openPath(resolveWorkspace() || app.getPath('home'));
  if (id === 'quit') return quit();
  if (id === 'update-check') return checkUpdates();
  if (id === 'update-signin') return checkUpdates({ interactive: true });
  if (id === 'update-apply') return applyUpdate();
  if (id === 'retry') return restart(resolveWorkspace());
  if (id === 'here') return useWorkspace(resolveWorkspace());
  if (id === 'create') return useWorkspace(defaultWorkspace());
  if (id === 'existing' || id === 'folder') {
    const dir = await chooseWorkspace();
    if (!dir) { if (!server) (resolveWorkspace() ? fail('folder.none', 'folder.noneBody') : askWorkspace()); return null; }
    if (!server) return useWorkspace(dir);
    settings.set({ newKey: prepareWorkspace(dir).created, workspace: dir }); relaunch(); return quit();
  }
  return null;
}

// --- Messages : l'émetteur est vérifié à chaque fois ------------------------------------------------------------------
ipcMain.on('launch', (event, message) => {
  if (!launch || event.sender !== launch.view.webContents || !message) return;
  if (message.type === 'listening') { launch.listening = true; queue.splice(0).forEach(tell); }
  else if (message.type === 'first-frame') mark('first_frame');
  else if (message.type === 'action') act(String(message.detail?.id));
  else if (message.type === 'done') { marks.animation = message.detail; settleApp(); }
});
const fromApp = (event) => win && event.sender === win.webContents && origin && event.senderFrame?.origin === origin;
ipcMain.on('app-ready', (event, rect) => { if (fromApp(event)) { if (owned) versions.confirm(); else versions.forgive(); appReady(rect); } });
const publicSettings = () => ({ intro: settings.get('intro'), background: settings.get('background'), workspace: resolveWorkspace(), owned, version: app.getVersion(), updates: updater ? { enabled: settings.get('updates'), ...updater.summary() } : null });
ipcMain.handle('desktop:settings', (event) => (fromApp(event) ? publicSettings() : null));
ipcMain.handle('desktop:update', (event, changes) => {
  if (!fromApp(event)) return null;
  const allowed = Object.fromEntries(['intro', 'background', 'locale', 'updates'].filter((k) => changes?.[k] !== undefined && changes[k] !== settings.get(k)).map((k) => [k, changes[k]]));
  if (Object.keys(allowed).length) settings.set(allowed);
  if (allowed.locale) { buildMenu(); labelTray(); }
  if (allowed.updates === false && updater) versions.write({ pending: null });
  const { color, symbolColor } = changes?.chrome || {}; const hex = /^#[0-9a-f]{6}$/i;
  if (hex.test(color) && hex.test(symbolColor)) { pageChrome = { color, symbolColor }; paintChrome(); }
  return publicSettings();
});
ipcMain.handle('desktop:act', (event, id) => (fromApp(event) && ['log', 'data', 'folder', 'quit', 'update-check', 'update-signin', 'update-apply'].includes(id) ? act(id).then(() => true) : false));

function writeMetrics() { if (process.env.AEGIS_METRICS) fs.writeFileSync(process.env.AEGIS_METRICS, JSON.stringify(marks, null, 2)); }

// Icône recliquée pendant l'arrêt (écritures en cours de fin) : AEGIS repart dès qu'il est arrêté, au lieu de montrer une fenêtre mourante.
let reopening = false;
app.on('second-instance', () => {
  if (!quitting) { show(); return; }
  if (reopening) return;
  reopening = true; relaunch();
  if (Notification.isSupported()) new Notification({ title: 'AEGIS', body: t('reopening') }).show();
});
app.on('activate', show);
app.on('before-quit', (event) => { if (!quitting) { event.preventDefault(); quit(); } });
app.on('window-all-closed', () => { if (quitting) app.quit(); });
app.whenReady().then(() => {
  mark('electron');
  settings = new Settings(path.join(app.getPath('userData'), 'settings.json'));
  // Sans langue déclarée, Chromium ne télécharge aucun dictionnaire.
  session.defaultSession.setSpellCheckerLanguages([]); session.defaultSession.setSpellCheckerEnabled(false);
  buildMenu(); createWindow(); openLaunch();
  if (settings.get('newKey')) { newKey = { file: path.join(resolveWorkspace(), '.env') }; settings.set({ newKey: false }); }
  openWorkspace(resolveWorkspace()); startUpdates();
});
