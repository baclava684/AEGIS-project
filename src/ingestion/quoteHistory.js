/**
 * Historique de cours journaliers réels et attestation de clôture.
 *
 * Sans historique, l'application ne peut ni calculer de volatilité, ni backtester, ni résoudre une
 * prévision : le relevé ponctuel du cours ne suffit pas. Ce module rapatrie les barres journalières
 * (Yahoo chart, repli Stooq CSV) et les dividendes détachés, puis atteste chaque clôture d'une séance
 * terminée : l'attestation est la déclaration de l'opérateur qu'une barre a été relevée auprès d'une
 * source nommée au moins une heure après la clôture de la place (règle `hasVerifiedClose`). Elle n'est
 * jamais apposée sur la séance en cours ni sur une source de démonstration.
 */
import { addCalendarDays, contradictsItsSession, exchangeOf, hasVerifiedClose, isUntrustedSource, isValidCivilDate, isYetToCome, marketDate, marketSchedule, withoutImpossible } from '../engine/marketQuotes.js';
import { isTradingDay } from '../engine/exchangeCalendar.js';
import { assessHistory, parseYahooSplits } from './historyQuality.js';
import { closeBefore, currencyUnit, dividendInMajorUnit, quotedInSubunit } from './currencyUnits.js';
import { withLastClose } from './yahooLastClose.js';
import { rollBack } from '../db/transaction.js';

const DEFAULT_YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/{ticker}';
const MAX_BARS = 6_000; // ~ 24 ans de séances : borne de sécurité

/**
 * Barres fantômes de jour férié (TD-018). Certains fournisseurs publient une barre les jours de fermeture
 * de la place, recopiant la clôture précédente : O = H = L = C et volume nul ou absent (constaté : 444 titres
 * parisiens le 2019-12-25). Une telle barre fausse rendements et volatilité (faux rendement nul) : elle est
 * écartée. Une barre de jour férié avec volume ou amplitude réels est conservée et comptée (le calendrier
 * pourrait être en défaut : fermeture exceptionnelle levée, place mal identifiée).
 *
 * @returns {{ bars: object[], dropped: string[], suspicious: string[] }}
 */
export function dropPhantomHolidayBars(bars, ticker) {
  const exchange = exchangeOf(ticker);
  if (!exchange) return { bars, dropped: [], suspicious: [] };
  const kept = [];
  const dropped = [];
  const suspicious = [];
  for (const bar of bars) {
    if (isTradingDay(exchange, bar.date)) { kept.push(bar); continue; }
    const prices = [bar.open, bar.high, bar.low, bar.close].filter((v) => v !== null && v !== undefined);
    const flat = prices.every((v) => v === bar.close);
    const noVolume = bar.volume === null || bar.volume === undefined || bar.volume === 0;
    if (flat && noVolume) { dropped.push(bar.date); continue; }
    suspicious.push(bar.date);
    kept.push(bar);
  }
  return { bars: kept, dropped, suspicious };
}

/**
 * Attestation renforcée d'une clôture de consensus (TD-002) : seulement si au moins deux fournisseurs
 * **distincts** concordent (statut `consensus` de `computeQuoteConsensus`) ; une clôture contestée
 * (`disputed`) ou d'un seul fournisseur n'est jamais attestée par cette voie. Le texte nomme les fournisseurs
 * et l'écart observé. « Distincts » ne veut pas dire « indépendants » : deux fournisseurs peuvent reprendre
 * la même origine (bourse, agrégateur).
 *
 * @param {object} quote cotation de consensus (ticker, date, close, source)
 * @param {{status: string, spread_bps: number, contributing: Array<{provider_id: string}>}} consensus
 */
export function attestConsensusClose(quote, consensus, { now = new Date() } = {}) {
  if (!quote || !consensus || consensus.status !== 'consensus' || isUntrustedSource(quote.source)) return quote;
  const providers = [...new Set((consensus.contributing || []).map((c) => c.provider_id).filter(Boolean))].sort();
  if (providers.length < 2) return attestClose(quote, { now });
  const verifiedAt = now.toISOString();
  const candidate = {
    ...quote,
    close_verified_at: verifiedAt,
    close_verification: `Matching close across ${providers.length} distinct providers (${providers.join(', ')}), maximum spread ${consensus.spread_bps} bp, recorded after the session close (${verifiedAt}); automatic operator attestation, not cryptographic.`,
  };
  return hasVerifiedClose(candidate, { now }) ? candidate : quote;
}

