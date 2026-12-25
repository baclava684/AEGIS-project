import { zonedParts, zonedTimeToUtc } from '../scheduler/calendar.js';
import { SUPPORTED_EXCHANGES, earlyCloseTime, isTradingDay, nextTradingDay } from './exchangeCalendar.js';
import { isCivilDate as isValidCivilDate } from '../civilDate.js';

export { isValidCivilDate };

/** Action américaine : une à cinq lettres sans suffixe de place, classe d'actions comprise (`BRK-B`). Exclut `BTC-USD` et `^GSPC`. */
const US_TICKER = /^[A-Z]{1,5}(?:-[A-Z]{1,2})?$/;

/**
 * Place de cotation reconnue par le calendrier des séances, ou null. C'est le suffixe du ticker ; sans suffixe, la place
 * est `US` (NYSE et Nasdaq, même calendrier), comme pour les fournisseurs de cours et la SEC.
 */
export function exchangeOf(ticker) {
  const symbol = String(ticker || '').toUpperCase();
  if (US_TICKER.test(symbol)) return 'US';
  const suffix = symbol.match(/\.([A-Z]+)$/)?.[1];
  return suffix && SUPPORTED_EXCHANGES.includes(suffix) ? suffix : null;
}

/**
 * Séance attendue pour une échéance : la première séance ≥ échéance. Avec un ticker d'une place prise en
 * charge, les jours fériés de cette place sont sautés (TD-018) ; sans place connue, seul le week-end est
 * reporté au lundi (un jour férié non couvert reste alors en attente).
 */
