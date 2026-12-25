import { httpError } from '../../errors.js';
import { buildMarketFeatures } from '../forecasting.js';
import { hasVerifiedClose, marketSchedule } from '../marketQuotes.js';
import { daysBetween } from './shared.js';

/** Interroge les sources de cours ; leur panne dégrade l'analyse, elle ne l'arrête pas. */
async function fetchQuote({ ingestion, logger }, { ticker, correlationId }) {
  try {
    return await ingestion.fetchQuote(ticker);
  } catch (err) {
    logger?.warn(`Stage 1 INGEST degraded for ${ticker}`, { job: 'pipeline', correlationId, context: { error: err.message } });
    return { data: null, degraded: true, sourcesDown: ['quotes_primary', 'quotes_fallback'] };
  }
}

/**
 * ÉTAGE 1 — INGEST : cours de référence, historique et mesures de marché, au même instant.
 * Sans aucun cours utilisable, l'analyse est refusée (422).
 */
export async function ingestPrices({ db, ingestion, logger }, run) {
  const { ticker, now, nowMs, quoteToday, timezone } = run;
  let quoteRes = await fetchQuote({ ingestion, logger }, run);
  const quotes = db.prepare('SELECT ticker, date, close, volume, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 280').all(ticker, quoteToday);
  const eligibleQuote = quoteRes.data?.date <= quoteToday ? quoteRes.data : null;
  const reference = eligibleQuote || quotes[0];
  const refPrice = reference?.close;
  if (!Number.isFinite(refPrice) || refPrice <= 0) throw httpError(422, `No reference price available for ${ticker}`);
  const quoteAgeDays = daysBetween(reference.date, nowMs);
  if (quoteAgeDays > 7) {
    quoteRes = { ...quoteRes, degraded: true, sourcesDown: [...new Set([...quoteRes.sourcesDown, 'quote_stale'])] };
  }
  quoteRes.data = reference;

  // La collecte de l'étage 1 peut apposer l'attestation quelques millisecondes APRÈS l'instant `now`
  // de l'analyse : pour une analyse courante, on vérifie à l'instant réel (jamais pour une analyse
  // rejouée dans le passé, où une attestation postérieure reste refusée). The measures of the market use the same moment: otherwise the latest session, just attested, was left out of them.
  const verifyAt = Math.abs(Date.now() - nowMs) < 5 * 60_000 ? new Date(Math.max(nowMs, Date.now())) : now;
  // Le cours de référence est ajouté s'il vient d'être ingéré et n'est pas
  // encore visible dans la fenêtre SQL.
  const marketFeatures = buildMarketFeatures([reference, ...quotes], {
    now: verifyAt,
    ticker,
    timezone: marketSchedule(ticker)?.timezone || timezone,
  });
  const referenceVerified = hasVerifiedClose({ ...reference, ticker }, { now: verifyAt });
  return { quoteRes, quotes, reference, refPrice, marketFeatures, referenceVerified };
}