/** Appose l'attestation de clôture si (et seulement si) la règle de clôture l'accepte. */
export function attestClose(quote, { now = new Date() } = {}) {
  if (!quote || isUntrustedSource(quote.source) || quote.close_verified_at) return quote;
  const verifiedAt = now.toISOString();
  const candidate = {
    ...quote,
    close_verified_at: verifiedAt,
    close_verification: `Daily bar retrieved from ${String(quote.source).split(':')[0]} after the session close (${verifiedAt}); automatic operator attestation, not cryptographic.`,
  };
  return hasVerifiedClose(candidate, { now }) ? candidate : quote;
}

/** Date de séance d'un horodatage, dans le fuseau de la place (jamais en UTC brut). */
/** A moment in seconds that a date can hold. One absurd moment among a thousand made the whole history unreadable, and null was read as 1970. */
const isMoment = (value) => num(value) !== null && Number(value) > 0 && Number(value) < 8.64e12;

function sessionDate(epochSeconds, timezone) {
  return marketDate(new Date(epochSeconds * 1000), timezone);
}

const num = (value) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

/** Réponse Yahoo chart (interval=1d) → barres journalières + dividendes. */
export function parseYahooHistory(payload, ticker, { now = new Date(), sourceName = 'quotes_history' } = {}) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  const result = withLastClose(data?.chart?.result?.[0]);
  if (!result) throw new Error(`History unavailable for ${ticker}.`);
  const timezone = marketSchedule(ticker)?.timezone || result.meta?.exchangeTimezoneName || 'Europe/Paris';
  const ts = Array.isArray(result.timestamp) ? result.timestamp : [];
  const q = result.indicators?.quote?.[0] || {};
  const adj = result.indicators?.adjclose?.[0]?.adjclose || [];
  const today = marketDate(now, timezone);
  const { currency, factor } = currencyUnit(result.meta?.currency);
  const price = (value) => { const n = num(value); return n === null ? null : factor === 1 ? n : Number((n * factor).toFixed(6)); };
  const byDate = new Map();
  for (let i = 0; i < ts.length && i < MAX_BARS * 2; i += 1) {
    const close = price(q.close?.[i]);
    if (!isMoment(ts[i]) || close === null || close <= 0) continue; // barre vide : ignorée, jamais 0
    const date = sessionDate(Number(ts[i]), timezone);
    if (!isValidCivilDate(date) || date > today) continue;
    if (byDate.has(date)) continue; // doublon de date : première barre conservée (yfinance keep='first')
    byDate.set(date, {
      ticker, date, open: price(q.open?.[i]), high: price(q.high?.[i]), low: price(q.low?.[i]), close,
      volume: num(q.volume?.[i]), adj_close: price(adj[i]), source: `${sourceName}:yahoo-chart`,
    });
  }
  const dividends = Object.values(result.events?.dividends || {})
    .map((d) => ({ date: isMoment(d?.date) ? sessionDate(Number(d.date), timezone) : null, amount: num(d?.amount) === null ? null : dividendInMajorUnit(num(d.amount), result.meta?.currency, closeBefore(result, Number(d.date))) }))
    .filter((d) => d.date && isValidCivilDate(d.date) && d.date <= today && d.amount !== null && d.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const holidays = dropPhantomHolidayBars([...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), ticker);
  const bars = holidays.bars.slice(-MAX_BARS);
  // Splits (`events.splits`) + qualité des barres : détection seule, aucune valeur n'est modifiée.
  // Champs additifs : `splits` ([{ date, numerator, denominator, splitRatio, ratio }]) et `quality` (comptes par drapeau).
  const splits = parseYahooSplits(result.events, timezone).filter((s) => s.date <= today);
  return {
    bars,
    dividends,
    splits,
    quality: assessHistory(bars, { ticker, splits }).summary,
    holiday_bars: { dropped: holidays.dropped, suspicious: holidays.suspicious },
    currency,
  };
}