export function expectedClosingDate(deadline, { ticker = null } = {}) {
  if (!isValidCivilDate(deadline)) return null;
  const exchange = exchangeOf(ticker);
  if (exchange) return nextTradingDay(exchange, deadline);
  const date = new Date(`${deadline}T00:00:00Z`);
  if (date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 2);
  else if (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Vrai si la date est une séance de la place du ticker (week-end et jours fériés exclus ; place inconnue : week-end seul). */
export function isSessionDate(ticker, date) {
  if (!isValidCivilDate(date)) return false;
  const exchange = exchangeOf(ticker);
  if (exchange) return isTradingDay(exchange, date);
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
}

const marketDays = new Map();
export function marketDate(now = new Date(), timezone = 'Europe/Paris') {
  const quarter = `${timezone}|${Math.floor(now.getTime() / 900_000)}`; // time zones differ by whole quarters of an hour: the day is the same during each
  const known = marketDays.get(quarter);
  if (known) return known;
  const parts = zonedParts(now, timezone);
  const day = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  if (marketDays.size >= 5_000) marketDays.clear();
  marketDays.set(quarter, day);
  return day;
}

/** Décalage de dates civiles, indépendant des changements d'heure. */
export function addCalendarDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** Seules les places dont les heures normales sont connues sont éligibles automatiquement.
 * Jours fériés et séances écourtées viennent de `exchangeCalendar.js` (TD-018) ; une attestation
 * explicite reste obligatoire, et une prévision du jour même n'est jamais calibrée. */
const MARKET_SCHEDULES = {
  PA: { timezone: 'Europe/Paris', openHour: 9, openMinute: 0, closeHour: 17, closeMinute: 30 },
  AS: { timezone: 'Europe/Amsterdam', openHour: 9, openMinute: 0, closeHour: 17, closeMinute: 30 },
  DE: { timezone: 'Europe/Berlin', openHour: 9, openMinute: 0, closeHour: 17, closeMinute: 30 },
  MI: { timezone: 'Europe/Rome', openHour: 9, openMinute: 0, closeHour: 17, closeMinute: 30 },
  L: { timezone: 'Europe/London', openHour: 8, openMinute: 0, closeHour: 16, closeMinute: 30 },
  US: { timezone: 'America/New_York', openHour: 9, openMinute: 30, closeHour: 16, closeMinute: 0 },
};

export function marketSchedule(ticker) {
  return MARKET_SCHEDULES[exchangeOf(ticker)] || null;
}

/** ISO 4217 currency a filing declares in its source (`live:esef:<CURRENCY>:<id>`, `sec_edgar:companyfacts:<CURRENCY>`), or null when none is declared. */
export function filingCurrency(source) {
  return /^(?:live:(?:esef|sec)|sec_edgar:companyfacts):([A-Z]{3})(?::|$)/.exec(String(source || ''))?.[1] ?? null;
}

export function isDemoSource(value) {
  return /^seed:|(?:^|[/: _-])demo(?:[/: _-]|$)|(?:dé|de)monstration/i.test(String(value || '').trim());
}

export function isUntrustedSource(value) {
  return isDemoSource(value) || /^unverified:/i.test(String(value || '').trim());
}

/**
 * Beyond this distance, a close outside the prices of its own session is an error of the source, not a move of the market. Measured on 1.2 million real sessions of 527 stocks:
 * seven closes are 55 % to 99.99 % away (Agripower, 2026-11-23: traded between 4.60 and 5.10, close given at 0.0402), and all the others less than 2 % (closing auction, rounding).
 */
const CLOSE_BESIDE_ITS_SESSION = 0.1;
/**
 * What a provider writes beside the close, before it is stored. A price of zero or less was never quoted: it stands for "unknown", which is null here. The adjusted close of Yahoo goes below
 * zero after a dividend larger than the price: 4,569 of them in the real histories of 527 stocks (25 December 2026).
 * @template {{ open?: any, high?: any, low?: any, adj_close?: any, volume?: any }} T @param {T} bar
 */
export function withoutImpossible(bar) {
  const above = (value) => { const n = value === null || value === '' ? NaN : Number(value); return n > 0 && n < Infinity ? n : null; };
  const volume = bar.volume === null || bar.volume === undefined || bar.volume === '' ? NaN : Number(bar.volume);
  return { ...bar, open: above(bar.open), high: above(bar.high), low: above(bar.low), adj_close: above(bar.adj_close), volume: volume >= 0 && volume <= Number.MAX_SAFE_INTEGER ? volume : null };
}
/** A day that has not begun anywhere on Earth: its price would be the last one until that day. */
export const isYetToCome = (date, now = new Date()) => date > new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);

/** @param {{ close?: any, high?: any, low?: any }} bar */
export const contradictsItsSession = ({ close, high, low }) => high > 0 && low > 0 && (close < low * (1 - CLOSE_BESIDE_ITS_SESSION) || close > high * (1 + CLOSE_BESIDE_ITS_SESSION));

const isUntraded = ({ open, high, low, close, volume }) => !(volume > 0) && open === close && high === close && low === close;
const farApart = (a, b) => Math.abs(Math.log(a / b)) > Math.log(5);
/**
 * What can be recorded of a series, and what cannot: the closes that their own session contradicts, and the sessions without a trade that repeat them. ALALO, 10 November 2026: 0.0002 between
 * 2 and 2, then the same 0.0002 for three days without a trade, then 1.999. When the series starts among these copies, they are known by the price that comes back. A price that stays is
 * kept: ALSAF went from 0.0024 to 2.40 without a trade in July 2025, after a consolidation of its shares.
 * @template {{ date: string, open?: any, high?: any, low?: any, close: any, volume?: any }} B
 * @param {B[]} bars @param {number | null} [before] close that comes before them, when it is known
 * @returns {{ kept: B[], refused: B[] }}
 */
export function sortOutImpossible(bars, before = null) {
  /** @type {{ kept: B[], refused: B[] }} */ const out = { kept: [], refused: [] }; let last = before; let wrong = null;
  const series = bars.toSorted((a, b) => a.date.localeCompare(b.date));
  const comesBack = (i) => { const next = series.slice(i).find((bar) => bar.close !== series[i].close); return Boolean(next) && !farApart(next.close, last); };
  series.forEach((bar, i) => {
    const copy = isUntraded(bar) && (bar.close === wrong || (last > 0 && farApart(bar.close, last) && comesBack(i)));
    if (copy || contradictsItsSession(bar)) { out.refused.push(bar); wrong = bar.close; } else { out.kept.push(bar); last = bar.close; wrong = null; }
  });
  return out;
}

/** Une attestation est une déclaration explicite d'un fournisseur ou opérateur de confiance,
 * pas une preuve cryptographique. Elle n'est acceptée qu'une heure après la clôture normale,
 * selon le fuseau de la place identifiée par le ticker. */
export function hasVerifiedClose(quote, { now = new Date() } = {}) {
  const date = String(quote?.date || '');
  const market = marketSchedule(quote?.ticker);
  if (!market || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidCivilDate(date) || !isSessionDate(quote?.ticker, date) || contradictsItsSession(quote)) return false;
  const verifiedAt = String(quote?.close_verified_at || '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(verifiedAt) ||
      !isValidCivilDate(verifiedAt.slice(0, 10))) return false;
  if (typeof quote?.close_verification !== 'string' || !quote.close_verification.trim() ||
      typeof quote?.source !== 'string' || !quote.source.trim() || isUntrustedSource(quote.source)) return false;
  const timestamp = Date.parse(verifiedAt);
  return Number.isFinite(timestamp) && timestamp >= attestableFrom(quote.ticker, date).getTime() && timestamp <= now.getTime();
}

/** When a session closes, in the time of the exchange, short days included. `null` for an exchange whose hours are not known. */
export function sessionClosing(ticker, date) {
  const market = marketSchedule(ticker);
  if (!market || !isValidCivilDate(date)) return null;
  const [year, month, day] = date.split('-').map(Number);
  // Séance écourtée (24 et 31 décembre, lendemain de Thanksgiving, selon la place) : la clôture réelle est plus tôt.
  const exchange = exchangeOf(ticker);
  const early = exchange ? earlyCloseTime(exchange, date) : null;
  return new Date(zonedTimeToUtc({ year, month, day, hour: early?.hour ?? market.closeHour, minute: early?.minute ?? market.closeMinute }, market.timezone).getTime());
}

/** From when the close of a session can be attested: an hour after it. `null` for an exchange whose hours are not known. */
export function attestableFrom(ticker, date) {
  const closing = sessionClosing(ticker, date);
  return closing && new Date(closing.getTime() + 3600000);
}

/** When a session opens, in the time of the exchange; Paris for an exchange whose hours are not known. @param {string} ticker @param {string} date */
export function sessionOpening(ticker, date) {
  const market = marketSchedule(ticker) || MARKET_SCHEDULES.PA;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(zonedTimeToUtc({ year, month, day, hour: market.openHour, minute: market.openMinute }, market.timezone).getTime());
}

/** Les résultats historiques ou manuels sans provenance ne servent pas à calibrer le modèle.
 * La prévision doit précéder le jour de séance pour éviter toute fuite d'information même
 * en cas de séance écourtée non connue du calendrier. */
export function hasVerifiedOutcome(row, { now = new Date() } = {}) {
  const deadline = row?.target_date || row?.deadline;
  const resolved = Date.parse(row?.resolved_at || row?.updated || '');
  const price = row?.outcome_price ?? row?.resolved_price;
  const expected = expectedClosingDate(deadline, { ticker: row?.ticker });
  const market = marketSchedule(row?.ticker);
  const issued = Date.parse(row?.issued_at || row?.posted_at || '');
  if (!expected || !market || !Number.isFinite(issued)) return false;
  const [year, month, day] = expected.split('-').map(Number);
  const startOfSessionDate = zonedTimeToUtc({ year, month, day }, market.timezone).getTime();
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(resolved) || resolved > now.getTime() || issued >= startOfSessionDate ||
      row?.outcome_quote_date !== expected || typeof row?.source !== 'string' || !row.source.trim() ||
      isUntrustedSource(row.source) || isUntrustedSource(row?.outcome_quote_source)) return false;
  if (row.sources_json != null) {
    try {
      const sources = JSON.parse(row.sources_json);
      if (!Array.isArray(sources) || sources.some((item) => {
        if (typeof item === 'string') return !item.trim() || isUntrustedSource(item);
        if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
        const names = [item.name, item.source].filter((value) => typeof value === 'string' && value.trim());
        return !names.length || names.some(isUntrustedSource);
      })) return false;
    } catch { return false; }
  }
  return hasVerifiedClose({ ticker: row.ticker, date: row.outcome_quote_date, source: row.outcome_quote_source,
    close_verified_at: row.outcome_quote_verified_at, close_verification: row.outcome_quote_verification },
  { now: new Date(resolved) });
}

/**
 * Sélection conservatrice : séance attendue exacte ET attestation explicite de clôture.
 * Les cotations intrajournalières, anciennes sans provenance, des places non prises en
 * charge ou du mauvais jour restent en attente. Un jour férié exige une revue humaine.
 */
export function findClosingQuote(db, ticker, deadline, { now = new Date(), timezone = 'Europe/Paris', today = null } = {}) {
  const expected = expectedClosingDate(deadline, { ticker });
  const localToday = marketDate(now, marketSchedule(ticker)?.timezone || timezone);
  const asOf = today || localToday;
  if (!ticker || !expected || expected > asOf || expected > localToday) return null;
  const row = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date = ?').get(ticker, expected);
  if (!row || !Number.isFinite(row.close) || row.close <= 0 || !hasVerifiedClose(row, { now })) return null;
  return row;
}
