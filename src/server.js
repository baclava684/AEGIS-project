import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR } from './config.js';
import { createAppContext } from './app.js';
import { renderLiveAppHtml } from './web/appHtml.js';
import { computeCalibrationScorecard, resolveForecast } from './engine/learning.js';
import { proposeStrategy } from './engine/strategies.js';
import { generateWeeklyReport } from './engine/weeklyReport.js';
import { ingestDiscordMessage, resolveDiscordForecast } from './engine/discord.js';
import { MCP_TOOL_DEFINITIONS, invokeMcpTool } from './mcp/tools.js';

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': contentType, ...extraHeaders });
  res.end(text);
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Corps de requête trop volumineux'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON invalide')); }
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

/** Référence de demande d'accès lisible (ACC-AAAA-NNNN) avec rejet en cas de collision UNIQUE. */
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

function extractApiKey(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (typeof req.headers['x-api-key'] === 'string') return req.headers['x-api-key'].trim();
  return null;
}

export function buildHealthPayload(ctx) {
  let dbOk = true;
  try {
    ctx.db.prepare('SELECT 1').get();
  } catch {
    dbOk = false;
  }
  const sources = ctx.ingestion.getSourcesHealth();
  const vault = ctx.vault.getStatus();
  const jobs = ctx.scheduler.getJobsStatus();

  let status = 'ok';
  if (!dbOk || !vault.available) status = 'down';
  else if (sources.overall !== 'ok' || vault.pending_writes > 0 || vault.integrity === 'degraded') status = 'degraded';

  return {
    status,
    version: ctx.config.version,
    timestamp: new Date().toISOString(),
    db: dbOk ? 'ok' : 'down',
    vault,
    sources,
    jobs,
  };
}

