import { isValidCivilDate, marketDate } from '../engine/marketQuotes.js';
import { computeMarketSignals } from '../engine/marketSignals.js';
import { computeMovers } from '../engine/movers.js';
import { readJsonBody, parsePagination } from '../http/request.js';
import { sendJson } from '../http/responses.js';
import { listPolitical, normalizeUsDisclosure, persistPolitical } from '../ingestion/political.js';

/** Intelligence politique (déclarations, import humain protégé) et classement des mouvements de marché. */
export async function handle(c) {
  const { req, res, method, pathname, urlObj, db, config, security, authorizeAdmin } = c;
  // ---- Intelligence financière : lectures descriptives et import humain protégé ----
  if (method === 'GET' && pathname === '/api/v1/political') {
    const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    const country = urlObj.searchParams.get('country');
    const kind = urlObj.searchParams.get('kind');
    if ((country && !['FR', 'US'].includes(country)) || (kind && !['document','transaction'].includes(kind))) return sendJson(res, 400, { error: 'Invalid country or kind.' });
    const list = listPolitical(db, { limit, offset, country, kind, ticker: urlObj.searchParams.get('ticker'), personId: urlObj.searchParams.get('person_id'), search: (urlObj.searchParams.get('search') || '').slice(0,150) });
    return sendJson(res, 200, { ...list, meta: { ...list.meta, collected: Boolean(config.enablePoliticalFetch) } });
  }
  const politicalTicker = pathname.match(/^\/api\/v1\/political\/ticker\/([^/]+)$/);
  const politicalPerson = pathname.match(/^\/api\/v1\/political\/person\/([^/]+)$/);
  if (method === 'GET' && (politicalTicker || politicalPerson)) {
    const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    return sendJson(res, 200, listPolitical(db, { limit, offset, ...(politicalTicker ? { ticker: decodeURIComponent(politicalTicker[1]) } : { personId: decodeURIComponent(politicalPerson[1]) }) }));
  }
  if (method === 'POST' && pathname === '/api/v1/political/import') {
    const principal = authorizeAdmin(req, res, 'admin:jobs');
    if (!principal) return true;
    const body = await readJsonBody(req);
    if (!Array.isArray(body.records) || !body.records.length || body.records.length > 200) return sendJson(res, 400, { error: '1 to 200 rows required.' });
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
    if (!isValidCivilDate(date) || date > marketDate(new Date(), config.timezone)) return sendJson(res, 400, { error: 'Invalid or future date.' });
    const country = urlObj.searchParams.get('country');
    if (country !== null && !/^[A-Z]{2}$/.test(country)) return sendJson(res, 400, { error: 'Invalid country (two-letter uppercase ISO code).' });
    return sendJson(res, 200, computeMovers(db, { limit, date, country }));
  }
  if (method === 'GET' && pathname === '/api/v1/movers/signals') {
    const keys = [...urlObj.searchParams.keys()];
    if (keys.some((k) => !['date', 'country', 'limit'].includes(k)) || new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Unknown or repeated parameters.' });
    const { limit } = parsePagination(urlObj, { defaultLimit: 20, maxLimit: 100 });
    const date = urlObj.searchParams.get('date') || marketDate(new Date(), config.timezone);
    if (!isValidCivilDate(date) || date > marketDate(new Date(), config.timezone)) return sendJson(res, 400, { error: 'Invalid or future date.' });
    const country = urlObj.searchParams.get('country');
    if (country !== null && !/^[A-Z]{2}$/.test(country)) return sendJson(res, 400, { error: 'Invalid country (two-letter uppercase ISO code).' });
    return sendJson(res, 200, computeMarketSignals(db, { date, limit, country }));
  }
  return false;
}
