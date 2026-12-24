/**
 * Registre public des prévisions (track record) — ce qu’AEGIS a annoncé et ce qui s'est réellement passé.
 *
 * Deux sources strictement séparées, jamais additionnées :
 * - **Prévisions réelles** (`forecasts`) : seules les prévisions résolues dont la clôture d'échéance est
 *   attestée (`hasVerifiedOutcome`) sont comptées ; démonstration et provenance non vérifiée exclues.
 * - **Rejeu historique** (`model_replay_forecasts`) : le modèle de production rejoué point-in-time sur
 *   l'historique réel (walk-forward). Utile tant que peu de prévisions réelles sont échues ; ce n'est pas un
 *   historique de prévisions publiées.
 *
 * Mesures : couverture de la fourchette P10–P90 face à la cible de 80 % (intervalle de Wilson à 95 %),
 * dépassements bas/haut, et pour la direction (ADR-019) le taux de réussite **toujours** accompagné de la
 * meilleure règle constante et de l'exactitude équilibrée (50 % = hasard). Les intervalles de Wilson
 * supposent des observations indépendantes : les échéances qui se chevauchent et les titres d'une même date
 * sont corrélés, ils sont donc optimistes (voir docs/research/DIRECTION-REPORT-2026-12-21.md pour un bootstrap par dates).
 *
 * Empreinte : chaîne SHA-256 des champs d'émission (immuables) de chaque prévision réelle, dans l'ordre
 * d'émission. Un tiers qui conserve l'empreinte publiée peut détecter toute réécriture d'une prévision passée.
 */
import crypto from 'node:crypto';
import { FORECAST_HORIZON_DAYS } from './horizons.js';
import { isUntrustedSource } from './marketQuotes.js';
import { attestedForecasts } from './resolvedForecasts.js';
import { WALK_FORWARD_VERSION } from './walkForward.js';

export const TRACK_RECORD_VERSION = 'aegis-track-record-1.0.0';
export const NOMINAL_BAND_COVERAGE = 0.8;
/** Fixed first link of the published chain. Changing it would look like a rewrite of every past forecast. */
const GENESIS_HEAD = 'fc79ca88ee8932c3d68fe7cadf60709eb2915adf9f4e92fab88a4bc177134bcb';

const round = (value, digits = 4) => (value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits)));

/** Intervalle de Wilson (score) pour une proportion ; null si n = 0. */
export function wilsonInterval(successes, n, { z = 1.959964 } = {}) {
  if (!Number.isInteger(n) || n <= 0) return null;
  if (!Number.isFinite(successes) || successes < 0 || successes > n) throw new RangeError('successes must be between 0 and n.');
  const p = successes / n;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return [round(Math.max(0, centre - half)), round(Math.min(1, centre + half))];
}

/**
 * Agrège des compteurs en statistiques publiables.
 * @param {{n:number, inBand:number, below:number, above:number, hits:number, directional:number, up:number, calledUp:number, upHits:number, downHits:number}} c
 */
export function summarizeCounts(c) {
  if (!c || !c.n) {
    return { n: 0, band: null, direction: null };
  }
  const down = c.directional - c.up;
  const recallUp = c.up ? c.upHits / c.up : null;
  const recallDown = down ? c.downHits / down : null;
  return {
    n: c.n,
    band: {
      nominal: NOMINAL_BAND_COVERAGE,
      coverage: round(c.inBand / c.n),
      coverage_ci95: wilsonInterval(c.inBand, c.n),
      below_p10: round(c.below / c.n),
      above_p90: round(c.above / c.n),
      // Fourchette calibrée si l'intervalle de Wilson contient la cible ; sinon trop étroite ou trop large.
      verdict: (() => {
        const ci = wilsonInterval(c.inBand, c.n);
        if (!ci) return null;
        if (ci[1] < NOMINAL_BAND_COVERAGE) return 'trop_etroite';
        if (ci[0] > NOMINAL_BAND_COVERAGE) return 'trop_large';
        return 'conforme';
      })(),
    },
    direction: c.directional ? {
      n: c.directional,
      hit_rate: round(c.hits / c.directional),
      hit_rate_ci95: wilsonInterval(c.hits, c.directional),
      best_constant_rule: round(Math.max(c.up, down) / c.directional),
      best_constant_rule_label: c.up >= down ? 'toujours_haussier' : 'toujours_baissier',
      balanced_accuracy: recallUp === null || recallDown === null ? null : round((recallUp + recallDown) / 2),
      share_called_up: round(c.calledUp / c.directional),
      note: 'Balanced accuracy 0.5 = chance. The hit rate alone is not a measure of skill.',
    } : null,
  };
}

const COUNT_COLUMNS = `COUNT(*) AS n,
  SUM(CASE WHEN outcome_price >= p10 AND outcome_price <= p90 THEN 1 ELSE 0 END) AS inBand,
  SUM(CASE WHEN outcome_price < p10 THEN 1 ELSE 0 END) AS below,
  SUM(CASE WHEN outcome_price > p90 THEN 1 ELSE 0 END) AS above,
  SUM(CASE WHEN p50 <> reference_price AND outcome_price <> reference_price THEN 1 ELSE 0 END) AS directional,
  SUM(CASE WHEN p50 <> reference_price AND outcome_price <> reference_price AND (p50 > reference_price) = (outcome_price > reference_price) THEN 1 ELSE 0 END) AS hits,
  SUM(CASE WHEN p50 <> reference_price AND outcome_price > reference_price THEN 1 ELSE 0 END) AS up,
  SUM(CASE WHEN p50 > reference_price AND outcome_price <> reference_price THEN 1 ELSE 0 END) AS calledUp,
  SUM(CASE WHEN p50 > reference_price AND outcome_price > reference_price THEN 1 ELSE 0 END) AS upHits,
  SUM(CASE WHEN p50 < reference_price AND outcome_price < reference_price THEN 1 ELSE 0 END) AS downHits`;

