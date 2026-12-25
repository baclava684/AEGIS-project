import http from 'node:http';
import path from 'node:path';
import { createAppContext, runBootstrap } from './app.js';
import { isMain } from './cli/isMain.js';
import { loadConfig } from './config.js';
import { applyPendingRestore } from './db/pendingRestore.js';
import { startBackgroundWork } from './db/realWorkspace.js';
import { createAuthorizers } from './http/context.js';
import { allowedHosts, hostName, isAllowedHost } from './http/hosts.js';
import { getClientIp } from './http/request.js';
import { HEAD_REQUEST, SECURITY_HEADERS, sendJson } from './http/responses.js';
import { deliverAdminKey, ensureAdminKey } from './security/adminKey.js';
import * as access from './routes/access.js';
import * as admin from './routes/admin.js';
import * as alerts from './routes/alerts.js';
import * as assistant from './routes/assistant.js';
import * as auth from './routes/auth.js';
import * as command from './routes/command.js';
import * as companies from './routes/companies.js';
import * as data from './routes/data.js';
import * as discord from './routes/discord.js';
import * as forecasts from './routes/forecasts.js';
import * as intelligence from './routes/intelligence.js';
import * as knowledge from './routes/knowledge.js';
import * as ops from './routes/ops.js';
import * as operations from './routes/operations.js';
import * as political from './routes/political.js';
import * as reportsJournal from './routes/reports-journal.js';
import * as research from './routes/research.js';
import * as spa from './routes/spa.js';
import * as strategies from './routes/strategies.js';
import { driveMessage, isDriveFull } from './db/driveRoom.js';
import * as system from './routes/system.js';
import * as vaultRoutes from './routes/vault.js';

// Réexport : l'implémentation de la santé vit avec sa route (routes/system.js).
export { buildHealthPayload } from './routes/system.js';

/**
 * Modules de routes API, évalués dans CET ordre (identique à l'ancienne chaîne de `if`) :
 * plusieurs motifs se recouvrent (`/forecasts` vs `/forecasts/:id/resolve`, `/insider` vs `/insider/ticker/:t`…),
 * donc ne jamais réordonner sans vérifier les chevauchements. Chaque module renvoie `true` s'il a répondu.
 */
const API_ROUTES = [auth, command, companies, forecasts, strategies, discord, political, assistant, alerts, data,
  intelligence, reportsJournal, access, admin, research, vaultRoutes, ops, operations, knowledge];

/** What an error answers: nothing of an internal one; for a refusal, its sentence and the name that AEGIS gives it (`PAPER_SESSION_OPENED`), so that a program does not read the sentence. */
function failureOf(err) {
  if (isDriveFull(err)) return { code: 507, body: { error: driveMessage(err), code: 'DRIVE_FULL' } }; // a person can do something about it
  const code = err.statusCode || 500;
  if (code >= 500) return { code, body: { error: 'Internal server error.' } };
  return { code, body: /^(?!ERR_|SQLITE)[A-Z]+(?:_[A-Z]+)+$/.test(err.code) ? { error: err.message, code: err.code } : { error: err.message } };
}

