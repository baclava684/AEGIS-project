import crypto from 'node:crypto';
import { assertOutcomePrice, httpError } from '../errors.js';

const SHRINKAGE_ALPHA = 20;
const MIN_RESOLVED_FOR_RELIABILITY = 20;
const MAX_CONTRIBUTOR_SHARE = 0.4;

/**
 * Extraction par règles (et hook optionnel LLM si connecté) des prévisions Discord.
 * Confiance < 0.7 → file de revue humaine (`needs_human_review = 1`).
 */
export function extractDiscordForecast(rawText, { author, sourceSlug, postedAt, knownTickers = [] }) {
  const text = String(rawText || '');
  // Détection ticker ($AIR.PA ou AIR.PA)
  const tickerMatch = text.match(/\$?([A-Z]{2,5}\.(?:PA|AS|DE|MI|L))\b/) || text.match(/\$([A-Z]{2,5})\b/);
  let ticker = tickerMatch ? tickerMatch[1] : null;
  if (ticker && !ticker.includes('.')) {
    const matched = knownTickers.find((t) => t.startsWith(`${ticker}.`));
    if (matched) ticker = matched;
  }

  // Détection direction
  const lower = text.toLowerCase();
  let direction = 'neutral';
  if (/\b(long|achat|acheter|haussier|bull|renforcer|rebond|cible haute)\b/.test(lower)) direction = 'bull';
  else if (/\b(short|vente|vendre|baissier|bear|prudence|repli|chute|baisse)\b/.test(lower)) direction = 'bear';

  // Détection prix de référence & cible
  const refMatch = text.match(/(?:à|@|zone|cours|entree|entrée)\s*(\d+(?:[.,]\d+)?)\s*€?/i);
  const targetMatch = text.match(/(?:cible|objectif|target|tp|retour)\s*(\d+(?:[.,]\d+)?)\s*€?/i);
  const referencePrice = refMatch ? Number(refMatch[1].replace(',', '.')) : null;
  const targetPrice = targetMatch ? Number(targetMatch[1].replace(',', '.')) : null;

  // Détection échéance (YYYY-MM-DD ou horizon N mois)
  const dateMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  let deadline = dateMatch ? dateMatch[1] : null;
  if (!deadline) {
    const monthsMatch = text.match(/(\d+)\s*mois/i);
    const base = new Date(postedAt || Date.now());
    const months = monthsMatch ? Number(monthsMatch[1]) : 3;
    base.setUTCMonth(base.getUTCMonth() + months);
    deadline = base.toISOString().slice(0, 10);
  }

  let confidence = 0.25;
  if (ticker) confidence += 0.25;
  if (direction !== 'neutral') confidence += 0.15;
  if (referencePrice !== null) confidence += 0.15;
  if (targetPrice !== null) confidence += 0.15;
  if (dateMatch) confidence += 0.05;
  confidence = Number(Math.min(0.98, confidence).toFixed(2));

  return {
    id: `dfc_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    source_slug: sourceSlug || null,
    raw_text: text,
    author,
    posted_at: postedAt || new Date().toISOString(),
    ticker,
    direction,
    reference_price: referencePrice,
    target_price: targetPrice,
    deadline,
    extraction_confidence: confidence,
    needs_human_review: confidence < 0.7 ? 1 : 0,
  };
}

/**
 * Normalisation et ingestion : sans prix de référence, la prévision est jetée (§9.5).
 * Les messages malformés (auteur/texte absent, source inconnue) sont refusés proprement
 * (`accepted: false`) plutôt que de provoquer une violation de contrainte SQL (HTTP 500).
 */
export function ingestDiscordMessage(db, message, { knownTickers = [] } = {}) {
  const author = typeof message?.author === 'string' ? message.author.trim() : '';
  const rawText = typeof message?.raw_text === 'string' ? message.raw_text : '';
  if (!author || !rawText.trim()) {
    return { accepted: false, reason: 'invalid_message_author_or_text_required', extracted: null };
  }
  const sourceSlug = typeof message.source_slug === 'string' && message.source_slug.trim() ? message.source_slug.trim() : null;
  if (sourceSlug) {
    const known = db.prepare('SELECT 1 AS ok FROM discord_sources WHERE slug = ?').get(sourceSlug);
    if (!known) {
      return { accepted: false, reason: 'unknown_source_slug', extracted: null };
    }
  }

  // Idempotence de la synchronisation (bot officiel / export autorisé) : un même message source
  // n'est jamais ingéré deux fois, même si l'export est relu ou le curseur de pagination recule.
  const sourceMessageId = message.source_message_id ? String(message.source_message_id).slice(0, 64) : null;
  if (sourceSlug && sourceMessageId) {
    const duplicate = db.prepare('SELECT id FROM discord_forecasts WHERE source_slug = ? AND source_message_id = ?').get(sourceSlug, sourceMessageId);
    if (duplicate) {
      return { accepted: false, reason: 'duplicate_message', duplicate_of: duplicate.id, extracted: null };
    }
  }

  const extracted = extractDiscordForecast(rawText, {
    author,
    sourceSlug,
    postedAt: message.posted_at,
    knownTickers,
  });

  // Fallback prix de référence depuis la table quotes_daily si fourni au moment du message
  if (extracted.reference_price === null && extracted.ticker) {
    const q = db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1')
      .get(extracted.ticker, extracted.posted_at.slice(0, 10));
    if (q) extracted.reference_price = q.close;
  }

  // Règle stricte §9.5 : prix de référence indispensable, sinon prévision jetée
  if (extracted.reference_price === null || !extracted.ticker) {
    return { accepted: false, reason: 'missing_reference_price_or_ticker', extracted };
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO discord_forecasts
    (id, source_slug, raw_text, author, posted_at, ticker, direction, reference_price, target_price, deadline, extraction_confidence, needs_human_review, status, source_message_id, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, 1, ?, ?)
  `).run(
    extracted.id, extracted.source_slug, extracted.raw_text, extracted.author, extracted.posted_at,
    extracted.ticker, extracted.direction, extracted.reference_price, extracted.target_price,
    extracted.deadline, extracted.extraction_confidence, extracted.needs_human_review,
    sourceMessageId, `discord:${extracted.source_slug || 'manual'}`, now, now
  );

  // S'assurer que le contributeur existe
  db.prepare(`
    INSERT OR IGNORE INTO contributors
    (id, handle, server, n_forecasts, n_resolved, n_correct, shrunk_score, reliability_tier, layer_weight, source, schema_version, created, updated)
    VALUES (?, ?, ?, 0, 0, 0, 0.5, 'insufficient_sample', 0, 'discord_engine', 1, ?, ?)
  `).run(`contrib_${extracted.author}`, extracted.author, message.server || extracted.source_slug || 'inconnu', now, now);

  db.prepare('UPDATE contributors SET n_forecasts = n_forecasts + 1, updated = ? WHERE handle = ?')
    .run(now, extracted.author);

  return { accepted: true, forecast: extracted };
}

