import crypto from 'node:crypto';
import { registerSourcePolicy } from './sourcePolicy.js';
import { extractDiscordMessage, validateDiscordImport } from './discordImport.js';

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
const MIN_QUOTES_FOR_RESEARCH = 120;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

const norm = (text) => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Familles d'hypothèses reconnues et fenêtres de features correspondantes (configuration, pas promesse). */
export const HYPOTHESIS_FAMILIES = Object.freeze({
  momentum: { keywords: ['momentum', 'tendance', 'trend', 'suivi de tendance'], windows: [20, 60, 120], label: 'Momentum / suivi de tendance' },
  mean_reversion: { keywords: ['retour a la moyenne', 'mean reversion', 'reversion', 'survente', 'surachat', 'contrarian'], windows: [2, 5, 10], label: 'Retour à la moyenne' },
  volatility: { keywords: ['volatilite', 'volatility', 'risque faible', 'low vol'], windows: [10, 20, 60], label: 'Volatilité' },
  dividend: { keywords: ['dividende', 'dividend', 'rendement', 'yield', 'income'], windows: null, label: 'Dividendes / rendement' },
});

const BLOCKED_INTENTS = ['passe un ordre', 'passer un ordre', 'achete pour moi', 'vends pour moi', 'buy for me', 'sell for me', 'place an order', 'execute trade', 'courtier', 'broker'];

/**
 * Analyse déterministe d'une idée. Les tickers et secteurs sont reconnus uniquement s'ils existent localement.
 */
export function parseIdea(text, { companies }) {
  const raw = String(text || '');
  const n = norm(raw);
  const tokens = new Set(raw.toUpperCase().match(/[A-Z0-9][A-Z0-9.^_-]{0,23}/g) || []);
  const tickers = companies.filter((c) => tokens.has(c.ticker.toUpperCase())).map((c) => c.ticker);
  const sectors = [...new Set(companies.map((c) => c.sector).filter((s) => s && n.includes(norm(s))))];
  const exclusions = [];
  const exclMatch = n.match(/(?:sans|hors|exclure|excluding|without)\s+([a-z0-9 ,.^_-]+)/);
  if (exclMatch) {
    for (const c of companies) {
      if (exclMatch[1].includes(norm(c.ticker)) || (c.name && exclMatch[1].includes(norm(c.name)))) exclusions.push(c.ticker);
    }
  }
  let risk = null;
  if (/(prudent|faible risque|peu risque|low risk|conservat|defensi)/.test(n)) risk = 'faible';
  else if (/(agressi|risque eleve|high risk|speculati|dynamique)/.test(n)) risk = 'elevee';
  else if (/(modere|equilibre|balanced|moderate)/.test(n)) risk = 'moderee';
  let horizon = null;
  const h = n.match(/(\d+)\s*(?:ans?|years?|yrs?)/);
  if (h) {
    const y = Number(h[1]);
    horizon = y <= 1 ? '1A' : y <= 3 ? '3A' : '5A';
  }
  const dd = n.match(/(?:drawdown|perte max(?:imale)?|baisse max(?:imale)?)\D{0,12}(\d{1,2}(?:[.,]\d+)?)\s*%/);
  const maxDrawdown = dd ? Number(dd[1].replace(',', '.')) : null;
  const families = Object.entries(HYPOTHESIS_FAMILIES).filter(([, f]) => f.keywords.some((k) => n.includes(k))).map(([key]) => key);
  const blocked = BLOCKED_INTENTS.some((k) => n.includes(k));
  return { tickers, sectors, exclusions: [...new Set(exclusions)], risk, horizon, max_drawdown_pct: maxDrawdown, families, blocked };
}

