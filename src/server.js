import { listSecQueue, retrySecQueueEntry } from './ingestion/secQueueAdmin.js';
import { getSecDiagnostics } from './ingestion/secDiagnostics.js';
import { listPolitical, normalizeUsDisclosure, persistPolitical } from './ingestion/political.js';
import { needsInitialLoad, runInitialLoad } from './db/realWorkspace.js';
import { listRegulatoryPublications } from './ingestion/amf.js';
import { MACRO_SERIES, listMacroSeries, macroSeriesHistory } from './ingestion/macroSeries.js';
import { latestValidation } from './engine/walkForward.js';
import { computeMovers } from './engine/movers.js';
import { computeMarketSignals } from './engine/marketSignals.js';
import { listDividendEvents, computeDividendYields } from './engine/dividends.js';
import { summarizeDataQuality } from './engine/dataQuality.js';
import { createConversation, listConversations, getConversation, postMessage, decideAction, importDiscordMessage, conversationToMarkdown } from './engine/assistant.js';
import { createAlertRule, listAlertRules, updateAlertRule, listAlertEvents, markAlertEventsRead, evaluateAlerts } from './engine/alerts.js';
import { createAlertWebhook, listAlertWebhooks, deleteAlertWebhook, setAlertWebhookEnabled, testAlertWebhook, dispatchAlertWebhooks } from './engine/alertNotify.js';
import { buildMacroSnapshot } from './engine/macroSnapshot.js';
import { buildMacroFeatures } from './engine/macroFeatures.js';
import { listRegulatoryFilings } from './ingestion/amfBdif.js';
import { getProviderUsageSummary } from './ingestion/providerQuota.js';
import { buildProviderHealthSummary } from './ingestion/providerMetrics.js';
import { getCacheStats, pruneHttpCache } from './ingestion/httpCache.js';
import { listQuoteConsensus, listQuoteObservations, pruneQuoteObservations } from './ingestion/quoteRouter.js';
import { buildDataDiagnostics } from './ingestion/dataDiagnostics.js';
import { getDbPerfStats } from './db/database.js';
import { BACKFILL_SECTIONS, runLiveBackfill } from './ingestion/backfill.js';
import { crossReference } from './engine/crossref.js';
import { buildChartSeries, CHART_SESSIONS, TICKER_PATTERN } from './engine/chartSeries.js';
import { LLM_USAGE_PERIODS, summarizeLlmUsage } from './engine/aiUsage.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR } from './config.js';
import { createAppContext, runBootstrap } from './app.js';
import { renderLiveAppHtml } from './web/appHtml.js';
import { sendVendorAsset } from './web/vendorAssets.js';
import { computeCalibrationScorecard, resolveForecast } from './engine/learning.js';
import { proposeStrategy, listStrategies } from './engine/strategies.js';
import { generateWeeklyReport } from './engine/weeklyReport.js';
import { ingestDiscordMessage, resolveDiscordForecast, getVerifiedContributorScore } from './engine/discord.js';
import { MCP_TOOL_DEFINITIONS, invokeMcpTool } from './mcp/tools.js';
import { countDemoRows, countUnverifiedLegacyRows } from './db/demoData.js';
import { hasVerifiedClose, hasVerifiedOutcome, isValidCivilDate, marketDate, marketSchedule } from './engine/marketQuotes.js';
import { DEFAULT_GRANTED_SCOPES, VALID_SCOPES } from './security/auth.js';
import { PERMISSION_MATRIX, PRIVILEGED_SCOPES, ROLES, SCOPE_DESCRIPTIONS, isPrivileged } from './security/roles.js';
import { slugify } from './vault/vaultClient.js';
import { csvFilename, toCsv } from './web/csvCore.js';
import { buildTrackRecord } from './engine/trackRecord.js';
import { runBacktestSweep, SWEEP_DEFAULT_COSTS_BPS, SWEEP_REBALANCE } from './engine/backtestSweep.js';

// ---------------------------------------------------------------------------
// En-têtes de sécurité (toutes les réponses)
// ---------------------------------------------------------------------------
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=(), usb=()',
  'X-DNS-Prefetch-Control': 'off',
};

// La vitrine autonome (LIVRABLE A) est 100 % inline et sans CDN : on interdit tout origine externe.
const LANDING_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const appCsp = (nonce) => `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'`;

/** Routes servies par le shell SPA. Tout autre GET renvoie un vrai 404 (au lieu du tableau de bord). */
const SPA_ROUTES = [
  /^\/$/,
  /^\/analyses$/,
  /^\/analyses\/[A-Za-z0-9._%+-]+$/,
  /^\/previsions$/,
  /^\/registre$/,
  /^\/recommandations$/,
  /^\/strategies$/,
  /^\/calendrier$/,
  /^\/recherche$/,
  /^\/politique$/,
  /^\/politique\/person\/[A-Za-z0-9._%:-]+$/,
  /^\/cross-ref\/[A-Za-z0-9._%^-]+$/,
  /^\/insider\/[A-Za-z0-9._%^-]+$/,
  /^\/movers$/,
  /^\/dividendes$/,
  /^\/alertes$/,
  /^\/assistant$/,
  /^\/donnees$/,
  /^\/cross-ref$/,
  /^\/insider$/,
  /^\/discord$/,
  /^\/rapports$/,
  /^\/journal$/,
  /^\/journal\/[a-z0-9-]+$/,
  /^\/methode$/,
  /^\/acces$/,
  /^\/styleguide$/,
  /^\/status$/,
  /^\/admin$/,
  /^\/settings$/,
  /^\/parametres$/,
];

const NOINDEX_ROUTES = new Set(['/styleguide', '/status', '/admin']);

/** Posé sur la réponse d'une requête HEAD : mêmes en-têtes qu'en GET, corps supprimé (RFC 7231 §7.4.1). */
const HEAD_REQUEST = Symbol.for('meridien.headRequest');

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': String(Buffer.byteLength(body)),
    ...extraHeaders,
  });
  res.end(res[HEAD_REQUEST] ? undefined : body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': String(Buffer.byteLength(text)), ...extraHeaders });
  res.end(res[HEAD_REQUEST] ? undefined : text);
}

/**
 * Variante tabulaire d'une réponse JSON : `format=csv` (RFC 4180, séparateur virgule) ou
 * `format=excel` (séparateur point-virgule, virgule décimale, BOM UTF-8). Les objets imbriqués sont
 * sérialisés en JSON dans une cellule ; une donnée manquante reste une cellule vide.
 */
const TABULAR_FORMATS = new Set(['json', 'csv', 'excel']);
function tabularFormat(urlObj) {
  const raw = urlObj.searchParams.get('format');
  if (raw === null) return 'json';
  const format = raw.toLowerCase();
  return TABULAR_FORMATS.has(format) ? format : null;
}
function sendCsv(res, rows, { format = 'csv', filenameParts = ['export'], columns = null } = {}) {
  const body = toCsv(rows, { columns, profile: format === 'excel' ? 'excel' : 'csv' });
  sendText(res, 200, body, 'text/csv; charset=utf-8', {
    'Content-Disposition': `attachment; filename="${csvFilename(filenameParts)}"`,
    'Cache-Control': 'no-store',
  });
}

// Icônes/matière de marque : fichiers binaires servis depuis `assets/` (liste blanche stricte, pas de traversée).
const BRAND_ASSETS = new Map([
  ['/favicon.ico', ['icons/favicon.ico', 'image/x-icon']],
  ['/favicon.svg', ['icons/favicon.svg', 'image/svg+xml']],
  ['/logo.svg', ['icons/logo.svg', 'image/svg+xml']],
  ['/icon-192.png', ['icons/icon-192.png', 'image/png']],
  ['/icon-256.png', ['icons/icon-256.png', 'image/png']],
  ['/icon-512.png', ['icons/icon-512.png', 'image/png']],
  ['/apple-touch-icon.png', ['icons/apple-touch-icon.png', 'image/png']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
]);

function sendBrandAsset(res, pathname) {
  const entry = BRAND_ASSETS.get(pathname);
  if (!entry) return false;
  const [relPath, contentType] = entry;
  const filePath = path.join(ROOT_DIR, 'assets', relPath);
  if (!fs.existsSync(filePath)) return false;
  const body = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(body.length),
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(res[HEAD_REQUEST] ? undefined : body);
  return true;
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  // Un formulaire HTML cross-site peut produire `text/plain` (enctype) mais pas
  // `application/json` : refuser les types « simple request » ferme la porte au CSRF
  // sur les endpoints publics (mode démonstration sans clé).
  if (contentType && contentType !== 'application/json') {
    const err = new Error('Content-Type non supporté : application/json attendu.');
    err.statusCode = 415;
    throw err;
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0, tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        const err = new Error('Corps de requête trop volumineux');
        err.statusCode = 413;
        reject(err);
        // Ne pas détruire la socket avant l’envoi du 413 ; aucune suite n’est conservée.
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch {
        const err = new Error('JSON invalide');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * IP cliente. `X-Forwarded-For` n'est honoré QUE si `TRUST_PROXY=true` (reverse proxy déclaré) :
 * sinon n'importe quel client forge l'en-tête et contourne le rate-limit par IP.
 */
function getClientIp(req, trustProxy = false) {
  if (trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

/** Pagination stricte : `limit` (≥ 1, plafonné) et `offset` (≥ 0) doivent être des entiers. */
function parsePagination(urlObj, { defaultLimit = 100, maxLimit = 500 } = {}) {
  const rawLimit = urlObj.searchParams.get('limit');
  const rawOffset = urlObj.searchParams.get('offset');
  const limit = rawLimit === null ? defaultLimit : Number(rawLimit);
  const offset = rawOffset === null ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) {
    const err = new Error('Paramètres limit/offset invalides (entiers requis, limit ≥ 1, offset ≥ 0).');
    err.statusCode = 400;
    throw err;
  }
  const capped = Math.min(limit, maxLimit);
  return { limit: capped, offset, page: { limit: capped, offset } };
}

function pageEnvelope({ limit, offset }, total) {
  return { limit, offset, total, has_more: offset + limit < total };
}

function countRows(db, sql, ...params) {
  return db.prepare(sql).get(...params).c;
}

/** Référence de demande d'accès lisible (ACC-AAAA-NNNNNN) avec rejet en cas de collision UNIQUE. */
function insertAccessRequest(ctx, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = `ACC-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
    const now = new Date().toISOString();
    try {
      ctx.db.prepare(`
        INSERT INTO access_requests (id, reference, prenom, nom, email, telephone, profil, objectif, rgpd_consent, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(`acc_${crypto.randomBytes(6).toString('hex')}`, ref, String(body.prenom).slice(0, 120), String(body.nom).slice(0, 120), String(body.email).slice(0, 254), body.telephone ? String(body.telephone).slice(0, 40) : null, String(body.profil).slice(0, 80), String(body.objectif).slice(0, 240), now);
      return ref;
    } catch (err) {
      if (!/UNIQUE/.test(String(err.message))) throw err;
    }
  }
  throw new Error('Impossible de générer une référence unique, réessayez.');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(',') : []);
  return [...new Set(list.map((t) => String(t).trim().toLowerCase().slice(0, 32)).filter(Boolean))].slice(0, 10);
}

function plainExcerpt(markdown, max = 220) {
  const text = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Lit la dernière étude Alpha158 (`alpha158-ic-AAAA-MM-JJ.json`) et extrait la position d'une
 * société. Lecture seule, aucune valeur inventée : `available:false` et motif sinon.
 */
function companyFactorSnapshot(dir, ticker) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^alpha158-ic-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); } catch { files = []; }
  if (!files.length) return { available: false, reason: 'no_study', ticker };
  let study;
  try { study = JSON.parse(fs.readFileSync(path.join(dir, files.at(-1)), 'utf8')); } catch { return { available: false, reason: 'unreadable_study', ticker }; }
  const pct = study?.snapshot?.percentiles?.[ticker];
  const meta = new Map((study.factors || []).map((f) => [f.factor, f]));
  const base = {
    ticker,
    study: { generated_at: study.generated_at ?? null, date: study.snapshot?.date ?? null, period: study.protocol ? `${study.protocol.start} → ${study.protocol.end}` : null,
      horizon_sessions: study.protocol?.horizon_sessions ?? null, universe: study.universe?.tickers ?? null, limitations: study.limitations || [] },
  };
  if (!pct) return { available: false, reason: 'ticker_not_in_snapshot', ...base };
  return {
    available: true,
    ...base,
    factors: (study.snapshot.factors || []).filter((f) => Number.isFinite(pct[f])).map((f) => {
      const m = meta.get(f) || {};
      return {
        factor: f,
        percentile: pct[f],
        rank_ic_mean: m.rank_ic_mean ?? null,
        t_stat: m.t_stat ?? null,
        // Extrême historiquement associé au meilleur rendement relatif sur l'horizon de l'étude.
        favorable_extreme: Number.isFinite(m.rank_ic_mean) ? (m.rank_ic_mean > 0 ? 'high' : 'low') : null,
      };
    }),
  };
}

function publicForecast(row, timezone) {
  const outcomeVerified = hasVerifiedOutcome(row, { timezone });
  let model = null;
  if (row.model_json) {
    try {
      const parsed = JSON.parse(row.model_json);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) model = parsed;
    } catch { model = null; }
  }
  return { ...row, brier: outcomeVerified ? row.brier : null, outcome_verified: outcomeVerified, model };
}

export function buildHealthPayload(ctx) {
  let dbOk = true;
  let demoData = null;
  let unverifiedLegacy = null;
  try {
    ctx.db.prepare('SELECT 1').get();
    demoData = countDemoRows(ctx.db) > 0;
    unverifiedLegacy = countUnverifiedLegacyRows(ctx.db) > 0;
  } catch {
    dbOk = false;
  }
  const sources = ctx.ingestion.getSourcesHealth();
  const llmHealth = ctx.llm ? ctx.llm.getHealth() : { overall: 'disabled', mode: 'disabled', sourcesDown: [], sourcesUnverified: [], sources: {} };
  const { path: _privateVaultPath, ...vault } = ctx.vault.getStatus();
  const jobs = Object.fromEntries(Object.entries(ctx.scheduler.getJobsStatus()).map(([name, job]) => [name,
    { ...job, last_error: job.last_error ? 'Erreur du job ; consulter les journaux administrateur.' : null }]));
  const jobsWithIssues = Object.entries(jobs).filter(([, job]) => ['failed', 'degraded'].includes(job.last_status)).map(([name]) => name);
  const scheduler = ctx.scheduler.running ? 'running' : (ctx.config.enableScheduler ? 'stopped' : 'disabled');

  let status = 'ok';
  if (!dbOk || !vault.available) status = 'down';
  else if ((ctx.bootstrapStatus && ctx.bootstrapStatus !== 'ready') || sources.overall !== 'ok' || llmHealth.overall === 'down' || unverifiedLegacy || vault.pending_writes > 0 || vault.integrity !== 'ok' || jobsWithIssues.length > 0 ||
    (ctx.config.appEnv === 'production' && scheduler !== 'running')) status = 'degraded';

  return {
    status,
    bootstrap: ctx.bootstrapStatus || 'ready',
    jobs_with_issues: jobsWithIssues,
    scheduler,
    version: ctx.config.version,
    timestamp: new Date().toISOString(),
    db: dbOk ? 'ok' : 'down',
    demo_data: demoData,
    unverified_legacy_data: unverifiedLegacy,
    vault,
    sources,
    llm: llmHealth,
    jobs,
  };
}

