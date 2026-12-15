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
  if (typeof value !== 'string' || value.trim().length > MAX_LABEL) throw httpError(400, `${field} : texte de ${MAX_LABEL} caractères au plus.`);
  return value.trim() || null;
}

/** Valide la saisie d'import. Les métadonnées sont facultatives ; elles ne sont jamais devinées. */
export function validateDiscordImport(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'Objet JSON attendu.');
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text || text.length > MAX_IMPORT_TEXT) throw httpError(400, `Texte du message requis (1 à ${MAX_IMPORT_TEXT} caractères).`);
  let messageUrl = null;
  if (input.message_url !== undefined && input.message_url !== null && input.message_url !== '') {
    if (typeof input.message_url !== 'string' || !DISCORD_MESSAGE_URL.test(input.message_url.trim())) {
      throw httpError(400, 'message_url : lien de message Discord attendu (https://discord.com/channels/…/…/…).');
    }
    messageUrl = input.message_url.trim();
  }
  let postedAt = null;
  if (input.posted_at !== undefined && input.posted_at !== null && input.posted_at !== '') {
    const value = String(input.posted_at);
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value) || Number.isNaN(Date.parse(value))) {
      throw httpError(400, 'posted_at : date ISO 8601 attendue (AAAA-MM-JJ ou date et heure).');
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
const LEVEL_RE = /\b(stop[- ]?loss|stop|sl|tp\d?|take[- ]profit|objectif|target|cible|entr[ée]e|entry|achat|buy|sortie|exit)\s*(?:[:=@à]|a|at|vers|sous|au-dessus de|au dessus de)?\s*(\d{1,7}(?:[.,]\d{1,6})?)\s*(?:€|\$|eur|usd)?/giu;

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

  const levels = [];
  for (const m of text.matchAll(LEVEL_RE)) {
    levels.push({ kind: levelKind(m[1]), keyword: m[1], value: Number(m[2].replace(',', '.')), text: m[0].trim() });
    if (levels.length >= MAX_ITEMS) break;
  }
  const entryConditions = lines.filter((s) => ENTRY_KEYS.some((k) => norm(s).includes(k))).slice(0, 5);
  const exitConditions = lines.filter((s) => EXIT_KEYS.some((k) => hasWord(norm(s), k))).slice(0, 5);
  const links = [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) || [])].slice(0, MAX_ITEMS);
  const matchedPromises = PROMISES.filter((p) => n.includes(p));
  // « to the moon » contient « moon » : ne garder que la formule la plus longue.
  const promises = matchedPromises.filter((p) => !matchedPromises.some((q) => q !== p && q.includes(p)));

  const contradictions = [];
  if (direction === 'contradictory') contradictions.push('Le message emploie à la fois un vocabulaire d’achat et de vente/vente à découvert.');
  const entries = levels.filter((l) => l.kind === 'entry').map((l) => l.value);
  const stops = levels.filter((l) => l.kind === 'stop').map((l) => l.value);
  const targets = levels.filter((l) => l.kind === 'target').map((l) => l.value);
  if (entries.length === 1 && (direction === 'long' || direction === 'short')) {
    const [entry] = entries;
    const wrongStop = stops.filter((s) => (direction === 'long' ? s >= entry : s <= entry));
    const wrongTarget = targets.filter((t) => (direction === 'long' ? t <= entry : t >= entry));
    if (wrongStop.length) contradictions.push(`Stop ${wrongStop.join(', ')} incohérent avec une position ${direction === 'long' ? 'acheteuse' : 'vendeuse'} entrée à ${entry}.`);
    if (wrongTarget.length) contradictions.push(`Objectif ${wrongTarget.join(', ')} incohérent avec une position ${direction === 'long' ? 'acheteuse' : 'vendeuse'} entrée à ${entry}.`);
  }
  if (entries.length > 1) contradictions.push(`Plusieurs niveaux d’entrée cités (${entries.join(', ')}) : préciser lequel s’applique.`);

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
  if (!tickers.length) missing.push(unknownSymbols.length ? `Symbole(s) cité(s) non suivi(s) localement : ${unknownSymbols.join(', ')}.` : 'Aucun symbole suivi localement reconnu.');
  else if (unknownSymbols.length) missing.push(`Symbole(s) non suivi(s) localement ignorés : ${unknownSymbols.join(', ')}.`);
  if (direction === 'unspecified') missing.push('Sens de l’opération (achat, vente, vente à découvert) non précisé.');
  if (!stops.length && idea?.max_drawdown_pct == null) missing.push('Aucun stop ni perte maximale : le risque n’est pas défini.');
  if (!targets.length && !exitConditions.length) missing.push('Aucune condition de sortie ni objectif.');
  if (!idea?.horizon && !/(intraday|swing|court terme|moyen terme|long terme|semaine|jours?|mois)/.test(n)) missing.push('Horizon de détention non précisé.');
  if (!entries.length && !entryConditions.length) missing.push('Aucune condition ni niveau d’entrée.');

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
    'Biais de sélection : un message publié a pu être choisi après coup parmi d’autres idées non publiées.',
    'Aucun historique vérifié de l’auteur dans Méridien : le seuil de fiabilité Discord (n ≥ 20 prévisions résolues) ne s’applique qu’aux sources autorisées synchronisées.',
    'Un test historique ne reproduit pas les conditions d’exécution du message (prix réellement obtenus, liquidité, frais).',
  ];
  if (promises.length) biases.push(`Promesse invérifiable relevée (${promises.join(', ')}) : aucune performance n’est assurée.`);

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
      label: 'Hypothèse non validée : un message n’est jamais une stratégie valide par sa seule origine.',
    },
  };
}
