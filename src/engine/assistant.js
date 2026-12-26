import { displayValue } from '../valueLabels.js';
import crypto from 'node:crypto';
import { hasVerifiedClose } from './marketQuotes.js';
import { pricesNeeded } from './research/engine.js';
import { registerSourcePolicy } from './sourcePolicy.js';
import { extractDiscordMessage, validateDiscordImport } from './discordImport.js';
import { excludedStocks, namesStock, stocksNamed } from './ideaStocks.js';
import { rollBack } from '../db/transaction.js';

/**
 * Assistant de stratégie intégré (cahier des charges §5.7) — mode déterministe.
 *
 * Il ne génère aucun texte libre par modèle de langage (ENABLE_LLM=false par défaut : pas d'envoi de
 * données à un tiers non mesuré). Il transforme une idée en :
 *   compréhension → données requises (disponibilité mesurée dans la base) → configuration structurée →
 *   hypothèses → informations manquantes → actions proposées (jamais exécutées sans confirmation).
 * Les actions confirmées appellent les composants réels : `proposeStrategy` et le moteur de recherche.
 * Aucun résultat n'est inventé : un résultat n'existe que s'il est produit par ces composants.
 * Frontière d'exécution : recherche, configuration, simulation historique ; aucun ordre réel.
 */

const MAX_MESSAGE = 2000;
const RESEARCH_HORIZON = 5;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

const norm = (text) => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Familles d'hypothèses reconnues et fenêtres de features correspondantes (configuration, pas promesse). */
export const HYPOTHESIS_FAMILIES = Object.freeze({
  momentum: { keywords: ['momentum', 'tendance', 'trend', 'suivi de tendance'], windows: [20, 60, 120], label: 'Momentum / trend following' },
  mean_reversion: { keywords: ['retour a la moyenne', 'mean reversion', 'reversion', 'survente', 'surachat', 'contrarian'], windows: [2, 5, 10], label: 'Mean reversion' },
  volatility: { keywords: ['volatilite', 'volatility', 'risque faible', 'low vol'], windows: [10, 20, 60], label: 'Volatility' },
  dividend: { keywords: ['dividende', 'dividend', 'rendement', 'yield', 'income'], windows: null, label: 'Dividends / yield' },
});

const BLOCKED_INTENTS = ['passe un ordre', 'passer un ordre', 'achete pour moi', 'vends pour moi', 'buy for me', 'sell for me', 'place an order', 'execute trade', 'courtier', 'broker'];

/**
 * Analyse déterministe d'une idée. Les tickers et secteurs sont reconnus uniquement s'ils existent localement.
 */
export function parseIdea(text, { companies }) {
  const raw = String(text || '');
  const n = norm(raw);
  const exclusions = excludedStocks(raw, companies);
  const named = stocksNamed(raw, companies);
  const tickers = companies.map((c) => c.ticker).filter((ticker) => (named.has(ticker) || namesStock(raw, ticker)) && !exclusions.includes(ticker));
  const sectors = [...new Set(companies.map((c) => c.sector).filter((s) => s && (n.includes(norm(s)) || n.includes(norm(displayValue(s))))))];
  let risk = null;
  if (/(prudent|faible risque|peu risque|low risk|conservat|defensi)/.test(n)) risk = 'faible';
  else if (/(agressi|risque eleve|high risk|speculati|dynamique)/.test(n)) risk = 'elevee';
  else if (/(modere|equilibre|balanced|moderate)/.test(n)) risk = 'moderee';
  let horizon = null;
  const h = n.match(/(\d+)\s*(ans?|years?|yrs?|mois|months?)\b/);
  if (h) {
    const y = Number(h[1]) / (h[2].startsWith('mo') ? 12 : 1);
    horizon = y <= 1 ? '1A' : y <= 3 ? '3A' : '5A';
  }
  const dd = n.match(/(?:drawdown|perte max(?:imale)?|baisse max(?:imale)?)\D{0,12}(\d{1,2}(?:[.,]\d+)?)\s*%/);
  const maxDrawdown = dd ? Number(dd[1].replace(',', '.')) : null;
  const families = Object.entries(HYPOTHESIS_FAMILIES).filter(([, f]) => f.keywords.some((k) => n.includes(k))).map(([key]) => key);
  const blocked = BLOCKED_INTENTS.some((k) => n.includes(k));
  return { tickers, sectors, exclusions, risk, horizon, max_drawdown_pct: maxDrawdown, families, blocked };
}

