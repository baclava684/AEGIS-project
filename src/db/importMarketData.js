import crypto from 'node:crypto';
import { contradictsItsSession, hasVerifiedClose, isUntrustedSource, marketDate, marketSchedule } from '../engine/marketQuotes.js';
import { isCivilDate } from '../civilDate.js';
import { rollBack } from './transaction.js';

function dateOk(value) {
  return isCivilDate(String(value || ''));
}
function requiredText(value, label, max = 240) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      ((label === 'source' || label === 'close_verification') && isUntrustedSource(value.trim()))) {
    throw new Error(`${label} missing, invalid or from an untrusted source.`);
  }
  return value.trim();
}
function optionalNumber(value, label, { min = 0, integer = false } = {}) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || (integer && !Number.isInteger(value))) throw new Error(`${label} must be numeric and valid.`);
  return value;
}

/** Import explicite et transactionnel de données autorisées, sans fabrication de valeurs. */
export function importMarketData(db, payload, { now = new Date(), timezone = 'Europe/Paris' } = {}) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.companies) || !Array.isArray(payload.quotes || [])) throw new Error('Expected format: { companies: [...], quotes: [...] }.');
  const companies = payload.companies.map((c) => {
    const ticker = requiredText(c?.ticker, 'ticker', 30).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9.\-]*$/.test(ticker)) throw new Error(`Invalid ticker: ${ticker}`);
    return { ticker, name: requiredText(c.name, 'name'), sector: requiredText(c.sector, 'sector'), country: requiredText(c.country, 'country', 4).toUpperCase(),
      currency: requiredText(c.currency, 'currency', 4).toUpperCase(), source: requiredText(c.source, 'source'),
      isin: c.isin ? requiredText(c.isin, 'isin', 20) : null,
      aliases: Array.isArray(c.aliases) ? c.aliases.map((a) => requiredText(a, 'alias', 100)) : [],
      description: c.description ? requiredText(c.description, 'description', 2000) : null,
      market_cap: optionalNumber(c.market_cap, 'market_cap'), employees: optionalNumber(c.employees, 'employees', { integer: true }) };
  });
  if (new Set(companies.map((c) => c.ticker)).size !== companies.length) throw new Error('Duplicate tickers in the file.');
  const quotes = (payload.quotes || []).map((q) => {
    const ticker = requiredText(q?.ticker, 'ticker', 30).toUpperCase();
    const close = optionalNumber(q?.close, 'close', { min: Number.MIN_VALUE });
    const today = marketDate(now, marketSchedule(ticker)?.timezone || timezone);
    if (close === null || !dateOk(q.date) || q.date > today) throw new Error(`Invalid price or date for ${ticker}.`);
    const quote = { ticker, date: q.date, close, source: requiredText(q.source, 'source'),
      open: optionalNumber(q.open, 'open', { min: Number.MIN_VALUE }), high: optionalNumber(q.high, 'high', { min: Number.MIN_VALUE }),
      low: optionalNumber(q.low, 'low', { min: Number.MIN_VALUE }), adj_close: optionalNumber(q.adj_close, 'adj_close', { min: Number.MIN_VALUE }),
      volume: optionalNumber(q.volume, 'volume', { integer: true }),
      close_verified_at: q.close_verified_at ?? null, close_verification: q.close_verification ?? null };
    if (contradictsItsSession(quote)) throw new Error(`The close of ${ticker} on ${q.date} is far outside its lowest and highest prices.`);
    const hasEvidence = quote.close_verified_at !== null || quote.close_verification !== null;
    if (hasEvidence) {
      quote.close_verification = requiredText(quote.close_verification, 'close_verification', 500);
      if (!hasVerifiedClose(quote, { now, timezone })) throw new Error(`Invalid close attestation for ${ticker} ${q.date}.`);
    }
    return quote;
  });
  if (new Set(quotes.map((q) => `${q.ticker}:${q.date}`)).size !== quotes.length) throw new Error('Duplicate quotes in the file.');
  const nowIso = now.toISOString();
  db.exec('BEGIN;');
  try {
    const companyStmt = db.prepare(`INSERT INTO companies
      (id,ticker,name,sector,country,currency,market_cap,employees,description,isin,watchlist,aliases_json,source,schema_version,created,updated)
      VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,1,?,?)
      ON CONFLICT(ticker) DO UPDATE SET name=excluded.name,sector=excluded.sector,country=excluded.country,currency=excluded.currency,
      market_cap=excluded.market_cap,employees=excluded.employees,description=excluded.description,isin=excluded.isin,aliases_json=excluded.aliases_json,source=excluded.source,updated=excluded.updated`);
    for (const c of companies) companyStmt.run(`co_${crypto.createHash('sha256').update(c.ticker).digest('hex').slice(0, 20)}`, c.ticker, c.name, c.sector, c.country, c.currency,
      c.market_cap, c.employees, c.description, c.isin, JSON.stringify(c.aliases), c.source, nowIso, nowIso);
    const quoteStmt = db.prepare(`INSERT INTO quotes_daily
      (id,ticker,date,open,high,low,close,volume,adj_close,source,schema_version,created,updated,close_verified_at,close_verification)
      VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)
      ON CONFLICT(ticker,date) DO UPDATE SET open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,
      volume=excluded.volume,adj_close=excluded.adj_close,source=excluded.source,updated=excluded.updated,
      close_verified_at=CASE WHEN excluded.close_verified_at IS NOT NULL THEN excluded.close_verified_at
        WHEN quotes_daily.close=excluded.close AND quotes_daily.source=excluded.source THEN quotes_daily.close_verified_at ELSE NULL END,
      close_verification=CASE WHEN excluded.close_verified_at IS NOT NULL THEN excluded.close_verification
        WHEN quotes_daily.close=excluded.close AND quotes_daily.source=excluded.source THEN quotes_daily.close_verification ELSE NULL END`);
    for (const q of quotes) {
      if (!db.prepare('SELECT 1 FROM companies WHERE ticker=?').get(q.ticker)) throw new Error(`Quote linked to an unknown company: ${q.ticker}`);
      quoteStmt.run(`q_${q.ticker}_${q.date}`, q.ticker, q.date, q.open, q.high, q.low, q.close, q.volume, q.adj_close, q.source, nowIso, nowIso, q.close_verified_at, q.close_verification);
    }
    db.exec('COMMIT;');
    return { companies: companies.length, quotes: quotes.length, imported_at: nowIso };
  } catch (err) {
    rollBack(db);
    throw err;
  }
}
