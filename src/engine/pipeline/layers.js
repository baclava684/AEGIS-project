/**
 * ÉTAGE 3 — les sept couches pondérées. Chaque fonction lit les données déjà chargées et rend un signal déterministe,
 * ou null si la couche ne peut pas être évaluée. Aucune ne connaît les autres.
 */
import { COUNTED_STATUSES, HIGH_YIELD_THRESHOLD_PCT, consolidatePayments } from '../dividends.js';
import { getVerifiedContributorScore, hasExplicitReferencePrice } from '../discord.js';
import { filingCurrency, marketDate } from '../marketQuotes.js';
import { inSharesOf } from '../stockSplits.js';
import { sameYearBefore } from '../yearBefore.js';
import { addDaysIso, clamp, daysBetween } from './shared.js';

function decayFactor(ageDays, halfLifeDays) {
  if (ageDays <= 0) return 1;
  return Math.exp(-Math.LN2 * (ageDays / Math.max(1, halfLifeDays)));
}

function weightedNewsSignal(items, nowMs) {
  const weights = items.map((item) => {
    const impactWeight = item.impact === 'fort' ? 3 : item.impact === 'moyen' ? 2 : 1;
    const age = daysBetween(item.date, nowMs);
    return impactWeight * Math.exp(-Math.LN2 * age / 14);
  });
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return { direction: 0, ageDays: 0, weight: 0 };
  return {
    direction: items.reduce((sum, item, index) => sum + item.sentiment * weights[index], 0) / total,
    ageDays: items.reduce((sum, item, index) => sum + daysBetween(item.date, nowMs) * weights[index], 0) / total,
    weight: total,
  };
}

/**
 * Sans consensus (aucune source gratuite) : croissance annuelle DÉCLARÉE entre deux exercices déposés,
 * connue à la date d'analyse (point-in-time), amortie (×0,4) car moins informative qu'une surprise.
 */
function reportedGrowth(db, run, latestEarn) {
  const { ticker, today, nowIso } = run;
  // European financial years only. American quarters would need the splits that came before AEGIS followed the stock, and a bound on the earnings per share: measured on
  // eight real companies, half of the comparisons gave the strongest signal, some of them from a split alone.
  if (!/^FY\d{4}$/.test(latestEarn.period)) return null;
  const known = db.prepare(`SELECT period, revenue, eps, date_publication, source FROM earnings WHERE ticker = ? AND period LIKE 'FY%'
          AND date_publication <= ? AND julianday(created) <= julianday(?)`).all(ticker, today, nowIso);
  const row = sameYearBefore(latestEarn, known, run.company.currency);
  // The earnings per share follow the splits between the two publications.
  const previous = row && { revenue: row.revenue, eps: Number.isFinite(row.eps) ? inSharesOf(db, ticker, { value: row.eps, from: row.date_publication, to: latestEarn.date_publication }) : null };
  const growth = (cur, prev) => (Number.isFinite(cur) && Number.isFinite(prev) && prev > 0 ? (cur - prev) / prev : null);
  const revGrowth = growth(latestEarn.revenue, previous?.revenue);
  const epsGrowth = growth(latestEarn.eps, previous?.eps);
  if (revGrowth === null && epsGrowth === null) return null;
  const percent = (value) => (value === null ? 'N/A' : `${(value * 100).toFixed(1)}%`);
  return {
    revSurprise: (revGrowth ?? 0) * 0.4,
    epsSurprise: (epsGrowth ?? revGrowth ?? 0) * 0.4,
    basis: `reported growth: revenue ${percent(revGrowth)}, EPS ${percent(epsGrowth)}`,
  };
}