/** Disponibilité mesurée des données (cours éligibles et dividendes) pour chaque titre cité. */
function dataAvailability(db, tickers) {
  registerSourcePolicy(db);
  const quotes = db.prepare(`SELECT COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM quotes_daily
    WHERE ticker = ? AND aegis_source_eligible(source) = 1 AND close > 0`);
  const all = db.prepare('SELECT COUNT(*) AS n FROM quotes_daily WHERE ticker = ?');
  const closes = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 10000');
  const dividends = db.prepare('SELECT COUNT(*) AS n FROM dividends WHERE ticker = ? AND aegis_source_eligible(source) = 1');
  return tickers.map((ticker) => {
    const q = quotes.get(ticker); const verified = closes.all(ticker).filter((quote) => hasVerifiedClose(quote)).length; // what the laboratory counts
    return {
      ticker,
      eligible_quotes: q.n,
      excluded_quotes: all.get(ticker).n - q.n,
      first_date: q.first ?? null,
      last_date: q.last ?? null,
      eligible_dividends: dividends.get(ticker).n,
      verified_closes: verified,
      research_ready: verified >= pricesNeeded(RESEARCH_HORIZON),
    };
  });
}

/**
 * Construit la réponse structurée de l'assistant à partir d'une idée. Retourne aussi les actions à proposer.
 */
export function buildProposal(db, text) {
  const companies = db.prepare('SELECT ticker, name, sector, aliases_json, watchlist FROM companies ORDER BY ticker').all();
  const idea = parseIdea(text, { companies });
  if (idea.blocked) {
    return {
      idea,
      refusal: 'AEGIS is limited to research, configuration and historical simulation: no real orders, no broker, no payments.',
      actions: [],
    };
  }
  const availability = dataAvailability(db, idea.tickers);
  const missing = [];
  if (!idea.tickers.length && !idea.sectors.length) missing.push('No tracked stock or sector recognized: name a company (Airbus), its symbol (AIR.PA) or a sector present in the database.');
  if (!idea.risk) missing.push('Risk level not specified: “moderate” used by default in the proposed configuration.');
  if (!idea.horizon) missing.push('Horizon not specified: 3 years used by default.');
  if (idea.max_drawdown_pct === null) missing.push('Maximum tolerated loss not specified: 15% used by default.');
  if (!idea.families.length) missing.push('No hypothesis family recognized (momentum, mean reversion, volatility, dividends): no experiment proposed.');
  const strategyConfig = {
    name: null,
    risk_level: idea.risk || 'moderee',
    horizon: idea.horizon || '3A',
    max_drawdown_pct: idea.max_drawdown_pct ?? 15,
    sectors: idea.sectors,
    exclusions: idea.exclusions,
    yield_ratio: idea.families.includes('dividend') ? 60 : 40,
    reinvest_dividends: true,
  };
  const assumptions = [
    'Configuration derived from keyword analysis: review it before saving.',
    'Past performance, including in simulation, is no guarantee of future performance.',
    'Transaction costs used for experiments are 10 basis points per turnover.',
  ];
  const actions = [];
  if (idea.tickers.length || idea.sectors.length || idea.risk || idea.families.length) {
    actions.push({ kind: 'save_strategy', payload: { ...strategyConfig, author: 'user' }, requires_scope: 'write:analyses' });
  }
  const researchFamilies = idea.families.filter((f) => HYPOTHESIS_FAMILIES[f].windows);
  for (const a of availability) {
    if (!a.research_ready) {
      missing.push(`${a.ticker}: ${a.verified_closes} verified closes, ${pricesNeeded(RESEARCH_HORIZON)} needed: experiment not proposed.`);
      continue;
    }
    for (const family of researchFamilies) {
      actions.push({
        kind: 'run_experiment',
        payload: { ticker: a.ticker, family, hypothesis: `${HYPOTHESIS_FAMILIES[family].label}: features with windows ${HYPOTHESIS_FAMILIES[family].windows.join('/')} of ${a.ticker} predict the ${RESEARCH_HORIZON}-session return after costs.`, windows: HYPOTHESIS_FAMILIES[family].windows, horizon: RESEARCH_HORIZON, candidate_limit: 64, costs_bps: 10 },
        requires_scope: 'research:run',
      });
    }
  }
  return {
    idea,
    understanding: {
      tickers: idea.tickers, sectors: idea.sectors, exclusions: idea.exclusions,
      hypothesis_families: idea.families.map((f) => HYPOTHESIS_FAMILIES[f].label),
    },
    data_requirements: availability,
    proposed_configuration: strategyConfig,
    assumptions,
    missing,
    actions: actions.slice(0, 6),
    mode: 'deterministe',
  };
}

