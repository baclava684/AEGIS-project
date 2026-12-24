/**
 * What can be found again: news, regulated publications, weekly reports, journal and notes. Each document says where it comes from (`trust`):
 *   official   published by a company or an authority       press    article or press release
 *   aegis      calculated or written by AEGIS               personal written by the user
 * Texts written by a model are never indexed: a model must not quote itself as a source.
 */
import { isUntrustedSource } from '../engine/marketQuotes.js';
import { AI_NOTE_TYPE } from '../vault/noteNames.js';
import { extractBlock, HUMAN_END, HUMAN_START } from '../vault/managedNote.js';
import { parseFrontmatter } from '../vault/vaultClient.js';

const list = (json) => { try { const v = JSON.parse(json || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
const joined = (...parts) => parts.filter(Boolean).join('\n\n');

/** Rows of the database, one origin per table. The demo data and the data of unknown origin are left out. */
export const DATABASE_ORIGINS = Object.freeze({
  news: {
    sql: 'SELECT id, date, title, source, url, summary, tickers_json, created FROM news',
    read: (r) => ({ id: `news:${r.id}`, kind: 'news', trust: 'press', title: r.title, text: r.summary === r.title ? r.title : joined(r.title, r.summary), date: r.date, collected_at: r.created, source: r.source, url: r.url, tickers: list(r.tickers_json) }),
  },
  disclosures: {
    sql: 'SELECT id, source, ticker, issuer_name, title, type_label_en, type_label_fr, subtype_label_en, subtype_label_fr, published_date, document_url, retrieved_at FROM regulatory_publications',
    read: (r) => ({
      id: `disclosure:${r.id}`, kind: 'disclosure', trust: 'official', title: `${r.issuer_name}: ${r.title}`, date: r.published_date, collected_at: r.retrieved_at, source: r.source, url: r.document_url,
      // Only the title and the category are collected, not the document: the text says so, or a model would believe it read the filing.
      text: joined(`${r.issuer_name}: ${r.title}`, [r.type_label_en || r.type_label_fr, r.subtype_label_en || r.subtype_label_fr].filter(Boolean).join(', '), 'Only the title and the category of this publication are known here, not its content.'),
      tickers: r.ticker ? [r.ticker] : [],
    }),
  },
  reports: {
    sql: "SELECT id, week_iso, published_at, markdown, source, created FROM weekly_reports WHERE status <> 'rejected'",
    read: (r) => ({ id: `report:${r.id}`, kind: 'report', trust: 'aegis', title: `Weekly report ${r.week_iso}`, text: r.markdown, date: r.published_at, collected_at: r.created, source: r.source, url: null, tickers: [] }),
  },
  journal: {
    sql: 'SELECT id, title, body_md, published_at, source, created FROM journal_posts',
    read: (r) => ({ id: `journal:${r.id}`, kind: 'journal', trust: 'personal', private: true, title: r.title, text: r.body_md, date: r.published_at, collected_at: r.created, source: r.source, url: null, tickers: [] }),
  },
});

export function* databaseDocuments(db, origin) {
  const { sql, read } = DATABASE_ORIGINS[origin];
  for (const row of db.prepare(sql).iterate()) if (!isUntrustedSource(row.source)) yield read(row);
}

/** Folders of the vault without any knowledge about the markets. */
export const SKIPPED_FOLDERS = Object.freeze(['00_Home', '13_Templates', '14_Attachments', '16_Technique', '99_Archive', 'conflicts']);
/** Notes copied from the database: already indexed above, or numbers that are better read in the database. What the user wrote in them is still indexed. */
const COPIED_TYPES = new Set(['news', 'weekly_report', 'journal', 'forecast', 'recommendation', 'discord_source', 'discord_contributor', 'discord_forecast', 'moc', 'dividend', AI_NOTE_TYPE]);

const day = (value) => { const at = Date.parse(value ?? ''); return Number.isFinite(at) ? new Date(at).toISOString() : null; };

/** @returns {object[]} the part of AEGIS and the part of the user, apart: they do not have the same author */
export function noteDocuments(rel, content) {
  const { meta, body } = parseFrontmatter(content);
  const title = (/^# +(.+)$/m.exec(body)?.[1] || rel.split('/').at(-1).replace(/\.md$/, '')).trim();
  const common = {
    kind: 'note', title, private: true, date: day(meta?.updated ?? meta?.created), collected_at: day(meta?.created), url: null,
    source: `vault:${rel}`, tickers: typeof meta?.ticker === 'string' ? [meta.ticker] : [],
  };
  if (!meta?.generated_by) return [{ ...common, id: `note:${rel}`, trust: 'personal', text: body }];
  const human = extractBlock(body, HUMAN_START, HUMAN_END) ?? '';
  const auto = COPIED_TYPES.has(meta.type) ? '' : body.slice(0, body.includes(HUMAN_START) ? body.indexOf(HUMAN_START) : undefined).replace(/## Personal notes\s*$/, '');
  return [{ ...common, id: `note:${rel}`, trust: 'aegis', text: auto }, { ...common, id: `note:${rel}#personal`, trust: 'personal', text: human }].filter((doc) => doc.text.trim());
}