function earningsSurprise(db, run, latestEarn) {
  // Zero is a result like another one: nothing earned where 0.50 was expected is a surprise of −100 %.
  const surprise = (value, expected) => (Number.isFinite(value) && Number.isFinite(expected) && expected !== 0 ? (value - expected) / Math.abs(expected) : null);
  const revSurprise = surprise(latestEarn.revenue, latestEarn.revenue_est) ?? 0;
  const epsSurprise = surprise(latestEarn.eps, latestEarn.eps_est) ?? revSurprise;
  if (Number.isFinite(latestEarn.revenue_est) || Number.isFinite(latestEarn.eps_est)) return { revSurprise, epsSurprise, basis: 'surprise vs consensus' };
  return reportedGrowth(db, run, latestEarn) || { revSurprise, epsSurprise, basis: 'no comparable consensus or history' };
}

/** Couche 1 : Fondamentaux & résultats (25%) */
function fundamentals({ db, run, inputs: { latestEarn } }) {
  if (!latestEarn) return null;
  const { revSurprise, epsSurprise, basis } = earningsSurprise(db, run, latestEarn);
  const earningsCurrency = filingCurrency(latestEarn.source) || run.company.currency;
  const marginBonus = Number.isFinite(latestEarn.ebit_margin_pct) ? (latestEarn.ebit_margin_pct >= 15 ? 0.25 : 0.05) : 0;
  return {
    direction: clamp(revSurprise * 8 + epsSurprise * 4 + marginBonus, -1, 1),
    intensity: 0.8,
    seriousness: 0.9,
    sourceConfidence: 0.95,
    ageDays: daysBetween(latestEarn.date_publication, run.nowMs),
    label: `${latestEarn.period} · EBIT margin ${latestEarn.ebit_margin_pct ?? 'N/A'}%, FCF ${latestEarn.fcf ? `${(latestEarn.fcf / 1e9).toFixed(2)} bn ${earningsCurrency}` : 'N/A'} · ${basis}`,
    evidence: [latestEarn.id],
  };
}

/**
 * Rendement publié s'il existe ; sinon rendement 12 mois glissants CALCULÉ à partir des seuls dividendes
 * réellement détachés (ex_date ≤ aujourd'hui, même devise que le titre) et du cours de référence.
 */
function dividendYield(db, { ticker, today, nowIso, company }, latestDiv, refPrice) {
  if (Number.isFinite(latestDiv.yield_pct)) return { value: latestDiv.yield_pct, label: 'published' };
  // The same rules as the Dividends page: neither cancelled nor estimated, and one payment said by two sources counts once.
  const rows = db.prepare(`SELECT id, amount, currency, ex_date, label, source, status FROM dividends
        WHERE ticker = ? AND ex_date IS NOT NULL AND ex_date <= ? AND ex_date > date(?, '-365 days')
          AND amount > 0 AND julianday(created) <= julianday(?)`).all(ticker, today, today, nowIso).filter((row) => COUNTED_STATUSES.includes(row.status || 'unknown'));
  const payments = consolidatePayments(rows);
  if (!payments.length || payments.some((payment) => payment.divergent || payment.currency !== company.currency)) return null;
  const computed = Math.round((payments.reduce((sum, payment) => sum + payment.amount, 0) / refPrice) * 10000) / 100;
  // ≥ 8 % (seuil de l'onglet Dividendes) : versement exceptionnel probable, non récurrent → non utilisé.
  if (!(computed < HIGH_YIELD_THRESHOLD_PCT)) return null;
  return { value: computed, label: `computed on trailing 12 months (${payments.length} ex-dividend date(s))` };
}

/** Couche 2 : Dividendes (12%) */
function dividends({ db, run, market, inputs: { latestDiv } }) {
  const found = latestDiv ? dividendYield(db, run, latestDiv, market.refPrice) : null;
  if (!found) return null;
  return {
    direction: clamp((found.value - 1.5) / 4, -0.4, 0.85),
    intensity: 0.7,
    seriousness: 0.8,
    sourceConfidence: 0.9,
    ageDays: daysBetween(latestDiv.announce_date || latestDiv.updated, run.nowMs),
    label: `Dividend ${latestDiv.amount} ${latestDiv.currency} · yield ${found.value}% ${found.label} · Ex ${latestDiv.ex_date || 'N/A'}`,
    evidence: [latestDiv.id],
  };
}

