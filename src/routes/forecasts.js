import { computeCalibrationScorecard, resolveForecast } from '../engine/learning.js';
import { readJsonBody, parsePagination, pageEnvelope, countRows } from '../http/request.js';
import { sendCsv, sendJson, tabularFormat } from '../http/responses.js';
import { buildTrackRecord } from '../engine/trackRecord.js';
import { publicForecast } from '../http/serializers.js';

/** What a table of forecasts shows. The reasons, the sources and the details of the model of 200 forecasts weigh 2 MB. */
function listed(forecast) {
  const { id, ticker, horizon, issued_at, target_date, status, reference_price, p10, p50, p90, confidence, degraded, review_flagged, outcome_price, outcome_verified, error_pct, brier, model } = forecast;
  return { id, ticker, horizon, issued_at, target_date, status, reference_price, p10, p50, p90, confidence, degraded, review_flagged, outcome_price, outcome_verified, error_pct, brier,
    model: model && { version: model.version, degrees_of_freedom: model.degrees_of_freedom, calibration_scope: model.calibration_scope } };
}

/** Prévisions (liste, résolution, revue humaine) et recommandations. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, db, config, security, authorizeWrite } = c;
  // ---- Forecasts ----
  if (method === 'GET' && pathname === '/api/v1/forecasts') {
    const format = tabularFormat(urlObj);
    if (!format) return sendJson(res, 400, { error: 'format: json, csv or excel.' });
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
      .map((f) => publicForecast(f));
    if (format !== 'json') return sendCsv(res, forecasts, { format, filenameParts: ['previsions', ticker, status] });
    const scorecard = await computeCalibrationScorecard(db, null, { timezone: config.timezone });
    return sendJson(res, 200, { forecasts: urlObj.searchParams.get('view') === 'list' ? forecasts.map(listed) : forecasts, scorecard, pagination: pageEnvelope(pg, total) });
  }

  // ---- Registre public des prévisions (lecture publique, agrégats + dernières prévisions résolues attestées) ----
  if (method === 'GET' && pathname === '/api/v1/track-record') {
    const keys = [...urlObj.searchParams.keys()];
    if (keys.some((k) => k !== 'format') || keys.length > 1) return sendJson(res, 400, { error: 'Only the format parameter is accepted.' });
    const format = tabularFormat(urlObj);
    if (!format) return sendJson(res, 400, { error: 'format: json, csv or excel.' });
    const record = buildTrackRecord(db, { directionalSignalValidated: config.directionalSignalValidated });
    if (format !== 'json') return sendCsv(res, record.live.recent, { format, filenameParts: ['registre-previsions'] });
    return sendJson(res, 200, record, { 'Cache-Control': 'public, max-age=300' });
  }

  const resolveMatch = pathname.match(/^\/api\/v1\/forecasts\/([^/]+)\/resolve$/);
  if (method === 'POST' && resolveMatch) {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const fcId = decodeURIComponent(resolveMatch[1]);
    const body = await readJsonBody(req);
    if (typeof body.outcome_price !== 'number') return sendJson(res, 400, { error: 'numeric outcome_price required' });
    const out = await resolveForecast(db, ctx.vault, fcId, body.outcome_price, { timezone: config.timezone });
    security.audit({ actor: principal.actor, action: 'resolve_forecast', resource: fcId, details: { outcome_price: body.outcome_price } });
    return sendJson(res, 200, out);
  }

  // Revue humaine d'une prévision signalée (colonne `review_flagged`)
  const reviewMatch = pathname.match(/^\/api\/v1\/forecasts\/([^/]+)\/review$/);
  if (method === 'POST' && reviewMatch) {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const fcId = decodeURIComponent(reviewMatch[1]);
    const body = await readJsonBody(req);
    if (typeof body.flagged !== 'boolean') return sendJson(res, 400, { error: 'flagged (boolean) required' });
    const row = db.prepare('SELECT id, status FROM forecasts WHERE id = ?').get(fcId);
    if (!row) return sendJson(res, 404, { error: `Forecast not found: ${fcId}` });
    const note = body.reason ? String(body.reason).slice(0, 400) : null;
    db.prepare('UPDATE forecasts SET review_flagged = ?, updated = ? WHERE id = ?').run(body.flagged ? 1 : 0, new Date().toISOString(), fcId);
    security.audit({ actor: principal.actor, action: body.flagged ? 'forecast_flag_review' : 'forecast_clear_review', resource: fcId, details: { reason: note } });
    return sendJson(res, 200, { id: fcId, review_flagged: body.flagged, status: row.status, reason: note });
  }

  // ---- Recommendations ----
  if (method === 'GET' && pathname === '/api/v1/recommendations') {
    const pg = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    if (urlObj.searchParams.get('current') === '1') {
      // The present one of each followed stock: a new one is made every day, and the older ones wait for their date.
      const current = db.prepare(`SELECT r.* FROM companies c JOIN recommendations r ON r.id = (SELECT id FROM recommendations WHERE ticker = c.ticker ORDER BY created DESC, id DESC LIMIT 1)
        WHERE c.watchlist = 1 ORDER BY CASE r.action WHEN 'acheter' THEN 0 WHEN 'vendre' THEN 1 ELSE 2 END, r.conviction DESC, r.ticker`).all();
      return sendJson(res, 200, { recommendations: current.slice(pg.offset, pg.offset + pg.limit), pagination: pageEnvelope(pg, current.length) });
    }
    const total = countRows(db, 'SELECT COUNT(*) AS c FROM recommendations');
    const recommendations = db.prepare('SELECT * FROM recommendations ORDER BY created DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
    return sendJson(res, 200, { recommendations, pagination: pageEnvelope(pg, total) });
  }
  return false;
}
