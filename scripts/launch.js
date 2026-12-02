// Lanceur Méridien : démarre le serveur s'il ne tourne pas déjà, puis ouvre le terminal dans le navigateur.
// Utilisé par le raccourci de bureau (voir scripts/install-shortcut.js).
import http from 'node:http';
import { spawn } from 'node:child_process';
import { ROOT_DIR, loadDotEnv } from '../src/config.js';

loadDotEnv();
const port = Number(process.env.PORT || 3000);
const url = `http://localhost:${port}/`;

function ping() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function openBrowser(target) {
  const [cmd, args] = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', target]]
    : process.platform === 'darwin' ? ['open', [target]] : ['xdg-open', [target]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch { /* le navigateur reste ouvrable à la main */ }
}

if (await ping()) {
  console.log(`Méridien tourne déjà sur ${url}`);
  if (!process.argv.includes('--no-open')) openBrowser(url);
  process.exit(0);
}

console.log(`Démarrage de Méridien (${url}) — fermez cette fenêtre pour arrêter le serveur.`);
const server = spawn(process.execPath, ['src/server.js'], { cwd: ROOT_DIR, stdio: 'inherit' });
server.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));

for (let i = 0; i < 40; i += 1) {
  if (await ping()) {
    if (!process.argv.includes('--no-open')) openBrowser(url);
    break;
  }
  await new Promise((r) => setTimeout(r, 500));
}
