/**
 * Serveur AEGIS dans un processus utilitaire : l'interface et l'animation ne partagent jamais son fil.
 * Reçoit { home, root } par la ligne de commande ; publie chaque étape terminée au processus principal.
 */
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { enableCompileCache } from 'node:module';
import { pathToFileURL } from 'node:url';

const [root, home, cacheDir] = process.argv.slice(2);
const post = (message) => process.parentPort.postMessage(message);
process.env.AEGIS_HOME = home;
if (cacheDir) enableCompileCache(cacheDir);

const isFree = (port) => new Promise((resolve) => {
  const probe = net.createServer(); probe.once('error', () => resolve(false)); probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});
/** Une instance déjà lancée (ancien raccourci, `npm start`) est réutilisée : deux planificateurs sur une base sont interdits. */
const probeAegis = (port) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 2500 }, (res) => {
    let body = ''; res.on('data', (c) => { body += c; if (body.length > 2e6) req.destroy(); });
    res.on('end', () => { try { const h = JSON.parse(body); resolve(Boolean(h.vault && h.jobs && h.version)); } catch { resolve(false); } });
  });
  req.on('error', () => resolve(false)); req.on('timeout', () => { req.destroy(); resolve(false); });
});

try {
  const load = (file) => import(pathToFileURL(path.join(root, file)).href);
  const { loadConfig } = await load('src/config.js');
  const preferred = loadConfig().port;
  let port = preferred;
  if (!(await isFree(preferred))) {
    if (await probeAegis(preferred)) { post({ type: 'existing', port: preferred }); process.exit(0); }
    port = 0;
  }
  const { startServer } = await load('src/server.js');
  const { shutdown } = await startServer({
    port, bootstrapDelayMs: 2500, jobGraceMs: 4000,
    onPhase: (id, detail) => post({ type: 'step', id, detail }),
    onAdminKey: (info) => post({ type: 'admin-key', ...info }),
    onExit: (code) => { post({ type: 'stopped', code }); setTimeout(() => process.exit(code), 50); },
  });
  process.parentPort.on('message', ({ data }) => { if (data?.type === 'shutdown') shutdown(); });
} catch (err) {
  post({ type: 'failed', message: String(err?.message || err).slice(0, 600), code: err?.code || null });
  console.error(err);
  setTimeout(() => process.exit(1), 50);
}