function countsFromRows(rows) {
  const c = { n: 0, inBand: 0, below: 0, above: 0, directional: 0, hits: 0, up: 0, calledUp: 0, upHits: 0, downHits: 0 };
  for (const r of rows) {
    c.n += 1;
    if (r.outcome_price >= r.p10 && r.outcome_price <= r.p90) c.inBand += 1;
    if (r.outcome_price < r.p10) c.below += 1;
    if (r.outcome_price > r.p90) c.above += 1;
    if (r.p50 === r.reference_price || r.outcome_price === r.reference_price) continue;
    c.directional += 1;
    const calledUp = r.p50 > r.reference_price;
    const wentUp = r.outcome_price > r.reference_price;
    if (calledUp === wentUp) c.hits += 1;
    if (wentUp) c.up += 1;
    if (calledUp) c.calledUp += 1;
    if (calledUp && wentUp) c.upHits += 1;
    if (!calledUp && !wentUp) c.downHits += 1;
  }
  return c;
}

/** Chaîne SHA-256 des champs d'émission (dans l'ordre d'émission puis d'identifiant). */
export function registryFingerprint(rows) {
  let head = GENESIS_HEAD;
  const sorted = [...rows].sort((a, b) => a.issued_at.localeCompare(b.issued_at) || a.id.localeCompare(b.id));
  for (const r of sorted) {
    const payload = JSON.stringify([r.id, r.ticker, r.horizon, r.issued_at, r.target_date, r.reference_price, r.p10, r.p50, r.p90]);
    head = crypto.createHash('sha256').update(head).update('\n').update(payload).digest('hex');
  }
  return { algorithm: 'sha256-chain', fields: ['id', 'ticker', 'horizon', 'issued_at', 'target_date', 'reference_price', 'p10', 'p50', 'p90'], count: sorted.length, head };
}

/**
 * Registre complet.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{now?: Date, recentLimit?: number, directionalSignalValidated?: boolean}} [options]
 */
export function buildTrackRecord(db, { now = new Date(), recentLimit = 200, directionalSignalValidated = false } = {}) {
  const all = db.prepare(`SELECT id, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, status, resolved_at, outcome_price,
      outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification, source, direction_correct, in_band
    FROM forecasts ORDER BY issued_at ASC, id ASC`).all();
  const published = all.filter((r) => !isUntrustedSource(r.source));
  const resolved = published.filter((r) => r.status === 'resolved');
  const attested = new Set(attestedForecasts(db, { now }).map((r) => r.id));
  const verified = resolved.filter((r) => attested.has(r.id) && [r.p10, r.p50, r.p90, r.reference_price, r.outcome_price].every(Number.isFinite));
  const horizons = Object.keys(FORECAST_HORIZON_DAYS);
  const byHorizon = Object.fromEntries(horizons.map((h) => [h, summarizeCounts(countsFromRows(verified.filter((r) => r.horizon === h)))]));

  const replayRows = db.prepare(`SELECT horizon, ${COUNT_COLUMNS}, COUNT(DISTINCT ticker) AS tickers, MIN(issued_at) AS first_issued, MAX(resolved_at) AS last_resolved
    FROM model_replay_forecasts WHERE model_version = ? GROUP BY horizon ORDER BY horizon`).all(WALK_FORWARD_VERSION);

  return {
    version: TRACK_RECORD_VERSION,
    generated_at: now.toISOString(),
    live: {
      published: published.length,
      open: published.filter((r) => r.status === 'open').length,
      resolved: resolved.length,
      resolved_verified: verified.length,
      resolved_unverified: resolved.length - verified.length,
      excluded_untrusted: all.length - published.length,
      overall: summarizeCounts(countsFromRows(verified)),
      by_horizon: byHorizon,
      fingerprint: registryFingerprint(published),
      recent: verified.slice(-recentLimit).reverse().map((r) => ({
        id: r.id, ticker: r.ticker, horizon: r.horizon, issued_at: r.issued_at, target_date: r.target_date,
        reference_price: r.reference_price, p10: r.p10, p50: r.p50, p90: r.p90,
        outcome_price: r.outcome_price, outcome_date: r.outcome_quote_date, outcome_source: r.outcome_quote_source,
        in_band: r.outcome_price >= r.p10 && r.outcome_price <= r.p90 ? 1 : 0,
        side: r.outcome_price < r.p10 ? 'below' : r.outcome_price > r.p90 ? 'above' : 'inside',
      })),
    },
    replay: {
      model_version: WALK_FORWARD_VERSION,
      by_horizon: Object.fromEntries(replayRows.map((row) => [row.horizon, {
        ...summarizeCounts(row), tickers: row.tickers, first_issued: row.first_issued, last_resolved: row.last_resolved,
      }])),
      note: 'Point-in-time replay of the production model on real history; overlapping maturities (optimistic intervals). These are not published forecasts.',
    },
    directional_call: {
      validated: directionalSignalValidated === true,
      decision: 'ADR-019',
      report: 'docs/research/DIRECTION-REPORT-2026-12-21.md',
      summary: directionalSignalValidated === true
        ? 'Directional signal declared validated by the operator.'
        : 'The direction of the median does not beat chance over 10 years of Paris prices: no buy or sell call is issued.',
    },
  };
}
