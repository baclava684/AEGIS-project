/**
 * Faits de marché utilisés par les contrôles de risque, lus directement dans la base (aucun modèle, aucun score).
 * Toute mesure impossible vaut `null` : le moteur de risque la traite comme un refus d'achat, jamais comme un zéro.
 */
import { purchaseTax } from '../engine/purchaseTax.js';
import { exchangeOf, isUntrustedSource, marketDate } from '../engine/marketQuotes.js';
import { previousTradingDay, tradingDaysBetween } from '../engine/exchangeCalendar.js';

const VOL_WINDOW = 60;
const CORR_WINDOW = 120;
const MIN_CORR_OBSERVATIONS = 60;

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const median = (values) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Barres chronologiques jusqu'à `asOf` inclus ; clôtures strictement positives uniquement. */
export function loadBars(db, ticker, { asOf, limit = 260 }) {
  return db.prepare(`SELECT date, open, high, low, close, volume, source FROM quotes_daily
    WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT ?`).all(ticker, asOf, limit).reverse();
}

export function returnsOf(bars) {
  const out = [];
  for (let i = 1; i < bars.length; i += 1) out.push({ date: bars[i].date, value: bars[i].close / bars[i - 1].close - 1 });
  return out;
}

export function correlation(a, b, minObservations = MIN_CORR_OBSERVATIONS) {
  const other = new Map(b.map((r) => [r.date, r.value]));
  const pairs = a.filter((r) => other.has(r.date)).map((r) => [r.value, other.get(r.date)]);
  if (pairs.length < minObservations) return null;
  const mx = mean(pairs.map((p) => p[0]));
  const my = mean(pairs.map((p) => p[1]));
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

export function annualVolatilityPct(returns, window = VOL_WINDOW) {
  const values = returns.slice(-window).map((r) => r.value);
  if (values.length < Math.min(window, 40)) return null;
  const m = mean(values);
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1) * 252) * 100;
}

/** Séances écoulées depuis la dernière barre (calendrier de la place, repli Euronext Paris). */
export function dataAgeSessions(ticker, lastDate, today) {
  if (!lastDate) return null;
  const market = exchangeOf(ticker) || 'PA';
  // La séance du jour n'est attendue qu'après sa clôture : on compte jusqu'à la séance précédente.
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return tradingDaysBetween(market, lastDate, previousTradingDay(market, yesterday));
}

export function marketFacts(db, ticker, { now = new Date(), heldTickers = [] } = {}) {
  const today = marketDate(now);
  const company = db.prepare('SELECT ticker, isin, sector, currency FROM companies WHERE ticker = ?').get(ticker);
  const bars = loadBars(db, ticker, { asOf: today });
  const count = db.prepare('SELECT COUNT(*) AS c FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0').get(ticker, today).c;
  const last = bars.at(-1) || null;
  const returns = returnsOf(bars);
  const recent = bars.slice(-20);
  const turnover = recent.length >= 15 ? median(recent.map((b) => (b.volume > 0 ? b.volume * b.close : 0))) : null;
  let maxCorrelation = null;
  for (const other of heldTickers) {
    if (other === ticker) continue;
    const value = correlation(returns.slice(-CORR_WINDOW), returnsOf(loadBars(db, other, { asOf: today, limit: CORR_WINDOW + 1 })));
    if (value !== null && (!maxCorrelation || value > maxCorrelation.value)) maxCorrelation = { ticker: other, value };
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
    last_move_pct: returns.length ? returns.at(-1).value * 100 : null,
    purchase_tax_bps: tax.bps,
    purchase_tax_status: tax.status,
    source_ok: Boolean(last) && !isUntrustedSource(last.source),
  };
}
