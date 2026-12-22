/**
 * AEGIS — processus principal de l'application de bureau.
 *
 * Ordre voulu : fenêtre noire → écran de lancement (fichier local) → serveur en processus séparé → interface chargée
 * sous l'écran de lancement → l'écran se retire. Rien de lent ne tourne ici : ce fil ne fait que relayer des messages.
 */
import { app, BrowserWindow, WebContentsView, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeTheme, screen, session, shell, utilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Settings, isWorkspace, prepareWorkspace, visibleBounds } from './settings.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'server') : path.resolve(HERE, '..');
const NIGHT = '#050706';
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
let origin = null; let quitting = false; let owned = false; let logo = null; let createdEnv = null;
const queue = [];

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
      .map((l) => { try { const m = JSON.parse(l); return `${new Date(m.ts).toLocaleTimeString('fr-FR')}  ${m.message}`; } catch { return l; } }).join('\n').slice(-1200);
  } catch { return ''; }
};
/** Causes connues, dites simplement avec quoi faire. Le message technique reste affiché en dessous. */
const CAUSES = [
  [/not a database|malformed|SQLITE_CORRUPT/i, 'La base de données est illisible ou endommagée. Remplacez data/meridien.db par une sauvegarde (dossier .vault-backups/sqlite), puis réessayez.'],
  [/SQLITE_BUSY|database is locked/i, 'La base est utilisée par un autre programme. Fermez-le, puis réessayez.'],
  [/ENOSPC|disk is full/i, 'Le disque est plein. Libérez de l’espace, puis réessayez.'],
  [/EACCES|EPERM|EROFS|readonly/i, 'AEGIS n’a pas le droit d’écrire dans le dossier de données. Vérifiez ses autorisations ou choisissez-en un autre.'],
  [/Configuration production refusée/i, 'La configuration du fichier .env est refusée en mode production.'],
];

// --- Écran de lancement ---------------------------------------------------------------------------------------------
function tell(message) { if (launch?.listening) launch.view.webContents.send('launch', message); else queue.push(message); }