export function createHttpServer(ctx) {
  const { db, security, config } = ctx;
  const authorizers = createAuthorizers({ security, config });

  const hosts = allowedHosts(config); const refused = new Set();
  /** Each unknown name is logged once, and only the first ones: the log is also written to the database. */
  const refuseHost = (res, header) => {
    const name = hostName(header) || 'malformed';
    if (refused.size < 20 && !refused.has(name)) { refused.add(name); ctx.logger?.warn('Request refused: unknown host name. If it is yours, add it to ALLOWED_HOSTS.', { job: 'http', context: { host: name.slice(0, 120) } }); }
    return sendJson(res, 421, { error: 'AEGIS does not answer to this host name. If it is yours, add it to ALLOWED_HOSTS, then restart AEGIS.', code: 'unknown_host' });
  };

  const activeRequests = new Set();
  const handleRequest = async (req, res) => {
    // HEAD = GET sans corps (RFC 7231) : les gardes de route sont écrits pour GET,
    // la suppression du corps est centralisée dans sendJson/sendText/sendBrandAsset.
    const rawMethod = req.method || 'GET';
    const method = rawMethod === 'HEAD' ? 'GET' : rawMethod;
    if (rawMethod === 'HEAD') res[HEAD_REQUEST] = true;
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (!isAllowedHost(req.headers.host, hosts)) return refuseHost(res, req.headers.host);
    let urlObj;
    try {
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw new Error('invalid target');
      urlObj = new URL(req.url, 'http://localhost');
    } catch { return sendJson(res, 400, { error: 'Invalid URL.' }); }
    const pathname = urlObj.pathname;

    const isSecure = Boolean(req.socket?.encrypted) || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https');
    if (isSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

    // Contexte de requête transmis aux modules de routes (créé par requête, jamais partagé).
    const c = { req, res, method, pathname, urlObj, ip: null, ctx, db, config, security, ...authorizers };

    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && ctx.bootstrapStatus && ctx.bootstrapStatus !== 'ready') {
        // Refused before any processing: `starting` can be replayed safely, and the interface does it on its own.
        return ctx.bootstrapStatus === 'failed'
          ? sendJson(res, 503, { error: 'AEGIS failed to initialize: no change is possible. Restart the application; the log gives the cause.', code: 'startup_failed' })
          : sendJson(res, 503, { error: 'Initialization in progress: try again in a few seconds.', code: 'starting' }, { 'Retry-After': '1' });
      }
      // Santé, SEO, code client, identité visuelle, vitrine autonome, OpenAPI
      if (await system.handle(c)) return;

      // =======================================================================
      // API REST v1
      // =======================================================================
      if (pathname.startsWith('/api/v1/')) {
        c.ip = getClientIp(req, config.trustProxy);

        // Rate-limit de lecture global (par IP) — les endpoints d'écriture ont leur propre seau
        if (method === 'GET') {
          const rl = security.checkRateLimit(`read:${c.ip}`, { maxRequests: 600, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Too many requests. Try again in a moment.' }, { 'Retry-After': String(rl.retryAfterSec) });
        }

        for (const routes of API_ROUTES) {
          if (await routes.handle(c)) return;
        }
        return sendJson(res, 404, { error: `API endpoint not found: ${pathname}` });
      }

      // Shell SPA (SSR) : routes front-end connues, 404 non indexé sinon
      if (await spa.handle(c)) return;

      return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD, POST' });
    } catch (err) {
      const { code, body } = failureOf(err);
      ctx.logger?.error(`HTTP ${method} error`, { job: 'http', context: { code, error: code >= 500 ? 'Internal error (details hidden).' : 'Request refused.' } });
      return sendJson(res, code, body, code === 413 ? { Connection: 'close' } : {});
    }
  };
  const server = http.createServer((req, res) => {
    const work = handleRequest(req, res);
    activeRequests.add(work);
    work.then(() => activeRequests.delete(work), () => activeRequests.delete(work));
  });
  server.drainRequests = async () => { while (activeRequests.size) await Promise.allSettled([...activeRequests]); };
  return server;
}

/** Start bootstrap exactly once; never start scheduling after a failed recovery or shutdown. */
export function startDeferredBootstrap(ctx, bootstrap = runBootstrap) {
  if (ctx.bootstrapPromise) return ctx.bootstrapPromise;
  ctx.bootstrapStatus = 'starting';
  ctx.bootstrapAbort = new AbortController();
  ctx.bootstrapSignal = ctx.bootstrapAbort.signal;
  ctx.bootstrapPromise = Promise.resolve().then(() => bootstrap(ctx)).then((outcome) => {
    ctx.bootstrapStatus = 'ready';
    ctx.vaultProblem = outcome?.vaultProblem || null;
    if (!ctx.shuttingDown && ctx.config.enableScheduler) {
      ctx.scheduler.start();
      ctx.vaultSync?.start();
      if (ctx.vaultProblem) retryVaultSync(ctx);
      startBackgroundWork(ctx);
    }
  }).catch((err) => {
    ctx.bootstrapStatus = 'failed';
    ctx.scheduler.stop();
    if (ctx.shuttingDown) return ctx.logger.info('Initialization interrupted by the shutdown', { job: 'bootstrap' });
    return ctx.logger.error('Deferred bootstrap failed; sensitive details hidden.', { job: 'bootstrap', context: { code: err?.code || err?.name || null } });
  });
  return ctx.bootstrapPromise;
}

/** Vault indisponible au démarrage : le verrou d'un processus tué expire après 30 s, on retente juste après puis toutes les minutes. */
function retryVaultSync(ctx, delayMs = 35_000) {
  setTimeout(async () => {
    if (ctx.shuttingDown || !ctx.vaultProblem) return;
    try {
      const out = await ctx.scheduler.runJob('vault_sync');
      if (['ok', 'degraded'].includes(out?.status)) {
        ctx.vaultProblem = null;
        await ctx.scheduler.runJob('integrity_check');
        return;
      }
    } catch { /* journalisé par le planificateur */ }
    retryVaultSync(ctx, 60_000);
  }, delayMs).unref();
}

/**
 * Time given to a running job at shutdown. `docker stop` kills the process after 10 s: a longer wait would end every stop during a collection
 * with a kill, without closing the database. An interrupted job starts again at the next launch.
 */
export const JOB_GRACE_MS = 6_000;

/**
 * Drain bootstrap, HTTP handlers and jobs (including timed-out handlers) before closing SQLite.
 * `jobGraceMs` : une collecte réseau peut durer 15 min ; passé ce délai elle est interrompue et reprendra au démarrage suivant.
 */
export async function shutdownServer(server, ctx, { timeoutMs = 30_000, jobGraceMs = JOB_GRACE_MS } = {}) {
  ctx.shuttingDown = true;
  ctx.scheduler.stop();
  ctx.bootstrapAbort?.abort(); // une première synchronisation s'arrête entre deux notes, elle reprendra au prochain démarrage
  const closed = new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  server.closeIdleConnections?.();
  // Un navigateur garde des connexions ouvertes sans aucune requête (préconnexion) que close() attendrait
  // indéfiniment : les couper une fois les requêtes en cours terminées, après 1 s pour laisser partir les réponses.
  const reaper = setTimeout(() => { server.drainRequests().then(() => server.closeAllConnections?.()); }, 1000);
  let timer;
  try {
    await Promise.race([
      (async () => {
        await Promise.all([closed, server.drainRequests(), ctx.bootstrapPromise || Promise.resolve(), ctx.operations?.shutdown()]);
        let grace;
        const late = new Promise((resolve) => { grace = setTimeout(() => resolve(true), jobGraceMs); });
        if (await Promise.race([ctx.scheduler.drain().then(() => false), late])) {
          ctx.logger.info('Tasks interrupted by the shutdown, resumed at the next start', { job: 'server', context: { jobs: ctx.scheduler.abandon() } });
        }
        clearTimeout(grace);
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Shutdown timeout exceeded; work still active.')), timeoutMs); }),
    ]);
    ctx.close();
  } finally { clearTimeout(timer); clearTimeout(reaper); }
}

/**
 * Démarre l'instance : restauration en attente, contexte, écoute HTTP, puis bootstrap différé.
 * Utilisé par `npm start` et par l'application de bureau (`desktop/server-process.js`).
 * `onAdminKey` : une clé d'administration vient d'être créée ou remplacée ; `file` la contient quand il n'y a pas de terminal.
 * `bootstrapDelayMs` laisse l'interface s'afficher avant les synchronisations de fond ; `jobGraceMs` : voir `shutdownServer`.
 */
export async function startServer({ onPhase = () => {}, onAdminKey = () => {}, onExit = (code) => process.exit(code), port = null, bootstrapDelayMs = 0, jobGraceMs = undefined } = {}) {
  const overrides = port === null ? {} : { port };
  // Restauration demandée depuis l'application (page Opérations) : avant toute ouverture de la base.
  const restore = await applyPendingRestore(loadConfig());
  const ctx = await createAppContext({ configOverrides: overrides, onPhase, skipBootstrapSync: true, skipRecovery: true, startScheduler: false });
  if (restore) ctx.security.audit({ actor: restore.requested_by || 'system', action: restore.applied ? 'database_restore_applied' : 'database_restore_failed', resource: 'database', details: restore });
  const adminKey = ensureAdminKey(ctx.db, { configured: ctx.config.defaultAdminApiKey, deliver: (key, { reason }) => deliverAdminKey(key, { reason, dir: path.dirname(ctx.config.dbPath) }) });
  if (adminKey) {
    const { reason, file } = adminKey;
    ctx.security.audit({ actor: 'system', action: `admin_key_${reason}`, resource: 'api_keys' });
    ctx.logger.info(file ? `Administrator key ${reason}. It is in ${file}: copy it, then delete the file.` : `Administrator key ${reason}.`, { job: 'server' });
    if (file) onAdminKey({ reason, file });
  }
  ctx.bootstrapStatus = 'starting';
  const server = createHttpServer(ctx);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try { await shutdownServer(server, ctx, { jobGraceMs }); onExit(0); }
    catch { ctx.logger.error('Forced shutdown: work still active.', { job: 'server' }); onExit(1); }
  };
  ctx.requestShutdown = shutdown;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(ctx.config.port, ctx.config.host, () => { server.removeListener('error', reject); resolve(); });
  });
  const address = server.address();
  ctx.logger.info(`AEGIS started on http://${ctx.config.host}:${address.port}`, {
    job: 'server', context: { auth_writes: ctx.config.requireAuthForWrites },
  });
  onPhase('server', { port: address.port });
  if (bootstrapDelayMs > 0) setTimeout(() => { if (!stopping) startDeferredBootstrap(ctx); }, bootstrapDelayMs).unref();
  else startDeferredBootstrap(ctx);
  return { ctx, server, shutdown, port: address.port };
}

if (isMain(import.meta.url)) {
  const { shutdown } = await startServer();
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