/** CSV Stooq complet (`Date,Open,High,Low,Close,Volume`) → barres journalières. */
export function parseStooqHistory(csv, ticker, { now = new Date(), sourceName = 'quotes_history' } = {}) {
  if (quotedInSubunit(ticker)) throw new Error(`Stooq gives no currency for ${ticker}, quoted in hundredths: not read.`);
  const lines = String(csv || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error(`Empty Stooq history for ${ticker}.`);
  const header = lines[0].toLowerCase().split(',').map((h) => h.trim());
  const col = (name) => header.indexOf(name);
  if (col('date') < 0 || col('close') < 0) throw new Error(`Unexpected Stooq history for ${ticker}.`);
  const today = marketDate(now, marketSchedule(ticker)?.timezone || 'Europe/Paris');
  const bars = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map((c) => c.trim());
    const date = cells[col('date')];
    const close = num(cells[col('close')]);
    if (!isValidCivilDate(date) || date > today || close === null || close <= 0) continue;
    const get = (name) => (col(name) >= 0 ? num(cells[col(name)]) : null);
    bars.push({ ticker, date, open: get('open'), high: get('high'), low: get('low'), close, volume: get('volume'), adj_close: null, source: `${sourceName}:stooq-csv` });
  }
  const holidays = dropPhantomHolidayBars(bars, ticker);
  return { bars: holidays.bars.slice(-MAX_BARS), dividends: [], holiday_bars: { dropped: holidays.dropped, suspicious: holidays.suspicious }, currency: null };
}

/** Symbole Stooq : `MC.PA` → `mc.fr`, `ASML.AS` → `asml.nl`. */
export function stooqHistorySymbol(ticker) {
  const [base, suffix] = String(ticker).toLowerCase().split('.');
  const map = { pa: 'fr', as: 'nl', de: 'de', l: 'uk' };
  return suffix ? `${base}.${map[suffix] || suffix}` : `${base}.us`;
}

/**
 * Historique d'un titre : Yahoo d'abord, Stooq en repli. `range` Yahoo : `10y` au premier passage,
 * `1mo` ensuite (révisions et séances manquées comprises).
 */
