/**
 * Import d'un message Discord collé (cahier des charges §5.8) — extraction déterministe, sans réseau.
 *
 * Un message n'est jamais une stratégie valide parce qu'il vient d'un serveur : ce module ne fait que
 * structurer ce qui est écrit (symboles, sens, niveaux, conditions, liens), signaler les contradictions,
 * les promesses invérifiables, les informations manquantes et les biais possibles. La vérification passe
 * ensuite par les expériences réelles proposées par l'assistant, sur confirmation de l'utilisateur.
 *
 * Aucune donnée n'est récupérée : les liens sont conservés comme texte, jamais ouverts ; aucun serveur
 * Discord n'est lu (seules voies d'ingestion automatique : bot officiel ou export autorisé, `discordSync.js`).
 */

import { normalizeWhitespace } from './discord.js';
import { AMOUNT, amountValue, isTime } from './amounts.js';

export const MAX_IMPORT_TEXT = 4000;
const MAX_LABEL = 120;
const MAX_ITEMS = 8;

const norm = (text) => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/** Lien de message Discord : https://(ptb.|canary.)discord(app).com/channels/<serveur|@me>/<salon>/<message>. */
const DISCORD_MESSAGE_URL = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(?:\d{15,25}|@me)\/\d{15,25}\/\d{15,25}$/;

function optionalLabel(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > MAX_LABEL) throw httpError(400, `${field}: text of ${MAX_LABEL} characters at most.`);
  return value.trim() || null;
}

/** Valide la saisie d'import. Les métadonnées sont facultatives ; elles ne sont jamais devinées. */
export function validateDiscordImport(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'JSON object expected.');
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text || text.length > MAX_IMPORT_TEXT) throw httpError(400, `Message text required (1 to ${MAX_IMPORT_TEXT} characters).`);
  let messageUrl = null;
  if (input.message_url !== undefined && input.message_url !== null && input.message_url !== '') {
    if (typeof input.message_url !== 'string' || !DISCORD_MESSAGE_URL.test(input.message_url.trim())) {
      throw httpError(400, 'message_url: Discord message link expected (https://discord.com/channels/…/…/…).');
    }
    messageUrl = input.message_url.trim();
  }
  let postedAt = null;
  if (input.posted_at !== undefined && input.posted_at !== null && input.posted_at !== '') {
    const value = String(input.posted_at);
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value) || Number.isNaN(Date.parse(value))) {
      throw httpError(400, 'posted_at: ISO 8601 date expected (YYYY-MM-DD or date and time).');
    }
    postedAt = value;
  }
  return {
    text,
    message_url: messageUrl,
    server_label: optionalLabel(input.server_label, 'server_label'),
    author_label: optionalLabel(input.author_label, 'author_label'),
    posted_at: postedAt,
  };
}

const LONG_WORDS = ['achat', 'acheter', 'achete', 'j achete', 'buy', 'long', 'calls', 'haussier', 'bullish', 'renforcer'];
const SHORT_WORDS = ['vente a decouvert', 'vendre a decouvert', 'short', 'puts', 'baissier', 'bearish'];
const SELL_WORDS = ['vendre', 'vends', 'vente', 'sell', 'alleger'];
const PROMISES = ['garanti', 'sans risque', 'risque zero', '100 %', '100%', 'x10', 'x100', 'to the moon', 'moon', 'can t lose', 'cant lose', 'sur a 100', 'jackpot'];
const ENTRY_KEYS = ['entree', 'entry', 'achat sous', 'buy below', 'acheter sous', 'cassure', 'breakout', 'si casse', 'au dessus de', 'au-dessus de', 'zone d achat'];
const EXIT_KEYS = ['stop', 'sl', 'stop loss', 'stop-loss', 'tp', 'take profit', 'objectif', 'target', 'sortie', 'exit', 'cible'];
const LEVEL_RE = new RegExp(String.raw`\b(stop[- ]?loss|stop|sl|tp\d?|take[- ]profit|objectif|target|cible|entr[ée]e|entry|achat|buy|sortie|exit)\s*(?:[:=@à]|a|at|vers|sous|au-dessus de|au dessus de)?\s*(${AMOUNT})\s*(?:€|\$|eur|usd)?`, 'giu');