/**
 * Calcul du scoring bayésien d'un contributeur (§9.5).
 * p̂ = (k + α * 0.5) / (n + α), α = 20.
 * Jamais noté fiable avant n >= 20.
 * Poids proportionnel à (p̂ - 0.5)+ * sqrt(n / (n + α)), plafonné à 0.4.
 */
export function computeContributorScore({ nResolved, nCorrect, brier = null, bias = null }) {
  const n = Math.max(0, Number(nResolved || 0));
  const k = Math.max(0, Math.min(n, Number(nCorrect || 0)));
  const hitRate = n > 0 ? Number((k / n).toFixed(4)) : null;
  const shrunk = Number(((k + SHRINKAGE_ALPHA * 0.5) / (n + SHRINKAGE_ALPHA)).toFixed(4));

  if (n < MIN_RESOLVED_FOR_RELIABILITY) {
    return {
      n_resolved: n,
      n_correct: k,
      hit_rate: hitRate,
      shrunk_score: shrunk,
      brier,
      bias,
      reliability_tier: 'insufficient_sample',
      is_reliable: false,
      layer_weight: 0,
    };
  }

  const edge = Math.max(0, shrunk - 0.5);
  const weight = Number(Math.min(MAX_CONTRIBUTOR_SHARE, edge * Math.sqrt(n / (n + SHRINKAGE_ALPHA))).toFixed(4));
  const tier = shrunk >= 0.58 ? 'reliable' : shrunk >= 0.50 ? 'neutral' : 'weak';

  return {
    n_resolved: n,
    n_correct: k,
    hit_rate: hitRate,
    shrunk_score: shrunk,
    brier,
    bias,
    reliability_tier: tier,
    is_reliable: tier === 'reliable',
    layer_weight: weight,
  };
}