/** Couche 3 : Macro & cycle (15%) — prend en compte durée d'impact et degré de sérieux */
function macro({ run: { company, today, nowMs }, inputs: { allMacros } }) {
  const relevantMacros = allMacros.filter((m) => {
    const secs = JSON.parse(m.sectors_json || '[]');
    return secs.length === 0 || secs.includes(company.sector);
  });
  if (relevantMacros.length === 0) return null;
  const weightedSum = relevantMacros.reduce((acc, m) => acc + m.direction * m.severity, 0);
  const sevSum = relevantMacros.reduce((acc, m) => acc + m.severity, 0) || 1;
  const avgSev = sevSum / relevantMacros.length;
  const avgDur = Math.round(relevantMacros.reduce((a, m) => a + m.impact_duration_days, 0) / relevantMacros.length);
  // L'âge était auparavant figé à 5 jours : deux publications identiques
  // mais distantes de plusieurs mois recevaient la même décroissance.
  const avgAge = relevantMacros.reduce((sum, m) => {
    const stamp = m.created || m.updated || `${today}T00:00:00Z`;
    return sum + daysBetween(stamp, nowMs) * Math.max(0.01, m.severity);
  }, 0) / sevSum;
  return {
    direction: weightedSum / sevSum,
    intensity: 0.75,
    seriousness: avgSev,
    sourceConfidence: 0.85,
    ageDays: avgAge,
    horizonDays: avgDur,
    label: `${relevantMacros.length} macro signals (avg. duration ${avgDur} d, severity ${avgSev.toFixed(2)}, weighted age ${avgAge.toFixed(0)} d)`,
    evidence: relevantMacros.map((m) => m.id),
  };
}

/** Couche 4 : Actualités & géopolitique (15%) */
function news({ run, inputs: { recentNews } }) {
  const nonRegNews = recentNews.filter((n) => !n.regulation);
  if (nonRegNews.length === 0) return null;
  const newsSignal = weightedNewsSignal(nonRegNews, run.nowMs);
  return {
    direction: newsSignal.direction,
    intensity: 0.75,
    seriousness: nonRegNews.some((n) => n.impact === 'fort') ? 0.9 : 0.65,
    sourceConfidence: 0.8,
    ageDays: newsSignal.ageDays,
    label: `${nonRegNews.length} recent news items, weighted by impact/recency (${nonRegNews[0].title.slice(0, 60)})`,
    evidence: nonRegNews.map((n) => n.id),
  };
}

/** Couche 5 : Politique & réglementation (10%) */
function regulation({ run, inputs: { recentNews } }) {
  const regNews = recentNews.filter((n) => Boolean(n.regulation));
  if (regNews.length > 0) {
    const regulatorySignal = weightedNewsSignal(regNews, run.nowMs);
    return {
      direction: regulatorySignal.direction,
      intensity: 0.8,
      seriousness: 0.85,
      sourceConfidence: 0.85,
      ageDays: regulatorySignal.ageDays,
      label: `${regNews.length} active regulatory item(s), weighted by impact/recency`,
      evidence: regNews.map((n) => n.id),
    };
  }
  if (!recentNews.length) return null;
  return { direction: 0, intensity: 0.25, seriousness: 0.5, sourceConfidence: 0.8, ageDays: 10, label: 'No regulatory article in the recorded news items', evidence: [] };
}

/** Un signal Discord compte seulement s'il est explicite, relu, encore valable, réel, et si son auteur a fait ses preuves. */
function isEligibleCall(d, { nowMs, now, timezone }) {
  const proven = d.n_resolved >= 20 && d.layer_weight > 0;
  const explicit = d.needs_human_review === 0 && ['bull', 'bear'].includes(d.direction) && hasExplicitReferencePrice(d);
  const current = Number.isFinite(Date.parse(d.posted_at)) && Date.parse(d.posted_at) <= nowMs && d.deadline >= marketDate(now, timezone);
  return proven && explicit && current && !/seed:|demo|démonstration/i.test(d.source || '');
}

