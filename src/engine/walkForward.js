/**
 * Validation walk-forward du modèle de prévision sur l'historique RÉEL des cours.
 *
 * Pour chaque titre et chaque date d'origine passée (une par mois de séances), le modèle de marché
 * (`buildMarketFeatures` + `projectForecastDistribution`, sans couches d'information) est rejoué avec les
 * seules clôtures connues à cette date, puis résolu comme une prévision réelle (direction = sens de P50
 * par rapport au cours de référence ; bande = P10–P90) contre la clôture réalisée à l'échéance.
 *
 * Usages :
 * - mesurer la qualité du modèle (couverture P10–P90, Brier, score de compétence, perte pinball) ;
 * - calibrer la LARGEUR et le biais des intervalles quand les prévisions réelles résolues sont encore
 *   trop peu nombreuses. La calibration directionnelle reste réservée aux résultats réels (les couches
 *   d'information n'existent pas dans le rejeu).
 *
 * Point-in-time : aucune donnée postérieure à la date d'origine n'entre dans la projection. Les clôtures
 * historiques sont traitées comme observées à la date d'origine (attestation en mémoire, jamais persistée).
 * Les échéances de 90 jours se chevauchent d'un mois à l'autre et les titres bougent ensemble : la taille
 * d'échantillon effective, mesurée sur les jours d'émission (ADR-049), est bien inférieure au nombre de lignes.
 */
import { dayNumber, effectiveSample } from './dependentSamples.js';
import { FORECAST_MODEL, buildMarketFeatures, projectForecastDistribution } from './forecasting.js';
import { addCalendarDays, isUntrustedSource } from './marketQuotes.js';
import { empiricalIntervalCalibration } from './calibration.js';
import { FORECAST_HORIZON_DAYS } from './horizons.js';
import { DECISION_POLICY } from './intelligence/decision.js';
import { arithmeticMean } from './statistics.js';
import { rollBack } from '../db/transaction.js';

export const WALK_FORWARD_VERSION = `${FORECAST_MODEL.name}@${FORECAST_MODEL.version}/wf-2`;
// Variation d'une séance au-delà de ×2,5 (ou ÷2,5) : rupture probable d'opération sur titres (regroupement,
// division) non ajustée par la source. Aucun facteur n'est inventé : les fenêtres qui la traversent sont exclues.
export const BREAK_LOG_RETURN = Math.log(2.5);

/** Replays needed, all stocks together, to correct the width of the band of a forecast. */
export const MIN_REPLAYS_FOR_CALIBRATION = 50;
const ORIGIN_UTC_TIME = 'T17:45:00.000Z'; // ≥ clôture + 1 h à Paris et Amsterdam, été comme hiver

const round = (v, d = 4) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const meanOrNull = (values) => (values.length ? arithmeticMean(values) : null);

/**
 * Rejoue un titre. `bars` : clôtures réelles (date, close, source), ordre quelconque.
 * Renvoie les prévisions rejouées et résolues (aucune sans échéance atteinte).
 */
export function replaySeries(bars, {
  ticker, horizon = '3M', stepSessions = 21, minHistory = 260, lookback = 260, timezone = 'Europe/Paris', maxOutcomeLagDays = 7,
} = {}) {
  const horizonDays = FORECAST_HORIZON_DAYS[horizon];
  if (!horizonDays) throw new Error(`Unknown horizon: ${horizon}`);
  const series = [...new Map((bars || [])
    .filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.date) && Number.isFinite(b.close) && b.close > 0 && !isUntrustedSource(b.source))
    .map((b) => [b.date, b])).values()].sort((a, b) => a.date.localeCompare(b.date));
  const rows = [];
  let outcomeIndex = 0;
  // Indices de rupture : un saut entre i-1 et i invalide toute fenêtre qui contient les deux séances.
  const breaks = [];
  for (let k = 1; k < series.length; k += 1) {
    if (Math.abs(Math.log(series[k].close / series[k - 1].close)) > BREAK_LOG_RETURN) breaks.push(k);
  }
  const crossesBreak = (from, to) => breaks.some((k) => k > from && k <= to);
  let excludedBreaks = 0;
  for (let i = minHistory - 1; i < series.length; i += stepSessions) {
    const origin = series[i];
    const target = addCalendarDays(origin.date, horizonDays);
    if (outcomeIndex <= i) outcomeIndex = i + 1;
    while (outcomeIndex < series.length && series[outcomeIndex].date < target) outcomeIndex += 1;
    if (outcomeIndex >= series.length) break; // échéance non atteinte : pas de résultat, pas de ligne
    const outcome = series[outcomeIndex];
    if (outcome.date > addCalendarDays(target, maxOutcomeLagDays)) continue; // trou de cotation : pas d'appariement forcé
    if (crossesBreak(Math.max(0, i - lookback + 1), outcomeIndex)) { excludedBreaks += 1; continue; }
    const issuedAt = `${origin.date}${ORIGIN_UTC_TIME}`;
    const window = series.slice(Math.max(0, i - lookback + 1), i + 1).map((b) => ({
      ticker, date: b.date, close: b.close, source: b.source,
      close_verified_at: issuedAt,
      close_verification: 'Walk-forward replica: historical close treated as observed at the origin date (in memory only).',
    }));
    const now = new Date(issuedAt);
    const features = buildMarketFeatures(window, { now, ticker, timezone, lookback });
    if (!features.volatility.measured) continue;
    const projection = projectForecastDistribution(features, { compositeScore: 0, signalCoverage: 0, horizonDays, now });
    const reference = origin.close;
    const predictedMove = projection.p50 - reference;
    const actualMove = outcome.close - reference;
    const directionCorrect = (predictedMove >= 0 && actualMove >= 0) || (predictedMove < 0 && actualMove < 0) ? 1 : 0;
    rows.push({
      ticker, horizon, issued_at: issuedAt, target_date: target, reference_price: reference,
      p10: projection.p10, p50: projection.p50, p90: projection.p90, confidence: projection.confidence,
      outcome_price: outcome.close, outcome_date: outcome.date, resolved_at: `${outcome.date}${ORIGIN_UTC_TIME}`,
      direction_correct: directionCorrect, in_band: outcome.close >= projection.p10 && outcome.close <= projection.p90 ? 1 : 0,
    });
  }
  Object.defineProperty(rows, 'excluded_breaks', { value: excludedBreaks, enumerable: false });
  return rows;
}

