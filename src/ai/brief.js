/**
 * Background work given to the local model: a short summary per followed stock, from the recent documents, each statement with its source.
 * Kept in the database, and written in the vault as a generated note. It never feeds a forecast, a decision, or the search index.
 */
import crypto from 'node:crypto';
import { AI_NOTE_TYPE } from '../vault/noteNames.js';
import { slugify } from '../vault/managedNote.js';
import { isVaultTrouble } from '../vault/trouble.js';
import { LocalAiError } from './errors.js';
import { checkClaims, plainText } from './grounding.js';
import { estimateTokens } from './runtime.js';
import { summarizeDocuments } from './tasks.js';

export const BRIEF = 'brief';
const DAYS = 30;
const FEWEST = 3;
const MOST = 12;
/** One summary a day at most for a stock, however many news it has. */
const REST_MS = 20 * 60 * 60_000;
/** Share of the context left to the documents: the rest is for the rules and the answer. */
const DOCUMENT_SHARE = 0.6;

function documentsFor(store, ticker, now) {
  const since = new Date(now - DAYS * 86_400_000).toISOString().slice(0, 10);
  const documents = store.recentAbout(ticker, { since, kinds: ['disclosure', 'news'], limit: MOST });
  return { documents, version: crypto.createHash('sha256').update(documents.map((d) => d.hash).sort().join()).digest('hex').slice(0, 32) };
}

/** Asks for a summary of each followed stock whose documents changed. Deterministic: decides without a model whether a model is worth its time. */
export function planBriefs({ db, store, queue, now = Date.now() }) {
  const planned = { added: 0, replaced: 0, known: 0, full: 0 };
  const last = db.prepare('SELECT input_version, generated_at FROM ai_outputs WHERE task = ? AND subject = ? ORDER BY generated_at DESC LIMIT 1');
  for (const { ticker } of db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all()) {
    const { documents, version } = documentsFor(store, ticker, now);
    const before = last.get(BRIEF, ticker);
    if (documents.length < FEWEST || before?.input_version === version || (before && now - Date.parse(before.generated_at) < REST_MS)) continue;
    planned[queue.add({ kind: BRIEF, key: ticker, version })] += 1;
  }
  return planned;
}

/** As many documents as the context allows, the most useful first, each with its reference. */
export function fitDocuments(documents, contextTokens) {
  let room = Math.floor(contextTokens * DOCUMENT_SHARE);
  const kept = [];
  for (const doc of documents) {
    const cost = estimateTokens(`${doc.title}${doc.date}${doc.source}${doc.text}`) + 40;
    if (cost > room) continue;
    room -= cost;
    kept.push({ ...doc, ref: `S${kept.length + 1}` });
  }
  return kept;
}

export const publicSource = ({ ref, document_id: id, title, date, source, url, kind, trust }) => ({ ref, document_id: id, title, date, source, url, kind, trust });

function noteFor({ company, claims, sources, missing, origin, refused }) {
  const cell = (value) => plainText(value ?? '').slice(0, 160) || 'missing data';
  const body = [
    `# ${plainText(company.name)} (${company.ticker}): summary written by a local AI`, '',
    '> [!warning] Generated text, not a verified fact',
    `> Written by the model \`${cell(origin.model)}\` on ${origin.generated_at}. It can be wrong: check each statement with its source. It is used by no forecast and no decision.`, '',
    '## What the recent documents say', '', ...claims.map((c) => `- ${c.text} (${c.sources.join(', ')})`), '',
    '## What they do not say', '', missing || 'Nothing reported.', '',
    '## Sources', '', ...sources.map((s) => `- ${s.ref}: ${cell(s.title)}, ${cell(s.source)}, ${cell(s.date)}${/^https:\/\/[^\s<>()]+$/.test(s.url || '') ? ` <${s.url}>` : ''}`), '',
    `Statements refused by the check of the sources: ${refused.length}. Instructions: ${origin.prompt_version}.`,
  ].join('\n');
  return {
    id: `ai_brief_${slugify(company.ticker)}`, type: AI_NOTE_TYPE, folder: '01_Entreprises', filename: `AI-SUMMARY--${company.ticker}.md`, ticker: company.ticker,
    status: 'generated', autoBody: body, links: [`01_Entreprises/${company.ticker}`], tags: ['aegis', 'ai-generated'],
    source: { name: `local model ${origin.model}`, url: null, retrieved_at: origin.generated_at },
  };
}

/** @returns {Promise<{ statements: number, refused: number, note: 'written' | 'waiting' | 'refused' }>} */
export async function writeBrief({ db, store, vault, runtime, language }, item, now = Date.now()) {
  const company = db.prepare('SELECT ticker, name FROM companies WHERE ticker = ?').get(item.key);
  const { documents, version } = documentsFor(store, item.key, now);
  const chosen = fitDocuments(documents, runtime.settings.contextTokens);
  if (!company || !chosen.length) return { statements: 0, refused: 0, note: 'refused' };
  const { value, origin } = await summarizeDocuments(runtime, { subject: `${company.name} (${company.ticker})`, documents: chosen, language });
  const { accepted, refused } = checkClaims(value.claims, chosen);
  if (!accepted.length) throw new LocalAiError('AI_INVALID_OUTPUT', 'No statement could be linked to its source.');
  const cited = new Set(accepted.flatMap((c) => c.sources));
  const sources = chosen.filter((d) => cited.has(d.ref)).map(publicSource);
  const missing = plainText(value.missing);
  db.prepare(`INSERT INTO ai_outputs (id, task, subject, input_version, content_json, sources_json, refused_json, provider, model, digest, prompt_version, generated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(`aio_${crypto.randomUUID()}`, BRIEF, company.ticker, version, JSON.stringify({ claims: accepted, missing }), JSON.stringify(sources), JSON.stringify(refused), origin.provider, origin.model, origin.digest, origin.prompt_version, origin.generated_at);
  try {
    const written = await vault.upsertNote(noteFor({ company, claims: accepted, sources, missing, origin, refused }));
    return { statements: accepted.length, refused: refused.length, note: written.queued ? 'waiting' : 'written' };
  } catch (err) {
    // The summary is in the database: a note that cannot be written does not make the model work again.
    if (!isVaultTrouble(err)) throw err;
    return { statements: accepted.length, refused: refused.length, note: 'refused' };
  }
}