export async function fetchQuoteHistory({ ticker, range = '1mo', fetchText, fetchImpl, timeoutMs = 20_000, yahooTemplate = DEFAULT_YAHOO, now = () => new Date() }) {
  const errors = [];
  try {
    const url = new URL(yahooTemplate.replace('{ticker}', encodeURIComponent(ticker)));
    url.searchParams.set('interval', '1d');
    url.searchParams.set('range', range);
    url.searchParams.set('events', 'div|splits');
    const body = await fetchText(url.toString(), { fetchImpl, timeoutMs, headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; AEGIS/1.0)' } });
    const parsed = parseYahooHistory(body, ticker, { now: now() });
    if (parsed.bars.length) return { ...parsed, provider: 'yahoo' };
    errors.push('yahoo: no bars');
  } catch { errors.push('yahoo'); }
  try {
    const body = await fetchText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqHistorySymbol(ticker))}&i=d`, { fetchImpl, timeoutMs, headers: { Accept: 'text/csv' } });
    const parsed = parseStooqHistory(body, ticker, { now: now() });
    if (parsed.bars.length) return { ...parsed, provider: 'stooq' };
    errors.push('stooq: no bars');
  } catch { errors.push('stooq'); }
  throw new Error(`History unavailable for ${ticker} (${errors.join(', ')}).`);
}

/** What AEGIS reads by itself, as opposed to a file that the person imported. */
const OWN_SOURCES = /^(quotes|history|yahoo|tiingo|twelve_data|eodhd|alpha_vantage|polygon|finnhub|fmp|stooq|consensus)[_:]/;
/**
 * Closes that AEGIS stored from its sources and that their own session contradicts: taken out, as if the source had given none. A single one, divided by a hundred, takes the volatility
 * of a stock from 27 % to 1,352 % a year, sets alerts off and can value or trade a simulated position at that price. The source is asked again each day, and may have corrected it.
 * @returns {Array<{ date: string, close: number, low: number, high: number }>}
 */
export function dropContradictedCloses(db, ticker) {
  const rows = db.prepare('SELECT id, date, close, low, high, source FROM quotes_daily WHERE ticker = ? AND high > 0 AND low > 0 AND (close < low OR close > high)').all(ticker)
    .filter((row) => OWN_SOURCES.test(row.source) && contradictsItsSession(row));
  const next = db.prepare('SELECT id, date, open, high, low, close, volume, source FROM quotes_daily WHERE ticker = ? AND date > ? ORDER BY date LIMIT 1'); const remove = db.prepare('DELETE FROM quotes_daily WHERE id = ?');
  // The sessions without a trade that follow repeat the same close.
  const repeats = (row, after) => row && OWN_SOURCES.test(row.source) && !(row.volume > 0) && [row.open, row.high, row.low, row.close].every((price) => price === after.close);
  for (const row of [...rows]) for (let copy = next.get(ticker, row.date); repeats(copy, row); copy = next.get(ticker, copy.date)) rows.push(copy);
  return rows.map(({ id, date, close, low, high }) => { remove.run(id); return { date, close, low, high }; });
}

/** No exchange that AEGIS follows closes for so long: beyond, sessions are missing. */
const LONGEST_CLOSURE_DAYS = 10;

/**
 * Sessions missing from the last year: AEGIS was off, and a month of prices is not enough to catch up. A stock suspended for real is asked in full each day,
 * for a year at most: one request, as for the others.
 * @param {string} today
 */
export function hasMissingSessions(db, ticker, today) {
  const dates = db.prepare("SELECT date FROM quotes_daily WHERE ticker = ? AND source NOT LIKE 'seed:%' AND date >= ? ORDER BY date").all(ticker, addCalendarDays(today, -365)).map((row) => row.date);
  return [...dates, today].some((date, i, all) => i > 0 && Date.parse(date) - Date.parse(all[i - 1]) > LONGEST_CLOSURE_DAYS * 86_400_000);
}

/**
 * Persistance idempotente (clé ticker + date). Une barre déjà attestée garde son attestation tant que
 * la clôture ne change pas ; une révision de clôture retire l'attestation puis la réappose si la règle
 * l'accepte encore. `alsoWrite` : écrit dans la même transaction, tout ou rien.
 */
export function persistQuoteHistory(db, bars, { now = new Date(), alsoWrite = null } = {}) {
  const stamp = now.toISOString();
  const stmt = db.prepare(`
    INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated, close_verified_at, close_verification)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    ON CONFLICT(ticker, date) DO UPDATE SET
      open=excluded.open, high=excluded.high, low=excluded.low, volume=excluded.volume,
      adj_close=COALESCE(excluded.adj_close, quotes_daily.adj_close), updated=excluded.updated,
      close_verified_at=CASE WHEN quotes_daily.close=excluded.close AND quotes_daily.close_verified_at IS NOT NULL
        THEN quotes_daily.close_verified_at ELSE excluded.close_verified_at END,
      close_verification=CASE WHEN quotes_daily.close=excluded.close AND quotes_daily.close_verified_at IS NOT NULL
        THEN quotes_daily.close_verification ELSE excluded.close_verification END,
      source=CASE WHEN quotes_daily.close=excluded.close AND quotes_daily.close_verified_at IS NOT NULL
        THEN quotes_daily.source ELSE excluded.source END,
      close=excluded.close
  `);
  let written = 0;
  let attested = 0;
  db.exec('BEGIN');
  try {
    for (const bar of bars || []) {
      if (!bar?.ticker || !isValidCivilDate(bar.date) || isYetToCome(bar.date, now) || !Number.isFinite(bar.close) || bar.close <= 0 || contradictsItsSession(bar)) continue;
      const row = attestClose(withoutImpossible(bar), { now });
      if (row.close_verified_at) attested += 1;
      stmt.run(`q_${row.ticker}_${row.date}`, row.ticker, row.date, row.open ?? null, row.high ?? null, row.low ?? null, row.close,
        row.volume ?? null, row.adj_close ?? null, row.source, stamp, stamp, row.close_verified_at ?? null, row.close_verification ?? null);
      written += 1;
    }
    alsoWrite?.();
    db.exec('COMMIT');
  } catch (err) {
    rollBack(db);
    throw err;
  }
  return { written, attested };
}
