import crypto from 'node:crypto';
import { assertOutcomePrice, httpError } from '../errors.js';
import { addCalendarDays, expectedClosingDate, hasVerifiedOutcome, isDemoSource, isValidCivilDate } from './marketQuotes.js';
import { AMOUNT, amountValue, isAmbiguous, isTime } from './amounts.js';
import { priceInSharesOf } from './stockSplits.js';
import { rollBack } from '../db/transaction.js';

const REFERENCE_PRICE_RE = new RegExp(String.raw`(?:prix\s+d['’]entr[ée]e|entr[ée]e|zone(?:\s+d['’]achat)?|cours(?:\s+actuel)?|à|@)\s*(?:[:=]|à)?\s*(${AMOUNT})(?![\d/\-]|[.,]\d)`, 'gi');
const TARGET_PRICE_RE = new RegExp(String.raw`(?:cible|objectif|target|tp|retour)\s*(?:(?:de|est|cours|prix)\s*)*(?:à|:|=)?\s*(${AMOUNT})\s*€?`, 'i');
/** What the author does decides before what the author feels: "Vente après le rebond" is a sale. */
const ACTION_RE = /\b(?:(long|achat|acheter|renforcer)|(short|vente|vendre))\b/;
const HOPE_RE = /\b(?:haussier|bull|rebond|cible haute)\b/;
const FEAR_RE = /\b(?:baissier|bear|prudence|repli|chute|baisse)\b/;
/** "Long terme" is a horizon, not a purchase. */
const HORIZON_RE = /\b(?:long|moyen|court|short|medium)[- ]?terme?s?\b/g;
/** Beyond this distance from the last close, a price was probably misread, or is of something else. */
const PLAUSIBLE_GAP = 0.5;
const TARGET_WORD_RE = /\b(?:cible|objectif|target|tp|retour)\b/gi;
const ENTRY_WORD_RE = /(?:\b(?:achat|acheter|long|short|vente|vendre|position)\b|entr[ée]e|prix\s+d['’]achat)/gi;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Les formes ambiguës (« objectif de cours à 200 », durée, heure ou pourcentage) ne sont pas un prix d'entrée. */
function referencePriceFromText(rawText) {
  const written = writtenReferencePrice(rawText);
  return written === null ? null : amountValue(written);
}

/** The price as it is written, or null. */
function writtenReferencePrice(rawText) {
  const text = String(rawText || '');
  for (const match of text.matchAll(REFERENCE_PRICE_RE)) {
    const end = match.index + match[0].length;
    if (/^\s*(?:%|mois\b|jours?\b|semaines?\b|ans?\b)/i.test(text.slice(end)) || isTime(text.slice(end))) continue;
    const clause = text.slice(0, match.index).split(/[;,\n]/).at(-1);
    const targetAt = [...clause.matchAll(TARGET_WORD_RE)].at(-1)?.index ?? -1;
    const entryAt = [...clause.matchAll(ENTRY_WORD_RE)].at(-1)?.index ?? -1;
    const entryLabel = /entr[ée]e|zone\s+d['’]achat/i.test(match[0]);
    // « objectif d'entrée à 200 » reste un objectif ; une entrée explicite après
    // un objectif déjà chiffré peut en revanche être reconnue.
    if (targetAt >= 0 && entryAt < targetAt && !(entryLabel && /\d/.test(clause.slice(targetAt)))) continue;
    if (/^(?:à|@)/i.test(match[0]) && !/(?:\b\d*[A-Z][A-Z0-9]{0,5}\.(?:PA|AS|DE|MI|L)\b|\$[A-Z]{2,5}\b|achat|acheter|long|short|vente|vendre|cours|entr[ée]e|zone)/i.test(clause)) continue;
    const value = amountValue(match[1]);
    if (Number.isFinite(value) && value > 0) return match[1];
  }
  return null;
}

/** Un cours de référence doit être explicitement présent dans le message d'origine. */
export function hasExplicitReferencePrice(row) {
  const value = referencePriceFromText(row?.raw_text);
  return value !== null && Number.isFinite(row?.reference_price) && value === row.reference_price;
}

const SHRINKAGE_ALPHA = 20;
const MIN_RESOLVED_FOR_RELIABILITY = 20;
const MAX_CONTRIBUTOR_SHARE = 0.4;

/** Blancs horizontaux répétés → un espace ; lignes vides répétées → un saut de ligne (analyse linéaire). */
export function normalizeWhitespace(value) {
  return String(value || '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n[\s]*/g, '\n');
}

const LISTED_RE = /(?<![A-Z0-9.])[A-Z0-9]{1,6}\.(?:PA|AS|DE|MI|L)\b/g;
const CASHTAG_RE = /\$([A-Z0-9]{1,6}(?:-[A-Z]{1,2})?)\b/g;

/**
 * First stock a message names: `AIR.PA`, else `$AIR`. It is read whole, digits included: `74SW.PA` (74Software) is not `SW.PA` (Sodexo). An unusual form, with one letter or with
 * `$` before digits (`G.MI`, `$S30`), only counts for a followed stock: "S.L" is a kind of company and "$5B" an amount.
 */
function tickerOf(scan, knownTickers) {
  const listed = (scan.match(LISTED_RE) || []).find((symbol) => /[A-Z].*\./.test(symbol) && (symbol.indexOf('.') > 1 || knownTickers.includes(symbol)));
  if (listed) return listed;
  for (const tag of new Set(Array.from(scan.matchAll(CASHTAG_RE), (match) => match[1]))) {
    const known = knownTickers.find((symbol) => symbol === tag || symbol.startsWith(`${tag}.`));
    if (known || /^[A-Z]{2,5}$/.test(tag)) return known || tag;
  }
  return null;
}

/** What was stored is what the message says: its price, and no other stock. Before the tickers were read whole, a message on `74SW.PA` was attached to `SW.PA`: it no longer counts. */
export function matchesItsMessage(row) {
  if (!hasExplicitReferencePrice(row)) return false;
  const named = tickerOf(normalizeWhitespace(row.raw_text), row.ticker ? [row.ticker] : []);
  return named === null || named === row.ticker;
}

/** Why a stored message counts neither for its author nor for a forecast, to be said beside it; `null` when it counts. */
export function whyNotCounted(row, { outcomeVerified = false } = {}) {
  if (isDemoSource(row.source)) return 'demo';
  if (!['bull', 'bear'].includes(row.direction)) return 'no_direction';
  if (!row.deadline) return 'no_deadline';
  if (!hasExplicitReferencePrice(row)) return 'price_not_in_message';
  if (!matchesItsMessage(row)) return 'other_stock';
  if (row.needs_human_review !== 0) return 'price_to_check';
  return row.status === 'open' || outcomeVerified ? null : 'result_not_attested';
}

/** Sense of the operation, from the words of a normalised message. */
function directionOf(scan) {
  const lower = scan.toLowerCase().replace(HORIZON_RE, ' ');
  const [, buys, sells] = ACTION_RE.exec(lower) ?? [];
  const [hope, fear] = [HOPE_RE.test(lower), FEAR_RE.test(lower)];
  return buys || (!sells && hope && !fear) ? 'bull' : sells || (fear && !hope) ? 'bear' : 'neutral';
}

/** Day on which the forecast is due: a date to come, or a number of months from the message. */
function deadlineOf(scan, postedAt) {
  // Sans échéance ni horizon explicite, aucune date n'est inventée. A date before the message is what it talks about, not when the forecast is due.
  const posted = Number.isFinite(Date.parse(postedAt)) ? String(postedAt).slice(0, 10) : '';
  const [date] = [...scan.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((match) => match[1]).filter((day) => day > posted);
  if (date) return expectedClosingDate(date) ? date : null;
  const months = Number(scan.match(/\b(\d{1,3})\s*mois\b/i)?.[1] ?? 0);
  if (!(months > 0 && months <= 120) || !posted) return null;
  const base = new Date(postedAt);
  const day = base.getUTCDate();
  base.setUTCDate(1);
  base.setUTCMonth(base.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(day, lastDay));
  return base.toISOString().slice(0, 10);
}

/**
 * Extraction par règles (et hook optionnel LLM si connecté) des prévisions Discord.
 * Une extraction peu confiante ou privée de ticker, prix d'entrée, direction ou échéance
 * explicites nécessite une revue humaine (`needs_human_review = 1`).
 */
export function extractDiscordForecast(rawText, { author, sourceSlug, postedAt, knownTickers = [] }) {
  const text = String(rawText || '');
  // Copie normalisée pour les expressions régulières : une suite de blancs devient un espace, une suite de lignes vides
  // un seul saut de ligne. Sans cela, `\s*` répétés rendaient l'analyse quadratique (16,7 s pour 200 000 espaces).
  // Le texte original reste celui qui est stocké (`raw_text`).
  const scan = normalizeWhitespace(text);
  const ticker = tickerOf(scan, knownTickers);
  const direction = directionOf(scan);

  // Détection prix de référence & cible
  const targetMatch = scan.match(TARGET_PRICE_RE);
  const writtenReference = writtenReferencePrice(scan);
  const referencePrice = writtenReference === null ? null : amountValue(writtenReference);
  const targetPrice = targetMatch && !isTime(scan.slice(targetMatch.index + targetMatch[0].length)) ? amountValue(targetMatch[1]) : null;
  const ambiguous = [writtenReference, targetMatch?.[1]].some((written) => written && isAmbiguous(written));

  const deadline = deadlineOf(scan, postedAt);

  let confidence = 0.25;
  if (ticker) confidence += 0.25;
  if (direction !== 'neutral') confidence += 0.15;
  if (referencePrice !== null) confidence += 0.15;
  if (targetPrice !== null) confidence += 0.15;
  if (deadline) confidence += 0.05;
  confidence = Number(Math.min(0.98, confidence).toFixed(2));

  return {
    id: `dfc_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    source_slug: sourceSlug || null,
    raw_text: text,
    author,
    posted_at: postedAt || null,
    ticker,
    direction,
    reference_price: referencePrice,
    target_price: targetPrice,
    deadline,
    extraction_confidence: confidence,
    needs_human_review: confidence < 0.7 || ambiguous || !ticker || referencePrice === null || direction === 'neutral' || !deadline ? 1 : 0,
  };
}

/** The price of a message against the last close known when it was posted. Without a recent close, nothing can be said. */
function isPlausible(db, { ticker, reference_price: price, posted_at: postedAt }) {
  const day = postedAt.slice(0, 10);
  const last = db.prepare("SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? AND date >= ? AND close > 0 AND source NOT LIKE 'seed:%' ORDER BY date DESC LIMIT 1").get(ticker, day, addCalendarDays(day, -10));
  return !last || Math.abs(price / priceInSharesOf(db, ticker, postedAt, last.close) - 1) <= PLAUSIBLE_GAP;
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
  const postedAt = typeof message.posted_at === 'string' ? message.posted_at : '';
  if (!TIMESTAMP_RE.test(postedAt) || !isValidCivilDate(postedAt.slice(0, 10)) ||
      !Number.isFinite(Date.parse(postedAt)) || Date.parse(postedAt) > Date.now()) {
    return { accepted: false, reason: 'invalid_or_missing_posted_at', extracted: null };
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

  // Ne pas attribuer au message une clôture de la journée qui pouvait être inconnue à sa publication.
  // Règle stricte §9.5 : prix explicite et positif indispensable, sinon prévision jetée.
  if (!hasExplicitReferencePrice(extracted) || !extracted.ticker) {
    return { accepted: false, reason: 'missing_reference_price_or_ticker', extracted };
  }

  if (!isPlausible(db, extracted)) extracted.needs_human_review = 1;

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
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
  `).run(`contrib_${extracted.author}`, extracted.author, message.server || extracted.source_slug || 'unknown', now, now);

  db.prepare('UPDATE contributors SET n_forecasts = n_forecasts + 1, updated = ? WHERE handle = ?')
    .run(now, extracted.author);
  db.exec('COMMIT;');
  } catch (err) {
    rollBack(db);
    // Une autre instance a pu insérer le même message entre la lecture et la transaction.
    if (sourceSlug && sourceMessageId && /UNIQUE constraint failed/.test(err.message)) {
      const duplicate = db.prepare('SELECT id FROM discord_forecasts WHERE source_slug = ? AND source_message_id = ?').get(sourceSlug, sourceMessageId);
      if (duplicate) return { accepted: false, reason: 'duplicate_message', duplicate_of: duplicate.id, extracted: null };
    }
    throw err;
  }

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

/** Le classement repose sur les résolutions attestées et non sur des compteurs legacy opaques. */
export function getVerifiedContributorScore(db, handle, { now = new Date(), timezone = 'Europe/Paris' } = {}) {
  const closed = db.prepare("SELECT * FROM discord_forecasts WHERE author = ? AND status NOT IN ('open', 'non vérifiable', 'rejected')").all(handle);
  const verified = closed.filter((row) => hasVerifiedOutcome(row, { now, timezone }));
  const valid = verified.filter((row) => row.needs_human_review === 0 && ['bull', 'bear'].includes(row.direction) && matchesItsMessage(row));
  const correct = valid.filter((row) => (row.direction === 'bull' && row.resolved_price > row.reference_price) ||
    (row.direction === 'bear' && row.resolved_price < row.reference_price)).length;
  // extraction_confidence mesure la qualité de l'extraction, pas la probabilité de réussite.
  // Aucune probabilité directionnelle déclarée : aucun Brier Discord n'est calculable.
  return { ...computeContributorScore({ nResolved: valid.length, nCorrect: correct, brier: null }),
    n_unverified: closed.length - verified.length, n_ineligible: verified.length - valid.length };
}

export function resolveDiscordForecast(db, forecastId, outcomePrice, { resolvedAt = new Date().toISOString(), quoteDate = null, quoteSource = null, quoteVerifiedAt = null, quoteVerification = null, timezone = 'Europe/Paris' } = {}) {
  const givenPrice = assertOutcomePrice(outcomePrice);
  const row = db.prepare('SELECT * FROM discord_forecasts WHERE id = ?').get(forecastId);
  if (!row) throw httpError(404, `Discord forecast not found: ${forecastId}`);
  // Idempotence : une prévision déjà résolue n'est jamais recomptée dans contributors.* (invariant §3.4)
  if (row.status !== 'open') {
    return { id: forecastId, status: row.status, already_resolved: true, requested_outcome_price: givenPrice, dirCorrect: null, brier: null };
  }
  if (row.reference_price === null) {
    db.prepare("UPDATE discord_forecasts SET status = 'non vérifiable', updated = ? WHERE id = ?").run(new Date().toISOString(), forecastId);
    return { status: 'non vérifiable' };
  }

  const resolvedTime = new Date(resolvedAt);
  if (!Number.isFinite(resolvedTime.getTime()) || resolvedTime.getTime() > Date.now()) throw httpError(400, 'Invalid or future resolution date.');
  const price = priceInSharesOf(db, row.ticker, row.posted_at, givenPrice);
  const verified = hasVerifiedOutcome({ ...row, updated: resolvedAt, resolved_price: price, outcome_quote_date: quoteDate,
    outcome_quote_source: quoteSource, outcome_quote_verified_at: quoteVerifiedAt, outcome_quote_verification: quoteVerification },
  { now: resolvedTime, timezone });
  if ((quoteVerifiedAt !== null || quoteVerification !== null) && !verified) throw httpError(400, 'Close attestation incompatible with the maturity or resolution date.');
  const priceMove = price - row.reference_price;
  const directional = ['bull', 'bear'].includes(row.direction) && matchesItsMessage(row);
  const dirCorrect = directional ? ((row.direction === 'bull' && priceMove > 0) || (row.direction === 'bear' && priceMove < 0)) : null;
  const targetHit = row.target_price !== null && (
    (row.direction === 'bull' && price >= row.target_price) ||
    (row.direction === 'bear' && price <= row.target_price)
  );
  const status = !directional ? 'non vérifiable' : targetHit ? 'réalisée' : dirCorrect ? 'partiellement' : 'non réalisée';
  const brier = null;
  const now = resolvedAt;

  // Résultat et compteurs forment une seule transaction, sans await avant COMMIT.
  db.exec('BEGIN IMMEDIATE;');
  try {
  // Garde `AND status = 'open'` : deux résolutions concurrentes ne peuvent pas doubler le comptage.
  const upd = db.prepare(`
    UPDATE discord_forecasts
    SET status = ?, resolved_price = ?, outcome = ?, brier = ?, updated = ?, outcome_quote_date = ?, outcome_quote_source = ?, outcome_quote_verified_at = ?, outcome_quote_verification = ?
    WHERE id = ? AND status = 'open'
  `).run(status, price, `${verified ? 'Attested close' : 'Unverified supplied price'} ${price} vs ref ${row.reference_price}`, brier, now, quoteDate, quoteSource, quoteVerifiedAt, quoteVerification, forecastId);
  if (upd.changes === 0) {
    db.exec('COMMIT;');
    const current = db.prepare('SELECT status FROM discord_forecasts WHERE id = ?').get(forecastId);
    return { id: forecastId, status: current?.status ?? row.status, already_resolved: true, requested_outcome_price: price, dirCorrect: null, brier: null };
  }

  // Recalculer le contributeur
  const contrib = db.prepare('SELECT * FROM contributors WHERE handle = ?').get(row.author);
  if (contrib) {
    const scored = getVerifiedContributorScore(db, row.author, { now: resolvedTime, timezone });
    db.prepare(`
      UPDATE contributors
      SET n_resolved = ?, n_correct = ?, hit_rate = ?, brier = ?, shrunk_score = ?, reliability_tier = ?, layer_weight = ?, updated = ?
      WHERE handle = ?
    `).run(
      scored.n_resolved, scored.n_correct, scored.hit_rate, scored.brier,
      scored.shrunk_score, scored.reliability_tier, scored.layer_weight, now, row.author
    );
  }
  db.exec('COMMIT;');
  } catch (err) {
    rollBack(db);
    throw err;
  }

  return { id: forecastId, status, dirCorrect, brier, outcome_quote_date: quoteDate, outcome_quote_source: quoteSource,
    outcome_quote_verified_at: quoteVerifiedAt, outcome_quote_verification: quoteVerification, outcome_verified: verified, already_resolved: false };
}