/** Disponibilité mesurée des données (cours éligibles et dividendes) pour chaque titre cité. */
function dataAvailability(db, tickers) {
  registerSourcePolicy(db);
  const quotes = db.prepare(`SELECT COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM quotes_daily
    WHERE ticker = ? AND meridien_source_eligible(source) = 1 AND close > 0`);
  const all = db.prepare('SELECT COUNT(*) AS n FROM quotes_daily WHERE ticker = ?');
  const dividends = db.prepare('SELECT COUNT(*) AS n FROM dividends WHERE ticker = ? AND meridien_source_eligible(source) = 1');
  return tickers.map((ticker) => {
    const q = quotes.get(ticker);
    return {
      ticker,
      eligible_quotes: q.n,
      excluded_quotes: all.get(ticker).n - q.n,
      first_date: q.first ?? null,
      last_date: q.last ?? null,
      eligible_dividends: dividends.get(ticker).n,
      research_ready: q.n >= MIN_QUOTES_FOR_RESEARCH,
    };
  });
}

/**
 * Construit la réponse structurée de l'assistant à partir d'une idée. Retourne aussi les actions à proposer.
 */
export function buildProposal(db, text) {
  const companies = db.prepare('SELECT ticker, name, sector FROM companies ORDER BY ticker').all();
  const idea = parseIdea(text, { companies });
  if (idea.blocked) {
    return {
      idea,
      refusal: 'Méridien est limité à la recherche, à la configuration et à la simulation historique : aucun ordre réel, aucun courtier, aucun paiement.',
      actions: [],
    };
  }
  const availability = dataAvailability(db, idea.tickers);
  const missing = [];
  if (!idea.tickers.length && !idea.sectors.length) missing.push('Aucun titre ni secteur suivi reconnu : citer un symbole (ex. AIR.PA) ou un secteur présent dans la base.');
  if (!idea.risk) missing.push('Niveau de risque non précisé : « modéré » retenu par défaut dans la configuration proposée.');
  if (!idea.horizon) missing.push('Horizon non précisé : 3 ans retenu par défaut.');
  if (idea.max_drawdown_pct === null) missing.push('Perte maximale tolérée non précisée : 15 % retenu par défaut.');
  if (!idea.families.length) missing.push('Aucune famille d’hypothèse reconnue (momentum, retour à la moyenne, volatilité, dividendes) : pas d’expérience proposée.');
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
    'Configuration issue d’une analyse par mots-clés : à relire avant toute sauvegarde.',
    'Les performances passées, y compris en simulation, ne préjugent pas des performances futures.',
    'Les coûts de transaction retenus pour les expériences sont de 10 points de base par rotation.',
  ];
  const actions = [];
  if (idea.tickers.length || idea.sectors.length || idea.risk || idea.families.length) {
    actions.push({ kind: 'save_strategy', payload: { ...strategyConfig, author: 'user' }, requires_scope: 'write:analyses' });
  }
  const researchFamilies = idea.families.filter((f) => HYPOTHESIS_FAMILIES[f].windows);
  for (const a of availability) {
    if (!a.research_ready) {
      missing.push(`${a.ticker} : ${a.eligible_quotes} cours éligibles (< ${MIN_QUOTES_FOR_RESEARCH}), expérience non proposée.`);
      continue;
    }
    for (const family of researchFamilies) {
      actions.push({
        kind: 'run_experiment',
        payload: { ticker: a.ticker, family, hypothesis: `${HYPOTHESIS_FAMILIES[family].label} : les features à fenêtres ${HYPOTHESIS_FAMILIES[family].windows.join('/')} de ${a.ticker} prédisent le rendement à 5 séances après coûts.`, windows: HYPOTHESIS_FAMILIES[family].windows, horizon: 5, candidate_limit: 64, costs_bps: 10 },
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
    ? `Compris : ${[...p.understanding.tickers, ...p.understanding.sectors].join(', ')}${p.understanding.hypothesis_families.length ? ` ; hypothèses : ${p.understanding.hypothesis_families.join(', ')}` : ''}.`
    : 'Aucun titre ni secteur reconnu dans la base.');
  parts.push(`Configuration proposée : risque ${p.proposed_configuration.risk_level}, horizon ${p.proposed_configuration.horizon}, perte maximale ${p.proposed_configuration.max_drawdown_pct} %.`);
  if (p.actions.length) parts.push(`${p.actions.length} action(s) proposée(s), exécutée(s) seulement après votre confirmation.`);
  if (p.missing.length) parts.push(`${p.missing.length} point(s) à préciser.`);
  return parts.join(' ');
}

// ------------------------------------------------------------------ persistance (par clé propriétaire)
function conversationRow(db, ownerKeyId, id) {
  const row = db.prepare('SELECT * FROM assistant_conversations WHERE id = ? AND owner_key_id = ?').get(String(id), ownerKeyId);
  if (!row) throw httpError(404, 'Conversation introuvable.');
  return row;
}

export function createConversation(db, ownerKeyId, { title } = {}, { now = new Date() } = {}) {
  const clean = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Nouvelle idée';
  const count = db.prepare('SELECT COUNT(*) AS n FROM assistant_conversations WHERE owner_key_id = ?').get(ownerKeyId).n;
  if (count >= 200) throw httpError(409, 'Limite de 200 conversations atteinte.');
  const id = `cnv_${crypto.randomBytes(8).toString('hex')}`;
  const ts = now.toISOString();
  db.prepare('INSERT INTO assistant_conversations (id, owner_key_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, ownerKeyId, clean, ts, ts);
  return { id, title: clean, created_at: ts, updated_at: ts };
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
      ? 'Expérience(s) exécutée(s) : lire leurs résultats et leurs limites ; un test historique ne valide pas une stratégie à lui seul.'
      : 'Aucune expérience exécutée : hypothèse non vérifiée.',
  };
}

export function postMessage(db, ownerKeyId, id, text, { now = new Date() } = {}) {
  const conv = conversationRow(db, ownerKeyId, id);
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_MESSAGE) throw httpError(400, `Message requis (1 à ${MAX_MESSAGE} caractères).`);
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
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
  return getConversation(db, ownerKeyId, conv.id);
}

const STATUS_FR = Object.freeze({ proposed: 'en attente de confirmation', running: 'en cours', executed: 'exécutée', rejected: 'refusée', failed: 'échec' });
const md = (value) => String(value ?? '').replace(/\r\n?/g, '\n');
const mdLine = (value) => md(value).replace(/\n+/g, ' ').replace(/([\\`*_[\]<>|])/g, '\\$1');
const quote = (value) => md(value).split('\n').map((l) => `> ${l.replace(/([\\`*_[\]<>|])/g, '\\$1').replace(/^(#|\d+\.|[-+] )/, '\\$1')}`).join('\n');

/**
 * Export Markdown d'une conversation (rapport de conversation) : faits stockés uniquement — messages, origine
 * importée, actions et leurs résultats réels. Le texte utilisateur est échappé (aucun HTML ni lien actif injecté).
 */
export function conversationToMarkdown(conv, { exportedAt = new Date() } = {}) {
  const out = [`# ${mdLine(conv.title)}`, '', `- Conversation : \`${conv.id}\``, `- Créée le : ${conv.created_at}`, `- Mise à jour le : ${conv.updated_at}`,
    `- Exportée le : ${exportedAt.toISOString()}`, '- Mode : déterministe (aucun modèle de langage externe)', '',
    '> Recherche, configuration et simulation historique uniquement : aucun ordre réel, aucun courtier, aucun paiement.',
    '> Les performances passées, y compris simulées, ne préjugent pas des performances futures.'];
  if (conv.origin) {
    const o = conv.origin;
    const x = o.extraction;
    const missing = 'Donnée manquante';
    out.push('', '## Message d’origine importé (Discord)', '',
      `- Statut : **non validé** — ${mdLine(o.verification.note)}`,
      `- Lien : ${o.message_url ? `<${o.message_url}>` : missing}`,
      `- Serveur : ${o.server_label ? mdLine(o.server_label) : missing}`,
      `- Auteur : ${o.author_label ? mdLine(o.author_label) : missing}`,
      `- Publié le : ${o.posted_at ? mdLine(o.posted_at) : missing}`,
      `- Importé le : ${o.imported_at} par ${mdLine(o.imported_by)}`, '', quote(o.original_text), '',
      `- Sens : ${x.direction} ; symboles suivis : ${x.symbols.tracked.map(mdLine).join(', ') || missing}${x.symbols.unknown.length ? ` ; non suivis : ${x.symbols.unknown.map(mdLine).join(', ')}` : ''}`);
    const section = (title, items) => { if (items.length) out.push('', `### ${title}`, '', ...items.map((i) => `- ${mdLine(i)}`)); };
    section('Niveaux cités', x.levels.map((l) => `${l.kind} ${l.value} (« ${l.text} »)`));
    section('Contradictions', x.contradictions);
    section('Promesses invérifiables', x.unverifiable_promises);
    section('Informations manquantes', x.missing);
    section('Biais possibles', x.potential_biases);
    section('Liens cités (non vérifiés)', x.links);
  }
  out.push('', '## Échanges');
  for (const m of conv.messages) {
    out.push('', `### ${m.role === 'user' ? 'Utilisateur' : 'Assistant'} — ${m.created_at}`, '', quote(m.content));
    const actions = conv.actions.filter((a) => a.message_id === m.id);
    if (actions.length) {
      out.push('', '| Action | Paramètres | Statut | Résultat |', '| --- | --- | --- | --- |');
      for (const a of actions) {
        const params = a.kind === 'save_strategy'
          ? `risque ${a.payload.risk_level}, horizon ${a.payload.horizon}, perte max ${a.payload.max_drawdown_pct} %`
          : `${a.payload.ticker}, ${a.payload.family}, fenêtres ${(a.payload.windows || []).join('/')}`;
        const result = !a.result ? '—' : a.result.error ? `erreur : ${a.result.error}`
          : a.kind === 'save_strategy' ? `stratégie ${a.result.strategy_slug}` : `expérience ${a.result.experiment_id} (${a.result.decision})`;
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
  const companies = db.prepare('SELECT ticker, name, sector FROM companies ORDER BY ticker').all();
  const proposal = buildProposal(db, clean.text);
  registerSourcePolicy(db);
  const closeStmt = db.prepare(`SELECT date, close FROM quotes_daily WHERE ticker = ? AND meridien_source_eligible(source) = 1 AND close > 0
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
    : `Message importé, non validé. ${summaryText(proposal)}${extraction.contradictions.length ? ` ${extraction.contradictions.length} contradiction(s) relevée(s).` : ''}`;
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
    if (db.isTransaction) db.exec('ROLLBACK');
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
  if (!action) throw httpError(404, 'Action introuvable.');
  if (action.status !== 'proposed') throw httpError(409, `Action déjà traitée (${action.status}).`);
  if (!['confirm', 'reject'].includes(decision)) throw httpError(400, 'Décision : confirm ou reject.');
  // Réservation atomique : une double confirmation concurrente n'exécute qu'une fois.
  // Statut « running » : visible si le processus s'arrête pendant l'exécution (jamais réexécuté automatiquement).
  const claimed = db.prepare("UPDATE assistant_actions SET status = 'running', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'proposed'")
    .run(now.toISOString(), actor, action.id).changes;
  if (!claimed) throw httpError(409, 'Action déjà traitée.');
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
    const message = err?.statusCode && err.statusCode < 500 ? err.message : 'Échec de l’exécution (détails masqués).';
    db.prepare("UPDATE assistant_actions SET status = 'failed', result_json = ? WHERE id = ?").run(JSON.stringify({ error: message }), action.id);
    return { id: action.id, status: 'failed', error: message };
  }
  db.prepare("UPDATE assistant_actions SET status = 'executed', result_json = ? WHERE id = ?").run(JSON.stringify(result), action.id);
  db.prepare('UPDATE assistant_conversations SET updated_at = ? WHERE id = ?').run(now.toISOString(), action.conversation_id);
  return { id: action.id, status: 'executed', result };
}

