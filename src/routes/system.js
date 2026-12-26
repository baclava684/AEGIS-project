import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';
import { driveRoom } from '../db/driveRoom.js';
import { countDemoRows, countUnverifiedLegacyRows } from '../db/demoData.js';
import { sendBody } from '../http/body.js';
import { sendJson, sendText } from '../http/responses.js';
import { PAGE_CATALOG } from '../web/i18n.js';
import { sendFontAsset, sendVendorAsset } from '../web/vendorAssets.js';

const PAGE_TEXTS = `globalThis.AEGIS_TEXTS = ${JSON.stringify(PAGE_CATALOG)};\n`;

// Icônes/matière de marque : fichiers binaires servis depuis `assets/` (liste blanche stricte, pas de traversée).
const BRAND_ASSETS = new Map([
  ['/favicon.ico', ['icons/favicon.ico', 'image/x-icon']],
  ['/favicon.svg', ['icons/favicon.svg', 'image/svg+xml']],
  ['/logo.svg', ['icons/logo.svg', 'image/svg+xml']],
  ['/icon-192.png', ['icons/icon-192.png', 'image/png']],
  ['/icon-256.png', ['icons/icon-256.png', 'image/png']],
  ['/icon-512.png', ['icons/icon-512.png', 'image/png']],
  ['/apple-touch-icon.png', ['icons/apple-touch-icon.png', 'image/png']],
  ['/brand/aegis-app-icon.svg', ['brand/aegis-app-icon.svg', 'image/svg+xml']],
  ...['primary', 'secondary', 'stacked', 'symbol'].flatMap((kind) => ['dark', 'light'].map((tone) => [`/brand/aegis-${kind}-${tone}.svg`, [`brand/aegis-${kind}-${tone}.svg`, 'image/svg+xml']])),
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
]);

