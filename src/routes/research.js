import { readJsonBody, parsePagination } from '../http/request.js';
import { sendJson } from '../http/responses.js';

/** Laboratoire de recherche quantitative : expériences, facteurs et lancement d’un run. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, config, security, authorizeAdmin } = c;
  if (method === 'GET' && pathname === '/api/v1/admin/research/experiments') {
    const principal = authorizeAdmin(req, res, 'research:run');
    if (!principal) return true;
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
    if (!principal) return true;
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
    if (!principal) return true;
    const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    return sendJson(res, 200, ctx.research.listFeatures({ limit: pg.limit, offset: pg.offset }));
  }

  if (method === 'POST' && pathname === '/api/v1/admin/research/run') {
    const principal = authorizeAdmin(req, res, 'research:run');
    if (!principal) return true;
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

  return false;
}