export function createHttpServer(ctx) {
  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'meridien.local'}`);
    const pathname = urlObj.pathname;
    const method = req.method || 'GET';

    try {
      // 1. Santé & observabilité (§11.4)
      if (method === 'GET' && pathname === '/health') {
        const payload = buildHealthPayload(ctx);
        return sendJson(res, payload.status === 'down' ? 503 : 200, payload);
      }

      // 2. SEO : robots.txt & sitemap.xml (§13)
      if (method === 'GET' && pathname === '/robots.txt') {
        return sendText(res, 200, `User-agent: *\nAllow: /\nDisallow: /styleguide\nDisallow: /status\nDisallow: /api/\nSitemap: /sitemap.xml\n`);
      }
      if (method === 'GET' && pathname === '/sitemap.xml') {
        const tickers = ctx.db.prepare('SELECT ticker FROM companies ORDER BY ticker ASC').all().map((r) => r.ticker);
        const paths = ['/', '/methode', '/analyses', '/previsions', '/recommandations', '/strategies', '/calendrier', '/discord', '/rapports', '/acces', '/journal', ...tickers.map((t) => `/analyses/${t}`)];
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>https://meridien.local${p}</loc></url>`).join('\n')}\n</urlset>`;
        return sendText(res, 200, xml, 'application/xml; charset=utf-8');
      }

      // 3. LIVRABLE A (fichier autonome) & OpenAPI spec
      if (method === 'GET' && pathname === '/meridien.html') {
        const html = fs.readFileSync(path.join(ROOT_DIR, 'meridien.html'), 'utf8');
        return sendText(res, 200, html, 'text/html; charset=utf-8');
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
        // Overview
        if (method === 'GET' && pathname === '/api/v1/overview') {
          const companies = ctx.db.prepare('SELECT * FROM companies ORDER BY ticker ASC').all().map((c) => {
            const q = ctx.db.prepare('SELECT close, date FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 1').get(c.ticker);
            const fc = ctx.db.prepare("SELECT p50, confidence, status FROM forecasts WHERE ticker = ? ORDER BY issued_at DESC LIMIT 1").get(c.ticker);
            const rec = ctx.db.prepare('SELECT action, conviction FROM recommendations WHERE ticker = ? ORDER BY created DESC LIMIT 1').get(c.ticker);
            return {
              ...c,
              latest_close: q?.close ?? null,
              latest_date: q?.date ?? null,
              latest_p50: fc?.p50 ?? null,
              latest_action: rec?.action ?? null,
            };
          });
          const scorecard = computeCalibrationScorecard(ctx.db);
          const upcoming_dividends = ctx.db.prepare('SELECT * FROM dividends ORDER BY ex_date ASC LIMIT 12').all();
          return sendJson(res, 200, { companies, scorecard, upcoming_dividends });
        }

        // Companies list
        if (method === 'GET' && pathname === '/api/v1/companies') {
          const rows = ctx.db.prepare('SELECT * FROM companies ORDER BY ticker ASC').all();
          return sendJson(res, 200, { companies: rows });
        }

        // Company detail
        const companyMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)$/);
        if (method === 'GET' && companyMatch) {
          const ticker = decodeURIComponent(companyMatch[1]);
          const company = ctx.db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker);
          if (!company) return sendJson(res, 404, { error: `Société introuvable : ${ticker}` });
          const quotes = ctx.db.prepare('SELECT * FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 90').all(ticker);
          const earnings = ctx.db.prepare('SELECT * FROM earnings WHERE ticker = ? ORDER BY date_publication DESC').all(ticker);
          const dividends = ctx.db.prepare('SELECT * FROM dividends WHERE ticker = ? ORDER BY fiscal_year DESC').all(ticker);
          const forecasts = ctx.db.prepare('SELECT * FROM forecasts WHERE ticker = ? ORDER BY issued_at DESC LIMIT 10').all(ticker);
          const recommendations = ctx.db.prepare('SELECT * FROM recommendations WHERE ticker = ? ORDER BY created DESC LIMIT 10').all(ticker);
          const lessons = ctx.db.prepare('SELECT * FROM lessons WHERE ticker = ? ORDER BY date DESC').all(ticker);
          const vault_context = ctx.vault.getCompanyContext(ticker);
          return sendJson(res, 200, { company, quotes, earnings, dividends, forecasts, recommendations, lessons, vault_context });
        }

        // Trigger company analysis pipeline (vault read → 7 layers → forecast → reco → persist)
        const analyzeMatch = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/analyze$/);
        if (method === 'POST' && analyzeMatch) {
          const ticker = decodeURIComponent(analyzeMatch[1]);
          const body = await readJsonBody(req);
          const result = await ctx.pipeline.runForCompany(ticker, { horizon: body.horizon || '3M' });
          ctx.security.audit({ actor: 'web-ui', action: 'run_analysis', resource: ticker, correlationId: result.artifacts.correlation_id });
          return sendJson(res, 201, result);
        }

        // Forecasts list + scorecard
        if (method === 'GET' && pathname === '/api/v1/forecasts') {
          const status = urlObj.searchParams.get('status');
          const forecasts = status
            ? ctx.db.prepare('SELECT * FROM forecasts WHERE status = ? ORDER BY issued_at DESC LIMIT 100').all(status)
            : ctx.db.prepare('SELECT * FROM forecasts ORDER BY issued_at DESC LIMIT 100').all();
          const scorecard = computeCalibrationScorecard(ctx.db);
          return sendJson(res, 200, { forecasts, scorecard });
        }

        // Resolve forecast
        const resolveMatch = pathname.match(/^\/api\/v1\/forecasts\/([^/]+)\/resolve$/);
        if (method === 'POST' && resolveMatch) {
          const fcId = decodeURIComponent(resolveMatch[1]);
          const body = await readJsonBody(req);
          if (typeof body.outcome_price !== 'number') return sendJson(res, 400, { error: 'outcome_price numérique requis' });
          const out = resolveForecast(ctx.db, ctx.vault, fcId, body.outcome_price);
          return sendJson(res, 200, out);
        }

        // Recommendations
        if (method === 'GET' && pathname === '/api/v1/recommendations') {
          const recommendations = ctx.db.prepare('SELECT * FROM recommendations ORDER BY created DESC LIMIT 100').all();
          return sendJson(res, 200, { recommendations });
        }

        // Strategies list + propose
        if (method === 'GET' && pathname === '/api/v1/strategies') {
          const strategies = ctx.db.prepare(`
            SELECT s.*, r.cagr, r.volatility, r.sharpe, r.max_drawdown, r.dividend_yield, r.vs_benchmark, r.curve_json
            FROM strategies s
            LEFT JOIN strategy_runs r ON r.strategy_slug = s.slug
            ORDER BY s.created DESC
          `).all();
          return sendJson(res, 200, { strategies });
        }
        if (method === 'POST' && pathname === '/api/v1/strategies/propose') {
          const body = await readJsonBody(req);
          const created = proposeStrategy(ctx.db, ctx.vault, body);
          return sendJson(res, 201, created);
        }

        // Calendar (dividends with 3 dates + earnings + macro)
        if (method === 'GET' && pathname === '/api/v1/calendar') {
          const dividends = ctx.db.prepare('SELECT * FROM dividends ORDER BY ex_date ASC').all();
          const earnings = ctx.db.prepare('SELECT * FROM earnings ORDER BY date_publication DESC').all();
          const macro = ctx.db.prepare('SELECT * FROM macro_signals ORDER BY severity DESC').all();
          return sendJson(res, 200, { dividends, earnings, macro });
        }

        // Discord observatory
        if (method === 'GET' && pathname === '/api/v1/discord') {
          const sources = ctx.db.prepare('SELECT * FROM discord_sources').all();
          const contributors = ctx.db.prepare('SELECT * FROM contributors ORDER BY shrunk_score DESC').all();
          const forecasts = ctx.db.prepare('SELECT * FROM discord_forecasts ORDER BY posted_at DESC LIMIT 50').all();
          return sendJson(res, 200, { sources, contributors, forecasts });
        }
        if (method === 'POST' && pathname === '/api/v1/discord/ingest') {
          const body = await readJsonBody(req);
          const tickers = ctx.db.prepare('SELECT ticker FROM companies').all().map((c) => c.ticker);
          const resIng = ingestDiscordMessage(ctx.db, body, { knownTickers: tickers });
          return sendJson(res, resIng.accepted ? 201 : 422, resIng);
        }
        const discResMatch = pathname.match(/^\/api\/v1\/discord\/forecasts\/([^/]+)\/resolve$/);
        if (method === 'POST' && discResMatch) {
          const body = await readJsonBody(req);
          const out = resolveDiscordForecast(ctx.db, decodeURIComponent(discResMatch[1]), Number(body.outcome_price));
          return sendJson(res, 200, out);
        }

        // Weekly reports
        if (method === 'GET' && pathname === '/api/v1/reports') {
          const reports = ctx.db.prepare('SELECT * FROM weekly_reports ORDER BY week_iso DESC').all();
          return sendJson(res, 200, { reports });
        }
        const repMdMatch = pathname.match(/^\/api\/v1\/reports\/([^/]+)\/markdown$/);
        if (method === 'GET' && repMdMatch) {
          const weekIso = decodeURIComponent(repMdMatch[1]);
          const row = ctx.db.prepare('SELECT markdown FROM weekly_reports WHERE week_iso = ?').get(weekIso);
          if (!row) return sendJson(res, 404, { error: 'Rapport introuvable' });
          return sendText(res, 200, row.markdown, 'text/markdown; charset=utf-8', {
            'Content-Disposition': `attachment; filename="RAPPORT--${weekIso}.md"`,
          });
        }
        if (method === 'POST' && pathname === '/api/v1/reports/generate') {
          const body = await readJsonBody(req);
          const rep = generateWeeklyReport(ctx.db, ctx.vault, { weekIso: body.week_iso || null, sourcesHealth: ctx.ingestion.getSourcesHealth() });
          return sendJson(res, rep.validation.valid ? 201 : 422, rep);
        }

        // Access requests (§8.1 — honeypot + rate-limit 5 / 10 min / IP)
        if (method === 'POST' && pathname === '/api/v1/access-requests') {
          const ip = getClientIp(req, ctx.config.trustProxy);
          const rl = ctx.security.checkRateLimit(`access:${ip}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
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
          const ref = insertAccessRequest(ctx, body);
          ctx.security.audit({ actor: `ip:${ip}`, action: 'access_request', resource: ref });
          return sendJson(res, 201, { reference: ref, status: 'received' });
        }

        // Protected AI / Admin endpoints (require scoped API key)
        if (method === 'GET' && pathname === '/api/v1/mcp/tools') {
          return sendJson(res, 200, { tools: MCP_TOOL_DEFINITIONS });
        }
        if (method === 'POST' && pathname === '/api/v1/mcp/call') {
          const principal = ctx.security.verifyApiKey(extractApiKey(req));
          if (!principal) return sendJson(res, 401, { error: 'Clé API manquante ou invalide.' });
          const rl = ctx.security.checkRateLimit(`key:${principal.id}`, { maxRequests: 120, windowMs: 60_000 });
          if (!rl.allowed) return sendJson(res, 429, { error: 'Rate limit clé API dépassé.' });
          const body = await readJsonBody(req);
          const out = await invokeMcpTool({ toolName: body.tool, args: body.arguments || {}, principal, ctx });
          return sendJson(res, 200, { tool: body.tool, result: out });
        }

        const jobRunMatch = pathname.match(/^\/api\/v1\/jobs\/([^/]+)\/run$/);
        if (method === 'POST' && jobRunMatch) {
          const principal = ctx.security.verifyApiKey(extractApiKey(req));
          if (!principal) return sendJson(res, 401, { error: 'Clé API requise.' });
          if (!ctx.security.hasScope(principal, 'admin:jobs')) return sendJson(res, 403, { error: 'Scope admin:jobs requis.' });
          const jobName = decodeURIComponent(jobRunMatch[1]);
          const out = await ctx.scheduler.runJob(jobName);
          ctx.security.audit({ actor: principal.actor, action: 'job_run', resource: jobName, correlationId: out.correlation_id, details: { status: out.status } });
          // Un job en échec après épuisement des retries n'est pas un succès HTTP
          return sendJson(res, out.status === 'failed' ? 500 : 200, out);
        }

        return sendJson(res, 404, { error: `Endpoint API introuvable : ${pathname}` });
      }

      // =======================================================================
      // WEB APPLICATION FRONT-END ROUTES (SPA SSR shell)
      // =======================================================================
      if (method === 'GET') {
        const noindex = pathname === '/styleguide' || pathname === '/status';
        const html = renderLiveAppHtml({ brandName: ctx.config.brandName, initialRoute: pathname });
        return sendText(res, 200, html, 'text/html; charset=utf-8', noindex ? { 'X-Robots-Tag': 'noindex, nofollow' } : {});
      }

      return sendJson(res, 405, { error: 'Méthode non autorisée' });
    } catch (err) {
      const code = err.statusCode || 500;
      ctx.logger?.error(`Erreur HTTP ${method} ${pathname}`, { job: 'http', context: { error: err.message, code } });
      return sendJson(res, code, { error: err.message });
    }
  });

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const ctx = await createAppContext();
  const server = createHttpServer(ctx);
  server.listen(ctx.config.port, ctx.config.host, () => {
    ctx.logger.info(`Méridien démarré sur http://${ctx.config.host}:${ctx.config.port}`, {
      job: 'server',
      context: { vault: ctx.config.vaultPath, db: ctx.config.dbPath },
    });
  });

  const shutdown = () => {
    ctx.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
