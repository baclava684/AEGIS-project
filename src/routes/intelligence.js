import { crossReference } from '../engine/crossref.js';
import { listDividendEvents, computeDividendYields } from '../engine/dividends.js';
import { isValidCivilDate, marketDate } from '../engine/marketQuotes.js';
import { latestValidation } from '../engine/walkForward.js';
import { parsePagination, pageEnvelope } from '../http/request.js';
import { sendCsv, sendJson, tabularFormat } from '../http/responses.js';
import { listRegulatoryPublications } from '../ingestion/amf.js';
import { listRegulatoryFilings } from '../ingestion/amfBdif.js';
import { MACRO_SERIES, listMacroSeries, macroSeriesHistory } from '../ingestion/macroSeries.js';

/** A symbol or a period that is not one is the fault of the caller; a fault of the database is not. */
function refuseWindow(res, err) {
  if (err.statusCode !== 400 && !(err instanceof URIError)) throw err;
  return sendJson(res, 400, { error: 'Invalid symbol or window.' });
}

/** Intelligence réglementaire et fondamentale : AMF, dividendes, recoupements, validation walk-forward, macro officielle, insiders. */
export async function handle(c) {
  const { res, method, pathname, urlObj, db, config } = c;
  // ---- Déclarations réglementaires EU/FR (AMF BDIF MAR art. 19) ----
  if (method === 'GET' && pathname === '/api/v1/insider/amf') {
    const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    const ticker = urlObj.searchParams.get('ticker')?.trim().toUpperCase() || null;
    if (ticker && !/^[A-Za-z0-9.^_-]{1,32}$/.test(ticker)) return sendJson(res, 400, { error: 'invalid ticker.' });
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
    if (new Set(keys).size !== keys.length) return sendJson(res, 400, { error: 'Repeated parameters are not allowed.' });
    const unknown = keys.filter((k) => !allowed.includes(k));
    if (unknown.length) return sendJson(res, 400, { error: `Unknown parameters: ${unknown.map((k) => k.slice(0, 32)).join(', ')}.` });
    const today = marketDate(new Date(), config.timezone);
    const asOf = urlObj.searchParams.get('as_of') || today;
    if (!isValidCivilDate(asOf) || asOf > today) return sendJson(res, 400, { error: 'Invalid or future reference date.' });
    const { limit, offset } = parsePagination(urlObj, { defaultLimit: 100, maxLimit: 500 });
    const opt = (name) => urlObj.searchParams.get(name);
    const ticker = opt('ticker') === null ? null : opt('ticker').toUpperCase();
    if (opt('watchlist') !== null && !['0', '1'].includes(opt('watchlist'))) return sendJson(res, 400, { error: 'watchlist: 0 or 1.' });
    const common = { asOf, ticker, country: opt('country'), currency: opt('currency'), watchlistOnly: opt('watchlist') === '1', limit, offset };
    const format = tabularFormat(urlObj);
    if (!format) return sendJson(res, 400, { error: 'format: json, csv or excel.' });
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
    if (!isValidCivilDate(asOf) || asOf > marketDate(new Date(), config.timezone)) return sendJson(res, 400, { error: 'Invalid or future date.' });
    try { return sendJson(res, 200, crossReference(db, decodeURIComponent(crossRefMatch[1]), { days, asOf })); }
    catch (err) { return refuseWindow(res, err); }
  }

  // ---- Validation walk-forward du modèle de prévision ----
  if (method === 'GET' && pathname === '/api/v1/model/validation') {
    return sendJson(res, 200, { validation: latestValidation(db) });
  }

  // ---- Séries macro officielles (BCE, Eurostat, OCDE), hors score ----
  if (method === 'GET' && pathname === '/api/v1/macro/series') {
    return sendJson(res, 200, { data: listMacroSeries(db), meta: { note: 'Published observations, stored outside the score (macro_observations).' } });
  }
  const macroSeriesMatch = method === 'GET' ? pathname.match(/^\/api\/v1\/macro\/series\/([a-z0-9_]{1,64})$/) : null;
  if (macroSeriesMatch) {
    const series = MACRO_SERIES.find((s) => s.id === macroSeriesMatch[1]);
    if (!series) return sendJson(res, 404, { error: 'Unknown series' });
    const from = urlObj.searchParams.get('from');
    if (from !== null && !isValidCivilDate(from)) return sendJson(res, 400, { error: 'Invalid from date' });
    const limitRaw = urlObj.searchParams.get('limit');
    const limit = limitRaw === null ? 5000 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 20000) return sendJson(res, 400, { error: 'limit: integer between 1 and 20000' });
    return sendJson(res, 200, {
      series: { id: series.id, provider: series.provider, label: series.label, unit: series.unit, frequency: series.frequency, licence: series.licence },
      data: macroSeriesHistory(db, series.id, { from, limit }),
    });
  }

  // ---- Information réglementée AMF (Info-financière) ----
  if (method === 'GET' && pathname === '/api/v1/regulatory-publications') {
    const { limit, offset } = parsePagination(urlObj, { defaultLimit: 50, maxLimit: 200 });
    const ticker = urlObj.searchParams.get('ticker');
    if (ticker !== null && !/^[A-Z0-9.\-]{1,20}$/i.test(ticker)) return sendJson(res, 400, { error: 'Invalid symbol' });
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
      return sendJson(res, 400, { error: 'Invalid date range' });
    }
    const minValue = urlObj.searchParams.get('min_value');
    if (minValue !== null && (!Number.isFinite(Number(minValue)) || Number(minValue) < 0)) {
      return sendJson(res, 400, { error: 'invalid min_value' });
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
  return false;
}