/** Couche 7 : Signal Discord pondéré par la fiabilité bayésienne (n >= 20 uniquement) */
function discord({ db, run, inputs: { discordFcs } }) {
  const verifiedScores = new Map();
  const eligibleDiscord = discordFcs.map((d) => {
    if (!verifiedScores.has(d.author)) verifiedScores.set(d.author, getVerifiedContributorScore(db, d.author, { now: run.now, timezone: run.timezone }));
    return { ...d, ...verifiedScores.get(d.author) };
  }).filter((d) => isEligibleCall(d, run));
  if (eligibleDiscord.length === 0) {
    return {
      direction: 0,
      intensity: 0,
      seriousness: 0.5,
      sourceConfidence: 0.5,
      ageDays: 0,
      label: 'No eligible Discord contributor (n < 20 excluded)',
      evidence: [],
    };
  }
  let weightedDir = 0;
  let weightedAge = 0;
  let wSum = 0;
  for (const df of eligibleDiscord) {
    const w = Math.min(0.4, df.layer_weight);
    weightedDir += (df.direction === 'bull' ? 1 : -1) * w;
    weightedAge += daysBetween(df.posted_at, run.nowMs) * w;
    wSum += w;
  }
  return {
    direction: weightedDir / wSum,
    intensity: clamp(wSum * 2, 0.2, 0.8),
    seriousness: 0.65,
    sourceConfidence: 0.75,
    ageDays: weightedAge / wSum, // of all the calls, like the news: that of the first one read made them all old, or all new
    label: `${eligibleDiscord.length} verified contributor signal(s) (n ≥ 20)`,
    evidence: eligibleDiscord.map((d) => d.id),
  };
}

/** Les couches, dans l'ordre d'évaluation. */
export const LAYER_SIGNALS = Object.freeze([
  ['fondamentaux', fundamentals],
  ['dividendes', dividends],
  ['macro', macro],
  ['actualites', news],
  ['politique', regulation],
  // Couche 6 : Secteur & perspectives (13%) — désactivée jusqu'à disposer
  // d'un signal sectoriel relatif et d'une validation prédictive indépendante.
  // Le momentum propre au titre n'est pas une mesure de secteur et les essais
  // disponibles n'établissent pas sa valeur prédictive (ADR-013).
  ['secteur', () => null],
  ['discord', discord],
]);

/** Contribution d'une couche au score : direction × intensité × sérieux × confiance × décroissance × poids. */
export function weighLayer(layer, signal, cfg, { now, timezone }) {
  const decay = decayFactor(signal.ageDays ?? 0, cfg.decay_days);
  const direction = clamp(signal.direction, -1, 1);
  const intensity = clamp(signal.intensity, 0, 1);
  const seriousness = clamp(signal.seriousness, 0, 1);
  const sourceConf = clamp(signal.sourceConfidence, 0, 1);
  const effectiveScore = direction * intensity * seriousness * sourceConf * decay;
  return {
    layer,
    direction: Number(direction.toFixed(3)),
    intensity: Number(intensity.toFixed(3)),
    seriousness: Number(seriousness.toFixed(3)),
    source_confidence: Number(sourceConf.toFixed(3)),
    decay: Number(decay.toFixed(3)),
    weight: cfg.weight,
    contribution: Number((effectiveScore * cfg.weight).toFixed(4)),
    horizon_days: signal.horizonDays || cfg.decay_days,
    expires_at: addDaysIso(cfg.decay_days, now, timezone),
    label: signal.label,
    evidence: signal.evidence || [],
    llm: signal.llm || null,
  };
}