export function createHttpServer(ctx) {
  const { db, security, config } = ctx;
  const requireAuth = () => config.requireAuthForWrites !== false;

  /**
   * Autorisation d'écriture. Trois issues :
   * - clé/session valide avec le scope requis → OK ;
   * - clé/session valide sans le scope → 403 ;
   * - aucun principal → 401 si `REQUIRE_AUTH_FOR_WRITES=true`, sinon principal de démonstration locale.
   */
  function authorizeWrite(req, res, scope, { rateLimit = 60, windowMs = 60_000 } = {}) {
    const principal = security.authenticateRequest(req);
    if (principal) {
      if (!security.isSafeMethod(req) && principal.via === 'session' && !security.csrfOk(req)) {
        sendJson(res, 403, { error: 'En-tête X-Requested-With: meridien-spa requis pour une écriture par session.' });
        return null;
      }
      if (!security.hasScope(principal, scope)) {
        sendJson(res, 403, { error: `Scope ${scope} requis.` });
        return null;
      }
      const rl = security.checkRateLimit(`write:${principal.id}`, { maxRequests: rateLimit, windowMs });
      if (!rl.allowed) {
        sendJson(res, 429, { error: 'Rate limit dépassé pour cette clé.' }, { 'Retry-After': String(rl.retryAfterSec) });
        return null;
      }
      return principal;
    }
    if (requireAuth()) {
      sendJson(res, 401, { error: 'Authentification requise (Authorization: Bearer <clé API> ou session).' });
      return null;
    }
    const ip = getClientIp(req, config.trustProxy);
    const rl = security.checkRateLimit(`write-demo:${ip}`, { maxRequests: rateLimit, windowMs });
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Rate limit dépassé.' }, { 'Retry-After': String(rl.retryAfterSec) });
      return null;
    }
    return { id: 'local-demo', actor: `local-demo:${ip}`, scopes: [], via: 'demo', anonymous: true };
  }

  /** Autorisation stricte (admin) : aucune exception de démonstration. */
  function authorizeAdmin(req, res, scope = 'admin:jobs') {
    const principal = security.authenticateRequest(req);
    if (!principal) {
      sendJson(res, 401, { error: 'Clé API requise.' });
      return null;
    }
    if (!security.isSafeMethod(req) && principal.via === 'session' && !security.csrfOk(req)) {
      sendJson(res, 403, { error: 'En-tête X-Requested-With: meridien-spa requis pour une écriture par session.' });
      return null;
    }
    if (!security.hasScope(principal, scope)) {
      sendJson(res, 403, { error: `Scope ${scope} requis.` });
      return null;
    }
    const rl = security.checkRateLimit(`admin:${principal.id}`, { maxRequests: 120, windowMs: 60_000 });
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Rate limit clé API dépassé.' }, { 'Retry-After': String(rl.retryAfterSec) });
      return null;
    }
    return principal;
  }

  const activeRequests = new Set();
  const handleRequest = async (req, res) => {
    // HEAD = GET sans corps (RFC 7231) : les gardes de route sont écrits pour GET,
    // la suppression du corps est centralisée dans sendJson/sendText/sendBrandAsset.
    const rawMethod = req.method || 'GET';
    const method = rawMethod === 'HEAD' ? 'GET' : rawMethod;
    if (rawMethod === 'HEAD') res[HEAD_REQUEST] = true;
    let urlObj;
    try {
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw new Error('invalid target');
      urlObj = new URL(req.url, 'http://localhost');
    } catch { return sendJson(res, 400, { error: 'URL invalide.' }); }
    const pathname = urlObj.pathname;

    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    const isSecure = Boolean(req.socket?.encrypted) || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https');
    if (isSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && ctx.bootstrapStatus && ctx.bootstrapStatus !== 'ready') {
        return sendJson(res, 503, { error: 'Initialisation en cours ou échouée.' });
      }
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
        const slugs = db.prepare('SELECT slug FROM journal_posts ORDER BY published_at DESC').all().map((r) => r.slug);
        const paths = ['/', '/methode', '/analyses', '/previsions', '/registre', '/recommandations', '/strategies', '/calendrier', '/discord', '/rapports', '/acces', '/journal',
          ...tickers.map((t) => `/analyses/${t}`), ...slugs.map((s) => `/journal/${s}`)];
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>${config.siteUrl || 'https://meridien.local'}${p}</loc></url>`).join('\n')}\n</urlset>`;
        return sendText(res, 200, xml, 'application/xml; charset=utf-8');
      }

      // 3. Code client du terminal (zéro dépendance, même origine) — chargé par le shell SPA
      if (method === 'GET' && pathname === '/app.js') {
        const js = fs.readFileSync(path.join(ROOT_DIR, 'src', 'web', 'appClient.js'), 'utf8');
        return sendText(res, 200, js, 'application/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' });
      }

      // 3 a. Noyau CSV isomorphe, chargé à la demande par l'export des tableaux (import dynamique, même origine)
      if (method === 'GET' && pathname === '/csv-core.js') {
        const js = fs.readFileSync(path.join(ROOT_DIR, 'src', 'web', 'csvCore.js'), 'utf8');
        return sendText(res, 200, js, 'text/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' });
      }

      // 3 bis. Identité visuelle : favicon, icônes PWA, manifeste (aucune dépendance externe)
      if (method === 'GET' && sendBrandAsset(res, pathname)) return;
      // 3 ter. Bibliothèques navigateur vendorisées (même origine, SHA-256 vérifié, jamais de CDN)
      if (method === 'GET' && sendVendorAsset(res, pathname)) return;

      // 4. LIVRABLE A (fichier autonome) & OpenAPI spec
      if (method === 'GET' && pathname === '/meridien.html') {
        let html = fs.readFileSync(path.join(ROOT_DIR, 'meridien.html'), 'utf8');
        // URL publique de l'instance : canonical + JSON-LD de la vitrine suivent SITE_URL (aucune réécriture du fichier).
        if (config.siteUrl) html = html.split('https://meridien.local').join(config.siteUrl);
        return sendText(res, 200, html, 'text/html; charset=utf-8', { 'Content-Security-Policy': LANDING_CSP });
      }
      if (method === 'GET' && pathname === '/openapi.yaml') {
        const specPath = path.join(ROOT_DIR, 'openapi.yaml');
        if (fs.existsSync(specPath)) {
          return sendText(res, 200, fs.readFileSync(specPath, 'utf8'), 'application/yaml; charset=utf-8');
        }
      }

      // =======================================================================
      // API REST v1
      // =======================================================================
      if (pathname.startsWith('/api/v1/')) {
        const ip = getClientIp(req, config.trustProxy);

        // Rate-limit de lecture global (par IP) — les endpoints d'écriture ont leur propre seau
        if (method === 'GET') {
          const rl = security.checkRateLimit(`read:${ip}`, { maxRequests: 600, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de requêtes. Réessayez dans un instant.' }, { 'Retry-After': String(rl.retryAfterSec) });
        }

        // ---- Authentification du terminal web (session par cookie HttpOnly) ----
        if (method === 'POST' && pathname === '/api/v1/auth/login') {
          const rl = security.checkRateLimit(`login:${ip}`, { maxRequests: 10, windowMs: 5 * 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de tentatives de connexion.' }, { 'Retry-After': String(rl.retryAfterSec) });
          const body = await readJsonBody(req);
          const session = security.createSessionForKey(typeof body.api_key === 'string' ? body.api_key.trim() : '', { userAgent: req.headers['user-agent'] ?? null, ip });
          if (!session) {
            security.audit({ actor: `ip:${ip}`, action: 'auth_login_failed', resource: 'session' });
            return sendJson(res, 401, { error: 'Clé API invalide ou révoquée.' });
          }
          security.audit({ actor: session.principal.actor, action: 'auth_login', resource: `session:${session.payload.jti.slice(0, 8)}`, details: { via: 'cookie' } });
          return sendJson(res, 200, {
            authenticated: true,
            principal: { id: session.principal.id, name: session.principal.name, scopes: session.principal.scopes },
            expires_at: new Date(session.payload.exp).toISOString(),
          }, { 'Set-Cookie': security.sessionCookieHeader(session.token) });
        }
        if (method === 'POST' && pathname === '/api/v1/auth/logout') {
          const principal = security.authenticateRequest(req);
          // Déconnexion effective côté serveur : le cookie, même copié ailleurs, ne vaut plus rien.
          if (principal?.session_id) security.revokeSession(principal.id, principal.session_id, 'logout');
          if (principal) security.audit({ actor: principal.actor, action: 'auth_logout', resource: principal.session_id ? `session:${principal.session_id.slice(0, 8)}` : 'session' });
          return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': security.sessionCookieHeader('', { clear: true }) });
        }
        // ---- Sessions de la clé connectée (multi-appareils) : liste, révocation ciblée, « déconnecter les autres » ----
        if (pathname === '/api/v1/auth/sessions' || pathname.startsWith('/api/v1/auth/sessions/')) {
          const principal = security.authenticateRequest(req);
          if (!principal) return sendJson(res, 401, { error: 'Authentification requise.' });
          if (method === 'GET' && pathname === '/api/v1/auth/sessions') {
            return sendJson(res, 200, { sessions: security.listSessions(principal.id, { currentSessionId: principal.session_id ?? null }), current_session_id: principal.session_id ?? null });
          }
          if (method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
          // Écriture par cookie : en-tête anti-CSRF exigé, comme pour toute écriture du terminal.
          if (principal.via === 'session' && !security.csrfOk(req)) return sendJson(res, 403, { error: 'En-tête anti-CSRF requis.' });
          const rl = security.checkRateLimit(`sessions:${principal.id}`, { maxRequests: 30, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de requêtes.' }, { 'Retry-After': String(rl.retryAfterSec) });
          if (pathname === '/api/v1/auth/sessions/revoke-others') {
            const out = security.revokeOtherSessions(principal.id, principal.session_id ?? null);
            security.audit({ actor: principal.actor, action: 'auth_sessions_revoke_others', resource: 'session', details: { revoked: out.revoked } });
            return sendJson(res, 200, out);
          }
          const revokeMatch = pathname.match(/^\/api\/v1\/auth\/sessions\/([a-f0-9]{32})\/revoke$/);
          if (!revokeMatch) return sendJson(res, 404, { error: 'Route inconnue.' });
          const out = security.revokeSession(principal.id, revokeMatch[1], 'user_revoked');
          security.audit({ actor: principal.actor, action: 'auth_session_revoke', resource: `session:${revokeMatch[1].slice(0, 8)}` });
          const self = revokeMatch[1] === principal.session_id;
          return sendJson(res, 200, { ...out, current: self }, self ? { 'Set-Cookie': security.sessionCookieHeader('', { clear: true }) } : {});
        }
        if (method === 'GET' && pathname === '/api/v1/auth/me') {
          const principal = security.authenticateRequest(req);
          return sendJson(res, 200, principal
            ? { authenticated: true, principal: { id: principal.id, name: principal.name, scopes: principal.scopes, role: principal.role ?? null, via: principal.via } }
            : { authenticated: false, principal: null, demo_writes: !requireAuth() });
        }

        // ---- Overview ----
        if (method === 'GET' && pathname === '/api/v1/overview') {
          const now = new Date();
          const today = marketDate(now, config.timezone);
          // Liste de suivi : l'univers élargi (watchlist = 0) alimente movers et validation, pas la vue globale.
          const companies = db.prepare('SELECT * FROM companies WHERE watchlist = 1 ORDER BY ticker ASC').all().map((c) => {
            const quoteToday = marketDate(now, marketSchedule(c.ticker)?.timezone || config.timezone);
            const q = db.prepare('SELECT ticker, close, date, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(c.ticker, quoteToday);
            const fc = db.prepare("SELECT p50, confidence, status, review_flagged FROM forecasts WHERE ticker = ? AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC LIMIT 1").get(c.ticker, now.toISOString());
            const rec = db.prepare('SELECT action, conviction FROM recommendations WHERE ticker = ? AND julianday(created) <= julianday(?) ORDER BY julianday(created) DESC LIMIT 1').get(c.ticker, now.toISOString());
            return {
              ...c,
              latest_close: q?.close ?? null,
              latest_date: q?.date ?? null,
              latest_source: q?.source ?? null,
              latest_close_verified: q ? hasVerifiedClose(q, { timezone: config.timezone }) : false,
              latest_p50: fc?.p50 ?? null,
              latest_action: rec?.action ?? null,
              latest_review_flagged: fc?.review_flagged === 1,
            };
          });
          const scorecard = await computeCalibrationScorecard(db, null, { timezone: config.timezone });
          const upcoming_dividends = db.prepare('SELECT * FROM dividends WHERE ex_date >= ? AND julianday(created) <= julianday(?) ORDER BY ex_date ASC LIMIT 12').all(today, now.toISOString());
          return sendJson(res, 200, { companies, scorecard, upcoming_dividends });
        }

        // ---- Companies ----
        if (method === 'POST' && pathname === '/api/v1/companies') {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const body = await readJsonBody(req, 4096);
          if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON requis.' });
          const ticker = String(body.ticker || '').trim().toUpperCase();
          const name = String(body.name || '').trim().slice(0, 120);
          const sector = String(body.sector || 'Autre').trim().slice(0, 80);
          const country = String(body.country || (ticker.endsWith('.PA') ? 'FR' : 'US')).trim().toUpperCase().slice(0, 2);
          const currency = String(body.currency || (country === 'US' ? 'USD' : 'EUR')).trim().toUpperCase().slice(0, 3);
          const watchlist = body.watchlist === false ? 0 : 1;
          if (!/^[A-Z0-9.^_-]{1,24}$/.test(ticker) || !name || !/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency)) {
            return sendJson(res, 400, { error: 'Champs invalides (ticker, name, country ISO-2, currency ISO-3).' });
          }
          const now = new Date().toISOString();
          const existing = db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker);
          if (existing) {
            db.prepare('UPDATE companies SET name = ?, sector = ?, country = ?, currency = ?, watchlist = ?, updated = ? WHERE ticker = ?')
              .run(name, sector, country, currency, watchlist, now, ticker);
          } else {
            db.prepare('INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
              .run(`co_${ticker}`, ticker, name, sector, country, currency, watchlist, 'operator:manual', now, now);
          }
          security.audit({ actor: principal.actor, action: existing ? 'company_update' : 'company_create', resource: ticker, details: { watchlist: Boolean(watchlist) } });
          return sendJson(res, existing ? 200 : 201, { company: db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker) });
        }
        const watchlistMatch = pathname.match(/^\/api\/v1\/companies\/([A-Za-z0-9.^_-]{1,24})\/watchlist$/);
        if (method === 'POST' && watchlistMatch) {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const ticker = decodeURIComponent(watchlistMatch[1]).toUpperCase();
          const existing = db.prepare('SELECT ticker FROM companies WHERE ticker = ?').get(ticker);
          if (!existing) return sendJson(res, 404, { error: `Société introuvable : ${ticker}` });
          const body = await readJsonBody(req, 1024);
          if (typeof body?.watchlist !== 'boolean') return sendJson(res, 400, { error: 'Champ watchlist booléen requis.' });
          db.prepare('UPDATE companies SET watchlist = ?, updated = ? WHERE ticker = ?').run(body.watchlist ? 1 : 0, new Date().toISOString(), ticker);
          security.audit({ actor: principal.actor, action: 'company_watchlist', resource: ticker, details: { watchlist: body.watchlist } });
          return sendJson(res, 200, { company: db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker) });
        }
        if (method === 'GET' && pathname === '/api/v1/companies') {
          const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          const total = countRows(db, 'SELECT COUNT(*) AS c FROM companies');
          const rows = db.prepare('SELECT * FROM companies ORDER BY ticker ASC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
          return sendJson(res, 200, { companies: rows, pagination: pageEnvelope(pg, total) });
        }

        // Facteurs Alpha158 (Qlib) : position de la société dans la dernière étude transversale.
        const factorsMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/factors$/);
        if (method === 'GET' && factorsMatch) {
          const ticker = decodeURIComponent(factorsMatch[1]);
          if (!/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          return sendJson(res, 200, companyFactorSnapshot(config.researchArtifactsDir, ticker));
        }

        // Historique OHLCV d'une société par plage (graphique chandeliers du terminal).
        const historyMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/history$/);
        if (method === 'GET' && historyMatch) {
          const ticker = decodeURIComponent(historyMatch[1]);
          if (!/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          const company = db.prepare('SELECT ticker, name, currency FROM companies WHERE ticker = ?').get(ticker);
          if (!company) return sendJson(res, 404, { error: `Société introuvable : ${ticker}` });
          const range = String(urlObj.searchParams.get('range') || '1y').toLowerCase();
          const RANGE_DAYS = { '3m': 92, '6m': 183, '1y': 366, '3y': 1096, '5y': 1827, max: null };
          if (!Object.hasOwn(RANGE_DAYS, range)) return sendJson(res, 400, { error: 'range doit valoir 3m, 6m, 1y, 3y, 5y ou max.' });
          const quoteToday = marketDate(new Date(), marketSchedule(ticker)?.timezone || config.timezone);
          const days = RANGE_DAYS[range];
          const from = days === null ? '0000-01-01' : new Date(Date.parse(`${quoteToday}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
          // Valeurs inconnues conservées à null (jamais 0) ; bornées à 10 000 barres.
          const bars = db.prepare(`SELECT date, open, high, low, close, volume, adj_close, source FROM quotes_daily
            WHERE ticker = ? AND date >= ? AND date <= ? AND close IS NOT NULL AND close > 0 ORDER BY date ASC LIMIT 10000`).all(ticker, from, quoteToday)
            .map((b) => ({ ...b, open: b.open > 0 ? b.open : null, high: b.high > 0 ? b.high : null, low: b.low > 0 ? b.low : null, volume: b.volume >= 0 ? b.volume : null }));
          const dividends = db.prepare('SELECT ex_date, amount, currency, status FROM dividends WHERE ticker = ? AND ex_date IS NOT NULL AND ex_date >= ? AND ex_date <= ? ORDER BY ex_date ASC')
            .all(ticker, from, quoteToday);
          return sendJson(res, 200, { ticker, currency: company.currency, range, from: bars[0]?.date ?? null, to: bars.at(-1)?.date ?? null, count: bars.length, bars, dividends });
        }

        const companyMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)$/);
        if (method === 'GET' && companyMatch) {
          const ticker = decodeURIComponent(companyMatch[1]);
          const company = db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker);
          if (!company) return sendJson(res, 404, { error: `Société introuvable : ${ticker}` });
          const now = new Date();
          const today = marketDate(now, config.timezone);
          const quoteToday = marketDate(now, marketSchedule(ticker)?.timezone || config.timezone);
          const quotes = db.prepare('SELECT * FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 90').all(ticker, quoteToday)
            .map((q) => ({ ...q, close_verified: hasVerifiedClose(q, { timezone: config.timezone }) }));
          const earnings = db.prepare('SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? ORDER BY date_publication DESC').all(ticker, today);
          const dividends = db.prepare('SELECT * FROM dividends WHERE ticker = ? ORDER BY fiscal_year DESC').all(ticker);
          const forecasts = db.prepare('SELECT * FROM forecasts WHERE ticker = ? AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC LIMIT 10').all(ticker, now.toISOString())
            .map((f) => publicForecast(f, config.timezone));
          const recommendations = db.prepare('SELECT * FROM recommendations WHERE ticker = ? AND julianday(created) <= julianday(?) ORDER BY julianday(created) DESC LIMIT 10').all(ticker, now.toISOString());
          const lessons = db.prepare('SELECT * FROM lessons WHERE ticker = ? ORDER BY date DESC').all(ticker);
          const vault_context = await ctx.vault.getCompanyContext(ticker);
          return sendJson(res, 200, { company, quotes, earnings, dividends, forecasts, recommendations, lessons, vault_context, intelligence: /^[A-Za-z0-9.^_-]{1,24}$/.test(ticker) ? crossReference(db, ticker, { asOf: today }) : null });
        }

        // ---- Graphique OHLC + indicateurs (chandeliers, SMA/EMA/RSI/MACD/Bollinger) ----
        // Lecture publique comme les autres données de cours ; le mode 'demo' signale
        // explicitement un repli sur des cours non éligibles à la recherche.
        const chartMatch = pathname.match(/^\/api\/v1\/charts\/([^/]+)$/);
        if (method === 'GET' && chartMatch) {
          const ticker = decodeURIComponent(chartMatch[1]);
          if (!TICKER_PATTERN.test(ticker)) return sendJson(res, 400, { error: 'Ticker invalide.' });
          const sessionsRaw = urlObj.searchParams.get('sessions');
          const sessions = sessionsRaw === null ? CHART_SESSIONS.default : Number(sessionsRaw);
          if (!Number.isInteger(sessions) || sessions < CHART_SESSIONS.min || sessions > CHART_SESSIONS.max) {
            return sendJson(res, 400, { error: `sessions doit être un entier entre ${CHART_SESSIONS.min} et ${CHART_SESSIONS.max}.` });
          }
          try {
            return sendJson(res, 200, buildChartSeries(db, ticker, { sessions }));
          } catch (err) {
            const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
            if (status === 500) throw err;
            return sendJson(res, status, { error: err.message });
          }
        }

        // Trigger company analysis pipeline (vault read → 7 layers → forecast → reco → persist)
        const analyzeMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/analyze$/);
        if (method === 'POST' && analyzeMatch) {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const ticker = decodeURIComponent(analyzeMatch[1]);
          const body = await readJsonBody(req);
          const result = await ctx.pipeline.runForCompany(ticker, { horizon: body.horizon || '3M' });
          security.audit({ actor: principal.actor, action: 'run_analysis', resource: ticker, correlationId: result.artifacts.correlation_id });
          return sendJson(res, 201, result);
        }

        // ---- Forecasts ----
        if (method === 'GET' && pathname === '/api/v1/forecasts') {
          const format = tabularFormat(urlObj);
          if (!format) return sendJson(res, 400, { error: 'format : json, csv ou excel.' });
          const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          const status = urlObj.searchParams.get('status');
          const ticker = urlObj.searchParams.get('ticker');
          const where = [];
          const params = [];
          if (status) { where.push('status = ?'); params.push(status); }
          if (ticker) { where.push('ticker = ?'); params.push(ticker); }
          const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
          const total = countRows(db, `SELECT COUNT(*) AS c FROM forecasts ${clause}`, ...params);
          const forecasts = db.prepare(`SELECT * FROM forecasts ${clause} ORDER BY issued_at DESC LIMIT ? OFFSET ?`).all(...params, pg.limit, pg.offset)
            .map((f) => publicForecast(f, config.timezone));
          if (format !== 'json') return sendCsv(res, forecasts, { format, filenameParts: ['previsions', ticker, status] });
          const scorecard = await computeCalibrationScorecard(db, null, { timezone: config.timezone });
          return sendJson(res, 200, { forecasts, scorecard, pagination: pageEnvelope(pg, total) });
        }

        // ---- Registre public des prévisions (lecture publique, agrégats + dernières prévisions résolues attestées) ----
        if (method === 'GET' && pathname === '/api/v1/track-record') {
          const keys = [...urlObj.searchParams.keys()];
          if (keys.some((k) => k !== 'format') || keys.length > 1) return sendJson(res, 400, { error: 'Seul le paramètre format est accepté.' });
          const format = tabularFormat(urlObj);
          if (!format) return sendJson(res, 400, { error: 'format : json, csv ou excel.' });
          const record = buildTrackRecord(db, { directionalSignalValidated: config.directionalSignalValidated });
          if (format !== 'json') return sendCsv(res, record.live.recent, { format, filenameParts: ['registre-previsions'] });
          return sendJson(res, 200, record, { 'Cache-Control': 'public, max-age=300' });
        }

        const resolveMatch = pathname.match(/^\/api\/v1\/forecasts\/([^/]+)\/resolve$/);
        if (method === 'POST' && resolveMatch) {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const fcId = decodeURIComponent(resolveMatch[1]);
          const body = await readJsonBody(req);
          if (typeof body.outcome_price !== 'number') return sendJson(res, 400, { error: 'outcome_price numérique requis' });
          const out = await resolveForecast(db, ctx.vault, fcId, body.outcome_price, { timezone: config.timezone });
          security.audit({ actor: principal.actor, action: 'resolve_forecast', resource: fcId, details: { outcome_price: body.outcome_price } });
          return sendJson(res, 200, out);
        }

        // Revue humaine d'une prévision signalée (colonne `review_flagged`)
        const reviewMatch = pathname.match(/^\/api\/v1\/forecasts\/([^/]+)\/review$/);
        if (method === 'POST' && reviewMatch) {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const fcId = decodeURIComponent(reviewMatch[1]);
          const body = await readJsonBody(req);
          if (typeof body.flagged !== 'boolean') return sendJson(res, 400, { error: 'flagged (booléen) requis' });
          const row = db.prepare('SELECT id, status FROM forecasts WHERE id = ?').get(fcId);
          if (!row) return sendJson(res, 404, { error: `Prévision introuvable : ${fcId}` });
          const note = body.reason ? String(body.reason).slice(0, 400) : null;
          db.prepare('UPDATE forecasts SET review_flagged = ?, updated = ? WHERE id = ?').run(body.flagged ? 1 : 0, new Date().toISOString(), fcId);
          security.audit({ actor: principal.actor, action: body.flagged ? 'forecast_flag_review' : 'forecast_clear_review', resource: fcId, details: { reason: note } });
          return sendJson(res, 200, { id: fcId, review_flagged: body.flagged, status: row.status, reason: note });
        }

        // ---- Recommendations ----
        if (method === 'GET' && pathname === '/api/v1/recommendations') {
          const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          const total = countRows(db, 'SELECT COUNT(*) AS c FROM recommendations');
          const recommendations = db.prepare('SELECT * FROM recommendations ORDER BY created DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
          return sendJson(res, 200, { recommendations, pagination: pageEnvelope(pg, total) });
        }

        // ---- Strategies ----
        // ---- Balayage de paramètres d'une stratégie vs buy-and-hold et 1/N (TD-008) : calcul lourd, budget dédié ----
        const sweepMatch = method === 'GET' ? pathname.match(/^\/api\/v1\/strategies\/([a-z0-9-]{1,120})\/sweep$/) : null;
        if (sweepMatch) {
          const keys = [...urlObj.searchParams.keys()];
          if (new Set(keys).size !== keys.length || keys.some((k) => !['years', 'costs_bps', 'rebalance', 'risk_free_pct'].includes(k))) {
            return sendJson(res, 400, { error: 'Paramètres : years, costs_bps, rebalance, risk_free_pct (une fois chacun).' });
          }
          const rl = security.checkRateLimit(`sweep:${ip}`, { maxRequests: 10, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Balayage limité à 10 calculs par minute.' }, { 'Retry-After': String(rl.retryAfterSec) });
          const strategy = db.prepare('SELECT slug, name, allocations_json FROM strategies WHERE slug = ?').get(sweepMatch[1]);
          if (!strategy) return sendJson(res, 404, { error: 'Stratégie introuvable.' });
          const years = urlObj.searchParams.has('years') ? Number(urlObj.searchParams.get('years')) : 3;
          if (!Number.isInteger(years) || years < 1 || years > 10) return sendJson(res, 400, { error: 'years : entier de 1 à 10.' });
          const list = (name, fallback) => (urlObj.searchParams.has(name) ? urlObj.searchParams.get(name).split(',').map((v) => v.trim()).filter(Boolean) : fallback);
          const riskFree = urlObj.searchParams.has('risk_free_pct') ? Number(urlObj.searchParams.get('risk_free_pct')) : null;
          if (riskFree !== null && (!Number.isFinite(riskFree) || riskFree < -5 || riskFree > 20)) return sendJson(res, 400, { error: 'risk_free_pct entre -5 et 20.' });
          const allocations = JSON.parse(strategy.allocations_json).map((a) => ({ ticker: a.ticker, weight: a.weight }));
          const sweep = runBacktestSweep(db, allocations, {
            years, timezone: config.timezone, riskFreeRatePct: riskFree,
            rebalance: list('rebalance', SWEEP_REBALANCE), costsBps: list('costs_bps', SWEEP_DEFAULT_COSTS_BPS).map(Number),
          });
          return sendJson(res, 200, { strategy: { slug: strategy.slug, name: strategy.name }, sweep });
        }

        if (method === 'GET' && pathname === '/api/v1/strategies') {
          const strategies = listStrategies(db);
          return sendJson(res, 200, { strategies });
        }
        if (method === 'POST' && pathname === '/api/v1/strategies/propose') {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const body = await readJsonBody(req);
          const created = await proposeStrategy(db, ctx.vault, body, { timezone: config.timezone, benchmarkTicker: config.backtestBenchmarkTicker });
          security.audit({ actor: principal.actor, action: 'propose_strategy', resource: created.slug });
          return sendJson(res, 201, created);
        }

        // ---- Calendar (dividends with 3 dates + earnings + macro) ----
        if (method === 'GET' && pathname === '/api/v1/calendar') {
          const dividends = db.prepare('SELECT * FROM dividends ORDER BY ex_date ASC').all();
          const earnings = db.prepare('SELECT * FROM earnings ORDER BY date_publication DESC').all();
          const macro = db.prepare('SELECT * FROM macro_signals ORDER BY severity DESC').all();
          return sendJson(res, 200, { dividends, earnings, macro });
        }

        // ---- Discord observatory ----
        if (method === 'GET' && pathname === '/api/v1/discord') {
          const sources = db.prepare('SELECT * FROM discord_sources').all();
          const contributors = db.prepare('SELECT * FROM contributors').all().map((c) => ({ ...c,
            ...getVerifiedContributorScore(db, c.handle, { timezone: config.timezone }) }))
            .sort((a, b) => b.shrunk_score - a.shrunk_score);
          const forecasts = db.prepare('SELECT * FROM discord_forecasts ORDER BY posted_at DESC LIMIT 50').all()
            .map((row) => ({ ...row, brier: null, outcome_verified: hasVerifiedOutcome(row, { timezone: config.timezone }) }));
          return sendJson(res, 200, { sources, contributors, forecasts });
        }
        if (method === 'POST' && pathname === '/api/v1/discord/ingest') {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const body = await readJsonBody(req);
          const tickers = db.prepare('SELECT ticker FROM companies').all().map((c) => c.ticker);
          const resIng = ingestDiscordMessage(db, body, { knownTickers: tickers });
          security.audit({ actor: principal.actor, action: 'discord_ingest', resource: resIng.forecast?.id || 'rejected', details: { accepted: resIng.accepted, reason: resIng.reason ?? null } });
          return sendJson(res, resIng.accepted ? 201 : 422, resIng);
        }
        const discResMatch = pathname.match(/^\/api\/v1\/discord\/forecasts\/([^/]+)\/resolve$/);
        if (method === 'POST' && discResMatch) {
          const principal = authorizeWrite(req, res, 'write:analyses');
          if (!principal) return undefined;
          const body = await readJsonBody(req);
          const id = decodeURIComponent(discResMatch[1]);
          const out = resolveDiscordForecast(db, id, Number(body.outcome_price), { timezone: config.timezone });
          security.audit({ actor: principal.actor, action: 'discord_resolve', resource: id });
          return sendJson(res, 200, out);
        }


        // ---- Intelligence financière : lectures descriptives et import humain protégé ----
        if (method === 'GET' && pathname === '/api/v1/political') {
          const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const country = urlObj.searchParams.get('country');
          const kind = urlObj.searchParams.get('kind');
          if ((country && !['FR', 'US'].includes(country)) || (kind && !['document','transaction'].includes(kind))) return sendJson(res, 400, { error: 'Pays ou nature invalide.' });
          return sendJson(res, 200, listPolitical(db, { limit, offset, country, kind, ticker: urlObj.searchParams.get('ticker'), personId: urlObj.searchParams.get('person_id'), search: (urlObj.searchParams.get('search') || '').slice(0,150) }));
        }
        const politicalTicker = pathname.match(/^\/api\/v1\/political\/ticker\/([^/]+)$/);
        const politicalPerson = pathname.match(/^\/api\/v1\/political\/person\/([^/]+)$/);
        if (method === 'GET' && (politicalTicker || politicalPerson)) {
          const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          return sendJson(res, 200, listPolitical(db, { limit, offset, ...(politicalTicker ? { ticker: decodeURIComponent(politicalTicker[1]) } : { personId: decodeURIComponent(politicalPerson[1]) }) }));
        }
        if (method === 'POST' && pathname === '/api/v1/political/import') {
          const principal = authorizeAdmin(req, res, 'admin:jobs');
          if (!principal) return undefined;
          const body = await readJsonBody(req);
          if (!Array.isArray(body.records) || !body.records.length || body.records.length > 200) return sendJson(res, 400, { error: '1 à 200 lignes requises.' });
          let records;
          try { records = body.records.map((record) => normalizeUsDisclosure(record)); }
          catch (err) { return sendJson(res, 400, { error: err.message }); }
          const rows = persistPolitical(db, records);
          security.audit({ actor: principal.actor, action: 'political_import', resource: 'political_disclosures', details: { rows } });
          return sendJson(res, 200, { rows, verification: 'human_reviewed_not_independently_verified' });
        }
        if (method === 'GET' && pathname === '/api/v1/movers') {
          const { limit } = parsePagination(urlObj, { defaultLimit: 20, maxLimit: 100 });
          const date = urlObj.searchParams.get('date') || marketDate(new Date(), config.timezone);
          if (!isValidCivilDate(date) || date > marketDate(new Date(), config.timezone)) return sendJson(res, 400, { error: 'Date invalide ou future.' });
          const country = urlObj.searchParams.get('country');
          if (country !== null && !/^[A-Z]{2}$/.test(country)) return sendJson(res, 400, { error: 'Pays invalide (code ISO à deux lettres majuscules).' });
          return sendJson(res, 200, computeMovers(db, { limit, date, country }));
        }
        if (method === 'GET' && pathname === '/api/v1/movers/signals') {
          const keys = [...urlObj.searchParams.keys()];
          if (keys.some((k) => !['date', 'country', 'limit'].includes(k)) || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Paramètres inconnus ou répétés.' });
          const { limit } = parsePagination(urlObj, { defaultLimit: 20, maxLimit: 100 });
          const date = urlObj.searchParams.get('date') || marketDate(new Date(), config.timezone);
          if (!isValidCivilDate(date) || date > marketDate(new Date(), config.timezone)) return sendJson(res, 400, { error: 'Date invalide ou future.' });
          const country = urlObj.searchParams.get('country');
          if (country !== null && !/^[A-Z]{2}$/.test(country)) return sendJson(res, 400, { error: 'Pays invalide (code ISO à deux lettres majuscules).' });
          return sendJson(res, 200, computeMarketSignals(db, { date, limit, country }));
        }
        // ---- Assistant de stratégie : conversations par clé, actions exécutées après confirmation ----
        if (pathname.startsWith('/api/v1/assistant/')) {
          const reader = () => {
            const principal = security.authenticateRequest(req);
            if (principal) {
              if (!security.hasScope(principal, 'read:data')) { sendJson(res, 403, { error: 'Scope read:data requis.' }); return null; }
              return principal;
            }
            if (!requireAuth()) return { id: 'local-demo', actor: 'local-demo', scopes: [], via: 'demo' };
            sendJson(res, 401, { error: 'Authentification requise : les conversations sont propres à chaque clé.' });
            return null;
          };
          const readObject = async () => {
            const body = await readJsonBody(req, 8192);
            if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Objet JSON attendu.'), { statusCode: 400 });
            return body;
          };
          if (method === 'GET' && pathname === '/api/v1/assistant/conversations') {
            const principal = reader();
            if (!principal) return undefined;
            return sendJson(res, 200, { conversations: listConversations(db, principal.id) });
          }
          if (method === 'POST' && pathname === '/api/v1/assistant/imports/discord') {
            const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
            if (!principal) return undefined;
            // 4 000 caractères accentués peuvent dépasser 8 Kio une fois encodés en JSON.
            const body = await readJsonBody(req, 32_768);
            const conversation = importDiscordMessage(db, principal.id, body, { actor: principal.actor });
            security.audit({ actor: principal.actor, action: 'assistant_discord_import', resource: conversation.id,
              details: { origin_id: conversation.origin.id, has_message_url: Boolean(conversation.origin.message_url) } });
            return sendJson(res, 201, { conversation });
          }
          if (method === 'POST' && pathname === '/api/v1/assistant/conversations') {
            const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
            if (!principal) return undefined;
            const conversation = createConversation(db, principal.id, await readObject());
            security.audit({ actor: principal.actor, action: 'assistant_conversation_create', resource: conversation.id });
            return sendJson(res, 201, { conversation });
          }
          const exportMatch = pathname.match(/^\/api\/v1\/assistant\/conversations\/(cnv_[a-f0-9]{16})\/export$/);
          if (method === 'GET' && exportMatch) {
            const principal = reader();
            if (!principal) return undefined;
            const format = urlObj.searchParams.get('format') || 'md';
            if (!['md', 'json'].includes(format)) return sendJson(res, 400, { error: 'format : md ou json.' });
            const conversation = getConversation(db, principal.id, exportMatch[1]);
            const filename = `ASSISTANT--${conversation.id}.${format}`;
            if (format === 'json') {
              return sendText(res, 200, `${JSON.stringify({ exported_at: new Date().toISOString(), conversation }, null, 2)}\n`, 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="${filename}"` });
            }
            return sendText(res, 200, conversationToMarkdown(conversation), 'text/markdown; charset=utf-8', { 'Content-Disposition': `attachment; filename="${filename}"` });
          }
          const convMatch = pathname.match(/^\/api\/v1\/assistant\/conversations\/(cnv_[a-f0-9]{16})(\/messages)?$/);
          if (method === 'GET' && convMatch && !convMatch[2]) {
            const principal = reader();
            if (!principal) return undefined;
            return sendJson(res, 200, { conversation: getConversation(db, principal.id, convMatch[1]) });
          }
          if (method === 'POST' && convMatch && convMatch[2]) {
            const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
            if (!principal) return undefined;
            const body = await readObject();
            const conversation = postMessage(db, principal.id, convMatch[1], body.text);
            security.audit({ actor: principal.actor, action: 'assistant_message', resource: convMatch[1] });
            return sendJson(res, 201, { conversation });
          }
          const actionMatch = pathname.match(/^\/api\/v1\/assistant\/actions\/(act_[a-f0-9]{16})\/(confirm|reject)$/);
          if (method === 'POST' && actionMatch) {
            const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
            if (!principal) return undefined;
            const [, actionId, decision] = actionMatch;
            const executors = {
              saveStrategy: (payload) => proposeStrategy(db, ctx.vault, payload, { timezone: config.timezone, benchmarkTicker: config.backtestBenchmarkTicker })
                .then((created) => ({ strategy_slug: created.slug, name: created.name ?? null })),
              runExperiment: async (payload) => {
                // Même frontière que le laboratoire : scope research:run et quota de 4 lancements par heure.
                if (!security.hasScope(principal, 'research:run')) throw Object.assign(new Error('Scope research:run requis pour lancer une expérience.'), { statusCode: 403 });
                const rl = security.checkRateLimit(`research:${principal.id}`, { maxRequests: 4, windowMs: 60 * 60 * 1000 });
                if (!rl.allowed) throw Object.assign(new Error('Limite de recherches atteinte : 4 lancements par heure.'), { statusCode: 429 });
                const result = ctx.research.run({
                  ticker: payload.ticker, horizon: payload.horizon, candidateLimit: payload.candidate_limit, costsBps: payload.costs_bps,
                  seed: 20261203, windows: payload.windows, hypothesis: payload.hypothesis, allowUnverified: false,
                  actor: principal.actor, production: config.appEnv === 'production',
                });
                return { experiment_id: result.experiment_id, decision: result.decision, candidates_generated: result.candidates_generated, ticker: result.ticker };
              },
            };
            const outcome = await decideAction(db, principal.id, actionId, decision, { actor: principal.actor, executors });
            security.audit({ actor: principal.actor, action: `assistant_action_${decision}`, resource: actionId, details: { status: outcome.status } });
            return sendJson(res, 200, { action: outcome });
          }
          return sendJson(res, 404, { error: 'Route de l’assistant inconnue.' });
        }

        // ---- Alertes de marché : règles et déclenchements propres à chaque clé (src/engine/alerts.js) ----
        if (pathname.startsWith('/api/v1/alerts/')) {
          // Lecture : clé ou session avec read:data ; en démonstration locale explicite, propriétaire « local-demo ».
          const owner = () => {
            const principal = security.authenticateRequest(req);
            if (principal) {
              if (!security.hasScope(principal, 'read:data')) { sendJson(res, 403, { error: 'Scope read:data requis.' }); return null; }
              return principal;
            }
            if (!requireAuth()) return { id: 'local-demo', actor: 'local-demo', scopes: [], via: 'demo' };
            sendJson(res, 401, { error: 'Authentification requise : les alertes sont propres à chaque clé.' });
            return null;
          };
          const readObject = async () => {
            const body = await readJsonBody(req, 4096);
            if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Objet JSON attendu.'), { statusCode: 400 });
            return body;
          };
          if (method === 'GET' && pathname === '/api/v1/alerts/rules') {
            const principal = owner();
            if (!principal) return undefined;
            return sendJson(res, 200, { rules: listAlertRules(db, principal.id) });
          }
          if (method === 'GET' && pathname === '/api/v1/alerts/events') {
            const principal = owner();
            if (!principal) return undefined;
            const keys = [...urlObj.searchParams.keys()];
            if (keys.some((k) => !['unread', 'limit', 'offset', 'format'].includes(k)) || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Paramètres inconnus ou répétés.' });
            const format = tabularFormat(urlObj);
            if (!format) return sendJson(res, 400, { error: 'format : json, csv ou excel.' });
            const unread = urlObj.searchParams.get('unread');
            if (unread !== null && !['0', '1'].includes(unread)) return sendJson(res, 400, { error: 'unread : 0 ou 1.' });
            const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
            const events = listAlertEvents(db, principal.id, { unreadOnly: unread === '1', limit, offset });
            if (format !== 'json') return sendCsv(res, events.data, { format, filenameParts: ['alertes'] });
            return sendJson(res, 200, events);
          }
          if (method === 'POST' && pathname === '/api/v1/alerts/rules') {
            const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
            if (!principal) return undefined;
            const input = await readObject();
            // Santé des jobs : informations d'exploitation, réservées à l'administration des jobs.
            if (input?.kind === 'job_health' && !security.hasScope(principal, 'admin:jobs')) {
              return sendJson(res, 403, { error: 'Scope admin:jobs requis pour une alerte de santé des jobs.' });
            }
            const rule = createAlertRule(db, principal.id, input);
            security.audit({ actor: principal.actor, action: 'alert_rule_create', resource: rule.id, details: { kind: rule.kind, ticker: rule.ticker } });
            return sendJson(res, 201, { rule });
          }
          const ruleAction = pathname.match(/^\/api\/v1\/alerts\/rules\/(alr_[a-f0-9]{16})\/(active|delete)$/);
          if (method === 'POST' && ruleAction) {
            const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
            if (!principal) return undefined;
            const [, id, action] = ruleAction;
            const result = action === 'delete'
              ? updateAlertRule(db, principal.id, id, { remove: true })
              : updateAlertRule(db, principal.id, id, { active: (await readObject()).active });
            security.audit({ actor: principal.actor, action: action === 'delete' ? 'alert_rule_delete' : 'alert_rule_update', resource: id });
            return sendJson(res, 200, action === 'delete' ? result : { rule: result });
          }
          if (method === 'POST' && pathname === '/api/v1/alerts/events/read') {
            const principal = authorizeWrite(req, res, 'write:analyses');
            if (!principal) return undefined;
            const body = await readObject();
            const result = markAlertEventsRead(db, principal.id, { ids: body.ids ?? null, all: body.all === true });
            security.audit({ actor: principal.actor, action: 'alert_events_read', resource: principal.id, details: { updated: result.updated, all: body.all === true } });
            return sendJson(res, 200, result);
          }
          if (method === 'POST' && pathname === '/api/v1/alerts/evaluate') {
            const principal = authorizeWrite(req, res, 'write:analyses');
            if (!principal) return undefined;
            // Quota propre à l'évaluation : ne consomme pas celui des autres écritures, et inversement.
            const rl = security.checkRateLimit(`alerts-eval:${principal.id}`, { maxRequests: 6, windowMs: 60_000 });
            if (!rl.allowed) return sendJson(res, 429, { error: 'Trop d’évaluations : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
            const report = evaluateAlerts(db, { asOf: marketDate(new Date(), config.timezone), ownerKeyId: principal.id, allowDemoOwner: !requireAuth() });
            let webhooks = null;
            if (config.enableAlertWebhooks && report.new_events?.length) {
              webhooks = await dispatchAlertWebhooks({ db, config, events: report.new_events });
            }
            const { new_events: _events, ...summary } = report;
            security.audit({ actor: principal.actor, action: 'alert_evaluate', resource: principal.id, details: { triggered: report.triggered, checked: report.checked } });
            return sendJson(res, 200, { report: { ...summary, ...(webhooks ? { webhooks } : {}) } });
          }
          if (method === 'GET' && pathname === '/api/v1/alerts/webhooks') {
            const principal = authorizeWrite(req, res, 'write:analyses');
            if (!principal) return undefined;
            return sendJson(res, 200, { webhooks: listAlertWebhooks(db, principal.id), enabled_globally: Boolean(config.enableAlertWebhooks), secrets_ready: Boolean(config.providerSecretsKey) });
          }
          if (method === 'POST' && pathname === '/api/v1/alerts/webhooks') {
            const principal = authorizeWrite(req, res, 'write:analyses');
            if (!principal) return undefined;
            const body = await readObject();
            const webhook = createAlertWebhook(db, config, { ownerId: principal.id, label: body.label, kind: body.kind || 'generic', url: body.url });
            security.audit({ actor: principal.actor, action: 'alert_webhook_create', resource: webhook.id, details: { kind: webhook.kind, fingerprint: webhook.fingerprint } });
            return sendJson(res, 201, { webhook });
          }
          const webhookAction = pathname.match(/^\/api\/v1\/alerts\/webhooks\/(wh_[a-f0-9]{16})\/(enabled|delete|test)$/);
          if (method === 'POST' && webhookAction) {
            const principal = authorizeWrite(req, res, 'write:analyses');
            if (!principal) return undefined;
            const [, whId, action] = webhookAction;
            if (action === 'test') {
              const rl = security.checkRateLimit(`wh-test:${principal.id}`, { maxRequests: 6, windowMs: 60_000 });
              if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de tests webhook : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
              const result = await testAlertWebhook(db, config, whId, principal.id);
              security.audit({ actor: principal.actor, action: 'alert_webhook_test', resource: whId, details: { status: result.status } });
              return sendJson(res, 200, { result });
            }
            if (action === 'delete') {
              const removed = deleteAlertWebhook(db, whId, principal.id);
              if (!removed) return sendJson(res, 404, { error: 'Webhook introuvable.' });
              security.audit({ actor: principal.actor, action: 'alert_webhook_delete', resource: whId });
              return sendJson(res, 200, { deleted: true, id: whId });
            }
            const body = await readObject();
            if (typeof body.enabled !== 'boolean') return sendJson(res, 400, { error: 'Champ enabled booléen requis.' });
            const updated = setAlertWebhookEnabled(db, whId, principal.id, body.enabled);
            if (!updated) return sendJson(res, 404, { error: 'Webhook introuvable.' });
            security.audit({ actor: principal.actor, action: body.enabled ? 'alert_webhook_enable' : 'alert_webhook_disable', resource: whId });
            return sendJson(res, 200, { id: whId, enabled: body.enabled });
          }
          return sendJson(res, 404, { error: 'Route d’alerte inconnue.' });
        }

        // ---- Qualité et provenance des données locales (comptes seulement, lecture publique comme l'aperçu) ----
        if (method === 'GET' && pathname === '/api/v1/macro') {
          if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
          return sendJson(res, 200, buildMacroSnapshot(db));
        }
        if (method === 'GET' && pathname === '/api/v1/macro/features') {
          if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
          return sendJson(res, 200, buildMacroFeatures(db));
        }
        if (method === 'GET' && pathname === '/api/v1/data/providers/health') {
          if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
          return sendJson(res, 200, buildProviderHealthSummary({
            db,
            providers: ctx.providers,
            ingestion: ctx.ingestion,
            usage: getProviderUsageSummary(db),
            cacheStats: getCacheStats(db),
          }));
        }
        // ---- Usage LLM (journal migration 031 : aucun prompt ni secret, agrégats seulement) ----
        if (method === 'GET' && pathname === '/api/v1/ai/usage') {
          const keys = [...urlObj.searchParams.keys()];
          if (keys.some((k) => k !== 'period') || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Paramètres inconnus ou répétés.' });
          const period = urlObj.searchParams.get('period') || 'today';
          if (!LLM_USAGE_PERIODS.includes(period)) return sendJson(res, 400, { error: `Période invalide : attendu ${LLM_USAGE_PERIODS.join(', ')}.` });
          return sendJson(res, 200, summarizeLlmUsage(db, { period }));
        }
        if (method === 'GET' && pathname === '/api/v1/data/consensus') {
          const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
          if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          const { limit } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          return sendJson(res, 200, { consensus: listQuoteConsensus(db, { ticker, limit }) });
        }
        if (method === 'GET' && pathname === '/api/v1/data/observations') {
          const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
          const providerId = urlObj.searchParams.get('provider')?.trim().toLowerCase() || null;
          if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          if (providerId && !/^[a-z0-9_-]{1,40}$/.test(providerId)) return sendJson(res, 400, { error: 'provider invalide.' });
          const { limit } = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          return sendJson(res, 200, { observations: listQuoteObservations(db, { ticker, providerId, limit }) });
        }
        if (method === 'POST' && pathname === '/api/v1/data/consensus/run') {
          const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
          if (!principal) return undefined;
          const body = await readJsonBody(req, 4096);
          const rawTicker = typeof body?.ticker === 'string' && body.ticker.trim() ? body.ticker.trim().toUpperCase() : null;
          if (rawTicker && !/^[A-Z0-9.^_-]{1,24}$/.test(rawTicker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          const targets = rawTicker
            ? [rawTicker]
            : db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker LIMIT 12').all().map((r) => r.ticker);
          const results = [];
          for (const t of targets) {
            try {
              const out = await ctx.ingestion.fetchConsensusQuote(t);
              results.push({ ticker: t, ok: true, status: out.consensus?.status || 'single_source', close: out.data?.close ?? null, spread_bps: out.consensus?.spread_bps ?? 0, providers_count: out.consensus?.providers_count ?? 1 });
            } catch {
              results.push({ ticker: t, ok: false, error: 'indisponible' });
            }
          }
          security.audit({ actor: principal.actor, action: 'quote_consensus_run', resource: rawTicker || 'watchlist', details: { tickers: targets.length } });
          return sendJson(res, 200, { results });
        }
        if (method === 'POST' && pathname === '/api/v1/data/cache/prune') {
          const principal = authorizeWrite(req, res, 'admin:jobs', { rateLimit: 5 });
          if (!principal) return undefined;
          const body = await readJsonBody(req, 4096);
          const maxAgeDays = body?.max_age_days === undefined ? 30 : Number(body.max_age_days);
          const maxEntries = body?.max_entries === undefined ? 500 : Number(body.max_entries);
          const obsMaxAgeDays = body?.obs_max_age_days === undefined ? 90 : Number(body.obs_max_age_days);
          if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0 || maxAgeDays > 365) return sendJson(res, 400, { error: 'max_age_days invalide (0–365).' });
          if (!Number.isInteger(maxEntries) || maxEntries < 10 || maxEntries > 10_000) return sendJson(res, 400, { error: 'max_entries invalide (10–10000).' });
          if (!Number.isInteger(obsMaxAgeDays) || obsMaxAgeDays < 1 || obsMaxAgeDays > 3650) return sendJson(res, 400, { error: 'obs_max_age_days invalide (1–3650).' });
          const cache = pruneHttpCache(db, { maxAgeDays, maxEntries });
          const observationsDeleted = pruneQuoteObservations(db, { maxAgeDays: obsMaxAgeDays });
          security.audit({ actor: principal.actor, action: 'data_cache_prune', resource: 'http_cache', details: { ...cache, observations_deleted: observationsDeleted } });
          return sendJson(res, 200, { cache, observations_deleted: observationsDeleted, stats: getCacheStats(db) });
        }
        if (method === 'GET' && pathname === '/api/v1/data/diagnostics') {
          const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
          if (ticker && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          return sendJson(res, 200, buildDataDiagnostics(db, { ticker }));
        }
        if (method === 'GET' && pathname === '/api/v1/data/capacity') {
          const health = buildProviderHealthSummary({ db, providers: ctx.providers, ingestion: ctx.ingestion });
          const breakers = ctx.ingestion.getSourcesHealth();
          const breakerValues = Object.values(breakers.sources || {});
          return sendJson(res, 200, {
            providers: {
              total: health.total_providers,
              zero_key: health.zero_key_count,
              free_key: health.free_key_count,
            },
            breakers: {
              total: breakerValues.length,
              open: breakerValues.filter((b) => b.state === 'OPEN').length,
              half_open: breakerValues.filter((b) => b.state === 'HALF_OPEN').length,
              closed: breakerValues.filter((b) => b.state === 'CLOSED').length,
            },
            database: getDbPerfStats(db),
            cache: health.cache,
            processing: {
              backfill_concurrency_default: ctx.config.backfillConcurrency || 4,
              quote_fetch_mode: ctx.config.quoteFetchMode || 'fallback',
              quote_outlier_bps: ctx.config.quoteOutlierBps || 200,
              quota_reserve_ratio: ctx.config.quotaReserveRatio ?? 0.2,
              bulk_chunk_size: 500,
            },
          });
        }
        if (method === 'POST' && pathname === '/api/v1/data/consensus/batch') {
          const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
          if (!principal) return undefined;
          const body = await readJsonBody(req, 16_384);
          const concurrency = body?.concurrency === undefined ? 4 : Number(body.concurrency);
          if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
            return sendJson(res, 400, { error: 'concurrency doit être un entier entre 1 et 8.' });
          }
          let targets;
          if (Array.isArray(body?.tickers) && body.tickers.length) {
            if (body.tickers.length > 50) return sendJson(res, 400, { error: 'Maximum 50 tickers par lot.' });
            targets = [...new Set(body.tickers.map((t) => String(t).trim().toUpperCase()))];
            if (targets.some((t) => !/^[A-Z0-9.^_-]{1,24}$/.test(t))) return sendJson(res, 400, { error: 'ticker invalide dans tickers.' });
          } else {
            targets = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((r) => r.ticker);
          }
          const batch = await ctx.ingestion.fetchConsensusBatch(targets, { concurrency });
          security.audit({ actor: principal.actor, action: 'quote_consensus_batch', resource: 'watchlist', details: { tickers: targets.length, concurrency } });
          return sendJson(res, 200, batch);
        }
        if (method === 'POST' && pathname === '/api/v1/data/breakers/reset') {
          const principal = authorizeWrite(req, res, 'admin:jobs', { rateLimit: 10 });
          if (!principal) return undefined;
          const body = await readJsonBody(req, 2048);
          const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : null;
          if (name && !/^[a-z0-9_]{1,48}$/.test(name)) return sendJson(res, 400, { error: 'name invalide.' });
          const reset = ctx.ingestion.resetBreakers(name);
          if (!reset) return sendJson(res, 404, { error: 'Circuit breaker inconnu.' });
          security.audit({ actor: principal.actor, action: 'data_breakers_reset', resource: name || 'all', details: { count: reset.length } });
          return sendJson(res, 200, { reset, sources: ctx.ingestion.getSourcesHealth() });
        }
        if (method === 'GET' && pathname === '/api/v1/data/quality') {
          if ([...urlObj.searchParams.keys()].length) return sendJson(res, 400, { error: 'Aucun paramètre attendu.' });
          return sendJson(res, 200, { ...summarizeDataQuality(db), sources: ctx.ingestion.getSourcesHealth() });
        }

        // ---- Export CSV/JSON des jeux de données locaux (protection contre l'injection de formule CSV) ----
        if (method === 'GET' && pathname === '/api/v1/data/export') {
          const dataset = String(urlObj.searchParams.get('dataset') || 'quotes').toLowerCase();
          const format = String(urlObj.searchParams.get('format') || 'csv').toLowerCase();
          const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
          if (ticker && !/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          if (!['csv', 'json', 'excel'].includes(format)) return sendJson(res, 400, { error: 'format doit valoir csv, excel ou json.' });
          const queries = {
            quotes: ticker
              ? ['SELECT ticker, date, open, high, low, close, volume, adj_close, source FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 5000', [ticker]]
              : ['SELECT ticker, date, open, high, low, close, volume, adj_close, source FROM quotes_daily ORDER BY date DESC, ticker ASC LIMIT 5000', []],
            dividends: ticker
              ? ['SELECT ticker, fiscal_year, label, amount, currency, announce_date, ex_date, pay_date, status, source FROM dividends WHERE ticker = ? ORDER BY ex_date DESC LIMIT 2000', [ticker]]
              : ['SELECT ticker, fiscal_year, label, amount, currency, announce_date, ex_date, pay_date, status, source FROM dividends ORDER BY ex_date DESC LIMIT 2000', []],
            earnings: ticker
              ? ['SELECT ticker, period, date_publication, revenue, revenue_est, eps, eps_est, fcf, net_debt, guidance, source FROM earnings WHERE ticker = ? ORDER BY date_publication DESC LIMIT 2000', [ticker]]
              : ['SELECT ticker, period, date_publication, revenue, revenue_est, eps, eps_est, fcf, net_debt, guidance, source FROM earnings ORDER BY date_publication DESC LIMIT 2000', []],
            macro: ['SELECT id, theme, indicator, value, unit, period, direction, severity, source FROM macro_signals ORDER BY period DESC, indicator ASC LIMIT 2000', []],
            news: ['SELECT id, date, title, source, url, sentiment, impact, regulation FROM news ORDER BY date DESC LIMIT 1000', []],
          };
          if (!queries[dataset]) return sendJson(res, 400, { error: 'dataset invalide (quotes, dividends, earnings, macro, news).' });
          const rows = db.prepare(queries[dataset][0]).all(...queries[dataset][1]);
          if (format === 'json') {
            return sendJson(res, 200, { dataset, count: rows.length, rows });
          }
          return sendCsv(res, rows, { format, filenameParts: [dataset, ticker] });
        }

        // ---- Déclarations réglementaires EU/FR (AMF BDIF MAR art. 19) ----
        if (method === 'GET' && pathname === '/api/v1/insider/amf') {
          const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
          if (ticker && !/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          const result = listRegulatoryFilings(db, { ticker, source: 'amf_bdif', limit, offset });
          return sendJson(res, 200, { ...result, pagination: pageEnvelope({ limit, offset }, result.total) });
        }

        // ---- Dividendes : calendrier et rendement glissant calculé (src/engine/dividends.js) ----
        if (method === 'GET' && (pathname === '/api/v1/dividends' || pathname === '/api/v1/dividends/yields')) {
          const isYields = pathname.endsWith('/yields');
          const allowed = isYields
            ? ['as_of', 'country', 'currency', 'ticker', 'watchlist', 'limit', 'offset', 'format']
            : ['as_of', 'from', 'to', 'ticker', 'country', 'currency', 'timing', 'watchlist', 'limit', 'offset', 'format'];
          const keys = [...urlObj.searchParams.keys()];
          if (new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Paramètres répétés interdits.' });
          const unknown = keys.filter((k) => !allowed.includes(k));
          if (unknown.length) return sendJson(res, 400, { error: `Paramètres inconnus : ${unknown.map((k) => k.slice(0, 32)).join(', ')}.` });
          const today = marketDate(new Date(), config.timezone);
          const asOf = urlObj.searchParams.get('as_of') || today;
          if (!isValidCivilDate(asOf) || asOf > today) return sendJson(res, 400, { error: 'Date de référence invalide ou future.' });
          const { limit, offset } = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          const opt = (name) => urlObj.searchParams.get(name);
          const ticker = opt('ticker') === null ? null : opt('ticker').toUpperCase();
          if (opt('watchlist') !== null && !['0', '1'].includes(opt('watchlist'))) return sendJson(res, 400, { error: 'watchlist : 0 ou 1.' });
          const common = { asOf, ticker, country: opt('country'), currency: opt('currency'), watchlistOnly: opt('watchlist') === '1', limit, offset };
          const format = tabularFormat(urlObj);
          if (!format) return sendJson(res, 400, { error: 'format : json, csv ou excel.' });
          const payload = isYields
            ? computeDividendYields(db, common)
            : listDividendEvents(db, { ...common, from: opt('from'), to: opt('to'), timing: opt('timing') });
          if (format !== 'json') return sendCsv(res, payload.data, { format, filenameParts: [isYields ? 'rendements-dividendes' : 'dividendes', ticker] });
          return sendJson(res, 200, payload);
        }
        const crossRefMatch = pathname.match(/^\/api\/v1\/cross-ref\/([^/]+)$/);
        if (method === 'GET' && crossRefMatch) {
          const days = Number(urlObj.searchParams.get('days') || 90);
          const asOf = urlObj.searchParams.get('as_of') || marketDate(new Date(), config.timezone);
          if (!isValidCivilDate(asOf) || asOf > marketDate(new Date(), config.timezone)) return sendJson(res, 400, { error: 'Date invalide ou future.' });
          try { return sendJson(res, 200, crossReference(db, decodeURIComponent(crossRefMatch[1]), { days, asOf })); }
          catch { return sendJson(res, 400, { error: 'Symbole ou fenêtre invalide.' }); }
        }

        // ---- Validation walk-forward du modèle de prévision ----
        if (method === 'GET' && pathname === '/api/v1/model/validation') {
          return sendJson(res, 200, { validation: latestValidation(db) });
        }

        // ---- Séries macro officielles (BCE, Eurostat, OCDE), hors score ----
        if (method === 'GET' && pathname === '/api/v1/macro/series') {
          return sendJson(res, 200, { data: listMacroSeries(db), meta: { note: 'Observations publiées, stockées hors score (macro_observations).' } });
        }
        const macroSeriesMatch = method === 'GET' ? pathname.match(/^\/api\/v1\/macro\/series\/([a-z0-9_]{1,64})$/) : null;
        if (macroSeriesMatch) {
          const series = MACRO_SERIES.find((s) => s.id === macroSeriesMatch[1]);
          if (!series) return sendJson(res, 404, { error: 'Série inconnue' });
          const from = urlObj.searchParams.get('from');
          if (from !== null && !isValidCivilDate(from)) return sendJson(res, 400, { error: 'Date from invalide' });
          const limitRaw = urlObj.searchParams.get('limit');
          const limit = limitRaw === null ? 5000 : Number(limitRaw);
          if (!Number.isInteger(limit) || limit < 1 || limit > 20000) return sendJson(res, 400, { error: 'limit : entier entre 1 et 20000' });
          return sendJson(res, 200, {
            series: { id: series.id, provider: series.provider, label: series.label, unit: series.unit, frequency: series.frequency, licence: series.licence },
            data: macroSeriesHistory(db, series.id, { from, limit }),
          });
        }

        // ---- Information réglementée AMF (Info-financière) ----
        if (method === 'GET' && pathname === '/api/v1/regulatory-publications') {
          const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const ticker = urlObj.searchParams.get('ticker');
          if (ticker !== null && !/^[A-Z0-9.\-]{1,20}$/i.test(ticker)) return sendJson(res, 400, { error: 'Symbole invalide' });
          return sendJson(res, 200, listRegulatoryPublications(db, { ticker: ticker ? ticker.toUpperCase() : null, limit, offset }));
        }

        // ---- Insider transactions ----
        if (method === 'GET' && pathname === '/api/v1/insider') {
          const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const ticker = urlObj.searchParams.get('ticker');
          const ownerCik = urlObj.searchParams.get('owner_cik');
          const code = urlObj.searchParams.get('transaction_code');
          const fromDate = urlObj.searchParams.get('from_date');
          const toDate = urlObj.searchParams.get('to_date');
          if ((fromDate && !isValidCivilDate(fromDate)) || (toDate && !isValidCivilDate(toDate)) || (fromDate && toDate && fromDate > toDate)) {
            return sendJson(res, 400, { error: 'Intervalle de dates invalide' });
          }
          const minValue = urlObj.searchParams.get('min_value');
          if (minValue !== null && (!Number.isFinite(Number(minValue)) || Number(minValue) < 0)) {
            return sendJson(res, 400, { error: 'min_value invalide' });
          }
          const exclude10b5 = urlObj.searchParams.get('exclude_10b5') === 'true';

          let query = 'SELECT * FROM insider_transactions WHERE 1=1';
          const params = [];

          if (ticker) { query += ' AND ticker = ?'; params.push(ticker.toUpperCase()); }
          if (ownerCik) { query += ' AND reporting_owner_cik = ?'; params.push(ownerCik); }
          if (code) { query += ' AND transaction_code = ?'; params.push(code); }
          if (fromDate) { query += ' AND transaction_date >= ?'; params.push(fromDate); }
          if (toDate) { query += ' AND transaction_date <= ?'; params.push(toDate); }
          if (minValue) { query += ' AND total_value >= ?'; params.push(Number(minValue)); }
          if (exclude10b5) { query += ' AND is_10b5_plan = 0'; }

          query += ' ORDER BY transaction_date DESC LIMIT ? OFFSET ?';
          params.push(limit, offset);

          const data = db.prepare(query).all(...params);
          const countQuery = query.replace(/ ORDER BY [\s\S]*$/, '');
          const total = db.prepare(`SELECT COUNT(*) as count FROM (${countQuery})`).get(...params.slice(0, -2))?.count || 0;
          return sendJson(res, 200, { data, meta: { total, limit, offset } });
        }

        const insiderTickerMatch = pathname.match(/^\/api\/v1\/insider\/ticker\/([^/]+)$/);
        if (method === 'GET' && insiderTickerMatch) {
          const ticker = decodeURIComponent(insiderTickerMatch[1]).toUpperCase();
          const { limit } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const data = db.prepare('SELECT * FROM insider_transactions WHERE ticker = ? ORDER BY transaction_date DESC LIMIT ?').all(ticker, limit);
          return sendJson(res, 200, { data, ticker });
        }

        const insiderOwnerMatch = pathname.match(/^\/api\/v1\/insider\/owner\/([^/]+)$/);
        if (method === 'GET' && insiderOwnerMatch) {
          const ownerCik = decodeURIComponent(insiderOwnerMatch[1]);
          const { limit } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const data = db.prepare('SELECT * FROM insider_transactions WHERE reporting_owner_cik = ? ORDER BY transaction_date DESC LIMIT ?').all(ownerCik, limit);
          return sendJson(res, 200, { data, owner_cik: ownerCik });
        }
        // ---- Weekly reports ----
        if (method === 'GET' && pathname === '/api/v1/reports') {
          const pg = parsePagination(urlObj, { defaultLimit: 52, maxLimit: 200 });
          const total = countRows(db, 'SELECT COUNT(*) AS c FROM weekly_reports');
          const reports = db.prepare('SELECT * FROM weekly_reports ORDER BY week_iso DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
          return sendJson(res, 200, { reports, pagination: pageEnvelope(pg, total) });
        }
        const repMdMatch = pathname.match(/^\/api\/v1\/reports\/([^/]+)\/markdown$/);
        if (method === 'GET' && repMdMatch) {
          const weekIso = decodeURIComponent(repMdMatch[1]);
          const row = db.prepare('SELECT markdown FROM weekly_reports WHERE week_iso = ?').get(weekIso);
          if (!row) return sendJson(res, 404, { error: 'Rapport introuvable' });
          return sendText(res, 200, row.markdown, 'text/markdown; charset=utf-8', {
            'Content-Disposition': `attachment; filename="RAPPORT--${weekIso}.md"`,
          });
        }
        if (method === 'POST' && pathname === '/api/v1/reports/generate') {
          const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
          if (!principal) return undefined;
          const body = await readJsonBody(req);
          const rep = await generateWeeklyReport(db, ctx.vault, { weekIso: body.week_iso || null, sourcesHealth: ctx.ingestion.getSourcesHealth(), timezone: config.timezone });
          security.audit({ actor: principal.actor, action: 'generate_report', resource: rep.week_iso || body.week_iso || 'current', details: { valid: rep.validation.valid } });
          return sendJson(res, rep.validation.valid ? 201 : 422, rep);
        }

        // ---- Journal (notes d'analyse publiées) ----
        if (method === 'GET' && pathname === '/api/v1/journal') {
          const pg = parsePagination(urlObj, { defaultLimit: 20, maxLimit: 100 });
          const total = countRows(db, 'SELECT COUNT(*) AS c FROM journal_posts');
          const posts = db.prepare('SELECT id, slug, title, excerpt, tags_json, published_at, source FROM journal_posts ORDER BY published_at DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset).map((p) => ({
            ...p,
            tags: JSON.parse(p.tags_json || '[]'),
            tags_json: undefined,
          }));
          return sendJson(res, 200, { posts, pagination: pageEnvelope(pg, total) });
        }
        const journalMatch = pathname.match(/^\/api\/v1\/journal\/([^/]+)$/);
        if (method === 'GET' && journalMatch) {
          const slug = decodeURIComponent(journalMatch[1]);
          const post = db.prepare('SELECT * FROM journal_posts WHERE slug = ?').get(slug);
          if (!post) return sendJson(res, 404, { error: `Article introuvable : ${slug}` });
          return sendJson(res, 200, { post: { ...post, tags: JSON.parse(post.tags_json || '[]') } });
        }
        if (method === 'POST' && pathname === '/api/v1/journal') {
          const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
          if (!principal) return undefined;
          const body = await readJsonBody(req);
          const title = String(body.title || '').trim();
          const markdown = String(body.body_md || '').trim();
          if (title.length < 5 || title.length > 200) return sendJson(res, 400, { error: 'title requis (5 à 200 caractères).' });
          if (markdown.length < 80) return sendJson(res, 400, { error: 'body_md requis (au moins 80 caractères).' });
          if (markdown.length > 200_000) return sendJson(res, 400, { error: 'body_md trop volumineux (200 000 caractères max).' });
          const slug = body.slug ? String(body.slug).trim().toLowerCase() : slugify(title);
          if (!SLUG_RE.test(slug) || slug.length > 80) return sendJson(res, 400, { error: 'slug invalide (minuscules, chiffres et tirets uniquement).' });
          const existing = db.prepare('SELECT id, created FROM journal_posts WHERE slug = ?').get(slug);
          const now = new Date().toISOString();
          const excerpt = String(body.excerpt || '').trim().slice(0, 400) || plainExcerpt(markdown);
          const tags = normalizeTags(body.tags);
          const publishedAt = body.published_at ? String(body.published_at).slice(0, 30) : now;
          const id = existing?.id || `post_${crypto.randomBytes(6).toString('hex')}`;
          db.prepare(`
            INSERT INTO journal_posts (id, slug, title, excerpt, body_md, tags_json, published_at, source, schema_version, created, updated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              title=excluded.title, excerpt=excluded.excerpt, body_md=excluded.body_md, tags_json=excluded.tags_json,
              published_at=excluded.published_at, source=excluded.source, updated=excluded.updated
          `).run(id, slug, title, excerpt, markdown, JSON.stringify(tags), publishedAt, `api:${principal.actor}`, existing?.created || now, now);

          // Mémoire durable : la note est aussi écrite dans le vault (idempotent, bloc HUMAN préservé)
          let vaultResult = null;
          try {
            vaultResult = await ctx.vault.upsertNote({
              id: `post_${slug}`,
              type: 'journal',
              ticker: null,
              filename: `POST--${slug}.md`,
              autoBody: markdown,
              status: 'published',
              tags,
              source: { name: 'Méridien Journal', url: `/journal/${slug}`, retrieved_at: now },
            });
          } catch (err) {
            vaultResult = { queued: false, error: 'Écriture du vault indisponible.' };
          }
          security.audit({ actor: principal.actor, action: existing ? 'journal_update' : 'journal_create', resource: slug, details: { vault_queued: Boolean(vaultResult?.queued) } });
          return sendJson(res, existing ? 200 : 201, {
            post: { id, slug, title, excerpt, tags, published_at: publishedAt, source: `api:${principal.actor}` },
            vault: vaultResult,
          });
        }

        // ---- Access requests (§8.1 — honeypot + rate-limit 5 / 10 min / IP) ----
        if (method === 'POST' && pathname === '/api/v1/access-requests') {
          const rl = security.checkRateLimit(`access:${ip}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
          if (!rl.allowed) {
            return sendJson(res, 429, { error: 'Trop de tentatives. Réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
          }
          const body = await readJsonBody(req);
          if (body._company && String(body._company).trim() !== '') {
            return sendJson(res, 400, { error: 'Requête rejetée (anti-spam).' });
          }
          if (!body.prenom || !body.nom || !body.email || !body.profil || !body.objectif || !body.rgpd) {
            return sendJson(res, 400, { error: 'Champs obligatoires manquants ou consentement RGPD non coché.' });
          }
          if (!EMAIL_RE.test(String(body.email).trim())) {
            return sendJson(res, 400, { error: 'Adresse e-mail invalide.' });
          }
          const ref = insertAccessRequest(ctx, { ...body, email: String(body.email).trim() });
          security.audit({ actor: `ip:${ip}`, action: 'access_request', resource: ref });
          return sendJson(res, 201, { reference: ref, status: 'pending' });
        }

        // ---- Administration (scope admin:jobs) ----
        if (method === 'GET' && pathname === '/api/v1/admin/access-requests') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const pg = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const status = urlObj.searchParams.get('status') || 'pending';
          if (!['pending', 'approved', 'rejected', 'all'].includes(status)) return sendJson(res, 400, { error: 'status invalide (pending, approved, rejected, all).' });
          const clause = status === 'all' ? '' : 'WHERE status = ?';
          const params = status === 'all' ? [] : [status];
          const total = countRows(db, `SELECT COUNT(*) AS c FROM access_requests ${clause}`, ...params);
          const requests = db.prepare(`SELECT * FROM access_requests ${clause} ORDER BY created DESC LIMIT ? OFFSET ?`).all(...params, pg.limit, pg.offset);
          return sendJson(res, 200, { requests, pagination: pageEnvelope(pg, total) });
        }
        const approveMatch = pathname.match(/^\/api\/v1\/admin\/access-requests\/([^/]+)\/(approve|reject)$/);
        if (method === 'POST' && approveMatch) {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const reference = decodeURIComponent(approveMatch[1]);
          const decision = approveMatch[2];
          const body = await readJsonBody(req);
          const row = db.prepare('SELECT * FROM access_requests WHERE reference = ?').get(reference);
          if (!row) return sendJson(res, 404, { error: `Demande introuvable : ${reference}` });
          if (row.status !== 'pending') return sendJson(res, 409, { error: `Demande déjà traitée (${row.status}).` });
          const now = new Date().toISOString();
          const note = body.note ? String(body.note).slice(0, 400) : null;

          if (decision === 'reject') {
            db.prepare('UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?, decision_note = ? WHERE reference = ?')
              .run('rejected', now, principal.actor, note, reference);
            security.audit({ actor: principal.actor, action: 'access_request_reject', resource: reference, details: { note } });
            return sendJson(res, 200, { reference, status: 'rejected', decided_at: now });
          }

          const scopes = body.scopes === undefined ? DEFAULT_GRANTED_SCOPES : body.scopes;
          // Une demande d'accès publique n'obtient jamais de scope administratif (admin:jobs, admin:owner).
          if (!Array.isArray(scopes) || scopes.some((s) => !VALID_SCOPES.includes(s)) || isPrivileged(scopes)) {
            return sendJson(res, 400, { error: `Scopes invalides : ${VALID_SCOPES.filter((s) => !PRIVILEGED_SCOPES.includes(s)).join(', ')} uniquement.` });
          }
          const created = security.createApiKey({ name: `Accès ${row.prenom} ${row.nom} (${reference})`.slice(0, 120), scopes }, { actor: principal });
          db.prepare('UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?, decision_note = ?, api_key_id = ? WHERE reference = ?')
            .run('approved', now, principal.actor, note, created.id, reference);
          security.audit({ actor: principal.actor, action: 'access_request_approve', resource: reference, details: { api_key_id: created.id, scopes: created.scopes } });
          // La clé en clair n'est renvoyée qu'une seule fois : elle n'est stockée que hachée (SHA-256)
          return sendJson(res, 200, {
            reference,
            status: 'approved',
            decided_at: now,
            api_key: { id: created.id, name: created.name, key: created.key, scopes: created.scopes },
            delivery: 'one_time',
          });
        }

        if (method === 'GET' && pathname === '/api/v1/admin/api-keys') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          return sendJson(res, 200, { api_keys: security.listApiKeys() });
        }
        if (method === 'POST' && pathname === '/api/v1/admin/api-keys') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const body = (await readJsonBody(req, 4096)) ?? {};
          if (typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
          let created;
          try {
            created = security.createApiKey({ name: body.name, scopes: body.scopes, role: body.role }, { actor: principal });
          } catch (err) {
            if (err.statusCode === 403) security.audit({ actor: principal.actor, action: 'api_key_create_denied', resource: 'api_keys', details: { role: typeof body.role === 'string' ? body.role.slice(0, 20) : null } });
            throw err;
          }
          security.audit({ actor: principal.actor, action: 'api_key_create', resource: created.id, details: { role: created.role, scopes: created.scopes } });
          return sendJson(res, 201, { api_key: created, delivery: 'one_time' });
        }
        const revokeMatch = pathname.match(/^\/api\/v1\/admin\/api-keys\/([^/]+)\/revoke$/);
        if (method === 'POST' && revokeMatch) {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const id = decodeURIComponent(revokeMatch[1]);
          if (id === principal.id) return sendJson(res, 400, { error: 'Impossible de révoquer la clé utilisée pour cette requête.' });
          const revoked = security.revokeApiKey(id, { actor: principal });
          if (!revoked) return sendJson(res, 404, { error: `Clé introuvable ou déjà révoquée : ${id}` });
          security.audit({ actor: principal.actor, action: 'api_key_revoke', resource: id });
          return sendJson(res, 200, { id, active: false });
        }
        const roleMatch = pathname.match(/^\/api\/v1\/admin\/api-keys\/([^/]+)\/role$/);
        if (method === 'POST' && roleMatch) {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const id = decodeURIComponent(roleMatch[1]);
          const body = (await readJsonBody(req, 1024)) ?? {};
          if (typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
          if (id === principal.id) return sendJson(res, 400, { error: 'Impossible de modifier le rôle de la clé utilisée pour cette requête.' });
          let updated;
          try {
            updated = security.setApiKeyRole(id, body.role, { actor: principal });
          } catch (err) {
            if (err.statusCode === 403 || err.statusCode === 409) security.audit({ actor: principal.actor, action: 'api_key_role_change_denied', resource: id, details: { status: err.statusCode, role: typeof body.role === 'string' ? body.role.slice(0, 20) : null } });
            throw err;
          }
          security.audit({ actor: principal.actor, action: 'api_key_role_change', resource: id, details: { role: updated.role, scopes: updated.scopes } });
          return sendJson(res, 200, { api_key: updated });
        }
        if (method === 'GET' && pathname === '/api/v1/admin/permissions') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          return sendJson(res, 200, {
            roles: Object.entries(ROLES).map(([id, role]) => ({ id, label: role.label, description: role.description, scopes: role.scopes })),
            scopes: Object.entries(SCOPE_DESCRIPTIONS).map(([id, description]) => ({ id, description })),
            matrix: PERMISSION_MATRIX,
            notes: [
              'Les scopes sont contrôlés côté serveur sur chaque route ; masquer un bouton n’est pas une frontière.',
              'admin:jobs couvre tous les scopes métier ; seul admin:owner permet de gérer les clés administrateur.',
              'Le rôle est un libellé d’administration ; une clé « custom » porte une combinaison libre de scopes.',
            ],
          });
        }

        // Registre fournisseurs et coffre de clés (migration 015). Le secret n'est jamais renvoyé ni journalisé.
        if (method === 'GET' && pathname === '/api/v1/admin/providers') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          return sendJson(res, 200, { providers: ctx.providers.list(), storage: ctx.providers.storageStatus(), usage: getProviderUsageSummary(db) });
        }
        if (method === 'GET' && pathname === '/api/v1/admin/providers/usage') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          return sendJson(res, 200, { usage: getProviderUsageSummary(db) });
        }
        if (method === 'POST' && pathname === '/api/v1/admin/backfill') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const rl = security.checkRateLimit(`admin-backfill:${principal.id}`, { maxRequests: 2, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de lancements de backfill : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
          const body = await readJsonBody(req, 8192);
          if (body && (typeof body !== 'object' || Array.isArray(body))) return sendJson(res, 400, { error: 'Objet JSON attendu.' });
          const sections = Array.isArray(body?.sections) ? body.sections.filter((s) => BACKFILL_SECTIONS.includes(s)) : BACKFILL_SECTIONS;
          const tickers = Array.isArray(body?.tickers) ? body.tickers.filter((t) => typeof t === 'string' && /^[A-Za-z0-9.^_-]{1,32}$/.test(t.trim())) : null;
          const range = ['1mo', '3mo', '6mo', '1y', '2y', '5y', 'max'].includes(body?.range) ? body.range : '5y';
          const report = await runLiveBackfill({
            db,
            ingestion: ctx.ingestion,
            config,
            tickers,
            sections,
            range,
            incremental: body?.incremental === true,
            dryRun: body?.dry_run === true,
            logger: ctx.logger,
          });
          security.audit({ actor: principal.actor, action: 'admin_backfill', resource: 'backfill', details: { status: report.status, written: report.totals?.written || 0, errors: report.totals?.errors || 0 } });
          return sendJson(res, 200, report);
        }
        const providerAction = pathname.match(/^\/api\/v1\/admin\/providers\/([a-z0-9_]{1,64})\/(credential|credential\/revoke|enabled|test)$/);
        if (method === 'POST' && providerAction) {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const [, providerId, action] = providerAction;
          try {
            const readObject = async (max) => {
              const body = await readJsonBody(req, max);
              if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Objet JSON attendu.'), { statusCode: 400 });
              return body;
            };
            if (action === 'credential') {
              const body = await readObject(4096);
              let result;
              try {
                result = ctx.providers.setCredential(providerId, body.secret, principal.actor);
              } catch (err) {
                // Tentative refusée tracée sans aucune donnée soumise (ni secret, ni longueur).
                security.audit({ actor: principal.actor, action: 'provider_credential_rejected', resource: providerId, details: { status: err.statusCode || 500, code: err.code || null } });
                throw err;
              }
              // Audit : empreinte et identifiants uniquement, jamais la valeur.
              security.audit({ actor: principal.actor, action: 'provider_credential_set', resource: providerId,
                details: { credential_id: result.provider.credential.id, fingerprint: result.provider.credential.fingerprint, replaced: result.replaced } });
              return sendJson(res, 201, { provider: result.provider, replaced: result.replaced, delivery: 'write_only' });
            }
            if (action === 'credential/revoke') {
              const before = ctx.providers.describe(providerId).credential;
              const provider = ctx.providers.revokeCredential(providerId, principal.actor);
              security.audit({ actor: principal.actor, action: 'provider_credential_revoke', resource: providerId, details: { credential_id: before.id } });
              return sendJson(res, 200, { provider });
            }
            if (action === 'enabled') {
              const body = await readObject(1024);
              const provider = ctx.providers.setEnabled(providerId, body.enabled, principal.actor);
              security.audit({ actor: principal.actor, action: body.enabled ? 'provider_enable' : 'provider_disable', resource: providerId });
              return sendJson(res, 200, { provider });
            }
            const rl = security.checkRateLimit(`provider-test:${principal.id}`, { maxRequests: 6, windowMs: 60_000 });
            if (!rl.allowed) return sendJson(res, 429, { error: 'Trop de tests fournisseurs : réessayez plus tard.' }, { 'Retry-After': String(rl.retryAfterSec) });
            const result = await ctx.providers.test(providerId);
            security.audit({ actor: principal.actor, action: 'provider_test', resource: providerId, details: { status: result.status, http_status: result.http_status } });
            return sendJson(res, 200, { result, provider: ctx.providers.describe(providerId) });
          } catch (err) {
            // 503 explicite (clé maîtresse absente) : message d'exploitation sûr, sans détail interne.
            if (err.code === 'secrets_storage_unavailable') return sendJson(res, 503, { error: err.message, code: err.code });
            throw err;
          }
        }

        if (method === 'GET' && pathname === '/api/v1/admin/insider/queue') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const keys = [...urlObj.searchParams.keys()];
          if (new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Filtres SEC répétés interdits.' });
          return sendJson(res, 200, listSecQueue(db, Object.fromEntries(urlObj.searchParams)));
        }

        if (method === 'POST' && pathname === '/api/v1/admin/insider/queue/retry') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const body = await readJsonBody(req, 4096);
          return sendJson(res, 200, retrySecQueueEntry(db, body, principal.actor));
        }

        if (method === 'GET' && pathname === '/api/v1/admin/insider/observations') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const keys = [...urlObj.searchParams.keys()];
          if (new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Filtres SEC répétés interdits.' });
          return sendJson(res, 200, getSecDiagnostics(db, Object.fromEntries(urlObj.searchParams)));
        }

        if (method === 'GET' && pathname === '/api/v1/admin/audit') {
          const principal = authorizeAdmin(req, res, 'read:audit');
          if (!principal) return undefined;
          const pg = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 500 });
          const total = countRows(db, 'SELECT COUNT(*) AS c FROM audit_log');
          const entries = db.prepare('SELECT * FROM audit_log ORDER BY ts DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
          return sendJson(res, 200, { entries, pagination: pageEnvelope(pg, total) });
        }

        if (method === 'GET' && pathname === '/api/v1/admin/research/experiments') {
          const principal = authorizeAdmin(req, res, 'research:run');
          if (!principal) return undefined;
          const pg = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
          const ticker = urlObj.searchParams.get('ticker');
          const status = urlObj.searchParams.get('status');
          if (ticker && !/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'ticker invalide.' });
          if (status && !['queued', 'running', 'completed', 'failed'].includes(status)) return sendJson(res, 400, { error: 'status invalide.' });
          return sendJson(res, 200, ctx.research.listExperiments({ limit: pg.limit, offset: pg.offset, ticker, status }));
        }

        const researchExperimentPrefix = '/api/v1/admin/research/experiments/';
        if (method === 'GET' && pathname.startsWith(researchExperimentPrefix) && pathname.length > researchExperimentPrefix.length) {
          const principal = authorizeAdmin(req, res, 'research:run');
          if (!principal) return undefined;
          const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          const rawExperimentId = pathname.slice(researchExperimentPrefix.length);
          if (rawExperimentId.includes('/')) return sendJson(res, 404, { error: 'Expérience introuvable.' });
          const detail = ctx.research.getExperiment(decodeURIComponent(rawExperimentId), {
            candidateLimit: pg.limit, candidateOffset: pg.offset,
          });
          if (!detail) return sendJson(res, 404, { error: 'Expérience introuvable.' });
          return sendJson(res, 200, detail);
        }

        if (method === 'GET' && pathname === '/api/v1/admin/research/features') {
          const principal = authorizeAdmin(req, res, 'research:run');
          if (!principal) return undefined;
          const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
          return sendJson(res, 200, ctx.research.listFeatures({ limit: pg.limit, offset: pg.offset }));
        }

        if (method === 'POST' && pathname === '/api/v1/admin/research/run') {
          const principal = authorizeAdmin(req, res, 'research:run');
          if (!principal) return undefined;
          const rl = security.checkRateLimit(`research:${principal.id}`, { maxRequests: 4, windowMs: 60 * 60 * 1000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Limite de recherches atteinte : 4 lancements par heure.' }, { 'Retry-After': String(rl.retryAfterSec) });
          const body = await readJsonBody(req, 32 * 1024);
          if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Objet JSON requis.' });
          if (typeof body.ticker !== 'string' || !/^[A-Za-z0-9.^_-]{1,32}$/.test(body.ticker.trim())) return sendJson(res, 400, { error: 'ticker requis et invalide.' });
          const horizon = body.horizon === undefined ? 5 : Number(body.horizon);
          const candidateLimit = body.candidate_limit === undefined ? 128 : Number(body.candidate_limit);
          const costsBps = body.costs_bps === undefined ? 10 : Number(body.costs_bps);
          const seed = body.seed === undefined ? 20261203 : Number(body.seed);
          if (!Number.isInteger(horizon) || horizon < 1 || horizon > 252 || !Number.isInteger(candidateLimit) || candidateLimit < 1 || candidateLimit > 250 ||
              !Number.isFinite(costsBps) || costsBps < 0 || costsBps > 500 || !Number.isInteger(seed)) {
            return sendJson(res, 400, { error: 'Paramètres invalides : horizon 1–252, candidate_limit 1–250, costs_bps 0–500 et seed entier.' });
          }
          if (body.as_of !== undefined) {
            if (typeof body.as_of !== 'string' || body.as_of.length !== 10 || body.as_of[4] !== '-' || body.as_of[7] !== '-') return sendJson(res, 400, { error: 'as_of doit être au format YYYY-MM-DD.' });
            const parsedAsOf = new Date(`${body.as_of}T00:00:00Z`);
            if (!Number.isFinite(parsedAsOf.getTime()) || parsedAsOf.toISOString().slice(0, 10) !== body.as_of) return sendJson(res, 400, { error: 'as_of doit être une date civile valide.' });
          }
          if (body.allow_unverified !== undefined && typeof body.allow_unverified !== 'boolean') return sendJson(res, 400, { error: 'allow_unverified doit être booléen.' });
          if (body.include_point_in_time_events !== undefined && typeof body.include_point_in_time_events !== 'boolean') return sendJson(res, 400, { error: 'include_point_in_time_events doit être booléen.' });
          if (config.appEnv === 'production' && body.allow_unverified === true) return sendJson(res, 400, { error: 'Les données non attestées ne sont pas autorisées en production.' });
          if (body.windows !== undefined && (!Array.isArray(body.windows) || body.windows.length > 10 || body.windows.some((window) => !Number.isInteger(window) || window < 2 || window > 2520))) {
            return sendJson(res, 400, { error: 'windows doit contenir au plus 10 entiers compris entre 2 et 2520.' });
          }
          if (body.hypothesis !== undefined && (typeof body.hypothesis !== 'string' || body.hypothesis.length > 500)) return sendJson(res, 400, { error: 'hypothesis doit être une chaîne de 500 caractères maximum.' });
          const result = ctx.research.run({
            ticker: body.ticker,
            horizon,
            candidateLimit,
            costsBps,
            seed,
            asOf: body.as_of,
            allowUnverified: body.allow_unverified === true,
            includePointInTimeEvents: body.include_point_in_time_events === true,
            windows: body.windows,
            hypothesis: body.hypothesis,
            actor: principal.actor,
            production: config.appEnv === 'production',
          });
          security.audit({ actor: principal.actor, action: 'quant_research_run', resource: result.experiment_id, details: {
            ticker: result.ticker, decision: result.decision, candidates: result.candidates_generated, dataset_version: result.dataset_version,
          } });
          const detail = ctx.research.getExperiment(result.experiment_id, { candidateLimit: 20, candidateOffset: 0 });
          return sendJson(res, 201, {
            experiment: detail?.experiment,
            candidates: detail?.candidates || [],
            candidate_pagination: detail?.candidate_pagination || null,
            search: result.search,
            statistical_protection: result.statistical_protection,
            pbo: result.pbo,
            benchmarks: result.benchmarks,
            verification: result.verification,
            compute_cost_ms: result.compute_cost_ms,
          });
        }

        if (method === 'GET' && pathname === '/api/v1/admin/jobs') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const locks = db.prepare('SELECT * FROM job_locks ORDER BY job ASC').all();
          const runs = db.prepare('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 100').all().map((r) => ({
            ...r,
            details: (() => { try { return JSON.parse(r.details_json || '{}'); } catch { return {}; } })(),
          }));
          return sendJson(res, 200, { specs: ctx.scheduler.specs, status: ctx.scheduler.getJobsStatus(), next_runs: ctx.scheduler.nextRuns, locks, runs });
        }

        if (method === 'POST' && pathname === '/api/v1/admin/vault/replay-queue') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const out = await ctx.vault.replayQueue();
          security.audit({ actor: principal.actor, action: 'vault_replay_queue', resource: 'vault_queue', details: out });
          return sendJson(res, 200, out);
        }
        if (method === 'POST' && pathname === '/api/v1/admin/vault/integrity') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const out = await ctx.vault.integrityCheck();
          security.audit({ actor: principal.actor, action: 'vault_integrity_check', resource: 'vault', details: { ok: out.ok } });
          return sendJson(res, 200, out);
        }
        if (method === 'POST' && pathname === '/api/v1/admin/vault/snapshot') {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const out = await ctx.vault.createSnapshot();
          security.audit({ actor: principal.actor, action: 'vault_snapshot', resource: 'vault', details: { created: Boolean(out.created) } });
          return sendJson(res, 200, out);
        }

        // ---- MCP (ADR-006) : mêmes outils que le serveur stdio ----
        if (method === 'GET' && pathname === '/api/v1/mcp/tools') {
          return sendJson(res, 200, { tools: MCP_TOOL_DEFINITIONS });
        }
        if (method === 'POST' && pathname === '/api/v1/mcp/call') {
          const principal = security.authenticateRequest(req);
          if (!principal) return sendJson(res, 401, { error: 'Clé API manquante ou invalide.' });
          if (principal.via === 'session') return sendJson(res, 403, { error: 'Le pont MCP HTTP exige une clé API (pas une session cookie).' });
          const rl = security.checkRateLimit(`key:${principal.id}`, { maxRequests: 120, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Rate limit clé API dépassé.' });
          const body = await readJsonBody(req);
          const out = await invokeMcpTool({ toolName: body.tool, args: body.arguments || {}, principal, ctx });
          return sendJson(res, 200, { tool: body.tool, result: out });
        }

        const jobRunMatch = pathname.match(/^\/api\/v1\/jobs\/([^/]+)\/run$/);
        if (method === 'POST' && jobRunMatch) {
          const principal = authorizeAdmin(req, res);
          if (!principal) return undefined;
          const jobName = decodeURIComponent(jobRunMatch[1]);
          if (!ctx.scheduler.specs.some((s) => s.name === jobName)) return sendJson(res, 404, { error: `Job inconnu : ${jobName}` });
          const out = await ctx.scheduler.runJob(jobName);
          security.audit({ actor: principal.actor, action: 'job_run', resource: jobName, correlationId: out.correlation_id, details: { status: out.status } });
          // Un job en échec après épuisement des retries n'est pas un succès HTTP
          return sendJson(res, out.status === 'failed' ? 500 : 200, out);
        }

        return sendJson(res, 404, { error: `Endpoint API introuvable : ${pathname}` });
      }

      // =======================================================================
      // WEB APPLICATION FRONT-END ROUTES (SPA SSR shell)
      // =======================================================================
      if (method === 'GET') {
        const known = SPA_ROUTES.some((re) => re.test(pathname));
        const nonce = crypto.randomBytes(16).toString('base64');
        const html = renderLiveAppHtml({
          brandName: config.brandName,
          initialRoute: known ? pathname : '/404',
          nonce,
          themeDefault: config.themeDefault,
          locale: config.primaryLocale,
          // canonical/og:url uniquement sur les routes publiques indexables (pas 404 ni noindex).
          siteUrl: known && !NOINDEX_ROUTES.has(pathname) ? config.siteUrl : '',
        });
        const headers = { 'Content-Security-Policy': appCsp(nonce) };
        if (!known) headers['X-Robots-Tag'] = 'noindex, nofollow';
        else if (NOINDEX_ROUTES.has(pathname)) headers['X-Robots-Tag'] = 'noindex, nofollow';
        return sendText(res, known ? 200 : 404, html, 'text/html; charset=utf-8', headers);
      }

      return sendJson(res, 405, { error: 'Méthode non autorisée' }, { Allow: 'GET, HEAD, POST' });
    } catch (err) {
      const code = err.statusCode || 500;
      ctx.logger?.error(`Erreur HTTP ${method}`, { job: 'http', context: { code, error: code >= 500 ? 'Erreur interne (détails masqués).' : 'Requête refusée.' } });
      return sendJson(res, code, { error: code >= 500 ? 'Erreur interne du serveur.' : err.message }, code === 413 ? { Connection: 'close' } : {});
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
  ctx.bootstrapPromise = Promise.resolve().then(() => bootstrap(ctx)).then(() => {
    ctx.bootstrapStatus = 'ready';
    if (!ctx.shuttingDown && ctx.config.enableScheduler) {
      ctx.scheduler.start();
      // Base réelle sans aucun cours : première collecte complète en arrière-plan.
      if (ctx.config.enableLiveFetch && needsInitialLoad(ctx.db)) {
        ctx.logger.info('Première collecte réelle lancée', { job: 'initial_load' });
        runInitialLoad(ctx.scheduler, { logger: ctx.logger })
          .then((summary) => ctx.logger.info('Première collecte réelle terminée', { job: 'initial_load', context: { summary } }))
          .catch(() => ctx.logger.warn('Première collecte réelle interrompue', { job: 'initial_load', errorClass: 'transient' }));
      }
    }
  }).catch(() => {
    ctx.bootstrapStatus = 'failed';
    ctx.scheduler.stop();
    ctx.logger.error('Bootstrap différé échoué ; détails sensibles masqués.', { job: 'bootstrap' });
  });
  return ctx.bootstrapPromise;
}

/** Drain bootstrap, HTTP handlers and jobs (including timed-out handlers) before closing SQLite. */
export async function shutdownServer(server, ctx, { timeoutMs = 30_000 } = {}) {
  ctx.shuttingDown = true;
  ctx.scheduler.stop();
  const closed = new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  server.closeIdleConnections?.();
  let timer;
  try {
    await Promise.race([
      (async () => {
        await Promise.all([closed, server.drainRequests(), ctx.bootstrapPromise || Promise.resolve()]);
        await ctx.scheduler.drain();
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Délai d’arrêt dépassé ; travaux encore actifs.')), timeoutMs); }),
    ]);
    ctx.close();
  } finally { clearTimeout(timer); }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const ctx = await createAppContext({ skipBootstrapSync: true, skipRecovery: true, startScheduler: false });
  ctx.bootstrapStatus = 'starting';
  const server = createHttpServer(ctx);
  server.listen(ctx.config.port, ctx.config.host, () => {
    ctx.logger.info(`Méridien démarré sur http://${ctx.config.host}:${ctx.config.port}`, {
      job: 'server', context: { auth_writes: ctx.config.requireAuthForWrites },
    });
    startDeferredBootstrap(ctx);
  });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try { await shutdownServer(server, ctx); process.exit(0); }
    catch { ctx.logger.error('Arrêt forcé : travaux encore actifs.', { job: 'server' }); process.exit(1); }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
