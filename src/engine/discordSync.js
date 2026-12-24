/**
 * Synchronisation Discord (ADR-005) — uniquement les serveurs où l'utilisateur dispose d'un accès
 * autorisé, via l'un des deux modes déclarés dans `discord_sources.access_mode` :
 *
 * - `bot_official`      : lecture incrémentale de l'API Discord avec `DISCORD_BOT_TOKEN`
 *                         (curseur `last_message_id` par canal) ;
 * - `authorized_export` : relecture d'un export JSON local (`DISCORD_EXPORT_PATH`), idempotente
 *                         grâce à `source_message_id`.
 *
 * Aucune donnée n'est inventée : un message sans prix de référence est rejeté par
 * `ingestDiscordMessage()` (règle stricte §9.5).
 */
import fs from 'node:fs';
import { ingestDiscordMessage, resolveDiscordForecast, hasExplicitReferencePrice } from './discord.js';
import { findClosingQuote, marketDate, hasVerifiedOutcome } from './marketQuotes.js';

function knownTickers(db) {
  return db.prepare('SELECT ticker FROM companies').all().map((r) => r.ticker);
}

function findSource(db, { sourceSlug, channelId, channelName }) {
  if (sourceSlug) {
    const bySlug = db.prepare('SELECT * FROM discord_sources WHERE slug = ? AND active = 1').get(sourceSlug);
    if (bySlug) return bySlug;
    return null;
  }
  if (channelId) {
    const byId = db.prepare('SELECT * FROM discord_sources WHERE channel_id = ? AND active = 1').get(String(channelId));
    if (byId) return byId;
  }
  if (channelName) {
    const byName = db.prepare('SELECT * FROM discord_sources WHERE channel = ? AND active = 1').get(String(channelName));
    if (byName) return byName;
  }
  return null;
}

/**
 * Normalise les formats d'export supportés :
 *  - tableau de messages `{ id, author, content, timestamp, channel_id | channel }` ;
 *  - export DiscordChatExporter `{ channel: { id, name }, messages: [{ id, author: { name }, timestamp, content }] }` ;
 *  - objet générique `{ messages: [...] }`.
 */
export function normalizeDiscordExport(payload) {
  const root = payload && typeof payload === 'object' ? payload : {};
  const rawMessages = Array.isArray(payload) ? payload : (Array.isArray(root.messages) ? root.messages : []);
  const defaultChannelId = root.channel?.id ?? root.channelId ?? null;
  const defaultChannelName = root.channel?.name ?? root.channelName ?? null;

  return rawMessages.map((m) => {
    if (!m || typeof m !== 'object') return null;
    const content = typeof m.content === 'string' ? m.content : '';
    const author = typeof m.author === 'string' ? m.author : (m.author?.name || m.author?.username || m.author?.nickname || '');
    const id = m.id ?? m.message_id ?? null;
    if (!content.trim() || !String(author).trim() || id === null) return null;
    return {
      id: String(id),
      author: String(author).trim(),
      content,
      timestamp: m.timestamp || m.posted_at || m.date || null,
      channelId: m.channel_id ?? m.channelId ?? defaultChannelId,
      channelName: m.channel ?? m.channel_name ?? defaultChannelName,
      sourceSlug: m.source_slug ?? null,
    };
  }).filter(Boolean);
}