function openLaunch() {
  if (launch) return;
  const view = new WebContentsView({ webPreferences: { preload: path.join(HERE, 'launch-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
  view.setBackgroundColor('#00000000');
  launch = { view, listening: false };
  win.contentView.addChildView(view); fitLaunch();
  view.webContents.loadFile(path.join(HERE, 'launch', 'index.html'), { query: { intro: settings.get('intro') } });
  view.webContents.on('render-process-gone', () => closeLaunch());
}
function fitLaunch() { if (launch && win) { const { width, height } = win.getContentBounds(); launch.view.setBounds({ x: 0, y: 0, width, height }); } }
function closeLaunch() {
  if (!launch) return;
  const { view } = launch; launch = null; queue.length = 0;
  if (win && !win.isDestroyed()) { win.contentView.removeChildView(view); win.webContents.focus(); }
  if (!view.webContents.isDestroyed()) view.webContents.close();
  mark('revealed'); writeMetrics();
  if (createdEnv) announceKey();
}

/** Le logo de l'en-tête prend le relais du symbole animé avant que l'écran de lancement ne disparaisse. */
function settleApp() { win?.webContents.send('launched'); setTimeout(closeLaunch, 60); }

function fail(title, body, detail = '') {
  state = 'failed'; openLaunch();
  tell({ type: 'notice', title, body, detail, actions: [{ id: 'retry', label: 'Réessayer' }, { id: 'log', label: 'Ouvrir le journal', keep: true }, { id: 'folder', label: 'Changer de dossier' }, { id: 'quit', label: 'Quitter' }] });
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
  const r = await dialog.showOpenDialog(win, { title: 'Dossier de données AEGIS', defaultPath: settings.get('workspace') || app.getPath('home'), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}
function askWorkspace() {
  tell({ type: 'notice', title: 'Où sont vos données ?', body: 'AEGIS garde sa base et votre vault Obsidian dans un dossier de votre ordinateur. Si vous utilisiez déjà AEGIS, choisissez ce dossier pour tout retrouver.',
    actions: [{ id: 'existing', label: 'Choisir un dossier existant' }, { id: 'create', label: `Créer ${defaultWorkspace()}` }] });
}
function useWorkspace(dir) {
  try {
    const made = prepareWorkspace(dir); if (made.created) createdEnv = made.env;
    settings.set({ workspace: dir }); startServer(dir);
  } catch (err) { fail('Ce dossier ne peut pas être utilisé', 'AEGIS doit pouvoir y écrire. Choisissez un autre dossier.', err.message); }
}
function announceKey() {
  const key = /^DEFAULT_ADMIN_API_KEY=(.+)$/m.exec(fs.readFileSync(createdEnv, 'utf8'))?.[1]; const file = createdEnv; createdEnv = null;
  dialog.showMessageBox(win, { type: 'info', title: 'AEGIS', message: 'Votre clé d’administration est prête', detail: `Elle ouvre une session dans Système > Administration. Elle est enregistrée ici :\n${file}`, buttons: ['Copier la clé', 'Fermer'], defaultId: 0, cancelId: 1, noLink: true })
    .then(({ response }) => { if (response === 0 && key) clipboard.writeText(key); });
}

// --- Serveur --------------------------------------------------------------------------------------------------------
function startServer(home) {
  state = 'starting'; origin = null; owned = true; tell({ type: 'reset' });
  const child = utilityProcess.fork(path.join(HERE, 'server-process.js'), [ROOT, home, path.join(app.getPath('userData'), 'code-cache')], { serviceName: 'AEGIS — service local', stdio: 'pipe', cwd: home });
  server = child; let failure = null;
  const log = openLogStream(); child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  const slow = setTimeout(() => tell({ type: 'note', text: 'Le démarrage prend plus de temps que d’habitude.' }), 12_000);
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
    fail(state === 'ready' ? 'Le service AEGIS s’est arrêté' : 'AEGIS n’a pas pu démarrer',
      cause || (failure ? 'Le service local a signalé une erreur au démarrage.' : 'Le service local s’est arrêté sans donner de raison. Vos données enregistrées sont intactes.'), failure?.message || logTail());
  });
}

function openApp(port) {
  origin = `http://localhost:${port}`; logo = null;
  win.webContents.loadURL(`${origin}/`).catch((err) => { if (!quitting && err.code !== 'ERR_ABORTED') fail('L’interface ne répond pas', 'Le service local a démarré, mais la page n’a pas pu être chargée.', err.message); });
}

// --- Fenêtre --------------------------------------------------------------------------------------------------------
function createWindow() {
  const saved = settings.get('window'); const bounds = visibleBounds(saved, screen.getAllDisplays()) || { width: 1440, height: 900 };
  const maximize = !saved || saved.maximized;
  win = new BrowserWindow({
    ...(maximize ? screen.getDisplayMatching({ x: 0, y: 0, ...bounds }).workArea : bounds), minWidth: 720, minHeight: 520, show: false, backgroundColor: NIGHT, title: 'AEGIS', icon: process.platform === 'darwin' ? undefined : path.join(HERE, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    // Linux : le cadre GTK peindrait une image claire avant la nôtre ; les boutons viennent de `titleBarOverlay`.
    frame: process.platform !== 'linux', autoHideMenuBar: true, titleBarStyle: 'hidden', ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 18, y: 17 } } : { titleBarOverlay: { color: NIGHT, symbolColor: '#A6ADA8', height: 47 } }),
    webPreferences: { preload: path.join(HERE, 'app-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  // Affichée dès que sa première image noire est prête. Plus tôt, le système montrerait un cadre blanc.
  // Agrandie avant sa première image : la retailler au moment de l'afficher laisserait passer un cadre vide.
  const settle = () => { if (maximize) win.maximize(); if (saved?.fullscreen) win.setFullScreen(true); };
  win.once('ready-to-show', () => {
    if (process.platform !== 'linux') { win.show(); settle(); mark('window'); return; }
    // X11 peint le fond clair du thème pendant une image : la fenêtre naît hors écran, puis se place une fois noire.
    const at = win.getBounds(); win.setPosition(-32_000, at.y); win.showInactive();
    setTimeout(() => { if (!win) return; win.setPosition(at.x, at.y); win.focus(); settle(); mark('window'); }, 50);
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
  webContents.on('render-process-gone', (_e, d) => { if (!quitting && d.reason !== 'clean-exit' && origin) webContents.reload(); });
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
      tray = new Tray(path.join(HERE, 'build', 'tray.png')); tray.setToolTip('AEGIS — collecte active'); tray.on('click', show);
      tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Ouvrir AEGIS', click: show }, { type: 'separator' }, { label: 'Quitter', click: quit }]));
    } catch { /* bureau sans zone de notification : l'icône de l'application rouvre la fenêtre */ }
  }
  if (!settings.get('backgroundNoticeShown') && Notification.isSupported()) {
    new Notification({ title: 'AEGIS reste actif', body: 'La collecte continue en arrière-plan. Pour tout arrêter : Fichier > Quitter, ou l’icône de la zone de notification.' }).show();
    settings.set({ backgroundNoticeShown: true });
  }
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
    { label: 'Fichier', submenu: [{ label: 'Changer de dossier de données…', click: () => act('folder') }, { label: 'Ouvrir le journal', click: () => act('log') }, { type: 'separator' }, { label: 'Quitter', accelerator: 'CmdOrCtrl+Q', click: quit }] },
    { role: 'editMenu', label: 'Édition' },
    { label: 'Affichage', submenu: [{ role: 'reload', label: 'Recharger' }, { type: 'separator' }, { role: 'resetZoom', label: 'Taille réelle' }, { role: 'zoomIn', label: 'Agrandir' }, { role: 'zoomOut', label: 'Réduire' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Plein écran', accelerator: mac ? 'Ctrl+Cmd+F' : 'F11' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
  ]));
}

/** Actions nommées : liste fermée, seules commandes que l'écran de lancement et la page peuvent demander. */
async function act(id) {
  if (id === 'log') return shell.openPath(logFile());
  if (id === 'data') return shell.openPath(resolveWorkspace() || app.getPath('home'));
  if (id === 'quit') return quit();
  if (id === 'retry') { const dir = resolveWorkspace(); return dir ? startServer(dir) : askWorkspace(); }
  if (id === 'create') return useWorkspace(defaultWorkspace());
  if (id === 'existing' || id === 'folder') {
    const dir = await chooseWorkspace();
    if (!dir) { if (!server) (resolveWorkspace() ? fail('Aucun dossier choisi', 'Choisissez un dossier de données ou réessayez avec le précédent.') : askWorkspace()); return null; }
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
ipcMain.on('app-ready', (event, rect) => {
  if (!fromApp(event)) return;
  mark('interface'); state = 'ready';
  logo = rect && ['x', 'y', 'size'].every((k) => Number.isFinite(rect[k])) ? rect : null;
  if (!launch) { win.webContents.send('launched'); return; }
  tell({ type: 'step', id: 'interface', detail: {} }); tell({ type: 'ready', logo });
});
const publicSettings = () => ({ intro: settings.get('intro'), background: settings.get('background'), workspace: resolveWorkspace(), owned, version: app.getVersion() });
ipcMain.handle('desktop:settings', (event) => (fromApp(event) ? publicSettings() : null));
ipcMain.handle('desktop:update', (event, changes) => { if (!fromApp(event)) return null; const { intro, background } = changes || {}; settings.set({ ...(intro === undefined ? {} : { intro }), ...(background === undefined ? {} : { background }) }); return publicSettings(); });
ipcMain.handle('desktop:act', (event, id) => (fromApp(event) && ['log', 'data', 'folder'].includes(id) ? act(id).then(() => true) : false));

function writeMetrics() { if (process.env.AEGIS_METRICS) fs.writeFileSync(process.env.AEGIS_METRICS, JSON.stringify(marks, null, 2)); }

app.on('second-instance', show);
app.on('activate', show);
app.on('before-quit', (event) => { if (!quitting) { event.preventDefault(); quit(); } });
app.on('window-all-closed', () => { if (quitting) app.quit(); });
app.whenReady().then(() => {
  mark('electron');
  settings = new Settings(path.join(app.getPath('userData'), 'settings.json'));
  // Sans langue déclarée, Chromium ne télécharge aucun dictionnaire.
  session.defaultSession.setSpellCheckerLanguages([]); session.defaultSession.setSpellCheckerEnabled(false);
  buildMenu(); createWindow(); openLaunch();
  const home = resolveWorkspace();
  if (home) startServer(home); else askWorkspace();
});