function hasWord(n, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(n);
}

function levelKind(keyword) {
  const k = norm(keyword).replace(/[- ]/g, '');
  if (k.startsWith('stop') || k === 'sl') return 'stop';
  if (k.startsWith('tp') || k.startsWith('takeprofit') || k === 'objectif' || k === 'target' || k === 'cible') return 'target';
  if (k === 'sortie' || k === 'exit') return 'exit';
  return 'entry';
}

/** Prices named by the message: entry, stop, target, exit. */
function levelsOf(text) {
  return [...text.matchAll(LEVEL_RE)].filter((m) => !isTime(text.slice(m.index + m[0].length))).slice(0, MAX_ITEMS)
    .map((m) => ({ kind: levelKind(m[1]), keyword: m[1], value: amountValue(m[2]), text: m[0].trim() }));
}

function sentences(text) {
  return text.split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

/**
 * Extraction structurée. `companies` : titres suivis localement ; `strategies` : stratégies existantes
 * ({ id, name, sectors_json, risk_level, horizon }) ; `lastCloses` : dernier cours éligible par ticker.
 */
export function extractDiscordMessage(rawText, { companies = [], strategies = [], lastCloses = new Map(), idea = null } = {}) {
  // Analyse sur une copie aux blancs normalisés (linéaire) ; le texte original est conservé par l'appelant.
  const text = normalizeWhitespace(rawText);
  const n = norm(text);
  const lines = sentences(text);
  const known = new Map(companies.map((c) => [c.ticker.toUpperCase(), c.ticker]));
  const cashtags = [...new Set((text.match(/\$[A-Za-z][A-Za-z0-9.]{0,9}\b/g) || []).map((t) => t.slice(1).toUpperCase()))];
  const unknownSymbols = cashtags.filter((t) => !known.has(t) && ![...known.keys()].some((k) => k.split('.')[0] === t));
  const tickers = idea?.tickers || [];

  // « long terme » / « short term » désignent un horizon, pas un sens d'opération.
  const nd = n.replace(/\b(?:long|short|court)[- ]?term[e]?\b/g, ' ');
  const isLong = LONG_WORDS.some((w) => hasWord(nd, w));
  const isShort = SHORT_WORDS.some((w) => hasWord(nd, w));
  const isSell = SELL_WORDS.some((w) => hasWord(nd, w));
  const direction = isLong && (isShort || isSell) ? 'contradictory' : isLong ? 'long' : isShort ? 'short' : isSell ? 'sell' : 'unspecified';

  const levels = levelsOf(text);
  const entryConditions = lines.filter((s) => ENTRY_KEYS.some((k) => norm(s).includes(k))).slice(0, 5);
  const exitConditions = lines.filter((s) => EXIT_KEYS.some((k) => hasWord(norm(s), k))).slice(0, 5);
  const links = [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) || [])].slice(0, MAX_ITEMS);
  const matchedPromises = PROMISES.filter((p) => n.includes(p));
  // « to the moon » contient « moon » : ne garder que la formule la plus longue.
  const promises = matchedPromises.filter((p) => !matchedPromises.some((q) => q !== p && q.includes(p)));

  const contradictions = [];
  if (direction === 'contradictory') contradictions.push('The message uses both buy and sell/short-sell vocabulary.');
  const entries = levels.filter((l) => l.kind === 'entry').map((l) => l.value);
  const stops = levels.filter((l) => l.kind === 'stop').map((l) => l.value);
  const targets = levels.filter((l) => l.kind === 'target').map((l) => l.value);
  if (entries.length === 1 && (direction === 'long' || direction === 'short')) {
    const [entry] = entries;
    const wrongStop = stops.filter((s) => (direction === 'long' ? s >= entry : s <= entry));
    const wrongTarget = targets.filter((t) => (direction === 'long' ? t <= entry : t >= entry));
    if (wrongStop.length) contradictions.push(`Stop ${wrongStop.join(', ')} inconsistent with a ${direction === 'long' ? 'long' : 'short'} position entered at ${entry}.`);
    if (wrongTarget.length) contradictions.push(`Target ${wrongTarget.join(', ')} inconsistent with a ${direction === 'long' ? 'long' : 'short'} position entered at ${entry}.`);
  }
  if (entries.length > 1) contradictions.push(`Several entry levels cited (${entries.join(', ')}): specify which one applies.`);

  // Confrontation aux cours locaux : un niveau très éloigné du dernier cours éligible est signalé, jamais corrigé.
  const priceChecks = [];
  if (tickers.length === 1 && levels.length) {
    const close = lastCloses.get(tickers[0]) || null;
    if (close) {
      for (const level of levels) {
        const gap = (level.value / close.close - 1) * 100;
        if (Math.abs(gap) > 50) priceChecks.push({ ...level, last_close: close.close, last_close_date: close.date, gap_pct: Number(gap.toFixed(1)) });
      }
    }
  }

  const missing = [];
  if (!tickers.length) missing.push(unknownSymbols.length ? `Cited symbol(s) not tracked locally: ${unknownSymbols.join(', ')}.` : 'No locally tracked symbol recognized.');
  else if (unknownSymbols.length) missing.push(`Ignored symbol(s) not tracked locally: ${unknownSymbols.join(', ')}.`);
  if (direction === 'unspecified') missing.push('Trade direction (buy, sell, short sell) not specified.');
  if (!stops.length && idea?.max_drawdown_pct == null) missing.push('No stop or maximum loss: risk is not defined.');
  if (!targets.length && !exitConditions.length) missing.push('No exit condition or target.');
  if (!idea?.horizon && !/(intraday|swing|court terme|moyen terme|long terme|semaine|jours?|mois)/.test(n)) missing.push('Holding horizon not specified.');
  if (!entries.length && !entryConditions.length) missing.push('No entry condition or level.');

  const ideaSectors = new Set((idea?.sectors || []).map((s) => norm(s)));
  const related = strategies
    .map((s) => {
      let sectors = [];
      try { sectors = JSON.parse(s.sectors_json || '[]'); } catch { sectors = []; }
      const shared = sectors.filter((x) => ideaSectors.has(norm(x)));
      const mentions = tickers.filter((t) => norm(s.name).includes(norm(t)));
      return shared.length || mentions.length ? { id: s.id, name: s.name, risk_level: s.risk_level, horizon: s.horizon, shared_sectors: shared, mentioned_tickers: mentions } : null;
    })
    .filter(Boolean)
    .slice(0, 5);

  const biases = [
    'Selection bias: a published message may have been picked after the fact among other unpublished ideas.',
    'No verified author track record in AEGIS: the Discord reliability threshold (n ≥ 20 resolved forecasts) applies only to authorized synced sources.',
    'A historical test does not reproduce the execution conditions of the message (prices actually obtained, liquidity, fees).',
  ];
  if (promises.length) biases.push(`Unverifiable promise noted (${promises.join(', ')}): no performance is assured.`);

  return {
    symbols: { tracked: tickers, unknown: unknownSymbols },
    direction,
    levels,
    entry_conditions: entryConditions,
    exit_conditions: exitConditions,
    links,
    contradictions,
    unverifiable_promises: promises,
    price_checks: priceChecks,
    missing,
    potential_biases: biases,
    related_strategies: related,
    validation: {
      status: 'non_valide',
      label: 'Unvalidated hypothesis: a message is never a valid strategy merely because of its origin.',
    },
  };
}
