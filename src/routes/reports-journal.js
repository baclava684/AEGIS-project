import crypto from 'node:crypto';
import { addCalendarDays } from '../engine/marketQuotes.js';
import { generateWeeklyReport } from '../engine/weeklyReport.js';
import { readableReport } from '../engine/weeklyReportReading.js';
import { frenchTitles } from '../ingestion/amf.js';
import { readJsonBody, parsePagination, pageEnvelope, countRows } from '../http/request.js';
import { sendJson, sendText } from '../http/responses.js';
import { slugify } from '../vault/vaultClient.js';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** `slugify` keeps the dots, and can cut a long title just after a hyphen: neither is an address of the journal. */
const slugFromTitle = (title) => slugify(title.replaceAll('.', ' ')).replace(/-+$/, '');

function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(',') : []);
  return [...new Set(list.map((t) => String(t).trim().toLowerCase().slice(0, 32)).filter(Boolean))].slice(0, 10);
}

function plainExcerpt(markdown, max = 220) {
  const text = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Rapports hebdomadaires et journal d’analyse (publication + écriture idempotente dans le vault). */
/** Without `language`, the report as it is kept. */
function readReport(db, { markdown, published_at: at }, urlObj) {
  const language = urlObj.searchParams.get('language'); if (!language) return markdown;
  const to = String(at).slice(0, 10); return readableReport(markdown, { language, titles: /^fr/i.test(language) ? frenchTitles(db, { from: addCalendarDays(to, -10), to: addCalendarDays(to, 1) }) : undefined });
}

export async function handle(c) {
  const { req, res, method, pathname, urlObj, ctx, db, config, security, authorizeWrite, authorizePrivateRead } = c;
  // ---- Weekly reports ----
  if (method === 'GET' && pathname === '/api/v1/reports') {
    const pg = parsePagination(urlObj, { defaultLimit: 52, maxLimit: 200 });
    const total = countRows(db, 'SELECT COUNT(*) AS c FROM weekly_reports');
    const reports = db.prepare('SELECT * FROM weekly_reports ORDER BY week_iso DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset);
    return sendJson(res, 200, { reports: reports.map((report) => ({ ...report, markdown: readReport(db, report, urlObj) })), pagination: pageEnvelope(pg, total) });
  }
  const repMdMatch = pathname.match(/^\/api\/v1\/reports\/([^/]+)\/markdown$/);
  if (method === 'GET' && repMdMatch) {
    const weekIso = decodeURIComponent(repMdMatch[1]);
    const row = db.prepare('SELECT markdown, published_at FROM weekly_reports WHERE week_iso = ?').get(weekIso);
    if (!row) return sendJson(res, 404, { error: 'Report not found' });
    return sendText(res, 200, readReport(db, row, urlObj), 'text/markdown; charset=utf-8', {
      'Content-Disposition': `attachment; filename="RAPPORT--${weekIso}.md"`,
    });
  }
  if (method === 'POST' && pathname === '/api/v1/reports/generate') {
    const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 10 });
    if (!principal) return true;
    const body = await readJsonBody(req);
    const rep = await generateWeeklyReport(db, ctx.vault, { weekIso: body.week_iso || null, sourcesHealth: ctx.ingestion.getSourcesHealth(), timezone: config.timezone });
    security.audit({ actor: principal.actor, action: 'generate_report', resource: rep.week_iso || body.week_iso || 'current', details: { valid: rep.validation.valid } });
    return sendJson(res, rep.validation.valid ? 201 : 422, rep);
  }

  // ---- Journal (notes d'analyse publiées) ----
  if (method === 'GET' && /^\/api\/v1\/journal(\/|$)/.test(pathname) && !authorizePrivateRead(req, res)) return true;
  if (method === 'GET' && pathname === '/api/v1/journal') {
    const pg = parsePagination(urlObj, { defaultLimit: 20, maxLimit: 100 });
    const total = countRows(db, 'SELECT COUNT(*) AS c FROM journal_posts');
    const posts = db.prepare('SELECT id, slug, title, excerpt, tags_json, published_at, source FROM journal_posts ORDER BY published_at DESC LIMIT ? OFFSET ?').all(pg.limit, pg.offset).map((p) => ({
      ...p,
      tags: JSON.parse(p.tags_json || '[]'),
      tags_json: undefined,
    }));
    return sendJson(res, 200, { posts, pagination: pageEnvelope(pg, total) });
  }
  const journalMatch = pathname.match(/^\/api\/v1\/journal\/([^/]+)$/);
  if (method === 'GET' && journalMatch) {
    const slug = decodeURIComponent(journalMatch[1]);
    const post = db.prepare('SELECT * FROM journal_posts WHERE slug = ?').get(slug);
    if (!post) return sendJson(res, 404, { error: `Article not found: ${slug}` });
    return sendJson(res, 200, { post: { ...post, tags: JSON.parse(post.tags_json || '[]') } });
  }
  if (method === 'POST' && pathname === '/api/v1/journal') {
    const principal = authorizeWrite(req, res, 'write:analyses', { rateLimit: 30 });
    if (!principal) return true;
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const markdown = String(body.body_md || '').trim();
    if (title.length < 5 || title.length > 200) return sendJson(res, 400, { error: 'title required (5 to 200 characters).' });
    if (markdown.length < 80) return sendJson(res, 400, { error: 'body_md required (at least 80 characters).' });
    if (markdown.length > 200_000) return sendJson(res, 400, { error: 'body_md too large (200,000 characters max).' });
    const slug = body.slug ? String(body.slug).trim().toLowerCase() : slugFromTitle(title);
    if (!SLUG_RE.test(slug) || slug.length > 80) return sendJson(res, 400, { error: 'invalid slug (lowercase letters, digits and hyphens only).' });
    const existing = db.prepare('SELECT id, created FROM journal_posts WHERE slug = ?').get(slug);
    const now = new Date().toISOString();
    const excerpt = String(body.excerpt || '').trim().slice(0, 400) || plainExcerpt(markdown);
    const tags = normalizeTags(body.tags);
    const publishedAt = body.published_at ? String(body.published_at).slice(0, 30) : now;
    const id = existing?.id || `post_${crypto.randomBytes(6).toString('hex')}`;
    db.prepare(`
      INSERT INTO journal_posts (id, slug, title, excerpt, body_md, tags_json, published_at, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET
        title=excluded.title, excerpt=excluded.excerpt, body_md=excluded.body_md, tags_json=excluded.tags_json,
        published_at=excluded.published_at, source=excluded.source, updated=excluded.updated
    `).run(id, slug, title, excerpt, markdown, JSON.stringify(tags), publishedAt, `api:${principal.actor}`, existing?.created || now, now);

    // Mémoire durable : la note est aussi écrite dans le vault (idempotent, bloc HUMAN préservé)
    let vaultResult = null;
    try {
      vaultResult = await ctx.vault.upsertNote({
        id: `post_${slug}`,
        type: 'journal',
        ticker: null,
        filename: `POST--${slug}.md`,
        autoBody: markdown,
        status: 'published',
        tags,
        source: { name: 'AEGIS Journal', url: `/journal/${slug}`, retrieved_at: now },
      });
    } catch (err) {
      vaultResult = { queued: false, error: 'Vault writing unavailable.' };
    }
    security.audit({ actor: principal.actor, action: existing ? 'journal_update' : 'journal_create', resource: slug, details: { vault_queued: Boolean(vaultResult?.queued) } });
    return sendJson(res, existing ? 200 : 201, {
      post: { id, slug, title, excerpt, tags, published_at: publishedAt, source: `api:${principal.actor}` },
      vault: vaultResult,
    });
  }
  return false;
}
