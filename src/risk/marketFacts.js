// @ts-check
/**
 * Faits de marché utilisés par les contrôles de risque, lus directement dans la base (aucun modèle, aucun score).
 * Toute mesure impossible vaut `null` : le moteur de risque la traite comme un refus d'achat, jamais comme un zéro.
 */
import { purchaseTax } from '../engine/purchaseTax.js';
import { exchangeOf, isUntrustedSource, marketDate } from '../engine/marketQuotes.js';
import { previousTradingDay, tradingDaysBetween } from '../engine/exchangeCalendar.js';
import { arithmeticMean, median } from '../engine/statistics.js';

/**
 * @typedef {import('../db/rows.js').Database} Database
 * @typedef {Pick<import('../db/rows.js').QuoteRow, 'date' | 'open' | 'high' | 'low' | 'close' | 'volume' | 'source'>} Bar
 * @typedef {{ date: string, value: number }} DatedReturn
 */

const VOL_WINDOW = 60;
const CORR_WINDOW = 120;
const MIN_CORR_OBSERVATIONS = 60;

/**
 * Barres chronologiques jusqu'à `asOf` inclus ; clôtures strictement positives uniquement.
 * @param {Database} db
 * @param {string} ticker
 * @param {{ asOf: string, limit?: number }} options
 */
export function loadBars(db, ticker, { asOf, limit = 260 }) {
  const rows = db.prepare(`SELECT date, open, high, low, close, volume, source FROM quotes_daily
    WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT ?`).all(ticker, asOf, limit);
  return /** @type {Bar[]} */ (rows).reverse();
}

/** @param {Bar[]} bars */
export function returnsOf(bars) {
  /** @type {DatedReturn[]} */
  const out = [];
  for (let i = 1; i < bars.length; i += 1) out.push({ date: bars[i].date, value: bars[i].close / bars[i - 1].close - 1 });
  return out;
}

/**
 * @param {DatedReturn[]} a
 * @param {DatedReturn[]} b
 * @param {number} [minObservations]
 * @returns {number | null}
 */
export function correlation(a, b, minObservations = MIN_CORR_OBSERVATIONS) {
  const other = new Map(b.map((r) => [r.date, r.value]));
  /** @type {Array<[number, number]>} */
  const pairs = [];
  for (const r of a) { const value = other.get(r.date); if (value !== undefined) pairs.push([r.value, value]); }
  if (pairs.length < minObservations) return null;
  const mx = arithmeticMean(pairs.map((p) => p[0]));
  const my = arithmeticMean(pairs.map((p) => p[1]));
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/**
 * @param {DatedReturn[]} returns
 * @param {number} [window]
 * @returns {number | null}
 */
export function annualVolatilityPct(returns, window = VOL_WINDOW) {
  const values = returns.slice(-window).map((r) => r.value);
  if (values.length < Math.min(window, 40)) return null;
  const m = arithmeticMean(values);
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1) * 252) * 100;
}

/**
 * Séances écoulées depuis la dernière barre (calendrier de la place, repli Euronext Paris).
 * @param {string} ticker
 * @param {string | null | undefined} lastDate
 * @param {string} today
 * @returns {number | null}
 */
export function dataAgeSessions(ticker, lastDate, today) {
  if (!lastDate) return null;
  const market = exchangeOf(ticker) || 'PA';
  // La séance du jour n'est attendue qu'après sa clôture : on compte jusqu'à la séance précédente.
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return tradingDaysBetween(market, lastDate, previousTradingDay(market, yesterday));
}

/**
 * @param {Database} db
 * @param {string} ticker
 * @param {{ now?: Date, heldTickers?: string[] }} [options]
 */
export function marketFacts(db, ticker, { now = new Date(), heldTickers = [] } = {}) {
  const today = marketDate(now);
  const company = /** @type {Pick<import('../db/rows.js').CompanyRow, 'ticker' | 'isin' | 'sector' | 'currency'> | undefined} */ (db.prepare('SELECT ticker, isin, sector, currency FROM companies WHERE ticker = ?').get(ticker));
  const bars = loadBars(db, ticker, { asOf: today });
  const { c: count } = /** @type {{ c: number }} */ (db.prepare('SELECT COUNT(*) AS c FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0').get(ticker, today));
  const last = bars.at(-1) || null;
  const returns = returnsOf(bars);
  const lastReturn = returns.at(-1);
  const recent = bars.slice(-20);
  const turnover = recent.length >= 15 ? median(recent.map((b) => (b.volume && b.volume > 0 ? b.volume * b.close : 0))) : null;
  /** @type {{ ticker: string, value: number } | null} */
  let maxCorrelation = null;
  /** @type {string[]} */
  const unmeasured = [];
  for (const other of new Set(heldTickers)) {
    if (other === ticker) continue;
    const value = correlation(returns.slice(-CORR_WINDOW), returnsOf(loadBars(db, other, { asOf: today, limit: CORR_WINDOW + 1 })));
    if (value === null) unmeasured.push(other);
    else if (!maxCorrelation || value > maxCorrelation.value) maxCorrelation = { ticker: other, value };
  }
  const sector = company?.sector && company.sector !== 'Non classé' ? company.sector : null;
  const tax = purchaseTax({ ticker, isin: company?.isin }, today);
  return {
    known: Boolean(company),
    currency: company?.currency || null,
    price: last?.close ?? null,
    price_date: last?.date ?? null,
    sector,
    history_sessions: count,
    data_age_sessions: dataAgeSessions(ticker, last?.date, today),
    median_turnover: turnover,
    annual_volatility_pct: annualVolatilityPct(returns),
    max_correlation: maxCorrelation,
    unmeasured_correlations: unmeasured,
    last_move_pct: lastReturn ? lastReturn.value * 100 : null,
    purchase_tax_bps: tax.bps,
    purchase_tax_status: tax.status,
    source_ok: last !== null && !isUntrustedSource(last.source),
  };
}
