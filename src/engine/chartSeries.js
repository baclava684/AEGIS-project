/**
 * Séries de chandeliers OHLC + indicateurs pour le terminal.
 *
 * Clean-room : construction maison à partir du schéma local (`quotes_daily`).
 * Règles de provenance :
 * - Priorité aux cours « éligibles » (marqueurs d'exclusion absents, cf. sourcePolicy) ;
 * - à défaut, repli explicite sur les cours de démonstration avec `mode: 'demo'`
 *   et un avertissement — aucune donnée fictive n'est présentée comme réelle ;
 * - les indicateurs sont descriptifs (visualisation), jamais une prévision.
 */
import { isUntrustedSource } from './marketQuotes.js';
import { sma, ema, rsi, macd, bollinger } from './indicators.js';

/** Tickers locaux : lettres, chiffres et suffixes boursiers courants (24 car. max). */
export const TICKER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.^_-]{0,23}$/;

export const CHART_SESSIONS = Object.freeze({ min: 20, max: 400, default: 120 });

/**
 * Séances d'amorçage chargées avant la fenêtre affichée. Mesure de l'audit récursif
 * (ADR-018, `npm run research:bias-audit`) : RSI 14 se stabilise vers 80 séances et MACD
 * (12, 26, 9) vers 150 (écart < 0,1 %). Sans cet amorçage, le début du graphique affichait
 * des RSI/MACD dépendant de la longueur de la fenêtre choisie.
 */
export const INDICATOR_WARMUP_SESSIONS = 150;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/** Clôtures finies uniquement (les colonnes open/high/low peuvent être nulles dans l'historique). */
function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Construit la réponse du graphique : chandeliers, indicateurs alignés et métadonnées.
 * @param {object} db base SQLite (lecture seule acceptée)
 * @param {string} rawTicker ticker tel que reçu de l'API
 * @param {{sessions?: number}} options nombre de séances demandées (borné)
 * @returns {object} payload JSON
 * @throws {Error} statusCode 400 (ticker/sessions invalides) ou 404 (société inconnue)
 */
export function buildChartSeries(db, rawTicker, { sessions = CHART_SESSIONS.default } = {}) {
  const ticker = String(rawTicker || '').trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) throw httpError(400, 'Ticker invalide.');
  if (!Number.isInteger(sessions) || sessions < CHART_SESSIONS.min || sessions > CHART_SESSIONS.max) {
    throw httpError(400, `sessions doit être un entier entre ${CHART_SESSIONS.min} et ${CHART_SESSIONS.max}.`);
  }
  const company = db.prepare('SELECT ticker, name, currency FROM companies WHERE ticker = ?').get(ticker);
  if (!company) throw httpError(404, `Société introuvable : ${ticker}`);

  const rows = db.prepare(`
    SELECT date, open, high, low, close, volume, source
    FROM quotes_daily
    WHERE ticker = ? AND date <= date('now')
    ORDER BY date DESC
    LIMIT ?
  `).all(ticker, (sessions + INDICATOR_WARMUP_SESSIONS) * 3); // sur-récolte : les lignes non éligibles sont écartées ensuite

  const eligible = rows.filter((r) => !isUntrustedSource(r.source) && finite(r.close) && r.close > 0);
  const warnings = [];
  let mode;
  let chosen;
  let excluded = 0;
  if (eligible.length >= 2) {
    mode = 'eligible';
    chosen = eligible;
    excluded = rows.length - eligible.length;
    if (excluded > 0) warnings.push(`${excluded} cours non éligibles écartés (démonstration ou provenance incertaine).`);
  } else {
    mode = 'demo';
    chosen = rows.filter((r) => finite(r.close) && r.close > 0);
    warnings.push('Aucun cours éligible : affichage des cours de démonstration, exclus de la recherche et de la calibration.');
    if (chosen.length === 0) warnings.push('Aucun cours disponible pour ce titre.');
  }
  // Les lignes sont en ordre décroissant : on garde les `sessions` plus récentes, plus
  // l'amorçage des indicateurs, puis on remonte.
  const displayed = Math.min(sessions, chosen.length);
  chosen = chosen.slice(0, displayed + INDICATOR_WARMUP_SESSIONS);
  const warmup = chosen.length - displayed;
  if (displayed > 0 && warmup < INDICATOR_WARMUP_SESSIONS) {
    warnings.push(`Amorçage partiel des indicateurs (${warmup}/${INDICATOR_WARMUP_SESSIONS} séances antérieures) : RSI et MACD approximatifs en début de graphique.`);
  }

  // Ordre chronologique ascendant (index 0 = séance la plus ancienne).
  const history = [...chosen].reverse().map((r) => ({
    date: r.date,
    open: finite(r.open) ? r.open : null,
    high: finite(r.high) ? r.high : null,
    low: finite(r.low) ? r.low : null,
    close: r.close,
    volume: finite(r.volume) ? r.volume : null,
  }));

  // Indicateurs calculés sur l'historique complet, puis coupés à la fenêtre affichée.
  const closes = history.map((c) => c.close);
  const cut = (series) => series.slice(warmup);
  const candles = cut(history);
  const macdSeries = cut(macd(closes));
  const boll = cut(bollinger(closes, { period: 20, mult: 2 }));

  return {
    ticker: company.ticker,
    name: company.name,
    currency: company.currency,
    mode,
    sessions: candles.length,
    candles,
    indicators: {
      sma20: cut(sma(closes, 20)),
      sma50: cut(sma(closes, 50)),
      ema20: cut(ema(closes, 20)),
      rsi14: cut(rsi(closes, 14)),
      macd: macdSeries.map((m) => m.macd),
      macd_signal: macdSeries.map((m) => m.signal),
      macd_histogram: macdSeries.map((m) => m.histogram),
      bollinger_upper: boll.map((b) => b.upper),
      bollinger_middle: boll.map((b) => b.middle),
      bollinger_lower: boll.map((b) => b.lower),
    },
    meta: {
      first_date: candles[0]?.date ?? null,
      last_date: candles[candles.length - 1]?.date ?? null,
      source: mode === 'eligible' ? 'cours éligibles locaux' : 'cours de démonstration',
      excluded_rows: excluded,
      indicator_warmup_sessions: warmup,
      computed_at: new Date().toISOString(),
      warnings,
    },
  };
}