function summaryText(p) {
  if (p.refusal) return p.refusal;
  const parts = [];
  parts.push(p.understanding.tickers.length || p.understanding.sectors.length
    ? `Understood: ${[...p.understanding.tickers, ...p.understanding.sectors].join(', ')}${p.understanding.hypothesis_families.length ? `; hypotheses: ${p.understanding.hypothesis_families.join(', ')}` : ''}.`
    : 'No stock or sector recognized in the database.');
  parts.push(`Proposed configuration: risk ${p.proposed_configuration.risk_level}, horizon ${p.proposed_configuration.horizon}, maximum loss ${p.proposed_configuration.max_drawdown_pct}%.`);
  if (p.actions.length) parts.push(`${p.actions.length} proposed action(s), executed only after your confirmation.`);
  if (p.missing.length) parts.push(`${p.missing.length} point(s) to clarify.`);
  return parts.join(' ');
}

// ------------------------------------------------------------------ persistance (par clé propriétaire)
function conversationRow(db, ownerKeyId, id) {
  const row = db.prepare('SELECT * FROM assistant_conversations WHERE id = ? AND owner_key_id = ?').get(String(id), ownerKeyId);
  if (!row) throw httpError(404, 'Conversation not found.');
  return row;
}

export function createConversation(db, ownerKeyId, { title } = {}, { now = new Date() } = {}) {
  const clean = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'New idea';
  const count = db.prepare('SELECT COUNT(*) AS n FROM assistant_conversations WHERE owner_key_id = ?').get(ownerKeyId).n;
  if (count >= 200) throw httpError(409, 'Limit of 200 conversations reached: delete one to start another.');
  const id = `cnv_${crypto.randomBytes(8).toString('hex')}`;
  const ts = now.toISOString();
  db.prepare('INSERT INTO assistant_conversations (id, owner_key_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, ownerKeyId, clean, ts, ts);
  return { id, title: clean, created_at: ts, updated_at: ts };
}

/** Its messages, proposed actions and imported message go with it; what a confirmed action created (strategy, experiment) stays. */
export function deleteConversation(db, ownerKeyId, id) {
  conversationRow(db, ownerKeyId, id);
  db.prepare('DELETE FROM assistant_conversations WHERE id = ? AND owner_key_id = ?').run(String(id), ownerKeyId);
}

export function listConversations(db, ownerKeyId) {
  return db.prepare('SELECT id, title, created_at, updated_at FROM assistant_conversations WHERE owner_key_id = ? ORDER BY updated_at DESC, id LIMIT 200').all(ownerKeyId);
}

export function getConversation(db, ownerKeyId, id) {
  const conv = conversationRow(db, ownerKeyId, id);
  const messages = db.prepare('SELECT id, role, content, structured_json, created_at FROM assistant_messages WHERE conversation_id = ? ORDER BY created_at, rowid').all(conv.id)
    .map((m) => ({ id: m.id, role: m.role, content: m.content, structured: m.structured_json ? JSON.parse(m.structured_json) : null, created_at: m.created_at }));
  const actions = db.prepare('SELECT * FROM assistant_actions WHERE conversation_id = ? ORDER BY created_at, rowid').all(conv.id)
    .map((a) => ({ id: a.id, message_id: a.message_id, kind: a.kind, payload: JSON.parse(a.payload_json), status: a.status,
      result: a.result_json ? JSON.parse(a.result_json) : null, created_at: a.created_at, decided_at: a.decided_at ?? null }));
  const imp = db.prepare('SELECT * FROM assistant_imports WHERE conversation_id = ?').get(conv.id);
  const origin = imp ? {
    id: imp.id, source_kind: imp.source_kind, original_text: imp.original_text, message_url: imp.message_url ?? null,
    server_label: imp.server_label ?? null, author_label: imp.author_label ?? null, posted_at: imp.posted_at ?? null,
    imported_at: imp.imported_at, imported_by: imp.imported_by, extraction: JSON.parse(imp.extraction_json),
    // Statut dérivé des actions réelles : jamais déclaré « validé » par l'import lui-même.
    verification: verificationStatus(actions),
  } : null;
  return { id: conv.id, title: conv.title, created_at: conv.created_at, updated_at: conv.updated_at, messages, actions, origin };
}

function verificationStatus(actions) {
  const experiments = actions.filter((a) => a.kind === 'run_experiment');
  const executed = experiments.filter((a) => a.status === 'executed');
  const saved = actions.some((a) => a.kind === 'save_strategy' && a.status === 'executed');
  const status = executed.length ? 'teste' : experiments.some((a) => a.status === 'running') ? 'en_cours' : 'non_teste';
  return {
    status,
    experiments_executed: executed.length,
    experiment_ids: executed.map((a) => a.result?.experiment_id ?? a.result?.id ?? null).filter(Boolean),
    saved_as_strategy: saved,
    note: status === 'teste'
      ? 'Experiment(s) executed: read their results and limitations; a historical test alone does not validate a strategy.'
      : 'No experiment executed: hypothesis not verified.',
  };
}

export function postMessage(db, ownerKeyId, id, text, { now = new Date() } = {}) {
  const conv = conversationRow(db, ownerKeyId, id);
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_MESSAGE) throw httpError(400, `Message required (1 to ${MAX_MESSAGE} characters).`);
  const proposal = buildProposal(db, text);
  const ts = now.toISOString();
  const userId = `msg_${crypto.randomBytes(8).toString('hex')}`;
  const botId = `msg_${crypto.randomBytes(8).toString('hex')}`;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO assistant_messages (id, conversation_id, role, content, structured_json, created_at) VALUES (?, ?, ?, ?, NULL, ?)').run(userId, conv.id, 'user', text.trim(), ts);
    db.prepare('INSERT INTO assistant_messages (id, conversation_id, role, content, structured_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(botId, conv.id, 'assistant', summaryText(proposal), JSON.stringify(proposal), ts);
    const ins = db.prepare(`INSERT INTO assistant_actions (id, conversation_id, message_id, kind, payload_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'proposed', ?)`);
    for (const action of proposal.actions) ins.run(`act_${crypto.randomBytes(8).toString('hex')}`, conv.id, botId, action.kind, JSON.stringify(action.payload), ts);
    db.prepare('UPDATE assistant_conversations SET updated_at = ? WHERE id = ?').run(ts, conv.id);
    db.exec('COMMIT');
  } catch (err) {
    rollBack(db);
    throw err;
  }
  return getConversation(db, ownerKeyId, conv.id);
}