/** Perte pinball moyenne (q10, q50, q90), normalisée par le cours de référence. */
function pinball(row) {
  const loss = (q, quantile) => { const d = row.outcome_price - quantile; return d >= 0 ? q * d : (q - 1) * d; };
  return (loss(0.1, row.p10) + loss(0.5, row.p50) + loss(0.9, row.p90)) / 3 / row.reference_price;
}

/** Résumé de qualité ; `now` borne la calibration d'intervalle (pondération temporelle). */
export function summarizeReplay(rows, { now = new Date(), horizonDays = 90 } = {}) {
  const n = rows.length;
  if (!n) return { n: 0, coverage_p10_p90: null, below_p10: null, above_p90: null, brier: null, brier_reference: null, brier_skill_score: null, hit_rate: null, pinball_mean: null, mae_pct: null, effective_sample_size: 0, interval_calibration: null };
  const up = rows.map((r) => r.direction_correct);
  const brier = meanOrNull(rows.map((r) => (r.confidence - r.direction_correct) ** 2));
  const baseRate = meanOrNull(up);
  const brierReference = baseRate * (1 - baseRate);
  const byDay = Map.groupBy(rows, (row) => dayNumber(row.issued_at));
  const sample = effectiveSample([...byDay].map(([day, issued]) => ({ day, n: issued.length, successes: issued.filter((row) => row.in_band).length })), horizonDays);
  return {
    n,
    coverage_p10_p90: round(meanOrNull(rows.map((r) => r.in_band))),
    below_p10: round(meanOrNull(rows.map((r) => (r.outcome_price < r.p10 ? 1 : 0)))),
    above_p90: round(meanOrNull(rows.map((r) => (r.outcome_price > r.p90 ? 1 : 0)))),
    brier: round(brier),
    brier_reference: round(brierReference),
    brier_skill_score: brierReference > 0 ? round(1 - brier / brierReference) : null,
    hit_rate: round(baseRate),
    pinball_mean: round(meanOrNull(rows.map(pinball)), 5),
    mae_pct: round(meanOrNull(rows.map((r) => Math.abs(r.outcome_price - r.p50) / r.reference_price * 100)), 2),
    effective_sample_size: sample ? round(sample.size, 1) : null,
    interval_calibration: empiricalIntervalCalibration(rows, { now }),
  };
}

/**
 * Exécution complète sur la base : tous les titres disposant d'un historique suffisant, rejoués puis
 * persistés (remplacement atomique des lignes de cette version du modèle). Renvoie le résumé global.
 * Asynchrone : cède la main entre deux titres (~0,3 s de calcul par titre sur 10 ans).
 */
