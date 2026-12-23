/**
 * AEGIS — processus principal de l'application de bureau.
 *
 * Ordre voulu : fenêtre noire → écran de lancement (fichier local) → serveur en processus séparé → interface chargée
 * sous l'écran de lancement → l'écran se retire. Rien de lent ne tourne ici : ce fil ne fait que relayer des messages.
 */
import { app, BrowserWindow, WebContentsView, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeImage, nativeTheme, screen, session, shell, utilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Settings, isWorkspace, prepareWorkspace, visibleBounds } from './settings.js';
import { launcherRoot, planRepair, taskbarSize } from './shortcuts.js';
import { text } from './strings.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'server') : path.resolve(HERE, '..');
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
let origin = null; let quitting = false; let owned = false; let createdEnv = null; let watch = null;
let pageChrome = NIGHT_CHROME;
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
  if (createdEnv) announceKey();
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
    const made = prepareWorkspace(dir); if (made.created) createdEnv = made.env;
    settings.set({ workspace: dir }); startServer(dir);
  } catch (err) { fail('folder.refused', 'folder.refusedBody', err.message); }
}
function announceKey() {
  const key = /^DEFAULT_ADMIN_API_KEY=(.+)$/m.exec(fs.readFileSync(createdEnv, 'utf8'))?.[1]; const file = createdEnv; createdEnv = null;
  dialog.showMessageBox(win, { type: 'info', title: 'AEGIS', message: t('key.title'), detail: t('key.body', { file }), buttons: [t('key.copy'), t('close')], defaultId: 0, cancelId: 1, noLink: true })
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
    if (m.type === 'step') { mark(`step_${m.id}`); tell({ type: 'step', id: m.id, detail: m.detail }); if (m.id === 'server') { clearTimeout(slow); openApp(m.detail.port); } }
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
  watch = setTimeout(() => fail('page.silent', 'page.silentBody'), 45_000);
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

// --- Icônes de Windows ----------------------------------------------------------------------------------------------
/** Image dessinée à la taille exacte de la barre des tâches : un .ico serait lu en 32 px puis réduit, donc flou. */
const taskbarIcon = () => nativeImage.createFromPath(path.join(HERE, 'build', 'taskbar', `${taskbarSize(screen.getPrimaryDisplay().scaleFactor)}.png`));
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

// --- Fenêtre --------------------------------------------------------------------------------------------------------
function createWindow() {
  const saved = settings.get('window'); const bounds = visibleBounds(saved, screen.getAllDisplays()) || { width: 1440, height: 900 };
  const maximize = !saved || saved.maximized;
  win = new BrowserWindow({
    ...(maximize ? screen.getDisplayMatching({ x: 0, y: 0, ...bounds }).workArea : bounds), minWidth: 720, minHeight: 520, show: false, backgroundColor: NIGHT, title: 'AEGIS', icon: process.platform === 'darwin' ? undefined : process.platform === 'win32' ? taskbarIcon() : path.join(HERE, 'build', 'icon.png'),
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
  quitting = true;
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
  if (id === 'retry') return restart(resolveWorkspace());
  if (id === 'here') return useWorkspace(resolveWorkspace());
  if (id === 'create') return useWorkspace(defaultWorkspace());
  if (id === 'existing' || id === 'folder') {
    const dir = await chooseWorkspace();
    if (!dir) { if (!server) (resolveWorkspace() ? fail('folder.none', 'folder.noneBody') : askWorkspace()); return null; }
    if (!server) return useWorkspace(dir);
    if (!isWorkspace(dir)) prepareWorkspace(dir);
    settings.set({ workspace: dir }); app.relaunch(); return quit();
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
ipcMain.on('app-ready', (event, rect) => { if (fromApp(event)) appReady(rect); });
const publicSettings = () => ({ intro: settings.get('intro'), background: settings.get('background'), workspace: resolveWorkspace(), owned, version: app.getVersion() });
ipcMain.handle('desktop:settings', (event) => (fromApp(event) ? publicSettings() : null));
ipcMain.handle('desktop:update', (event, changes) => {
  if (!fromApp(event)) return null;
  const allowed = Object.fromEntries(['intro', 'background', 'locale'].filter((k) => changes?.[k] !== undefined && changes[k] !== settings.get(k)).map((k) => [k, changes[k]]));
  if (Object.keys(allowed).length) settings.set(allowed);
  if (allowed.locale) { buildMenu(); labelTray(); }
  const { color, symbolColor } = changes?.chrome || {}; const hex = /^#[0-9a-f]{6}$/i;
  if (hex.test(color) && hex.test(symbolColor)) { pageChrome = { color, symbolColor }; paintChrome(); }
  return publicSettings();
});
ipcMain.handle('desktop:act', (event, id) => (fromApp(event) && ['log', 'data', 'folder', 'quit'].includes(id) ? act(id).then(() => true) : false));

function writeMetrics() { if (process.env.AEGIS_METRICS) fs.writeFileSync(process.env.AEGIS_METRICS, JSON.stringify(marks, null, 2)); }

// Icône recliquée pendant l'arrêt (écritures en cours de fin) : AEGIS repart dès qu'il est arrêté, au lieu de montrer une fenêtre mourante.
let reopening = false;
app.on('second-instance', () => {
  if (!quitting) { show(); return; }
  if (reopening) return;
  reopening = true; app.relaunch();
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
  if (process.platform === 'win32') screen.on('display-metrics-changed', (_e, _d, changed) => { if (changed.includes('scaleFactor')) win?.setIcon(taskbarIcon()); });
  openWorkspace(resolveWorkspace());
});