function sendBrandAsset(res, pathname) {
  const entry = BRAND_ASSETS.get(pathname);
  if (!entry) return false;
  const [relPath, contentType] = entry;
  const filePath = path.join(ROOT_DIR, 'assets', relPath);
  if (!fs.existsSync(filePath)) return false;
  const body = fs.readFileSync(filePath);
  return sendBody(res, 200, body, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' }, { fixed: true });
}

/**
 * Marqueurs de provenance de `/health`. Leur calcul relit toutes les tables sources : il est donc réutilisé tant que
 * la base n'a pas changé (`total_changes` pour cette connexion, `data_version` pour les autres processus).
 */
const provenanceCache = new WeakMap();
function provenanceFlags(db) {
  const key = `${db.prepare('SELECT total_changes() AS n').get().n}:${db.prepare('PRAGMA data_version').get().data_version}`;
  const known = provenanceCache.get(db);
  if (known?.key === key) return known;
  const flags = { key, demo: countDemoRows(db) > 0, legacy: countUnverifiedLegacyRows(db) > 0 };
  provenanceCache.set(db, flags);
  return flags;
}

export function buildHealthPayload(ctx) {
  let dbOk = true;
  let demoData = null;
  let unverifiedLegacy = null;
  try {
    ctx.db.prepare('SELECT 1').get();
    ({ demo: demoData, legacy: unverifiedLegacy } = provenanceFlags(ctx.db));
  } catch {
    dbOk = false;
  }
  const sources = ctx.ingestion.getSourcesHealth();
  const llmHealth = ctx.llm ? ctx.llm.getHealth() : { overall: 'disabled', mode: 'disabled', sourcesDown: [], sourcesUnverified: [], sources: {} };
  const { path: _privateVaultPath, ...vault } = ctx.vault.getStatus();
  const jobs = Object.fromEntries(Object.entries(ctx.scheduler.getJobsStatus()).map(([name, job]) => [name,
    { ...job, last_error: job.last_error ? 'Job error; see the administrator logs.' : null }]));
  const jobsWithIssues = Object.entries(jobs).filter(([, job]) => ['failed', 'degraded'].includes(job.last_status)).map(([name]) => name);
  const scheduler = ctx.scheduler.running ? 'running' : (ctx.config.enableScheduler ? 'stopped' : 'disabled');

  const room = driveRoom({ dbPath: ctx.config.dbPath, vaultPath: vault.mode === 'filesystem' ? _privateVaultPath : null, backupDir: ctx.config.vaultBackupDir });

  let status = 'ok';
  if (!dbOk || !vault.available) status = 'down';
  else if (['low', 'full'].includes(room.state) || vault.missing || vault.unreachable || (ctx.bootstrapStatus && ctx.bootstrapStatus !== 'ready') || sources.overall !== 'ok' || llmHealth.overall === 'down' || unverifiedLegacy || vault.pending_writes > 0 || vault.integrity !== 'ok' || jobsWithIssues.length > 0 ||
    (ctx.config.appEnv === 'production' && scheduler !== 'running')) status = 'degraded';

  return {
    status,
    bootstrap: ctx.bootstrapStatus || 'ready',
    jobs_with_issues: jobsWithIssues,
    scheduler,
    version: ctx.config.version,
    timestamp: new Date().toISOString(),
    db: dbOk ? 'ok' : 'down',
    drive: ['low', 'full'].includes(room.state) ? room : { state: room.state },
    demo_data: demoData,
    unverified_legacy_data: unverifiedLegacy,
    vault,
    sources,
    llm: llmHealth,
    ...ctx.localIntelligence?.health(), // optional by design: its absence never degrades the status
    jobs,
  };
}

/** CSP de la vitrine autonome : 100 % inline, aucune origine externe. */
const LANDING_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/**
 * Routes système hors API : santé, SEO, code client, identité visuelle, vitrine autonome et OpenAPI.
 * Renvoie `true` quand la requête est traitée, `false` pour laisser la main au routeur suivant.
 */
export async function handle(c) {
  const { res, method, pathname, ctx, db, config } = c;
  // 1. Santé & observabilité (§11.4)
  if (method === 'GET' && pathname === '/health') {
    const payload = buildHealthPayload(ctx);
    return sendJson(res, payload.status === 'down' ? 503 : 200, payload);
  }

  // 2. SEO : robots.txt & sitemap.xml (§13)
  if (method === 'GET' && pathname === '/robots.txt') {
    return sendText(res, 200, `User-agent: *\nAllow: /\nDisallow: /styleguide\nDisallow: /status\nDisallow: /admin\nDisallow: /api/\nSitemap: /sitemap.xml\n`);
  }
  if (method === 'GET' && pathname === '/sitemap.xml') {
    const tickers = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker ASC').all().map((r) => r.ticker);
    const slugs = config.requireAuthForPrivateReads ? [] : db.prepare('SELECT slug FROM journal_posts ORDER BY published_at DESC').all().map((r) => r.slug);
    const paths = ['/', '/marche', '/decisions', '/risque', '/modeles', '/methode', '/analyses', '/previsions', '/registre', '/recommandations', '/strategies', '/calendrier', '/discord', '/rapports', '/acces', '/journal',
      ...tickers.map((t) => `/analyses/${t}`), ...slugs.map((s) => `/journal/${s}`)];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>${config.siteUrl || 'https://aegis.local'}${p}</loc></url>`).join('\n')}\n</urlset>`;
    return sendText(res, 200, xml, 'application/xml; charset=utf-8');
  }

  // 3. Code client du terminal (zéro dépendance, même origine) — chargé par le shell SPA
  if (method === 'GET' && pathname === '/app.js') {
    const js = fs.readFileSync(path.join(ROOT_DIR, 'src', 'web', 'appClient.js'), 'utf8');
    return sendText(res, 200, js, 'application/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' }, { fixed: true });
  }

  // The texts of both languages, before the program. Apart from the page: kept once by the browser for every address, and compressed once.
  if (method === 'GET' && pathname === '/texts.js') return sendText(res, 200, PAGE_TEXTS, 'application/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' }, { fixed: true });

  // 3 a. Noyau CSV isomorphe, chargé à la demande par l'export des tableaux (import dynamique, même origine)
  if (method === 'GET' && pathname === '/csv-core.js') {
    const js = fs.readFileSync(path.join(ROOT_DIR, 'src', 'web', 'csvCore.js'), 'utf8');
    return sendText(res, 200, js, 'text/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' }, { fixed: true });
  }

  // 3 bis. Identité visuelle : favicon, icônes PWA, manifeste (aucune dépendance externe)
  if (method === 'GET' && sendBrandAsset(res, pathname)) return true;
  // 3 ter. Bibliothèques navigateur vendorisées (même origine, SHA-256 vérifié, jamais de CDN)
  if (method === 'GET' && (sendVendorAsset(res, pathname) || sendFontAsset(res, pathname))) return true;

  // 4. LIVRABLE A (fichier autonome) & OpenAPI spec
  if (method === 'GET' && pathname === '/aegis.html') {
    let html = fs.readFileSync(path.join(ROOT_DIR, 'aegis.html'), 'utf8');
    // URL publique de l'instance : canonical + JSON-LD de la vitrine suivent SITE_URL (aucune réécriture du fichier).
    if (config.siteUrl) html = html.split('https://aegis.local').join(config.siteUrl);
    return sendText(res, 200, html, 'text/html; charset=utf-8', { 'Content-Security-Policy': LANDING_CSP, 'Cache-Control': 'no-cache' }, { fixed: true });
  }
  if (method === 'GET' && pathname === '/openapi.yaml') {
    const specPath = path.join(ROOT_DIR, 'openapi.yaml');
    if (fs.existsSync(specPath)) {
      return sendText(res, 200, fs.readFileSync(specPath, 'utf8'), 'application/yaml; charset=utf-8', { 'Cache-Control': 'no-cache' }, { fixed: true });
    }
  }
  return false;
}