export async function runWalkForwardValidation(db, { horizon = '3M', now = new Date(), stepSessions = 21, minHistory = 260, timezone = 'Europe/Paris', tickers = null } = {}) {
  const started = Date.now();
  const list = tickers || db.prepare(`SELECT ticker FROM quotes_daily WHERE source NOT LIKE 'seed:%' AND source NOT LIKE 'unverified:%'
    GROUP BY ticker HAVING COUNT(*) >= ? ORDER BY ticker`).all(minHistory + 70).map((r) => r.ticker);
  const barsStmt = db.prepare('SELECT date, close, source FROM quotes_daily WHERE ticker = ? AND close > 0 ORDER BY date ASC');
  const all = [];
  const perTicker = [];
  let excludedBreaks = 0;
  const tickersWithBreaks = [];
  for (const ticker of list) {
    // Rend la main à la boucle d'événements entre deux titres : le serveur reste réactif.
    await new Promise((resolve) => setImmediate(resolve));
    const rows = replaySeries(barsStmt.all(ticker), { ticker, horizon, stepSessions, minHistory, timezone });
    all.push(...rows);
    if (rows.excluded_breaks) { excludedBreaks += rows.excluded_breaks; tickersWithBreaks.push(ticker); }
    const s = summarizeReplay(rows, { now });
    perTicker.push({ ticker, n: s.n, coverage_p10_p90: s.coverage_p10_p90, brier_skill_score: s.brier_skill_score, mae_pct: s.mae_pct });
  }
  const summary = summarizeReplay(all, { now });
  const runId = `wf_${horizon}_${now.toISOString().replace(/[^0-9]/g, '').slice(0, 14)}`;
  const created = now.toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    // Données dérivées : toutes les versions de l'horizon sont remplacées (volumétrie bornée, une seule version utile).
    db.prepare('DELETE FROM model_replay_forecasts WHERE horizon = ?').run(horizon);
    const ins = db.prepare(`INSERT INTO model_replay_forecasts (id, run_id, model_version, ticker, horizon, issued_at, target_date, reference_price,
      p10, p50, p90, confidence, outcome_price, outcome_date, resolved_at, direction_correct, in_band, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of all) {
      ins.run(`${r.ticker}_${horizon}_${r.issued_at.slice(0, 10)}`, runId, WALK_FORWARD_VERSION, r.ticker, horizon, r.issued_at, r.target_date,
        r.reference_price, r.p10, r.p50, r.p90, r.confidence, r.outcome_price, r.outcome_date, r.resolved_at, r.direction_correct, r.in_band, created);
    }
    db.prepare(`INSERT INTO model_validation_runs (id, model_version, horizon, created, tickers, n, coverage_p10_p90, brier, brier_skill_score,
      pinball_mean, interval_scale, location_bias, duration_ms, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      runId, WALK_FORWARD_VERSION, horizon, created, list.length, summary.n, summary.coverage_p10_p90, summary.brier, summary.brier_skill_score,
      summary.pinball_mean, summary.interval_calibration?.interval_scale ?? null, summary.interval_calibration?.location_bias ?? null,
      Date.now() - started, JSON.stringify({ summary, per_ticker: perTicker, step_sessions: stepSessions, min_history: minHistory,
        excluded_corporate_action_windows: excludedBreaks, tickers_with_breaks: tickersWithBreaks }));
    db.exec('COMMIT');
  } catch (err) {
    rollBack(db);
    throw err;
  }
  return { run_id: runId, tickers: list.length, ...summary, excluded_corporate_action_windows: excludedBreaks, tickers_with_breaks: tickersWithBreaks.length, duration_ms: Date.now() - started };
}

const CALIBRATION_YEARS = 4; // an older result weighs less than 2 % (half-life of 240 days): it is only kept where there are few
const CALIBRATION_ROWS = 1500; // as good as 50,000 (ADR-044), thirty times faster
const recentReplays = new WeakMap(); // the same rows serve every stock of a run

/**
 * Replayed forecasts of all stocks together, resolved before `now`: what the width of the band is calibrated on. When there are many, an even share of the
 * recent ones in the order of their resolution, so that every period and every stock keeps its place.
 * @returns {object[]}
 */
export function replayCalibrationRows(db, { horizon = '3M', now = new Date() } = {}) {
  const nowIso = now.toISOString();
  const { run, n } = db.prepare('SELECT MAX(run_id) AS run, COUNT(*) AS n FROM model_replay_forecasts WHERE model_version = ? AND horizon = ?').get(WALK_FORWARD_VERSION, horizon);
  const key = [run, n, horizon, nowIso.slice(0, 10)].join('|');
  if (recentReplays.get(db)?.key !== key) {
    const all = db.prepare(`SELECT ticker, horizon, reference_price, p10, p50, p90, outcome_price, resolved_at FROM model_replay_forecasts
      WHERE model_version = ? AND horizon = ? AND resolved_at <= ? ORDER BY resolved_at ASC, ticker ASC`).all(WALK_FORWARD_VERSION, horizon, `${nowIso.slice(0, 10)}T23:59:59.999Z`);
    const since = addCalendarDays(nowIso.slice(0, 10), -365 * CALIBRATION_YEARS);
    const recent = all.slice(-Math.max(CALIBRATION_ROWS, all.filter((row) => row.resolved_at > since).length));
    const step = Math.max(1, recent.length / CALIBRATION_ROWS);
    recentReplays.set(db, { key, rows: Array.from({ length: Math.min(recent.length, CALIBRATION_ROWS) }, (_, i) => recent[Math.floor(i * step)]) });
  }
  return recentReplays.get(db).rows.filter((row) => row.resolved_at <= nowIso);
}

export function latestValidation(db, { horizon = '3M' } = {}) {
  const row = db.prepare('SELECT * FROM model_validation_runs WHERE horizon = ? ORDER BY created DESC LIMIT 1').get(horizon);
  if (!row) return null;
  const { details_json: details, ...rest } = row;
  // Same threshold as the decision engine: a gain too small to count is not shown as a skill.
  return { ...rest, skill_demonstrated: Number.isFinite(rest.brier_skill_score) && rest.brier_skill_score >= DECISION_POLICY.min_forecast_skill, details: JSON.parse(details || '{}') };
}