const STATUS_FR = Object.freeze({ proposed: 'awaiting confirmation', running: 'running', executed: 'executed', rejected: 'rejected', failed: 'failed' });
const md = (value) => String(value ?? '').replace(/\r\n?/g, '\n');
const mdLine = (value) => md(value).replace(/\n+/g, ' ').replace(/([\\`*_[\]<>|])/g, '\\$1');
const quote = (value) => md(value).split('\n').map((l) => `> ${l.replace(/([\\`*_[\]<>|])/g, '\\$1').replace(/^(#|\d+\.|[-+] )/, '\\$1')}`).join('\n');

/**
 * Export Markdown d'une conversation (rapport de conversation) : faits stockés uniquement — messages, origine
 * importée, actions et leurs résultats réels. Le texte utilisateur est échappé (aucun HTML ni lien actif injecté).
 */
export function conversationToMarkdown(conv, { exportedAt = new Date() } = {}) {
  const out = [`# ${mdLine(conv.title)}`, '', `- Conversation : \`${conv.id}\``, `- Created on: ${conv.created_at}`, `- Updated on: ${conv.updated_at}`,
    `- Exported on: ${exportedAt.toISOString()}`, '- Mode: deterministic (no external language model)', '',
    '> Research, configuration and historical simulation only: no real orders, no broker, no payments.',
    '> Past performance, including simulated performance, is no guarantee of future performance.'];
  if (conv.origin) {
    const o = conv.origin;
    const x = o.extraction;
    const missing = 'Missing data';
    out.push('', '## Imported original message (Discord)', '',
      `- Status: **not validated** — ${mdLine(o.verification.note)}`,
      `- Lien : ${o.message_url ? `<${o.message_url}>` : missing}`,
      `- Server: ${o.server_label ? mdLine(o.server_label) : missing}`,
      `- Auteur : ${o.author_label ? mdLine(o.author_label) : missing}`,
      `- Posted on: ${o.posted_at ? mdLine(o.posted_at) : missing}`,
      `- Imported on: ${o.imported_at} by ${mdLine(o.imported_by)}`, '', quote(o.original_text), '',
      `- Direction: ${x.direction}; tracked symbols: ${x.symbols.tracked.map(mdLine).join(', ') || missing}${x.symbols.unknown.length ? `; not tracked: ${x.symbols.unknown.map(mdLine).join(', ')}` : ''}`);
    const section = (title, items) => { if (items.length) out.push('', `### ${title}`, '', ...items.map((i) => `- ${mdLine(i)}`)); };
    section('Cited levels', x.levels.map((l) => `${l.kind} ${l.value} (“${l.text}”)`));
    section('Contradictions', x.contradictions);
    section('Unverifiable promises', x.unverifiable_promises);
    section('Missing information', x.missing);
    section('Possible biases', x.potential_biases);
    section('Cited links (unverified)', x.links);
  }
  out.push('', '## Exchanges');
  for (const m of conv.messages) {
    out.push('', `### ${m.role === 'user' ? 'User' : 'Assistant'} — ${m.created_at}`, '', quote(m.content));
    const actions = conv.actions.filter((a) => a.message_id === m.id);
    if (actions.length) {
      out.push('', '| Action | Parameters | Status | Result |', '| --- | --- | --- | --- |');
      for (const a of actions) {
        const params = a.kind === 'save_strategy'
          ? `risk ${a.payload.risk_level}, horizon ${a.payload.horizon}, max loss ${a.payload.max_drawdown_pct}%`
          : `${a.payload.ticker}, ${a.payload.family}, windows ${(a.payload.windows || []).join('/')}`;
        const result = !a.result ? '—' : a.result.error ? `error: ${a.result.error}`
          : a.kind === 'save_strategy' ? `strategy ${a.result.strategy_slug}` : `experiment ${a.result.experiment_id} (${a.result.decision})`;
        out.push(`| ${a.kind} | ${mdLine(params)} | ${STATUS_FR[a.status] || a.status} | ${mdLine(result)} |`);
      }
    }
  }
  return `${out.join('\n')}\n`;
}

/**
 * Import d'un message Discord collé : conversation dédiée, texte original conservé avec ses métadonnées
 * (lien, serveur, auteur, date de publication si fournis ; date d'import et importateur toujours), extraction
 * structurée et proposition de l'assistant. Aucune action n'est exécutée ici.
 */
export function importDiscordMessage(db, ownerKeyId, input, { actor, now = new Date() } = {}) {
  const clean = validateDiscordImport(input);
  const companies = db.prepare('SELECT ticker, name, sector, aliases_json, watchlist FROM companies ORDER BY ticker').all();
  const proposal = buildProposal(db, clean.text);
  registerSourcePolicy(db);
  const closeStmt = db.prepare(`SELECT date, close FROM quotes_daily WHERE ticker = ? AND aegis_source_eligible(source) = 1 AND close > 0
    ORDER BY date DESC LIMIT 1`);
  const lastCloses = new Map((proposal.idea?.tickers || []).map((t) => [t, closeStmt.get(t) || null]));
  const strategies = db.prepare('SELECT id, name, sectors_json, risk_level, horizon FROM strategies ORDER BY updated DESC LIMIT 500').all();
  const extraction = extractDiscordMessage(clean.text, { companies, strategies, lastCloses, idea: proposal.idea });
  const label = extraction.symbols.tracked[0] || extraction.symbols.unknown[0] || 'message';
  const ts = now.toISOString();
  const userId = `msg_${crypto.randomBytes(8).toString('hex')}`;
  const botId = `msg_${crypto.randomBytes(8).toString('hex')}`;
  const structured = { ...proposal, discord_import: extraction };
  const summary = proposal.refusal ? proposal.refusal
    : `Imported message, not validated. ${summaryText(proposal)}${extraction.contradictions.length ? ` ${extraction.contradictions.length} contradiction(s) found.` : ''}`;
  let conversation;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Conversation, import, messages et actions dans une seule transaction : un échec ne laisse rien.
    conversation = createConversation(db, ownerKeyId, { title: `Import Discord — ${label}` }, { now });
    db.prepare(`INSERT INTO assistant_imports (id, conversation_id, owner_key_id, source_kind, original_text, message_url, server_label, author_label,
      posted_at, imported_at, imported_by, extraction_json) VALUES (?, ?, ?, 'discord_paste', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(`imp_${crypto.randomBytes(8).toString('hex')}`, conversation.id, ownerKeyId, clean.text, clean.message_url, clean.server_label,
        clean.author_label, clean.posted_at, ts, String(actor || ownerKeyId), JSON.stringify(extraction));
    db.prepare('INSERT INTO assistant_messages (id, conversation_id, role, content, structured_json, created_at) VALUES (?, ?, ?, ?, NULL, ?)').run(userId, conversation.id, 'user', clean.text, ts);
    db.prepare('INSERT INTO assistant_messages (id, conversation_id, role, content, structured_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(botId, conversation.id, 'assistant', summary, JSON.stringify(structured), ts);
    const ins = db.prepare(`INSERT INTO assistant_actions (id, conversation_id, message_id, kind, payload_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'proposed', ?)`);
    for (const action of proposal.actions) ins.run(`act_${crypto.randomBytes(8).toString('hex')}`, conversation.id, botId, action.kind, JSON.stringify(action.payload), ts);
    db.exec('COMMIT');
  } catch (err) {
    rollBack(db);
    throw err;
  }
  return getConversation(db, ownerKeyId, conversation.id);
}

/**
 * Confirme ou rejette une action proposée. L'exécution passe par les composants réels fournis
 * (`executors.saveStrategy`, `executors.runExperiment`) ; le contrôle de scope est fait par l'appelant HTTP.
 */
export async function decideAction(db, ownerKeyId, actionId, decision, { actor, executors, now = new Date() }) {
  const action = db.prepare(`SELECT a.* FROM assistant_actions a JOIN assistant_conversations c ON c.id = a.conversation_id
    WHERE a.id = ? AND c.owner_key_id = ?`).get(String(actionId), ownerKeyId);
  if (!action) throw httpError(404, 'Action not found.');
  if (action.status !== 'proposed') throw httpError(409, `Action already processed (${action.status}).`);
  if (!['confirm', 'reject'].includes(decision)) throw httpError(400, 'Decision: confirm or reject.');
  // Réservation atomique : une double confirmation concurrente n'exécute qu'une fois.
  // Statut « running » : visible si le processus s'arrête pendant l'exécution (jamais réexécuté automatiquement).
  const claimed = db.prepare("UPDATE assistant_actions SET status = 'running', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'proposed'")
    .run(now.toISOString(), actor, action.id).changes;
  if (!claimed) throw httpError(409, 'Action already processed.');
  if (decision === 'reject') {
    db.prepare("UPDATE assistant_actions SET status = 'rejected' WHERE id = ?").run(action.id);
    return { id: action.id, status: 'rejected' };
  }
  const payload = JSON.parse(action.payload_json);
  let result;
  try {
    result = action.kind === 'save_strategy' ? await executors.saveStrategy(payload) : await executors.runExperiment(payload);
  } catch (err) {
    // Refus d'autorisation ou de quota : rien n'a été exécuté, l'action redevient confirmable plus tard.
    if (err?.statusCode === 403 || err?.statusCode === 429) {
      db.prepare("UPDATE assistant_actions SET status = 'proposed', decided_at = NULL, decided_by = NULL WHERE id = ? AND status = 'running'").run(action.id);
      throw err;
    }
    const message = err?.statusCode && err.statusCode < 500 ? err.message : 'Execution failed (details hidden).';
    db.prepare("UPDATE assistant_actions SET status = 'failed', result_json = ? WHERE id = ?").run(JSON.stringify({ error: message }), action.id);
    return { id: action.id, status: 'failed', error: message };
  }
  db.prepare("UPDATE assistant_actions SET status = 'executed', result_json = ? WHERE id = ?").run(JSON.stringify(result), action.id);
  db.prepare('UPDATE assistant_conversations SET updated_at = ? WHERE id = ?').run(now.toISOString(), action.conversation_id);
  return { id: action.id, status: 'executed', result };
}