export function resolveDiscordForecast(db, forecastId, outcomePrice) {
  const price = assertOutcomePrice(outcomePrice);
  const row = db.prepare('SELECT * FROM discord_forecasts WHERE id = ?').get(forecastId);
  if (!row) throw httpError(404, `Prévision Discord introuvable : ${forecastId}`);
  // Idempotence : une prévision déjà résolue n'est jamais recomptée dans contributors.* (invariant §3.4)
  if (row.status !== 'open') {
    return { id: forecastId, status: row.status, already_resolved: true, requested_outcome_price: price, dirCorrect: null, brier: row.brier ?? null };
  }
  if (row.reference_price === null) {
    db.prepare("UPDATE discord_forecasts SET status = 'non vérifiable', updated = ? WHERE id = ?").run(new Date().toISOString(), forecastId);
    return { status: 'non vérifiable' };
  }

  const priceMove = price - row.reference_price;
  const dirCorrect = (row.direction === 'bull' && priceMove > 0) || (row.direction === 'bear' && priceMove < 0);
  const targetHit = row.target_price !== null && (
    (row.direction === 'bull' && price >= row.target_price) ||
    (row.direction === 'bear' && price <= row.target_price)
  );
  const status = targetHit ? 'réalisée' : dirCorrect ? 'partiellement' : 'non réalisée';
  const y = dirCorrect ? 1 : 0;
  const brier = Number(Math.pow(row.extraction_confidence - y, 2).toFixed(4));
  const now = new Date().toISOString();

  // Garde `AND status = 'open'` : deux résolutions concurrentes ne peuvent pas doubler le comptage
  const upd = db.prepare(`
    UPDATE discord_forecasts
    SET status = ?, resolved_price = ?, outcome = ?, brier = ?, updated = ?
    WHERE id = ? AND status = 'open'
  `).run(status, price, `Clôture ${price} vs réf ${row.reference_price}`, brier, now, forecastId);
  if (upd.changes === 0) {
    return { id: forecastId, status: row.status, already_resolved: true, requested_outcome_price: price, dirCorrect: null, brier: null };
  }

  // Recalculer le contributeur
  const contrib = db.prepare('SELECT * FROM contributors WHERE handle = ?').get(row.author);
  if (contrib) {
    const newResolved = contrib.n_resolved + 1;
    const newCorrect = contrib.n_correct + (dirCorrect ? 1 : 0);
    const scored = computeContributorScore({
      nResolved: newResolved,
      nCorrect: newCorrect,
      brier: contrib.brier !== null ? Number(((contrib.brier * contrib.n_resolved + brier) / newResolved).toFixed(4)) : brier,
      bias: contrib.bias,
    });
    db.prepare(`
      UPDATE contributors
      SET n_resolved = ?, n_correct = ?, hit_rate = ?, brier = ?, shrunk_score = ?, reliability_tier = ?, layer_weight = ?, updated = ?
      WHERE handle = ?
    `).run(
      scored.n_resolved, scored.n_correct, scored.hit_rate, scored.brier,
      scored.shrunk_score, scored.reliability_tier, scored.layer_weight, now, row.author
    );
  }

  return { id: forecastId, status, dirCorrect, brier, already_resolved: false };
}