/** Ingestion idempotente d'un export JSON autorisé. */
export function ingestDiscordExport(db, { exportPath }) {
  const raw = fs.readFileSync(exportPath, 'utf8');
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Unreadable Discord export (invalid JSON): ${exportPath} — ${err.message}`);
  }
  const messages = normalizeDiscordExport(payload);
  const tickers = knownTickers(db);
  const summary = { read: messages.length, accepted: 0, rejected: 0, duplicates: 0, unknown_channel: 0, by_source: {} };

  for (const msg of messages) {
    const source = findSource(db, { sourceSlug: msg.sourceSlug, channelId: msg.channelId, channelName: msg.channelName });
    if (!source) {
      summary.unknown_channel += 1;
      continue;
    }
    const result = ingestDiscordMessage(db, {
      raw_text: msg.content,
      author: msg.author,
      posted_at: msg.timestamp,
      source_slug: source.slug,
      source_message_id: msg.id,
      server: source.server,
    }, { knownTickers: tickers });

    const bucket = (summary.by_source[source.slug] ||= { accepted: 0, rejected: 0, duplicates: 0 });
    if (result.accepted) {
      summary.accepted += 1;
      bucket.accepted += 1;
    } else if (result.reason === 'duplicate_message') {
      summary.duplicates += 1;
      bucket.duplicates += 1;
    } else {
      summary.rejected += 1;
      bucket.rejected += 1;
    }
  }

  db.prepare('UPDATE discord_sources SET last_synced_at = ? WHERE access_mode = ?')
    .run(new Date().toISOString(), 'authorized_export');
  return summary;
}

function compareSnowflakes(a, b) {
  try {
    const diff = BigInt(a) - BigInt(b);
    return diff > 0n ? 1 : diff < 0n ? -1 : 0;
  } catch {
    return String(a).localeCompare(String(b));
  }
}

/** Lecture incrémentale des canaux déclarés en `bot_official` (API Discord v10). */
export async function pollDiscordBot(db, { token, apiBase = 'https://discord.com/api/v10', fetchImpl = fetch, limit = 100 } = {}) {
  if (!token) throw new Error('DISCORD_BOT_TOKEN required for bot_official mode.');
  const sources = db.prepare("SELECT * FROM discord_sources WHERE active = 1 AND access_mode = 'bot_official' AND channel_id IS NOT NULL").all();
  const tickers = knownTickers(db);
  const summary = { sources: sources.length, fetched: 0, accepted: 0, rejected: 0, duplicates: 0, errors: [] };

  for (const source of sources) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (source.last_message_id) params.set('after', String(source.last_message_id));
    const url = `${apiBase}/channels/${encodeURIComponent(source.channel_id)}/messages?${params.toString()}`;
    let messages;
    try {
      const res = await fetchImpl(url, {
        headers: {
          Authorization: `Bot ${token}`,
          'User-Agent': 'AegisBot (https://aegis.local, 1.0)',
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      messages = await res.json();
    } catch (err) {
      const safe = /^HTTP \d{3}$/.test(err?.message || '') ? err.message : 'Discord connection or response unavailable.';
      summary.errors.push({ source: source.slug, error: safe });
      continue;
    }
    if (!Array.isArray(messages)) continue;

    // L'API renvoie du plus récent au plus ancien : on ingère dans l'ordre chronologique.
    const ordered = [...messages].reverse();
    let newest = source.last_message_id ? String(source.last_message_id) : null;
    for (const m of ordered) {
      if (!m || m.id === undefined) continue;
      if (newest === null || compareSnowflakes(String(m.id), newest) > 0) newest = String(m.id);
      summary.fetched += 1;
      if (m.author?.bot) continue;
      const result = ingestDiscordMessage(db, {
        raw_text: m.content || '',
        author: m.author?.username || m.author?.global_name || '',
        posted_at: m.timestamp,
        source_slug: source.slug,
        source_message_id: String(m.id),
        server: source.server,
      }, { knownTickers: tickers });
      if (result.accepted) summary.accepted += 1;
      else if (result.reason === 'duplicate_message') summary.duplicates += 1;
      else summary.rejected += 1;
    }
    if (newest !== null) {
      db.prepare('UPDATE discord_sources SET last_message_id = ?, last_synced_at = ? WHERE slug = ?')
        .run(newest, new Date().toISOString(), source.slug);
    }
  }
  return summary;
}

/** Résout à échéance uniquement sur la clôture de la séance attendue. */
export function resolveDueDiscordForecasts(db, { now = new Date(), timezone = 'Europe/Paris', today = marketDate(now, timezone) } = {}) {
  const due = db.prepare("SELECT * FROM discord_forecasts WHERE status = 'open' AND deadline IS NOT NULL AND deadline <= ?").all(today);
  let resolved = 0;
  let toReview = 0;
  const pending = [];
  for (const row of due) {
    // A person has to read it first: nothing is late, and no close will change that.
    if (row.needs_human_review !== 0 || !['bull', 'bear'].includes(row.direction) || !hasExplicitReferencePrice(row)) { toReview += 1; continue; }
    const quote = findClosingQuote(db, row.ticker, row.deadline, { now, timezone, today });
    if (!quote || !hasVerifiedOutcome({ ...row, updated: now.toISOString(), resolved_price: quote.close, outcome_quote_date: quote.date,
      outcome_quote_source: quote.source, outcome_quote_verified_at: quote.close_verified_at, outcome_quote_verification: quote.close_verification },
    { now, timezone })) {
      pending.push({ id: row.id, ticker: row.ticker, target_date: row.deadline }); // clôture ou provenance valide absente : ne pas inventer de résultat
      continue;
    }
    resolveDiscordForecast(db, row.id, quote.close, { resolvedAt: now.toISOString(), quoteDate: quote.date, quoteSource: quote.source,
      quoteVerifiedAt: quote.close_verified_at, quoteVerification: quote.close_verification, timezone });
    resolved += 1;
  }
  return { due: due.length, resolved, skipped: toReview + pending.length, to_review: toReview, pending };
}
